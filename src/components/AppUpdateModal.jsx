import { useState, useEffect, useCallback, useRef } from 'react'
import { Capacitor } from '@capacitor/core'
import { App as CapApp } from '@capacitor/app'
import {
  AppUpdate,
  AppUpdateAvailability,
  AppUpdateResultCode,
  FlexibleUpdateInstallStatus
} from '@capawesome/capacitor-app-update'
import { supabase } from '../supabaseClient'
import { useThemeMode } from './ThemeModeToggle'
import { notifyOtaAppReady, checkAndApplyOtaUpdate } from '../utils/otaUpdater'

function extractAppleAppId(url) {
  if (!url) return ''
  const match = String(url).match(/\/id(\d+)/i)
  return match ? match[1] : ''
}

/**
 * Membandingkan 2 string versi semver (misal '1.7' vs '1.8' atau '1.7.2' vs '1.8.0')
 * Returns:
 *  -1 jika v1 < v2 (butuh update)
 *   0 jika v1 === v2
 *   1 jika v1 > v2
 */
export function compareVersions(v1, v2) {
  if (!v1 || !v2) return 0
  const cleanV1 = String(v1).trim().replace(/^v/i, '')
  const cleanV2 = String(v2).trim().replace(/^v/i, '')
  const parts1 = cleanV1.split('.').map(p => parseInt(p, 10) || 0)
  const parts2 = cleanV2.split('.').map(p => parseInt(p, 10) || 0)
  const maxLen = Math.max(parts1.length, parts2.length)

  for (let i = 0; i < maxLen; i++) {
    const num1 = parts1[i] ?? 0
    const num2 = parts2[i] ?? 0
    if (num1 < num2) return -1
    if (num1 > num2) return 1
  }
  return 0
}

export default function AppUpdateModal() {
  const { isDark } = useThemeMode()
  const [isOpen, setIsOpen] = useState(false)
  const [flexibleReady, setFlexibleReady] = useState(false)
  const [installingFlexible, setInstallingFlexible] = useState(false)
  const [otaReady, setOtaReady] = useState(null) // { version, applyNow }
  const [applyingOta, setApplyingOta] = useState(false)
  const nativeCheckInFlightRef = useRef(false)
  const [updateData, setUpdateData] = useState({
    currentVersion: '1.0',
    currentBuild: '1',
    latestVersion: '1.0',
    latestBuild: '1',
    minVersion: '1.0',
    isForce: false,
    isIos: false,
    playStoreUrl: 'https://play.google.com/store/apps/details?id=com.ebudimulia.portal',
    appStoreUrl: '',
    title: 'Pembaruan Tersedia',
    notes: 'Peningkatan performa dan kestabilan sistem.'
  })

  const checkUpdate = useCallback(async () => {
    if (nativeCheckInFlightRef.current) return
    nativeCheckInFlightRef.current = true
    try {
      const isNative = Capacitor.isNativePlatform()
      const platform = Capacitor.getPlatform()
      const urlParams = new URLSearchParams(window.location.search)
      const isTestMode = urlParams.get('test_update') === '1'
      const testPlatform = urlParams.get('platform')
      const isIos = platform === 'ios' || (isTestMode && testPlatform === 'ios')
      const isAndroid = platform === 'android'

      // Hanya jalan di native platform Android/iOS atau saat mode pengetesan (?test_update=1)
      if (!isNative && !isTestMode) return

      let curVersion = '1.7'
      let curBuild = '8'

      if (isNative) {
        try {
          const appInfo = await CapApp.getInfo()
          curVersion = appInfo.version || '1.7'
          curBuild = appInfo.build || '8'
        } catch (err) {
          console.warn('[AppUpdateModal] Gagal membaca App.getInfo():', err)
        }
      }

      // Ambil kebijakan update (Wajib / Opsional + cadangan) dari tabel pengaturan_sekolah
      const { data } = await supabase
        .from('pengaturan_sekolah')
        .select('setting_key, setting_value')
        .in('setting_key', [
          'app_latest_version',
          'app_latest_build',
          'app_min_version',
          'app_min_build',
          'app_force_update',
          'app_playstore_url',
          'app_appstore_url',
          'app_ios_latest_version',
          'app_ios_latest_build',
          'app_ios_min_version',
          'app_ios_min_build',
          'app_ios_force_update',
          'app_update_title',
          'app_update_notes'
        ])

      const settings = {}
      ;(data || []).forEach(item => {
        settings[item.setting_key] = item.setting_value
      })

      const appStoreUrl = settings.app_appstore_url?.trim() || ''
      const playStoreUrl = settings.app_playstore_url || 'https://play.google.com/store/apps/details?id=com.ebudimulia.portal'
      const title = settings.app_update_title || 'Pembaruan Tersedia'
      const notes = settings.app_update_notes || 'Peningkatan performa dan kestabilan sistem.'

      const minVersion = isIos
        ? (settings.app_ios_min_version || '')
        : (settings.app_min_version || '')
      const minBuild = isIos
        ? (settings.app_ios_min_build || '')
        : (settings.app_min_build || '')
      const forceSetting = isIos
        ? (settings.app_ios_force_update === 'true')
        : (settings.app_force_update === 'true')

      const isBelowMin = Boolean(minVersion) && compareVersions(curVersion, minVersion) < 0
      const isBelowMinBuild = Boolean(minBuild && curBuild) && (parseInt(curBuild, 10) < parseInt(minBuild, 10))
      const isForcePolicy = forceSetting || isBelowMin || isBelowMinBuild

      // =========================================================================
      // 1. NATIVE STORE AUTO-DETECTION (Google Play In-App Updates & Apple Store)
      //    Admin tidak perlu mengetik versi terbaru manual setiap kali rilis!
      // =========================================================================
      if (isNative && !isTestMode) {
        try {
          const storeInfo = await AppUpdate.getAppUpdateInfo(isIos ? { country: 'id' } : undefined)

          if (storeInfo?.currentVersionName) curVersion = storeInfo.currentVersionName
          if (storeInfo?.currentVersionCode) curBuild = storeInfo.currentVersionCode

          // --- ANDROID: Google Play Core In-App Updates ---
          if (isAndroid) {
            // Jika flexible update sebelumnya sudah selesai diunduh, tampilkan banner restart
            if (storeInfo.installStatus === FlexibleUpdateInstallStatus.DOWNLOADED) {
              setFlexibleReady(true)
              setIsOpen(false)
              return
            }

            // Jika immediate update sedang berjalan dan sempat ter-background, lanjutkan
            if (storeInfo.updateAvailability === AppUpdateAvailability.UPDATE_IN_PROGRESS) {
              if (isForcePolicy && storeInfo.immediateUpdateAllowed) {
                await AppUpdate.performImmediateUpdate()
              }
              return
            }

            if (storeInfo.updateAvailability === AppUpdateAvailability.UPDATE_AVAILABLE) {
              // Mode WAJIB (diatur dari Admin) -> Google Play Immediate Update (full-screen native)
              if (isForcePolicy && storeInfo.immediateUpdateAllowed) {
                const res = await AppUpdate.performImmediateUpdate()
                if (res?.code === AppUpdateResultCode.OK) {
                  setIsOpen(false)
                  return
                }
                // Jika user membatalkan / gagal, fallback ke modal wajib agar tidak lolos
                setUpdateData({
                  currentVersion: curVersion,
                  currentBuild: curBuild,
                  latestVersion: storeInfo.availableVersionCode ? `build ${storeInfo.availableVersionCode}` : (settings.app_latest_version || 'Terbaru'),
                  latestBuild: storeInfo.availableVersionCode || curBuild,
                  minVersion,
                  isForce: true,
                  isIos: false,
                  playStoreUrl,
                  appStoreUrl,
                  title,
                  notes
                })
                setIsOpen(true)
                return
              }

              // Mode OPSIONAL / SANTAI -> Google Play Flexible Update (bottom sheet native)
              if (!isForcePolicy && storeInfo.flexibleUpdateAllowed) {
                const promptKey = `ebm_flex_prompted_${storeInfo.availableVersionCode || 'latest'}`
                if (sessionStorage.getItem(promptKey) === 'true') {
                  return
                }
                sessionStorage.setItem(promptKey, 'true')
                await AppUpdate.startFlexibleUpdate()
                return
              }
            }

            // Google Play memastikan aplikasi sudah versi terbaru -> tidak perlu pop-up
            if (storeInfo.updateAvailability === AppUpdateAvailability.UPDATE_NOT_AVAILABLE) {
              setIsOpen(false)
              return
            }
          }

          // --- iOS: Auto-detect versi terbaru dari Apple App Store ---
          // PENTING: Jika Apple lookup mengembalikan UPDATE_NOT_AVAILABLE (sering terjadi 4–24 jam
          // karena cache server iTunes), JANGAN langsung return — biarkan lanjut ke Fallback DB
          // di bawah agar pengaturan versi/wajib dari Admin tetap langsung berlaku!
          if (isIos) {
            if (storeInfo.updateAvailability === AppUpdateAvailability.UPDATE_AVAILABLE) {
              const storeLatestVer = storeInfo.availableVersionName || settings.app_ios_latest_version || 'Terbaru'
              if (!isForcePolicy) {
                const dismissed = sessionStorage.getItem(`ebm_dismiss_update_${storeLatestVer}`)
                if (dismissed === 'true') return
              }
              setUpdateData({
                currentVersion: curVersion,
                currentBuild: curBuild,
                latestVersion: storeLatestVer,
                latestBuild: storeInfo.availableVersionCode || curBuild,
                minVersion,
                isForce: isForcePolicy,
                isIos: true,
                playStoreUrl,
                appStoreUrl,
                title,
                notes
              })
              setIsOpen(true)
              return
            }
          }
        } catch (nativeErr) {
          // APK sideload / TestFlight / belum di store: lanjut ke fallback DB di bawah
          console.info('[AppUpdateModal] Native store check tidak tersedia, memakai fallback DB:', nativeErr?.message || nativeErr)
        }
      }

      // =========================================================================
      // 2. FALLBACK DATABASE (Untuk APK instalasi manual, cache lookup iOS, atau ?test_update=1)
      // =========================================================================
      if (!data) return

      // Di iOS, jangan blokir jika belum ada link App Store DAN belum ada target versi iOS dari Admin
      if (isIos && !appStoreUrl && !settings.app_ios_latest_version && !minVersion && !isTestMode) {
        setIsOpen(false)
        return
      }

      const latestVersion = isIos
        ? (settings.app_ios_latest_version || minVersion || curVersion)
        : (settings.app_latest_version || minVersion || curVersion)
      const latestBuild = isIos
        ? (settings.app_ios_latest_build || minBuild || curBuild)
        : (settings.app_latest_build || minBuild || curBuild)

      const isVersionLower = compareVersions(curVersion, latestVersion) < 0
      const isBuildLower = Boolean(latestBuild && curBuild) && (parseInt(curBuild, 10) < parseInt(latestBuild, 10))
      const hasUpdate = isVersionLower || isBuildLower || isBelowMin || isBelowMinBuild || (isTestMode && curVersion !== latestVersion)

      if (!hasUpdate) {
        setIsOpen(false)
        return
      }

      if (!isForcePolicy) {
        const dismissed = sessionStorage.getItem(`ebm_dismiss_update_${latestVersion}`)
        if (dismissed === 'true' && !isTestMode) {
          return
        }
      }

      setUpdateData({
        currentVersion: curVersion,
        currentBuild: curBuild,
        latestVersion,
        latestBuild,
        minVersion,
        isForce: isForcePolicy,
        isIos,
        playStoreUrl,
        appStoreUrl,
        title,
        notes
      })

      setIsOpen(true)
    } catch (err) {
      console.warn('[AppUpdateModal] Error saat memeriksa pembaruan:', err)
    } finally {
      nativeCheckInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    // WAJIB: tandai bundle OTA saat ini sehat agar tidak rollback
    notifyOtaAppReady()
    checkUpdate()
    checkAndApplyOtaUpdate({
      force: true,
      onReadyToRestart: (info) => setOtaReady(info)
    })

    let appStateListener = null
    let flexListener = null
    if (Capacitor.isNativePlatform()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          checkUpdate()
          checkAndApplyOtaUpdate({
            onReadyToRestart: (info) => setOtaReady(info)
          })
        }
      }).then(listener => {
        appStateListener = listener
      }).catch(() => {})

      if (Capacitor.getPlatform() === 'android') {
        AppUpdate.addListener('onFlexibleUpdateStateChange', (state) => {
          if (state?.installStatus === FlexibleUpdateInstallStatus.DOWNLOADED) {
            setFlexibleReady(true)
          }
        }).then(listener => {
          flexListener = listener
        }).catch(() => {})
      }
    }

    return () => {
      if (appStateListener?.remove) appStateListener.remove()
      if (flexListener?.remove) flexListener.remove()
    }
  }, [checkUpdate])

  const handleCompleteFlexible = async () => {
    setInstallingFlexible(true)
    try {
      await AppUpdate.completeFlexibleUpdate()
    } catch (err) {
      console.warn('[AppUpdateModal] Gagal memasang flexible update:', err)
      setInstallingFlexible(false)
    }
  }

  const handleOpenStore = async () => {
    if (updateData.isIos) {
      const targetUrl = updateData.appStoreUrl || 'https://apps.apple.com'
      const appleAppId = extractAppleAppId(targetUrl)
      if (Capacitor.isNativePlatform()) {
        if (appleAppId) {
          try {
            await AppUpdate.openAppStore({ appId: appleAppId })
            return
          } catch {
            // fallback ke itms-apps://
          }
        }
        const itmsUrl = targetUrl.replace(/^https?:\/\//i, 'itms-apps://')
        try {
          window.location.href = itmsUrl
          setTimeout(() => {
            window.open(targetUrl, '_system')
          }, 600)
        } catch {
          window.open(targetUrl, '_system')
        }
      } else {
        window.open(targetUrl, '_blank')
      }
    } else {
      const targetUrl = updateData.playStoreUrl || 'https://play.google.com/store/apps/details?id=com.ebudimulia.portal'
      if (Capacitor.isNativePlatform()) {
        try {
          await AppUpdate.openAppStore()
          return
        } catch {
          // fallback ke market://
        }
        const marketUrl = 'market://details?id=com.ebudimulia.portal'
        try {
          window.location.href = marketUrl
          setTimeout(() => {
            window.open(targetUrl, '_system')
          }, 600)
        } catch {
          window.open(targetUrl, '_system')
        }
      } else {
        window.open(targetUrl, '_blank')
      }
    }
  }

  const handleDismiss = () => {
    if (updateData.isForce) return
    sessionStorage.setItem(`ebm_dismiss_update_${updateData.latestVersion}`, 'true')
    setIsOpen(false)
  }

  const handleExitApp = async () => {
    try {
      if (Capacitor.isNativePlatform()) {
        await CapApp.exitApp()
      }
    } catch (e) {
      console.warn('[AppUpdateModal] exitApp error:', e)
    }
  }

  const handleApplyOta = async () => {
    if (!otaReady?.applyNow) return
    setApplyingOta(true)
    try {
      await otaReady.applyNow()
    } catch (err) {
      console.warn('[AppUpdateModal] Gagal menerapkan OTA update:', err)
      setApplyingOta(false)
    }
  }

  // Banner ringan di bawah layar saat Flexible Update Android atau OTA Update selesai diunduh
  if ((flexibleReady || otaReady) && !isOpen) {
    const isOta = !flexibleReady && Boolean(otaReady)
    return (
      <div className="fixed bottom-4 left-3 right-3 z-[999998] flex justify-center pointer-events-none">
        <div
          className={`pointer-events-auto w-full max-w-md rounded-2xl shadow-xl border px-4 py-3 flex items-center justify-between gap-3 ${
            isDark
              ? 'bg-[#1e293b] border-slate-700 text-white'
              : 'bg-slate-900 border-slate-800 text-white'
          }`}
        >
          <div className="min-w-0">
            <p className="text-xs font-extrabold leading-tight">
              {isOta ? `Pembaruan v${otaReady.version} siap dipasang` : 'Pembaruan siap dipasang'}
            </p>
            <p className="text-[11px] text-slate-300 truncate">
              Muat ulang aplikasi untuk memakai versi terbaru.
            </p>
          </div>
          <button
            type="button"
            disabled={isOta ? applyingOta : installingFlexible}
            onClick={isOta ? handleApplyOta : handleCompleteFlexible}
            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
            className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-black active:scale-95 transition disabled:opacity-60 cursor-pointer"
          >
            {(isOta ? applyingOta : installingFlexible) ? 'Memasang...' : 'Mulai Ulang'}
          </button>
        </div>
      </div>
    )
  }

  if (!isOpen) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[999999] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px] animate-fade-in"
    >
      <div
        className={`w-full max-w-[348px] sm:max-w-[372px] rounded-[24px] shadow-2xl border overflow-hidden transform transition-all animate-scale-up max-h-[90vh] flex flex-col ${
          isDark
            ? 'bg-[#1C1C1E] border-white/10 text-slate-100'
            : 'bg-white border-slate-200/90 text-slate-900'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Bersih & Elegan ala Native App */}
        <div className="px-6 pt-7 pb-3 text-center shrink-0">
          {/* Logo eBudiMulia Besar Tanpa Border */}
          <div className="flex justify-center mb-3.5">
            <img
              src="/logo.png?v=1784818000"
              alt="eBudiMulia"
              width="80"
              height="80"
              className="w-20 h-20 object-contain"
            />
          </div>

          {/* Subtle Status Pill */}
          <div className="flex justify-center mb-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-tight border ${
                updateData.isForce
                  ? (isDark
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/25'
                      : 'bg-rose-50 text-rose-700 border-rose-200/80')
                  : (isDark
                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/25'
                      : 'bg-slate-100 text-slate-700 border-slate-200/80')
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  updateData.isForce ? 'bg-rose-500' : 'bg-emerald-500'
                }`}
              />
              {updateData.isForce ? 'Pembaruan Wajib' : 'Versi Baru Tersedia'}
            </span>
          </div>

          <h3 className="text-[17px] font-bold tracking-tight leading-snug">
            {updateData.title.replace(/\s*🚀\s*$/, '')}
          </h3>

          {/* Subtle Version Diff */}
          <div
            className={`mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium ${
              isDark ? 'bg-white/5 text-slate-300' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <span className="font-mono opacity-75">v{updateData.currentVersion}</span>
            <span className="opacity-50">→</span>
            <span className={`font-mono font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              v{updateData.latestVersion}
            </span>
          </div>
        </div>

        {/* Content Body */}
        <div className="px-6 pb-6 space-y-5 overflow-y-auto">
          <p className={`text-[13px] leading-relaxed text-center ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
            {updateData.isForce
              ? 'Perbarui eBudiMulia ke versi terbaru untuk melanjutkan penggunaan dengan performa dan keamanan terbaik.'
              : updateData.isIos
              ? 'Pembaruan terbaru eBudiMulia sudah tersedia di App Store dengan peningkatan performa dan fitur baru.'
              : 'Pembaruan terbaru eBudiMulia sudah tersedia di Google Play Store dengan peningkatan performa dan fitur baru.'}
          </p>

          {/* Action Buttons */}
          <div className="space-y-2">
            <button
              onClick={handleOpenStore}
              className={`w-full py-3 px-4 font-semibold text-sm rounded-xl transition active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer shadow-sm ${
                isDark
                  ? 'bg-white text-slate-950 hover:bg-slate-100'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {updateData.isIos ? (
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.47c.66-.82 1.11-1.95.99-3.08-1 .04-2.15.68-2.82 1.48-.59.68-1.11 1.78-.97 2.87 1.12.09 2.14-.45 2.8-1.27z"/>
                </svg>
              ) : (
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M3.609 1.814L13.792 12 3.61 22.186a2.036 2.036 0 0 1-.61-.954V2.768c.11-.377.33-.717.61-.954zm11.242 11.245l2.482-2.482-12.723-7.3a1.597 1.597 0 0 0-.573-.207l10.814 9.989zm0-2.118L4.036 1.777c.18.06.35.15.51.267l12.723 7.3-2.418 1.6zM15.545 12.7l2.418 1.6-12.723 7.3a1.644 1.644 0 0 1-.51.267l10.815-9.167zm1.748-1.077l4.084 2.345a1.235 1.235 0 0 1 0 2.146l-4.084 2.345-2.227-2.227 2.227-2.264z"/>
                </svg>
              )}
              <span>{updateData.isIos ? 'Perbarui di App Store' : 'Perbarui di Play Store'}</span>
            </button>

            {/* Secondary Option */}
            {!updateData.isForce ? (
              <button
                onClick={handleDismiss}
                className={`w-full py-2 px-3 text-xs font-medium transition-colors rounded-xl cursor-pointer ${
                  isDark ? 'text-slate-400 hover:text-slate-200 hover:bg-white/5' : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
                }`}
              >
                Nanti Saja
              </button>
            ) : updateData.isIos ? null : (
              <button
                onClick={handleExitApp}
                className={`w-full py-2 px-3 text-xs font-medium transition-colors rounded-xl cursor-pointer ${
                  isDark ? 'text-slate-500 hover:text-rose-400' : 'text-slate-400 hover:text-rose-600'
                }`}
              >
                Tutup Aplikasi
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
