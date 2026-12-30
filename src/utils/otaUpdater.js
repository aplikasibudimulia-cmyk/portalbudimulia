/**
 * otaUpdater.js
 * Self-hosted OTA Live Update untuk Android & iOS menggunakan @capgo/capacitor-updater.
 *
 * File manifest & zip di-hosting langsung di server sekolah sendiri:
 *   https://edu.smpbudimuliajakarta.sch.id/ota/manifest.json
 *   https://edu.smpbudimuliajakarta.sch.id/ota/ebudimulia-ota-<version>.zip
 *
 * Format manifest.json:
 * {
 *   "version": "2.0.7-ota.20261230.2315",
 *   "url": "https://edu.smpbudimuliajakarta.sch.id/ota/ebudimulia-ota-2.0.7-ota.20261230.2315.zip",
 *   "checksum": "<64-char lowercase sha256 hex>",
 *   "minNativeVersion": "2.0.5",
 *   "mandatory": false,
 *   "releasedAt": "2026-12-30T16:15:00Z"
 * }
 */
import { Capacitor } from '@capacitor/core'
import { App as CapApp } from '@capacitor/app'
import { CapacitorUpdater } from '@capgo/capacitor-updater'

const OTA_MANIFEST_URL = 'https://edu.smpbudimuliajakarta.sch.id/ota/manifest.json'
const LAST_CHECK_KEY = 'ebm_ota_last_check_ts'
const CHECK_COOLDOWN_MS = 60 * 1000 // Cek maksimal 1x per menit saat app resume

let appReadyNotified = false
let otaCheckInFlight = false

/**
 * Bandingkan 2 string versi (mendukung semver + akhiran seperti '2.0.4-ota.1').
 * Returns -1 jika a < b, 0 jika sama, 1 jika a > b.
 */
function compareOtaVersions(a, b) {
  if (!a || !b) return 0
  const tokenize = (v) =>
    String(v)
      .trim()
      .replace(/^v/i, '')
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map((n) => parseInt(n, 10) || 0)

  const pa = tokenize(a)
  const pb = tokenize(b)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na < nb) return -1
    if (na > nb) return 1
  }
  return 0
}

/**
 * WAJIB dipanggil sedini mungkin saat aplikasi native berhasil dimuat.
 * Memberi tahu plugin bahwa bundle saat ini sehat (mencegah auto-rollback).
 */
export async function notifyOtaAppReady() {
  if (appReadyNotified || !Capacitor.isNativePlatform()) return
  appReadyNotified = true
  try {
    await CapacitorUpdater.notifyAppReady()
  } catch (err) {
    console.warn('[OTA] notifyAppReady warning:', err?.message || err)
  }
}

/**
 * Cek manifest OTA di Hostinger, unduh bundle zip baru di belakang layar,
 * lalu jadwalkan aktif di buka berikutnya (atau langsung aktif jika mandatory).
 *
 * @param {Object} options
 * @param {boolean} [options.force=false] - Abaikan cooldown 1 menit
 * @param {Function} [options.onReadyToRestart] - Callback ({ version, applyNow }) saat bundle opsional siap dipasang
 */
export async function checkAndApplyOtaUpdate({ force = false, onReadyToRestart } = {}) {
  if (!Capacitor.isNativePlatform()) return
  if (otaCheckInFlight) return

  // Cooldown agar tidak spam request saat user bolak-balik ganti aplikasi
  try {
    const lastCheck = parseInt(sessionStorage.getItem(LAST_CHECK_KEY) || '0', 10)
    if (!force && Date.now() - lastCheck < CHECK_COOLDOWN_MS) return
    sessionStorage.setItem(LAST_CHECK_KEY, String(Date.now()))
  } catch {
    // ignore sessionStorage error
  }

  otaCheckInFlight = true
  try {
    // 1. Ambil manifest terbaru dari Hostinger (bypass cache)
    const res = await fetch(`${OTA_MANIFEST_URL}?t=${Date.now()}`, {
      cache: 'no-store'
    })
    if (!res.ok) return // Belum ada file /ota/manifest.json di server -> abaikan diam-diam

    const manifest = await res.json().catch(() => null)
    if (!manifest?.version || !manifest?.url) return

    // Validasi checksum SHA-256 (WAJIB untuk @capgo/capacitor-updater v8+ di Android & iOS)
    const cleanChecksum = String(manifest.checksum || '').trim().toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(cleanChecksum)) {
      console.warn('[OTA] Ditolak: manifest.json belum memiliki checksum SHA-256 yang valid.')
      return
    }

    // Validasi keamanan ketat: wajib HTTPS + hostname resmi sekolah + path /ota/
    let parsedBundleUrl = null
    try {
      parsedBundleUrl = new URL(String(manifest.url))
    } catch {
      parsedBundleUrl = null
    }
    if (
      !parsedBundleUrl ||
      parsedBundleUrl.protocol !== 'https:' ||
      parsedBundleUrl.hostname !== 'edu.smpbudimuliajakarta.sch.id' ||
      !parsedBundleUrl.pathname.startsWith('/ota/')
    ) {
      console.warn('[OTA] Ditolak: URL bundle tidak berasal dari direktori /ota/ resmi sekolah.')
      return
    }

    // 2. Cek versi native aplikasi terpasang vs minNativeVersion
    const appInfo = await CapApp.getInfo().catch(() => ({ version: '0.0.0' }))
    const nativeVersion = appInfo?.version || '0.0.0'
    if (manifest.minNativeVersion && compareOtaVersions(nativeVersion, manifest.minNativeVersion) < 0) {
      // APK/IPA native terlalu lama untuk bundle OTA ini -> biar Play Store / App Store yang tangani
      return
    }

    // 3. Cek versi bundle yang sedang aktif sekarang
    const current = await CapacitorUpdater.current().catch(() => null)
    const currentBundleVer =
      current?.bundle?.version && current.bundle.version !== 'builtin'
        ? current.bundle.version
        : nativeVersion

    if (currentBundleVer === manifest.version || compareOtaVersions(currentBundleVer, manifest.version) >= 0) {
      return // Sudah versi terbaru
    }

    // 4. Cek apakah versi ini sudah pernah diunduh sebelumnya di HP
    const { bundles = [] } = await CapacitorUpdater.list().catch(() => ({ bundles: [] }))
    let targetBundle = bundles.find(
      (b) => b.version === manifest.version && b.status === 'success'
    )

    if (!targetBundle) {
      // 5. Unduh zip OTA di belakang layar dengan verifikasi integritas SHA-256
      targetBundle = await CapacitorUpdater.download({
        url: manifest.url,
        version: manifest.version,
        checksum: cleanChecksum
      })
    }

    if (!targetBundle?.id) return

    // 6. Jadwalkan aktif saat aplikasi dibuka kembali (aman & mulus)
    await CapacitorUpdater.next({ id: targetBundle.id })

    if (manifest.mandatory) {
      // Jika ditandai wajib (misal perbaikan bug kritis), langsung terapkan sekarang
      await CapacitorUpdater.set({ id: targetBundle.id })
      return
    }

    // 7. Beri tahu UI agar user bisa klik "Muat Ulang" kapan saja jika ingin langsung pakai
    if (typeof onReadyToRestart === 'function') {
      onReadyToRestart({
        version: manifest.version,
        applyNow: async () => {
          await CapacitorUpdater.set({ id: targetBundle.id })
        }
      })
    }
  } catch (err) {
    // Gagal jaringan / offline tidak boleh mengganggu pengguna
    console.info('[OTA] Cek/unduh OTA dilewati:', err?.message || err)
  } finally {
    otaCheckInFlight = false
  }
}
