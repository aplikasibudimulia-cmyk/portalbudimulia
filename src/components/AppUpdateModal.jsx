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
      const isIos = platform === 'ios'
      const isAndroid = platform === 'android'
      const urlParams = new URLSearchParams(window.location.search)
      const isTestMode = urlParams.get('test_update') === '1'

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

          // --- iOS: Auto-detect versi terbaru langsung dari Apple App Store ---
          if (isIos) {
            if (storeInfo.updateAvailability === AppUpdateAvailability.UPDATE_NOT_AVAILABLE) {
              setIsOpen(false)
              return
            }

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
      // 2. FALLBACK DATABASE (Untuk APK instalasi manual / ?test_update=1)
      // =========================================================================
      if (!data) return

      // Di iOS, jangan blokir build dev jika link App Store belum diisi
      if (isIos && !appStoreUrl && !isTestMode) {
        setIsOpen(false)
        return
      }

      const latestVersion = isIos
        ? (settings.app_ios_latest_version || curVersion)
        : (settings.app_latest_version || curVersion)
      const latestBuild = isIos
        ? (settings.app_ios_latest_build || curBuild)
        : (settings.app_latest_build || curBuild)

      const isVersionLower = compareVersions(curVersion, latestVersion) < 0
      const isBuildLower = latestBuild && curBuild && (parseInt(curBuild, 10) < parseInt(latestBuild, 10))
      const hasUpdate = isVersionLower || isBuildLower || (isTestMode && curVersion !== latestVersion)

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
    checkUpdate()

    let appStateListener = null
    let flexListener = null
    if (Capacitor.isNativePlatform()) {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          checkUpdate()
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

  // Banner ringan di bawah layar saat Flexible Update Android selesai diunduh
  if (flexibleReady && !isOpen) {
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
            <p className="text-xs font-extrabold leading-tight">Pembaruan siap dipasang</p>
            <p className="text-[11px] text-slate-300 truncate">Muat ulang aplikasi untuk memakai versi terbaru.</p>
          </div>
          <button
            type="button"
            disabled={installingFlexible}
            onClick={handleCompleteFlexible}
            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
            className="shrink-0 px-3.5 py-2 rounded-xl text-xs font-black active:scale-95 transition disabled:opacity-60 cursor-pointer"
          >
            {installingFlexible ? 'Memasang...' : 'Mulai Ulang'}
          </button>
        </div>
      </div>
    )
  }

  if (!isOpen) return null

  // Format catatan rilis baris per baris
  const notesLines = updateData.notes
    ? updateData.notes.split('\n').map(line => line.trim()).filter(Boolean)
    : []

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[999999] flex items-center justify-center p-3 sm:p-4 bg-black/65 animate-fade-in"
    >
      <div
        className={`w-full max-w-[340px] sm:max-w-[370px] rounded-2xl shadow-2xl border overflow-hidden transform transition-all animate-scale-up max-h-[92vh] flex flex-col ${
          isDark ? 'bg-[#202020] border-slate-700 text-[#F9F7F7]' : 'bg-white border-slate-200 text-[#0F172A]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header Solid Pekat (Nol Gradient, Nol Glossy) */}
        <div
          style={updateData.isForce
            ? (isDark ? { backgroundColor: '#472614', color: '#FB923C' } : { backgroundColor: '#FF9248', color: '#0F172A' })
            : (isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' })}
          className="relative px-4 pt-5 pb-4 text-center shrink-0"
        >
          {/* Logo eBudiMulia */}
          <div className="relative inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-white shadow-sm mb-2.5 p-2">
            <img
              src="/logo.png?v=1784818000"
              alt="eBudiMulia"
              className="w-full h-full object-contain"
            />
            <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#7AE582] opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-[#7AE582] border-2 border-white"></span>
            </span>
          </div>

          {/* Badge Label Solid Pekat */}
          <div className="flex justify-center mb-1.5">
            <span
              style={updateData.isForce
                ? { backgroundColor: '#E94560', color: '#F9F7F7' }
                : (isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' })}
              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider shadow-xs"
            >
              {updateData.isForce ? '⚠️ Pembaruan Wajib' : '✨ Versi Baru Tersedia'}
            </span>
          </div>

          <h3 className="text-base font-black tracking-tight">
            {updateData.title.replace(/\s*🚀\s*$/, '')}
          </h3>

          {/* Version comparison chip (Solid, nol backdrop-blur) */}
          <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-black/10 text-[11px] font-extrabold">
            <span className="opacity-80">v{updateData.currentVersion}</span>
            <span>→</span>
            <span className="font-black">
              v{updateData.latestVersion} ({updateData.isIos ? 'App Store' : 'Play Store'})
            </span>
          </div>
        </div>

        {/* Content Body Compact */}
        <div className="p-4 space-y-3 overflow-y-auto">
          <p className={`text-xs leading-relaxed text-center font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {updateData.isForce
              ? 'Aplikasi versi ini sudah usang. Silakan perbarui aplikasi ke versi terbaru untuk menjaga kelancaran dan keamanan data.'
              : updateData.isIos
              ? 'Versi terbaru aplikasi eBudiMulia telah rilis di Apple App Store. Dapatkan fitur terbaru dan peningkatan performa sekarang!'
              : 'Versi terbaru aplikasi eBudiMulia telah rilis di Google Play Store. Dapatkan fitur terbaru dan peningkatan performa sekarang!'}
          </p>

          {/* Release Notes Box (Solid) */}
          {notesLines.length > 0 && (
            <div className={`border rounded-xl p-3 ${isDark ? 'bg-[#181818] border-slate-700/80' : 'bg-slate-100 border-slate-200'}`}>
              <div className="flex items-center gap-1.5 mb-1.5">
                <span className={`text-[10px] font-black uppercase tracking-wider ${isDark ? 'text-[#7DD3FC]' : 'text-[#0F172A]'}`}>📋 Apa yang baru:</span>
              </div>
              <ul className={`space-y-1 text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                {notesLines.map((line, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="text-[#22C55E] font-black shrink-0">✓</span>
                    <span>{line.replace(/^[0-9]+[.)]\s*/, '')}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Action Buttons */}
          <div className="pt-1 space-y-1.5">
            {/* Primary Button Solid Pekat */}
            <button
              onClick={handleOpenStore}
              style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
              className="w-full py-2.5 px-4 font-black text-xs sm:text-sm rounded-xl shadow-xs hover:brightness-95 active:scale-[0.98] transition flex items-center justify-center gap-2 cursor-pointer"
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
              <span>{updateData.isIos ? 'Perbarui di Apple App Store' : 'Perbarui di Google Play Store'}</span>
            </button>

            {/* Secondary Option */}
            {!updateData.isForce ? (
              <button
                onClick={handleDismiss}
                className={`w-full py-1.5 px-3 text-xs font-bold transition-colors rounded-xl cursor-pointer ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-[#0F172A]'}`}
              >
                Nanti Saja
              </button>
            ) : updateData.isIos ? null : (
              <button
                onClick={handleExitApp}
                className="w-full py-1.5 px-3 text-[11px] font-bold text-slate-400 hover:text-[#E94560] transition-colors cursor-pointer"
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
