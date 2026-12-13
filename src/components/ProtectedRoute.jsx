import React, { useState, useEffect } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { supabase, persistServerSessionToken } from '../supabaseClient'
import { recordAdminAccessAttempt } from '../utils/geoTracker'
import { logActivity } from '../utils/logger'

const ADMIN_EMAIL = import.meta.env.VITE_ADMIN_EMAIL

/**
 * Loading Spinner untuk Guard
 */
function GuardLoading({ text = 'Memverifikasi keamanan sesi...' }) {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f8fafc', gap: 12 }}>
      <div style={{ width: '36px', height: '36px', border: '3px solid #e2e8f0', borderTopColor: '#4f46e5', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
      <span style={{ fontSize: '13px', color: '#64748b', fontWeight: 600 }}>{text}</span>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  )
}

/**
 * 🛡️ AdminRoute: Mengunci halaman /admin
 * Hanya pengguna yang terotentikasi di Supabase Auth DAN terbukti Administrator yang diizinkan lewat.
 */
export function AdminRoute({ children }) {
  const [status, setStatus] = useState('checking') // 'checking' | 'allowed' | 'denied'
  const navigate = useNavigate()

  useEffect(() => {
    let isMounted = true

    const verifyAdmin = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()

        if (!session || !session.user) {
          if (isMounted) setStatus('denied')
          return
        }

        // Verifikasi LIVE ke server Supabase Auth (otomatis tendang keluar jika sesi sudah di-revoke / dihapus dari auth.sessions)
        const { data: { user: liveUser }, error: liveUserErr } = await supabase.auth.getUser()
        if (liveUserErr || !liveUser) {
          await supabase.auth.signOut().catch(() => {})
          if (isMounted) setStatus('denied')
          return
        }

        const userEmail = liveUser.email?.toLowerCase() || ''

        // 1. Cek apakah cocok dengan VITE_ADMIN_EMAIL (jika dikonfigurasi)
        if (ADMIN_EMAIL && userEmail === ADMIN_EMAIL.toLowerCase()) {
          if (isMounted) setStatus('allowed')
          return
        }

        // 2. Verifikasi ke server database via RPC fn_check_is_admin
        const { data: isAdmin, error } = await supabase.rpc('fn_check_is_admin', { p_email: userEmail })

        if (!error && isAdmin === true) {
          if (isMounted) setStatus('allowed')
          return
        }

        // Jika tidak lolos verifikasi, catat percobaan akses ilegal ke /admin, sign out, dan tolak akses
        recordAdminAccessAttempt(`🚨 AKSES ILEGAL URL /admin: ${userEmail || 'Tanpa Otorisasi'}`).catch(() => {})
        await supabase.auth.signOut().catch(() => {})
        if (isMounted) setStatus('denied')
      } catch (err) {
        console.warn('[AdminGuard] Error verifying admin:', err)
        if (isMounted) setStatus('denied')
      }
    }

    verifyAdmin()

    return () => { isMounted = false }
  }, [navigate])

  if (status === 'checking') {
    return <GuardLoading text="Memvalidasi kredensial administrator..." />
  }

  if (status === 'denied') {
    return <Navigate to="/login-admin" replace />
  }

  return children
}

/**
 * 🛡️ GuruRoute: Mengunci halaman /dashboard-guru
 * Memastikan sesi guru_session bukan hasil rekayasa di LocalStorage.
 */
export function GuruRoute({ children }) {
  const [status, setStatus] = useState(() => {
    try {
      const raw = localStorage.getItem('guru_session')
      if (!raw) return 'denied'
      const parsed = JSON.parse(raw)
      return (parsed && parsed.id && parsed.akun_id) ? 'allowed' : 'denied'
    } catch {
      return 'denied'
    }
  })
  const navigate = useNavigate()

  useEffect(() => {
    let isMounted = true

    const verifyGuru = async () => {
      const raw = localStorage.getItem('guru_session')
      if (!raw) {
        if (isMounted) setStatus('denied')
        return
      }

      let parsed = null
      try {
        parsed = JSON.parse(raw)
      } catch (e) {
        localStorage.removeItem('guru_session')
        if (isMounted) setStatus('denied')
        return
      }

      if (!parsed.id || !parsed.akun_id) {
        localStorage.removeItem('guru_session')
        if (isMounted) setStatus('denied')
        return
      }

      try {
        // Validasi di background ke server database: Apakah ID & akun_id ini sah sebagai pegawai aktif?
        const { data: res, error } = await supabase.rpc('fn_verify_session', {
          p_akun_id: parsed.akun_id,
          p_role: 'staff',
          p_foreign_id: String(parsed.id)
        })

        // Hanya cabut sesi jika server secara eksplisit menyatakan sesi tidak valid (res.ok === false)
        if (!error && res && res.ok === false) {
          console.warn('[GuruGuard] Sesi guru terdeteksi tidak valid:', res?.msg)
          recordAdminAccessAttempt(
            `🚨 MANIPULASI SESI GURU (LocalStorage): ${parsed.nama_guru || parsed.id}`,
            { force: true }
          ).catch(() => {})
          logActivity({
            userRole: 'SUSPECT_HACKER',
            action: '🚨 Manipulasi Sesi Guru Diblokir',
            details: `Terdeteksi rekayasa guru_session di LocalStorage untuk ID ${parsed.id} (${parsed.nama_guru || '-'}). Sesi dicabut paksa.`
          }).catch(() => {})
          localStorage.removeItem('guru_session')
          localStorage.removeItem('ebm_session_token')
          if (isMounted) setStatus('denied')
          return
        }

        if (res?.session_token) {
          persistServerSessionToken(res.session_token, 'guru_session')
        }

        if (isMounted) setStatus('allowed')
      } catch (e) {
        // Fallback jika jaringan lambat: tetap izinkan jika format sesi valid
        if (isMounted) setStatus('allowed')
      }
    }

    verifyGuru()

    return () => { isMounted = false }
  }, [navigate])

  if (status === 'checking') {
    return <GuardLoading text="Memverifikasi hak akses pegawai..." />
  }

  if (status === 'denied') {
    return <Navigate to="/login?r=guru" replace />
  }

  return children
}

/**
 * 🛡️ StudentRoute: Mengunci halaman /dashboard
 * Memastikan sesi siswa_session bukan hasil modifikasi NISN orang lain.
 * Instan (0ms) saat dibuka jika sesi lokal valid, lalu diverifikasi di background.
 */
export function StudentRoute({ children }) {
  const [status, setStatus] = useState(() => {
    try {
      const raw = localStorage.getItem('siswa_session')
      if (!raw) return 'denied'
      const parsed = JSON.parse(raw)
      return (parsed && (parsed.nisn || parsed.id) && parsed.akun_id) ? 'allowed' : 'denied'
    } catch {
      return 'denied'
    }
  })
  const navigate = useNavigate()

  useEffect(() => {
    let isMounted = true

    const verifyStudent = async () => {
      const raw = localStorage.getItem('siswa_session')
      if (!raw) {
        if (isMounted) setStatus('denied')
        return
      }

      let parsed = null
      try {
        parsed = JSON.parse(raw)
      } catch (e) {
        localStorage.removeItem('siswa_session')
        if (isMounted) setStatus('denied')
        return
      }

      const nisn = parsed.nisn || parsed.id
      if (!nisn || !parsed.akun_id) {
        localStorage.removeItem('siswa_session')
        if (isMounted) setStatus('denied')
        return
      }

      try {
        const { data: res, error } = await supabase.rpc('fn_verify_session', {
          p_akun_id: parsed.akun_id,
          p_role: 'murid',
          p_foreign_id: String(nisn)
        })

        if (!error && res && res.ok === false) {
          console.warn('[StudentGuard] Manipulasi sesi siswa terdeteksi:', res?.msg)
          recordAdminAccessAttempt(
            `🚨 MANIPULASI SESI SISWA (LocalStorage): NISN ${nisn}`,
            { force: true }
          ).catch(() => {})
          logActivity({
            userRole: 'SUSPECT_HACKER',
            action: '🚨 Manipulasi Sesi Siswa Diblokir',
            details: `Terdeteksi percobaan memalsukan siswa_session di LocalStorage untuk NISN ${nisn} (${parsed.nama_lengkap || '-'}). Sesi dicabut paksa.`
          }).catch(() => {})
          localStorage.removeItem('siswa_session')
          localStorage.removeItem('ebm_session_token')
          if (isMounted) setStatus('denied')
          return
        }

        if (res?.session_token) {
          persistServerSessionToken(res.session_token, 'siswa_session')
        }

        if (isMounted) setStatus('allowed')
      } catch (e) {
        if (isMounted) setStatus('allowed')
      }
    }

    verifyStudent()

    return () => { isMounted = false }
  }, [navigate])

  if (status === 'checking') {
    return <GuardLoading text="Memuat sesi siswa..." />
  }

  if (status === 'denied') {
    return <Navigate to="/login" replace />
  }

  return children
}

/**
 * 🛡️ ParentRoute: Mengunci halaman /dashboard-orang-tua
 */
export function ParentRoute({ children }) {
  const [status, setStatus] = useState(() => {
    try {
      const raw = localStorage.getItem('orangtua_session')
      if (!raw) return 'denied'
      const parsed = JSON.parse(raw)
      return (parsed && (parsed.nisn || parsed.id) && parsed.akun_id) ? 'allowed' : 'denied'
    } catch {
      return 'denied'
    }
  })
  const navigate = useNavigate()

  useEffect(() => {
    let isMounted = true

    const verifyParent = async () => {
      const raw = localStorage.getItem('orangtua_session')
      if (!raw) {
        if (isMounted) setStatus('denied')
        return
      }

      let parsed = null
      try {
        parsed = JSON.parse(raw)
      } catch (e) {
        localStorage.removeItem('orangtua_session')
        if (isMounted) setStatus('denied')
        return
      }

      const nisn = parsed.nisn || parsed.id
      if (!nisn || !parsed.akun_id) {
        localStorage.removeItem('orangtua_session')
        if (isMounted) setStatus('denied')
        return
      }

      try {
        const { data: res, error } = await supabase.rpc('fn_verify_session', {
          p_akun_id: parsed.akun_id,
          p_role: 'orang_tua',
          p_foreign_id: String(nisn)
        })

        if (!error && res && res.ok === false) {
          console.warn('[ParentGuard] Manipulasi sesi orang tua terdeteksi:', res?.msg)
          recordAdminAccessAttempt(
            `🚨 MANIPULASI SESI ORANG TUA (LocalStorage): NISN ${nisn}`,
            { force: true }
          ).catch(() => {})
          logActivity({
            userRole: 'SUSPECT_HACKER',
            action: '🚨 Manipulasi Sesi Orang Tua Diblokir',
            details: `Terdeteksi percobaan memalsukan orangtua_session di LocalStorage untuk NISN ${nisn} (${parsed.nama_lengkap || '-'}). Sesi dicabut paksa.`
          }).catch(() => {})
          localStorage.removeItem('orangtua_session')
          localStorage.removeItem('ebm_session_token')
          if (isMounted) setStatus('denied')
          return
        }

        if (res?.session_token) {
          persistServerSessionToken(res.session_token, 'orangtua_session')
        }

        if (isMounted) setStatus('allowed')
      } catch (e) {
        if (isMounted) setStatus('allowed')
      }
    }

    verifyParent()

    return () => { isMounted = false }
  }, [navigate])

  if (status === 'checking') {
    return <GuardLoading text="Memuat sesi orang tua..." />
  }

  if (status === 'denied') {
    return <Navigate to="/login?r=orang_tua" replace />
  }

  return children
}
