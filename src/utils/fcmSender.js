/**
 * fcmSender — pintu tunggal pengiriman FCM Push Notification dari aplikasi.
 *
 * Pengiriman kini dilakukan oleh Supabase Edge Function `fcm-send` (kunci rahasia
 * Firebase tersimpan aman di Secrets server, tidak lagi di dalam aplikasi/browser).
 *
 * Masa transisi (tanpa downtime): selama Edge Function `fcm-send` BELUM ter-deploy
 * (server membalas 404), pengiriman otomatis memakai jalur lama di
 * `fcmSenderLegacy.js` sehingga notifikasi tetap berjalan seperti sebelumnya.
 * Begitu fungsi ter-deploy, seluruh pengiriman otomatis lewat server.
 *
 * Tanda tangan fungsi & bentuk nilai kembalian SAMA dengan versi sebelumnya.
 */

import { supabase, getActiveSessionContext } from '../supabaseClient'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

// Diingat selama halaman terbuka agar tidak mengecek berulang bila fungsi belum ada
let serverFunctionMissing = false

function getAuthSessionToken() {
  try {
    // Route-aware: di halaman /admin, jangan pernah kirim token siswa/ortu/guru lama dari localStorage
    if (typeof window !== 'undefined' && window.location?.pathname?.startsWith('/admin')) {
      return ''
    }
    const ctx = getActiveSessionContext?.()
    if (ctx?.token) return ctx.token

    if (typeof localStorage !== 'undefined') {
      const token = localStorage.getItem('ebm_session_token')
      if (token) return token
      for (const k of ['guru_session', 'siswa_session', 'orangtua_session']) {
        const raw = localStorage.getItem(k)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (parsed && typeof parsed === 'object' && parsed.session_token) {
            return parsed.session_token
          }
        }
      }
    }
  } catch (_) {}
  return ''
}

/**
 * Panggil Edge Function. Mengembalikan { fallback: true } HANYA jika fungsi belum
 * ter-deploy (404). Error lain (mis. 429 dibatasi, 500) tidak memicu jalur lama
 * agar pembatasan di server tidak bisa dilewati.
 */
async function callServer(payload) {
  if (serverFunctionMissing || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { fallback: true }
  }

  // Ambil Supabase Auth JWT jika pengguna login via Supabase Auth (khususnya Admin / Staff di /admin)
  let authBearer = SUPABASE_ANON_KEY
  try {
    const { data } = await supabase.auth.getSession()
    if (data?.session?.access_token) {
      authBearer = data.session.access_token
    }
  } catch (_) {}

  const sessionToken = getAuthSessionToken()
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${authBearer}`,
    apikey: SUPABASE_ANON_KEY,
  }
  if (sessionToken) {
    headers['x-session-token'] = sessionToken
  }

  const res = await fetch(`${SUPABASE_URL}/functions/v1/fcm-send`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ...payload,
      session_token: sessionToken || undefined,
    }),
  })

  if (res.status === 404) {
    serverFunctionMissing = true
    return { fallback: true }
  }

  let out = null
  try {
    out = await res.json()
  } catch {
    out = null
  }
  if (!res.ok || (out && out.success === false)) {
    console.warn('[FCM Sender] Respons server notifikasi:', res.status, out)
  } else {
    console.info('[FCM Sender] Terkirim:', res.status, out)
  }
  return { fallback: false, ok: res.ok, status: res.status, out }
}

function toResult(r) {
  if (r.out && typeof r.out === 'object') return r.out
  return { success: false, error: `Server notifikasi merespons status ${r.status}` }
}

/**
 * Kirim FCM Push Notification ke semua perangkat Siswa / Orang Tua yang terdaftar
 */
export async function sendFCMPushNotification({
  nisn,
  role,
  title,
  body,
  message,
  image,
  targetMenu = 'PRESENSI',
  data = {}
}) {
  if (!nisn) return { success: false, message: 'NISN is required' }
  const notifText = body || message || ''

  try {
    const r = await callServer({
      kind: 'user',
      nisn: String(nisn),
      role,
      title,
      body: notifText,
      image,
      targetMenu,
      data,
    })

    if (r.fallback) {
      return { success: false, error: 'Server notifikasi (fcm-send) belum aktif' }
    }
    return toResult(r)
  } catch (err) {
    console.warn('[FCM Sender] Error:', err)
    return { success: false, error: err.message }
  }
}

/**
 * Kirim FCM Push Notification khusus ke Wali Kelas dari suatu kelas tertentu
 */
export async function sendFCMPushToWaliKelas({
  kelas,
  tahunAjaranId,
  title,
  body,
  message,
  data = {}
}) {
  if (!kelas) return { success: false, message: 'Kelas is required' }
  const notifText = body || message || ''

  try {
    const r = await callServer({
      kind: 'wali',
      kelas,
      tahunAjaranId,
      title,
      body: notifText,
      data,
    })

    if (r.fallback) {
      return { success: false, error: 'Server notifikasi (fcm-send) belum aktif' }
    }
    return toResult(r)
  } catch (err) {
    console.warn('[FCM Wali] Error:', err)
    return { success: false, error: err.message }
  }
}

