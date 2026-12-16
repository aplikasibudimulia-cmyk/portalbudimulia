/**
 * Utility Pengurutan dan Pemilihan Kelas Siswa SMP Budi Mulia
 */
import { supabase as defaultSupabase } from '../supabaseClient'

/**
 * Mengurutkan daftar kelas sekolah dengan urutan alami (natural order):
 * 1. Kelas 7 (7A, 7B, 7C, 7D, ...)
 * 2. Kelas 8 (8A, 8B, 8C, 8D, ...)
 * 3. Kelas 9 (9A, 9B, 9C, 9D, ...)
 * 4. Kelas non-reguler / uji coba / test (10X, Test, Dummy, dll.) diletakkan di paling belakang
 */
export function sortKelasList(classes) {
  if (!Array.isArray(classes)) return []
  return [...classes].sort((a, b) => {
    const cleanA = String(a || '').trim()
    const cleanB = String(b || '').trim()

    // Test / dummy / kelas 10+: dimulai dengan '10', 'test', 'uji', 'dummy', 'trial', 'x'
    const isTestA = /^(10|test|uji|dummy|trial|x\b)/i.test(cleanA)
    const isTestB = /^(10|test|uji|dummy|trial|x\b)/i.test(cleanB)

    if (isTestA && !isTestB) return 1
    if (!isTestA && isTestB) return -1

    return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' })
  })
}

/**
 * Mencari kelas default yang paling tepat untuk ditampilkan saat pertama kali dibuka:
 * 1. Jika guru adalah wali kelas dari kelas tertentu, prioritaskan kelas walinya.
 * 2. Jika ada kelas '7A', gunakan '7A'.
 * 3. Jika tidak ada 7A, ambil kelas 7 manapun yang tersedia (7B, 7C, dsb.).
 * 4. Ambil kelas reguler pertama (yang bukan test/10X).
 * 5. Fallback ke kelas pertama apapun.
 */
export function getDefaultKelas(classes = [], session = null) {
  if (!Array.isArray(classes) || classes.length === 0) return '7A'

  if (session?.kelas && session.kelas.length > 0) {
    const waliK = session.kelas.find(k => k.kelas)?.kelas
    if (waliK && classes.includes(waliK)) return waliK
  }

  const class7A = classes.find(c => /^7A$/i.test(c))
  if (class7A) return class7A

  const anyClass7 = classes.find(c => /^7/i.test(c))
  if (anyClass7) return anyClass7

  const regularClass = classes.find(c => !/^(10|test|uji|dummy|trial|x\b)/i.test(c))
  if (regularClass) return regularClass

  return classes[0] || '7A'
}

/**
 * Mengambil Set nama kelas (UPPERCASE) yang disembunyikan dari aplikasi
 * (tampil_di_aplikasi = false di tabel master_kelas).
 * Jika kolom tampil_di_aplikasi belum dimigrasikan, otomatis fallback ke is_demo = true
 * agar kelas percobaan (seperti 10X) tetap tersembunyi di seluruh aplikasi.
 */
export async function fetchHiddenKelasSet(supabaseClient = defaultSupabase, tahunAjaranId = null) {
  const hiddenSet = new Set()
  const client = supabaseClient || defaultSupabase
  if (!client) return hiddenSet
  try {
    let q = client
      .from('master_kelas')
      .select('nama_kelas, is_demo, tampil_di_aplikasi')
    if (tahunAjaranId) q = q.eq('tahun_ajaran_id', tahunAjaranId)
    const { data, error } = await q
    if (!error && Array.isArray(data)) {
      data.forEach(r => {
        const name = String(r.nama_kelas || '').trim().toUpperCase()
        if (!name) return
        if (r.tampil_di_aplikasi === false) {
          hiddenSet.add(name)
        }
      })
      return hiddenSet
    }
    // Fallback jika kolom tampil_di_aplikasi belum dimigrasikan: sembunyikan kelas is_demo = true
    let fbQ = client
      .from('master_kelas')
      .select('nama_kelas, is_demo')
      .eq('is_demo', true)
    if (tahunAjaranId) fbQ = fbQ.eq('tahun_ajaran_id', tahunAjaranId)
    const { data: fbData, error: fbErr } = await fbQ
    if (!fbErr && Array.isArray(fbData)) {
      fbData.forEach(r => {
        const name = String(r.nama_kelas || '').trim().toUpperCase()
        if (name) hiddenSet.add(name)
      })
    }
  } catch (_) {
    // Abaikan jika tabel/kolom belum dimigrasikan
  }
  return hiddenSet
}

export function isHiddenKelas(kelasName, hiddenSet) {
  if (!kelasName || !hiddenSet || hiddenSet.size === 0) return false
  return hiddenSet.has(String(kelasName).trim().toUpperCase())
}

export function filterVisibleClasses(classes, hiddenSet) {
  if (!Array.isArray(classes)) return []
  if (!hiddenSet || hiddenSet.size === 0) return classes
  return classes.filter(c => !isHiddenKelas(c, hiddenSet))
}

export function filterVisibleStudents(students, hiddenSet, kelasKey = 'kelas') {
  if (!Array.isArray(students)) return []
  if (!hiddenSet || hiddenSet.size === 0) return students
  return students.filter(s => !isHiddenKelas(s?.[kelasKey], hiddenSet))
}

/**
 * Mengambil Set nama kelas (UPPERCASE) yang dikecualikan dari laporan resmi sekolah:
 * kelas yang ditandai is_demo = true ATAU tampil_di_aplikasi = false di master_kelas.
 * Aman bila kolom belum dimigrasikan (mengembalikan Set kosong).
 */
export async function fetchDemoKelasSet(supabaseClient = defaultSupabase, tahunAjaranId = null) {
  const demoSet = new Set()
  const client = supabaseClient || defaultSupabase
  if (!client) return demoSet
  try {
    let q = client
      .from('master_kelas')
      .select('nama_kelas, is_demo, tampil_di_aplikasi')
    if (tahunAjaranId) q = q.eq('tahun_ajaran_id', tahunAjaranId)
    const { data, error } = await q
    if (!error && Array.isArray(data)) {
      data.forEach(r => {
        const name = String(r.nama_kelas || '').trim().toUpperCase()
        if (!name) return
        if (r.is_demo === true || r.tampil_di_aplikasi === false) {
          demoSet.add(name)
        }
      })
      return demoSet
    }
    // Fallback jika kolom tampil_di_aplikasi belum dimigrasikan
    let fbQ = client
      .from('master_kelas')
      .select('nama_kelas, is_demo')
      .eq('is_demo', true)
    if (tahunAjaranId) fbQ = fbQ.eq('tahun_ajaran_id', tahunAjaranId)
    const { data: fbData, error: fbErr } = await fbQ
    if (!fbErr && Array.isArray(fbData)) {
      fbData.forEach(r => {
        const name = String(r.nama_kelas || '').trim().toUpperCase()
        if (name) demoSet.add(name)
      })
    }
  } catch (_) {
    // Abaikan jika kolom belum dimigrasikan
  }
  return demoSet
}

export function isDemoKelas(kelasName, demoSet) {
  if (!kelasName || !demoSet || demoSet.size === 0) return false
  return demoSet.has(String(kelasName).trim().toUpperCase())
}

