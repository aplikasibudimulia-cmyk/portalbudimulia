// Utility untuk fitur "Motivasi Hari Ini"
// - Pemformatan ejaan otomatis (auto-kapital awal kalimat, 1 spasi setelah titik/tanda baca)
// - Rotasi harian adil melalui RPC fn_get_daily_motivasi dengan fallback konsisten per tanggal WIB

import { supabase } from '../supabaseClient'
import { getServerNow, getTodayWIB } from './dateUtils'

export const MOTIVASI_MIN_LENGTH = 10
export const MOTIVASI_MAX_LENGTH = 180

/**
 * Tanggal siklus harian Motivasi Hari Ini (reset tepat pukul 05.00 WIB).
 * Pukul 00.00–04.59 WIB masih mengembalikan tanggal kemarin; mulai 05.00 WIB berganti hari baru.
 */
export function getMotivasiCycleDateWIB(date) {
  const base = date ? (date instanceof Date ? date : new Date(date)) : getServerNow()
  const shifted = new Date(base.getTime() - 5 * 60 * 60 * 1000)
  return getTodayWIB(shifted)
}

export const FALLBACK_MOTIVASI_LIST = [
  'Pendidikan adalah senjata paling ampuh yang dapat kamu gunakan untuk mengubah dunia.',
  'Jangan pernah berhenti belajar, karena hidup tak pernah berhenti mengajarkan.',
  'Bukan seberapa pintar kamu, tapi seberapa rajin dan konsisten kamu berusaha.',
  'Sukses berawal dari disiplin kecil yang kamu jaga setiap harinya.',
  'Masa depan adalah milik mereka yang menyiapkannya dengan sungguh-sungguh hari ini.',
  'Tidak ada jalan pintas menuju tempat yang layak dituju.',
  'Kesalahan adalah bukti nyata bahwa kamu sedang berani mencoba.',
  'Lakukan yang terbaik hari ini, biarkan Tuhan yang mengurus sisanya.',
  'Buku adalah jendela dunia, bukalah sedikit demi sedikit setiap hari.',
  'Orang hebat tidak takut gagal, mereka tahu kegagalan adalah bagian dari proses bertumbuh.',
]

/**
 * Merapikan kalimat motivasi ketikan siswa secara otomatis:
 * 1. Menghapus spasi berlebih, baris baru, dan tanda kutip luar ("..." / “...”).
 * 2. Menghapus spasi yang tidak perlu sebelum tanda baca (. , ! ? ; :).
 * 3. Mengubah titik ganda (..) menjadi titik tunggal (.) sambil menjaga elipsis (...).
 * 4. Memastikan tepat 1 spasi setelah . , ! ? ; : jika diikuti huruf/angka (tidak memecah desimal seperti 10.5).
 * 5. Jika seluruh teks diketik HURUF KAPITAL SEMUA (>= 10 huruf), dinormalisasi ke sentence case.
 * 6. Auto-kapital pada huruf pertama kalimat dan huruf pertama setelah . ! ?
 */
export function formatMotivasiText(raw = '') {
  if (typeof raw !== 'string') return ''

  let text = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()

  // Hapus tanda kutip luar jika siswa mengetiknya sendiri
  text = text.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim()

  if (!text) return ''

  // Jika seluruh huruf (>=10 huruf) diketik kapital semua, ubah ke huruf kecil dulu agar rapi
  const letters = text.match(/[A-Za-zÀ-ÿ]/g) || []
  const upperLetters = text.match(/[A-ZÀ-Ý]/g) || []
  if (letters.length >= 10 && upperLetters.length === letters.length) {
    text = text.toLowerCase()
  }

  // Hapus spasi sebelum tanda baca
  text = text.replace(/\s+([.,!?;:])/g, '$1')

  // Lindungi elipsis (...) sementara agar tidak terpotong oleh aturan titik ganda
  const ELLIPSIS_TOKEN = '__EBM_ELLIPSIS__'
  text = text.replace(/\.{3,}/g, ELLIPSIS_TOKEN)

  // Ubah titik ganda tak sengaja (..) jadi satu titik (.)
  text = text.replace(/\.{2}/g, '.')

  // Pastikan tepat 1 spasi setelah titik jika diikuti huruf (jangan ganggu angka desimal seperti 10.5)
  text = text.replace(/\.([A-Za-zÀ-ÿ])/g, '. $1')

  // Pastikan tepat 1 spasi setelah koma/titik-koma/titik-dua jika diikuti huruf
  text = text.replace(/([,;:])([A-Za-zÀ-ÿ])/g, '$1 $2')

  // Pastikan tepat 1 spasi setelah ! atau ? jika diikuti huruf atau angka
  text = text.replace(/([!?])([A-Za-zÀ-ÿ0-9])/g, '$1 $2')

  // Kembalikan elipsis dan pastikan spasi sesudahnya jika diikuti huruf
  text = text.replace(new RegExp(ELLIPSIS_TOKEN, 'g'), '...')
  text = text.replace(/\.\.\.([A-Za-zÀ-ÿ])/g, '... $1')

  // Rapikan spasi ganda yang mungkin muncul
  text = text.replace(/\s{2,}/g, ' ').trim()

  // Auto-kapital huruf pertama kalimat
  text = text.replace(/^([^A-Za-zÀ-ÿ]*)([a-zà-ÿ])/, (_, prefix, ch) => prefix + ch.toUpperCase())

  // Auto-kapital huruf pertama setelah ., !, atau ? (termasuk setelah elipsis)
  text = text.replace(/([.!?]+\s+)([a-zà-ÿ])/g, (_, punct, ch) => punct + ch.toUpperCase())

  return text
}

/**
 * Format kredit penulis yang tampil di akhir kutipan:
 * mis. "Eileen Trixieda (8C)" atau "SMP Budi Mulia"
 */
export function formatMotivasiAuthor(namaPenulis, kelas) {
  const cleanName = String(namaPenulis || '').trim()
  const cleanKelas = String(kelas || '').trim()
  if (!cleanName) return 'SMP Budi Mulia'
  if (cleanKelas) return `${cleanName} (${cleanKelas})`
  return cleanName
}

/**
 * Pilih motivasi bawaan secara konsisten berdasarkan tanggal siklus 05.00 WIB (tidak ganti tiap refresh)
 */
export function getDeterministicFallbackMotivasi(cycleDate = getMotivasiCycleDateWIB()) {
  let hash = 0
  const seed = String(cycleDate || '2026-01-01')
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash) + seed.charCodeAt(i)
    hash |= 0
  }
  const idx = Math.abs(hash) % FALLBACK_MOTIVASI_LIST.length
  return {
    id: null,
    isFallback: true,
    nisn: null,
    nama_penulis: 'SMP Budi Mulia',
    kelas: null,
    isi_motivasi: FALLBACK_MOTIVASI_LIST[idx],
    likes_count: 0,
  }
}

/**
 * Ambil Motivasi Hari Ini dari Supabase (rotasi harian adil pukul 05.00 WIB via RPC fn_get_daily_motivasi).
 * Aman jika tabel/RPC belum dijalankan di database (otomatis fallback ke daftar bawaan).
 */
export async function fetchDailyMotivasi(cycleDate = getMotivasiCycleDateWIB()) {
  try {
    // Panggil tanpa override tanggal agar server selalu menghitung siklus reset pukul 05.00 WIB secara konsisten
    const { data, error } = await supabase.rpc('fn_get_daily_motivasi')
    if (!error) {
      const row = Array.isArray(data) ? data[0] : data
      if (row && row.isi_motivasi) {
        return { ...row, isFallback: false }
      }
      return getDeterministicFallbackMotivasi(cycleDate)
    }

    // Fallback query jika RPC belum tersedia namun tabel sudah ada
    const { data: approvedRows, error: qErr } = await supabase
      .from('motivasi_harian')
      .select('id, nisn, nama_penulis, kelas, isi_motivasi, likes_count, pinned_date, last_shown_date, shown_count, reviewed_at, created_at')
      .eq('status', 'approved')
      .order('created_at', { ascending: true })

    if (!qErr && approvedRows && approvedRows.length > 0) {
      const pinned = approvedRows.find(r => r.pinned_date === cycleDate)
      if (pinned) return { ...pinned, isFallback: false }
      const shownToday = approvedRows.find(r => r.last_shown_date === cycleDate)
      if (shownToday) return { ...shownToday, isFallback: false }

      // Hanya pilih motivasi yang sudah disetujui sebelum pukul 05.00 WIB pada tanggal siklus ini
      const cycleStartMs = new Date(`${cycleDate}T05:00:00+07:00`).getTime()
      const eligible = approvedRows.filter(r => {
        const ts = new Date(r.reviewed_at || r.created_at || 0).getTime()
        return Number.isFinite(ts) && ts < cycleStartMs
      })
      if (eligible.length === 0) return getDeterministicFallbackMotivasi(cycleDate)

      let hash = 0
      for (let i = 0; i < cycleDate.length; i++) {
        hash = ((hash << 5) - hash) + cycleDate.charCodeAt(i)
        hash |= 0
      }
      const pick = eligible[Math.abs(hash) % eligible.length]
      return { ...pick, isFallback: false }
    }
  } catch (err) {
    console.warn('[Motivasi] Menggunakan daftar bawaan:', err?.message || err)
  }

  return getDeterministicFallbackMotivasi(cycleDate)
}
