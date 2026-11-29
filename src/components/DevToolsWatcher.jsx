import { useEffect } from 'react'
import { Capacitor } from '@capacitor/core'
import { recordAdminAccessAttempt } from '../utils/geoTracker'
import { logActivity } from '../utils/logger'

const COOLDOWN_MS = 5 * 60 * 1000 // Maksimal 1 laporan per 5 menit per sesi agar tidak spam DB
const COOLDOWN_KEY = 'ebm_devtools_last_log_ts'

function isExcludedEnvironment() {
  if (typeof window === 'undefined') return true
  if (Capacitor.isNativePlatform()) return true

  const path = window.location.pathname || ''
  if (path.startsWith('/admin') || path.startsWith('/login-admin')) return true

  // Jangan pernah memicu alarm pada perangkat yang sedang / memiliki sesi Admin
  try {
    if (localStorage.getItem('admin_session')) return true
  } catch {}

  // Di localhost, lewati deteksi agar developer bisa debugging dengan bebas
  // (kecuali jika URL diberi parameter ?test_devtools=1 untuk pengujian)
  const host = window.location.hostname || ''
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host.startsWith('192.168.')
  if (isLocal && !window.location.search.includes('test_devtools=1')) {
    return true
  }

  return false
}

function getCurrentUserLabel() {
  try {
    const siswaRaw = localStorage.getItem('siswa_session')
    if (siswaRaw) {
      const s = JSON.parse(siswaRaw)
      const nama = s.nama || s.nama_siswa || 'Siswa'
      const nisn = s.nisn ? `NISN ${s.nisn}` : ''
      const kelas = s.kelas ? `Kelas ${s.kelas}` : ''
      const meta = [nisn, kelas].filter(Boolean).join(', ')
      return `Siswa: ${nama}${meta ? ` (${meta})` : ''}`
    }

    const ortuRaw = localStorage.getItem('orangtua_session')
    if (ortuRaw) {
      const o = JSON.parse(ortuRaw)
      return `Orang Tua: ${o.nama_siswa || o.nama || o.nisn || 'Wali'}`
    }

    const guruRaw = localStorage.getItem('guru_session')
    if (guruRaw) {
      const g = JSON.parse(guruRaw)
      return `Guru/Staf: ${g.nama_guru || g.nama || g.username || 'Staf'}`
    }
  } catch {}

  return 'Tamu / Belum Login'
}

function isInCooldown() {
  try {
    const lastTs = Number(sessionStorage.getItem(COOLDOWN_KEY) || '0')
    return Date.now() - lastTs < COOLDOWN_MS
  } catch {
    return false
  }
}

function markCooldown() {
  try {
    sessionStorage.setItem(COOLDOWN_KEY, String(Date.now()))
  } catch {}
}

function triggerDevToolsAlert(methodLabel) {
  if (isExcludedEnvironment()) return
  if (isInCooldown()) return

  markCooldown()

  const userLabel = getCurrentUserLabel()
  const currentPath = `${window.location.pathname || '/'}${window.location.search || ''}`
  const summaryTitle = `🔍 DEVTOOLS TERDETEKSI (${methodLabel}) — ${userLabel}`

  // 1. Rekam ke Laporan Forensik Perangkat & Lokasi (Foto Kamera, GPS, IP, Perangkat, Jejak Akun)
  recordAdminAccessAttempt(summaryTitle, { force: true }).catch(() => {})

  // 2. Rekam juga ke Log Aktivitas Admin
  logActivity({
    userId: userLabel,
    userRole: 'SUSPECT_DEVTOOLS',
    action: `🔍 Membuka DevTools / Inspect Element (${methodLabel})`,
    details: `${userLabel} terdeteksi membuka Developer Tools (${methodLabel}) saat mengakses halaman "${currentPath}".`
  }).catch(() => {})
}

/**
 * Pengawas Global DevTools (Inspect Element / Console / F12)
 * Mendeteksi pengguna non-admin yang membuka Chrome/Edge/Firefox DevTools
 * baik lewat shortcut keyboard, panel docked, maupun jendela terpisah (undocked),
 * lalu mencatatnya otomatis ke Laporan Forensik & Log Aktivitas Admin.
 */
export default function DevToolsWatcher() {
  useEffect(() => {
    if (isExcludedEnvironment()) return

    const ua = navigator.userAgent || ''
    const isMobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(ua)

    // 1. Deteksi instan via shortcut keyboard DevTools (F12, Ctrl+Shift+I/J/C, Cmd+Opt+I/J/C, Ctrl+U)
    const onKeyDown = (e) => {
      if (isExcludedEnvironment()) return
      const key = (e.key || '').toUpperCase()
      const isCtrlOrCmd = e.ctrlKey || e.metaKey

      if (key === 'F12') {
        triggerDevToolsAlert('Tombol F12')
      } else if (isCtrlOrCmd && e.shiftKey && (key === 'I' || key === 'J' || key === 'C')) {
        triggerDevToolsAlert(`Shortcut Inspect (${key})`)
      } else if (e.metaKey && e.altKey && (key === 'I' || key === 'J' || key === 'C')) {
        triggerDevToolsAlert(`Shortcut Mac Inspect (${key})`)
      } else if (isCtrlOrCmd && key === 'U') {
        triggerDevToolsAlert('View Page Source')
      }
    }

    // 2. Deteksi panel DevTools yang ter-dock (kanan / kiri / bawah) khusus browser Desktop
    const checkDockedDevTools = () => {
      if (isMobileUA || isExcludedEnvironment() || isInCooldown()) return
      // Lewati jika pengguna sedang zoom browser tidak standar (misal 125% / 150%) agar tidak false positive
      const dpr = window.devicePixelRatio || 1
      const isStandardZoom = Math.abs(dpr - Math.round(dpr)) < 0.05
      if (!isStandardZoom) return

      const widthDiff = window.outerWidth - window.innerWidth
      const heightDiff = window.outerHeight - window.innerHeight

      if (widthDiff > 180 || heightDiff > 220) {
        triggerDevToolsAlert('Panel DevTools Terbuka')
      }
    }

    // 3. Deteksi DevTools yang dibuka di jendela terpisah (undocked) via console evaluation probe
    const checkUndockedDevTools = () => {
      if (isMobileUA || isExcludedEnvironment() || isInCooldown()) return
      if (document.visibilityState !== 'visible') return

      let detected = false
      const probe = /./
      probe.toString = () => {
        detected = true
        return ''
      }
      // Hanya dievaluasi oleh browser jika tab Console DevTools sedang aktif/terbuka
      console.debug('%c', probe)
      if (detected) {
        triggerDevToolsAlert('Console DevTools Aktif')
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', checkDockedDevTools)

    // Jalankan pengecekan berkala ringan (setiap 3 detik)
    const intervalId = setInterval(() => {
      checkDockedDevTools()
      checkUndockedDevTools()
    }, 3000)

    // Pengecekan awal setelah halaman stabil (2 detik) jika DevTools sudah dibuka sebelum buka web
    const initialTimer = setTimeout(() => {
      checkDockedDevTools()
      checkUndockedDevTools()
    }, 2000)

    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', checkDockedDevTools)
      clearInterval(intervalId)
      clearTimeout(initialTimer)
    }
  }, [])

  return null
}
