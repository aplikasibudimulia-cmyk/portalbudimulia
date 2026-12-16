import { supabase } from '../supabaseClient'
import { downloadFile } from './fileDownloader'
import { fetchDemoKelasSet, isDemoKelas } from './kelasHelper'
import { calculateStudentExamRanks, DEFAULT_EXAM_CODE_PATTERN } from './examCodeHelper'
import {
  METODE_BOBOT_KOMPONEN,
  parseBobotKomponen,
  parsePresisiDesimal,
  hitungBobotKomponen,
  describeBobotKomponen,
  isPstsBab,
  isPsasBab,
  roundNilaiAkhir,
  isKarakterKomponen,
  getNilaiByNisn
} from './nilaiAkhirKomponen'

// Urutan resmi mata pelajaran rapor SMP Budi Mulia
const CANONICAL_MAPEL_ORDER = [
  'agama',
  'pancasila',
  'bahasa indonesia',
  'matematika',
  'ilmu pengetahuan alam',
  'ipa',
  'ilmu pengetahuan sosial',
  'ips',
  'bahasa inggris',
  'jasmani',
  'pjok',
  'informatika',
  'seni',
  'prakarya',
  'mandarin',
  'budi pekerti'
]

export const getPredikatNilai = (val) => {
  if (val === null || val === undefined || isNaN(Number(val))) return '-'
  const n = Number(val)
  if (n >= 90) return 'A'
  if (n >= 80) return 'B'
  if (n >= 70) return 'C'
  if (n >= 60) return 'D'
  return 'E'
}

export const sortKelasNatural = (a, b) => {
  const numA = parseInt(String(a || '').replace(/\D/g, '') || '0', 10)
  const numB = parseInt(String(b || '').replace(/\D/g, '') || '0', 10)
  if (numA !== numB) return numA - numB
  return String(a || '').localeCompare(String(b || ''))
}

const sortMapelsCanonical = (list) => {
  return [...(list || [])].sort((a, b) => {
    const na = (a.nama || '').toLowerCase()
    const nb = (b.nama || '').toLowerCase()
    let ia = CANONICAL_MAPEL_ORDER.findIndex(k => na.includes(k))
    let ib = CANONICAL_MAPEL_ORDER.findIndex(k => nb.includes(k))
    if (ia === -1) ia = 999
    if (ib === -1) ib = 999
    if (ia !== ib) return ia - ib
    return na.localeCompare(nb)
  })
}

const normalizeJk = (jk) => {
  const s = String(jk || '').trim().toUpperCase()
  if (s.startsWith('L')) return 'L'
  if (s.startsWith('P')) return 'P'
  return '-'
}

const matchTargetKelas = (k, curClass) => {
  if (!k.target_kelas || k.target_kelas.length === 0) {
    if (k.kelas) return String(k.kelas).trim().toUpperCase() === curClass
    return true
  }
  if (Array.isArray(k.target_kelas)) {
    return k.target_kelas.some(c => String(c || '').trim().toUpperCase() === curClass)
  }
  if (typeof k.target_kelas === 'string') {
    return k.target_kelas.toUpperCase().includes(curClass)
  }
  return true
}

// Helper: jalankan daftar async task dengan batas konkurensi paralel
async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length)
  let nextIdx = 0
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const i = nextIdx++
      results[i] = await worker(items[i], i)
    }
  })
  await Promise.all(runners)
  return results
}

// Ambil seluruh nilai_komponen untuk semester (dengan paginasi agar tidak terpotong 1000 baris)
async function fetchAllKomponen(semesterId, taId) {
  const all = []
  const pageSize = 1000
  let from = 0
  while (true) {
    let q = supabase
      .from('nilai_komponen')
      .select('id, guru_id, mata_pelajaran_id, tahun_ajaran_id, bab_nama, nama, deskripsi, bobot, urutan, kelas, target_kelas, metode_hitung, created_at')
      .eq('semester_id', semesterId)
      .order('urutan', { ascending: true })
      .range(from, from + pageSize - 1)
    if (taId) q = q.or(`tahun_ajaran_id.eq.${taId},tahun_ajaran_id.is.null`)
    const { data, error } = await q
    if (error || !data || data.length === 0) break
    all.push(...data)
    if (data.length < pageSize) break
    from += pageSize
  }
  return all
}

// Ambil seluruh nilai_siswa: prioritas 1-shot RPC super cepat (~0.5–1.5s), fallback ke parallel batch
async function fetchAllNilaiFast(semesterId, taId, kompIds, onProgress, allKomponen = []) {
  const nilaiMap = {} // { [komponen_id]: { [nisn]: number } }
  if (!kompIds || kompIds.length === 0) return nilaiMap

  // Jalur Cepat (1 Request RPC tunggal di server)
  try {
    if (onProgress) onProgress('Menarik seluruh nilai siswa (mode cepat 1-shot)...', 35)
    const { data: rpcRows, error: rpcErr } = await supabase.rpc('fn_get_master_leger_nilai', {
      p_semester_id: semesterId,
      p_tahun_ajaran_id: taId || null
    })
    if (!rpcErr && Array.isArray(rpcRows)) {
      for (let i = 0; i < rpcRows.length; i++) {
        const row = rpcRows[i]
        const kid = row[0]
        const nisn = String(row[1] || '').trim()
        const val = row[2]
        if (!kid || !nisn || val === null || val === undefined || val === '') continue
        if (!nilaiMap[kid]) nilaiMap[kid] = {}
        const numVal = Number(val)
        if (Number.isNaN(numVal)) continue
        nilaiMap[kid][nisn] = numVal
        const noZero = nisn.replace(/^0+/, '')
        if (noZero && noZero !== nisn && nilaiMap[kid][noZero] === undefined) {
          nilaiMap[kid][noZero] = numVal
        }
      }
      // RPC lama memfilter nk.tahun_ajaran_id = p_tahun_ajaran_id sehingga komponen dengan tahun_ajaran_id IS NULL bisa terlewat.
      // Tarik tambahan langsung untuk komponen bertahun_ajaran_id null bila ada.
      const nullTaIds = (allKomponen || []).filter(k => k.tahun_ajaran_id === null || k.tahun_ajaran_id === undefined).map(k => k.id)
      if (nullTaIds.length > 0) {
        for (let ci = 0; ci < nullTaIds.length; ci += 45) {
          const chunk = nullTaIds.slice(ci, ci + 45)
          const pageSize = 1000
          let from = 0
          while (true) {
            const { data: extraData, error: extraErr } = await supabase
              .from('nilai_siswa')
              .select('komponen_id, siswa_nisn, nilai')
              .in('komponen_id', chunk)
              .range(from, from + pageSize - 1)
            if (extraErr || !extraData || extraData.length === 0) break
            for (let idx = 0; idx < extraData.length; idx++) {
              const n = extraData[idx]
              if (n.nilai === null || n.nilai === undefined || n.nilai === '') continue
              if (!nilaiMap[n.komponen_id]) nilaiMap[n.komponen_id] = {}
              const sn = String(n.siswa_nisn).trim()
              const numVal = Number(n.nilai)
              if (Number.isNaN(numVal)) continue
              nilaiMap[n.komponen_id][sn] = numVal
              const noZero = sn.replace(/^0+/, '')
              if (noZero && noZero !== sn && nilaiMap[n.komponen_id][noZero] === undefined) {
                nilaiMap[n.komponen_id][noZero] = numVal
              }
            }
            if (extraData.length < pageSize) break
            from += pageSize
          }
        }
      }
      if (onProgress) onProgress(`Berhasil memuat ${rpcRows.length.toLocaleString('id-ID')} nilai siswa!`, 80)
      return nilaiMap
    }
  } catch (e) {
    console.warn('[MasterLeger] RPC cepat belum tersedia, beralih ke parallel batch:', e)
  }

  // Fallback: parallel batching jika SQL RPC belum dijalankan
  const chunkSize = 45
  const chunks = []
  for (let i = 0; i < kompIds.length; i += chunkSize) {
    chunks.push(kompIds.slice(i, i + chunkSize))
  }

  let completedChunks = 0
  await runWithConcurrency(chunks, 6, async (chunk) => {
    const pageSize = 1000
    let from = 0
    while (true) {
      const { data, error } = await supabase
        .from('nilai_siswa')
        .select('komponen_id, siswa_nisn, nilai')
        .in('komponen_id', chunk)
        .range(from, from + pageSize - 1)
      if (error || !data || data.length === 0) break
      for (let idx = 0; idx < data.length; idx++) {
        const n = data[idx]
        if (n.nilai === null || n.nilai === undefined || n.nilai === '') continue
        if (!nilaiMap[n.komponen_id]) nilaiMap[n.komponen_id] = {}
        const sn = String(n.siswa_nisn).trim()
        const numVal = Number(n.nilai)
        if (Number.isNaN(numVal)) continue
        nilaiMap[n.komponen_id][sn] = numVal
        const noZero = sn.replace(/^0+/, '')
        if (noZero && noZero !== sn && nilaiMap[n.komponen_id][noZero] === undefined) {
          nilaiMap[n.komponen_id][noZero] = numVal
        }
      }
      if (data.length < pageSize) break
      from += pageSize
    }
    completedChunks++
    if (onProgress) {
      const pct = Math.round(25 + (completedChunks / chunks.length) * 55)
      onProgress(`Memuat nilai siswa (${completedChunks}/${chunks.length} paket)...`, pct)
    }
  })

  return nilaiMap
}

// Ambil rekap ketidakhadiran (S / I / A) siswa pada rentang semester
async function fetchAttendanceSummary(semObj) {
  const map = {} // { [nisn]: { S: 0, I: 0, A: 0 } }
  try {
    const startDate = semObj?.tanggal_mulai || null
    const endDate = semObj?.tanggal_selesai || null
    const pageSize = 1000
    let from = 0
    while (true) {
      let q = supabase
        .from('presensi_harian')
        .select('siswa_nisn, status, tipe')
        .in('status', ['S', 'I', 'A'])
        .range(from, from + pageSize - 1)
      if (startDate) q = q.gte('tanggal', startDate)
      if (endDate) q = q.lte('tanggal', endDate)
      const { data, error } = await q
      if (error || !data || data.length === 0) break
      for (let i = 0; i < data.length; i++) {
        const r = data[i]
        if (String(r.tipe || 'masuk').toLowerCase() === 'pulang') continue
        const nisn = String(r.siswa_nisn || '').trim()
        if (!nisn) continue
        if (!map[nisn]) map[nisn] = { S: 0, I: 0, A: 0 }
        const st = String(r.status || '').toUpperCase()
        if (st === 'S' || st === 'I' || st === 'A') map[nisn][st] += 1
      }
      if (data.length < pageSize) break
      from += pageSize
    }
  } catch (e) {
    console.warn('[MasterLeger] Gagal memuat rekap presensi S/I/A:', e)
  }
  return map
}

/**
 * Memuat & menghitung seluruh dataset Master Leger Sekolah secara paralel & terindeks O(1).
 */
export async function loadMasterLegerDataset({ semesterId, activeTa, kkm = 75, onProgress }) {
  const taId = activeTa?.id || null
  if (onProgress) onProgress('Memuat master siswa, mapel, dan konfigurasi...', 10)

  // 1. Fetch semua data master secara paralel
  let stdQuery = supabase
    .from('siswa_lengkap')
    .select('nisn, nipd, nama_lengkap, kelas')
    .order('nama_lengkap', { ascending: true })
  if (taId) stdQuery = stdQuery.eq('tahun_ajaran_id', taId)

  let cfgQuery = supabase
    .from('nilai_akhir_config')
    .select('mata_pelajaran_id, kelas, metode_hitung, bobot_detail')
    .eq('semester_id', semesterId)
  if (taId) cfgQuery = cfgQuery.eq('tahun_ajaran_id', taId)

  let gmQuery = supabase.from('guru_mapel').select('guru_id, kelas, mata_pelajaran_id')
  if (taId) gmQuery = gmQuery.eq('tahun_ajaran_id', taId)

  let wkQuery = supabase.from('guru_kelas').select('kelas, guru(nama_guru)')
  if (taId) wkQuery = wkQuery.eq('tahun_ajaran_id', taId)

  const fetchEkskulSafe = async () => {
    try {
      const colVariants = [
        'siswa_nisn, pramuka_nilai, pramuka_keterangan, english_plus_nilai, ekskul_utama_nama, ekskul_utama_nilai, ekskul_utama_keterangan, ekskul_pilihan_nama, ekskul_pilihan_nilai, ekskul_pilihan_keterangan, periode',
        'siswa_nisn, pramuka_nilai, pramuka_keterangan, ekskul_utama_nama, ekskul_utama_nilai, ekskul_utama_keterangan, ekskul_pilihan_nama, ekskul_pilihan_nilai, ekskul_pilihan_keterangan, periode',
        'siswa_nisn, pramuka_nilai, english_plus_nilai, ekskul_utama_nama, ekskul_utama_nilai, ekskul_pilihan_nama, ekskul_pilihan_nilai, periode',
        'siswa_nisn, pramuka_nilai, ekskul_utama_nama, ekskul_utama_nilai, ekskul_pilihan_nama, ekskul_pilihan_nilai, periode',
        'siswa_nisn, pramuka_nilai, english_plus_nilai, ekskul_utama_nama, ekskul_utama_nilai, periode',
        'siswa_nisn, pramuka_nilai, ekskul_utama_nama, ekskul_utama_nilai, periode'
      ]
      for (const cols of colVariants) {
        let q = supabase
          .from('nilai_ekskul_siswa')
          .select(cols)
          .eq('semester_id', semesterId)
        if (taId) q = q.eq('tahun_ajaran_id', taId)
        const res = await q
        if (!res?.error) return res
      }
      return { data: [] }
    } catch {
      return { data: [] }
    }
  }

  let poinQuery = supabase.from('student_points').select('nisn, total_poin, poin_default').limit(10000)
  if (taId) poinQuery = poinQuery.eq('tahun_ajaran_id', taId)

  let pointRecordsQuery = supabase.from('point_records').select('nisn, poin_diberikan').limit(10000)
  if (taId) pointRecordsQuery = pointRecordsQuery.eq('tahun_ajaran_id', taId)

  let allSemQuery = supabase.from('semester').select('id, nomor, tanggal_mulai, tanggal_selesai')
  if (taId) allSemQuery = allSemQuery.eq('tahun_ajaran_id', taId)

  const [
    mapelsRes,
    studentsRes,
    jkRes,
    demoKelasSet,
    allKomponen,
    configsRes,
    gmRes,
    wkRes,
    ekskulRes,
    poinRes,
    pointRecordsRes,
    settingsRes,
    allSemRes
  ] = await Promise.all([
    supabase.from('mata_pelajaran').select('id, nama, singkatan').order('nama'),
    stdQuery,
    supabase.from('siswa_permanent').select('nisn, jenis_kelamin'),
    fetchDemoKelasSet(supabase, taId),
    fetchAllKomponen(semesterId, taId),
    cfgQuery,
    gmQuery,
    wkQuery,
    fetchEkskulSafe(),
    poinQuery.then(r => r).catch(() => ({ data: [] })),
    pointRecordsQuery.then(r => r).catch(() => ({ data: [] })),
    supabase
      .from('pengaturan_sekolah')
      .select('setting_key, setting_value')
      .in('setting_key', [
        'metode_hitung_nilai_akhir',
        'include_karakter_nilai_akhir',
        'bobot_nilai_akhir_bab',
        'bobot_nilai_akhir_psts',
        'bobot_nilai_akhir_psas',
        'desimal_nilai_akhir_bab',
        'desimal_nilai_akhir',
        'show_kolom_psts',
        'show_kolom_psas',
        'nama_kepala_sekolah',
        'nip_kepala_sekolah',
        'nama_waka_kurikulum'
      ]),
    allSemQuery
  ])

  if (studentsRes?.error) {
    throw new Error('Gagal memuat data siswa: ' + studentsRes.error.message)
  }

  const jkMap = {}
  ;(jkRes?.data || []).forEach(r => {
    if (r.nisn) jkMap[String(r.nisn).trim()] = r.jenis_kelamin
  })

  const allSemList = allSemRes?.data || []
  const semObj = allSemList.find(s => s.id === semesterId) || null
  const compareSemObj = semObj
    ? allSemList.find(s => Number(s.nomor) === (Number(semObj.nomor) === 2 ? 1 : 2)) || null
    : null
  const compareSemNomor = compareSemObj ? Number(compareSemObj.nomor) : null

  const ekskulMap = {}
  // Prioritaskan periode Akhir Semester ('sas') dibandingkan 'pts'
  const sortedEkskulRows = [...(ekskulRes?.data || [])].sort((a, b) => {
    const pa = a.periode === 'sas' ? 1 : 0
    const pb = b.periode === 'sas' ? 1 : 0
    return pa - pb
  })
  sortedEkskulRows.forEach(e => {
    const n = String(e.siswa_nisn || '').trim()
    if (!n) return
    const prev = ekskulMap[n]
    const prm = e.pramuka_nilai || prev?.pramuka || '-'
    const pramukaKeterangan = e.pramuka_keterangan || prev?.pramukaKeterangan || ''
    const englishPlus = e.english_plus_nilai || prev?.englishPlus || ''
    const utamaNama = e.ekskul_utama_nama || prev?.utamaNama || ''
    const utamaNilai = e.ekskul_utama_nilai || prev?.utamaNilai || '-'
    const utamaKeterangan = e.ekskul_utama_keterangan || prev?.utamaKeterangan || ''
    const pilihanNama = e.ekskul_pilihan_nama || prev?.pilihanNama || ''
    const pilihanNilai = e.ekskul_pilihan_nilai || prev?.pilihanNilai || '-'
    const pilihanKeterangan = e.ekskul_pilihan_keterangan || prev?.pilihanKeterangan || ''
    const parts = []
    if (prm && prm !== '-') parts.push(`Pramuka: ${prm}`)
    if (utamaNilai && utamaNilai !== '-') parts.push(`${utamaNama || 'Ekskul'}: ${utamaNilai}`)
    if (pilihanNilai && pilihanNilai !== '-') parts.push(`${pilihanNama || 'Ekskul Pilihan'}: ${pilihanNilai}`)
    ekskulMap[n] = {
      summary: parts.length > 0 ? parts.join(', ') : '-',
      pramuka: prm,
      pramukaKeterangan,
      englishPlus,
      utamaNama,
      utamaNilai,
      utamaKeterangan,
      pilihanNama,
      pilihanNilai,
      pilihanKeterangan
    }
  })

  const spDefaultMap = {}
  ;(poinRes?.data || []).forEach(p => {
    const n = String(p.nisn || '').trim()
    if (!n) return
    spDefaultMap[n] = p.poin_default ?? 100
  })
  const prDeltaMap = {}
  ;(pointRecordsRes?.data || []).forEach(r => {
    const n = String(r.nisn || '').trim()
    if (!n) return
    prDeltaMap[n] = (prDeltaMap[n] || 0) + Number(r.poin_diberikan || 0)
  })
  const getStudentPoin = (nisn) => {
    const base = spDefaultMap[nisn] ?? 100
    return base + (prDeltaMap[nisn] || 0)
  }
  const settingsMap = {}
  ;(settingsRes?.data || []).forEach(s => { settingsMap[s.setting_key] = s.setting_value })

  const masterMetode = settingsMap.metode_hitung_nilai_akhir || 'rata_rata'
  const masterIncludeKar = settingsMap.include_karakter_nilai_akhir === 'true'
  const bobotKomponen = parseBobotKomponen(settingsMap)
  const presisiDesimal = parsePresisiDesimal(settingsMap)
  const showPsts = settingsMap.show_kolom_psts !== 'false'
  const showPsas = settingsMap.show_kolom_psas !== 'false'

  const allMapels = sortMapelsCanonical(mapelsRes?.data || [])
  const allStudents = (studentsRes?.data || [])
    .filter(s => !isDemoKelas(s.kelas, demoKelasSet))
    .map(s => ({
      ...s,
      jenis_kelamin: jkMap[String(s.nisn || '').trim()] || ''
    }))

  // 2. Fetch nilai_siswa (1-shot RPC), presensi S/I/A, dan rata-rata semester pembanding (S1 <-> S2) secara paralel
  if (onProgress) onProgress('Menarik seluruh nilai siswa...', 25)
  const kompIds = allKomponen.map(k => k.id)
  const prevSemAvgPromise = compareSemObj
    ? (async () => {
        try {
          const { data: prevRows, error } = await supabase.rpc('fn_get_master_leger_nilai', {
            p_semester_id: compareSemObj.id,
            p_tahun_ajaran_id: taId || null
          })
          if (error || !Array.isArray(prevRows)) return {}
          const sumMap = {}
          const cntMap = {}
          for (let i = 0; i < prevRows.length; i++) {
            const n = String(prevRows[i][1] || '').trim()
            const v = Number(prevRows[i][2])
            if (!n || isNaN(v)) continue
            sumMap[n] = (sumMap[n] || 0) + v
            cntMap[n] = (cntMap[n] || 0) + 1
          }
          const avgMap = {}
          Object.keys(sumMap).forEach(n => {
            avgMap[n] = +(sumMap[n] / cntMap[n]).toFixed(2)
          })
          return avgMap
        } catch {
          return {}
        }
      })()
    : Promise.resolve({})

  const [nilaiMap, attendanceMap, prevSemAvgMap] = await Promise.all([
    fetchAllNilaiFast(semesterId, taId, kompIds, onProgress, allKomponen),
    fetchAttendanceSummary(semObj),
    prevSemAvgPromise
  ])

  if (onProgress) onProgress('Menghitung nilai akhir, peringkat, dan analisis...', 85)

  // 3. Pre-index O(1): wali kelas, config per kelas+mapel, guru pengampu, dan komponen ter-deduplikasi
  const waliKelasMap = {}
  ;(wkRes?.data || []).forEach(w => {
    const k = String(w.kelas || '').trim().toUpperCase()
    if (k && w.guru?.nama_guru) waliKelasMap[k] = w.guru.nama_guru
  })

  const configMap = {}
  ;(configsRes?.data || []).forEach(c => {
    const k = String(c.kelas || '').trim().toUpperCase()
    configMap[`${c.mata_pelajaran_id}_${k}`] = c
  })

  const gmMap = {}
  ;(gmRes?.data || []).forEach(g => {
    const k = String(g.kelas || '').trim().toUpperCase()
    gmMap[`${g.mata_pelajaran_id}_${k}`] = g.guru_id
  })

  const allClassesList = [...new Set(allStudents.map(s => String(s.kelas || '').trim().toUpperCase()).filter(Boolean))].sort(sortKelasNatural)

  // Pre-build set NISN per kelas agar deduplikasi PSTS/PSAS menghitung nilai KHUSUS siswa kelas tersebut
  const classNisnSetMap = {}
  allClassesList.forEach(k => {
    classNisnSetMap[k] = new Set(
      allStudents.filter(s => String(s.kelas || '').trim().toUpperCase() === k).map(s => String(s.nisn || '').trim())
    )
  })

  const countScoresForClass = (kompId, nisnSet) => {
    const scores = nilaiMap[kompId]
    if (!scores || !nisnSet || nisnSet.size === 0) return 0
    let c = 0
    for (const nisn of nisnSet) {
      if (getNilaiByNisn(scores, nisn) !== null) c++
    }
    return c
  }

  // Group komponen per mapelId terlebih dahulu agar O(1) saat indexing per kelas
  const kompByMapel = {}
  for (let i = 0; i < allKomponen.length; i++) {
    const k = allKomponen[i]
    if (!kompByMapel[k.mata_pelajaran_id]) kompByMapel[k.mata_pelajaran_id] = []
    kompByMapel[k.mata_pelajaran_id].push(k)
  }

  // Pre-build struktur komponen ter-deduplikasi per (kelas, mapelId)
  const indexedBabKomps = {} // { [`${kelas}_${mapelId}`]: { babs: string[], byBab: { [bab]: komp[] }, all: komp[] } }
  for (const kelas of allClassesList) {
    const classNisns = classNisnSetMap[kelas]
    for (const m of allMapels) {
      const rawList = kompByMapel[m.id] || []
      let matched = rawList.filter(k => matchTargetKelas(k, kelas))
      const assignedGuruId = gmMap[`${m.id}_${kelas}`]
      if (assignedGuruId) {
        const teacherKomps = matched.filter(k => !k.guru_id || String(k.guru_id) === String(assignedGuruId))
        if (teacherKomps.length > 0) {
          // Hanya ambil sumatif dari guru lain jika guru pengampu belum punya sumatif berisi nilai untuk kelas ini
          const teacherHasPsts = teacherKomps.some(k => isPstsBab(k.bab_nama) && countScoresForClass(k.id, classNisns) > 0)
          const teacherHasPsas = teacherKomps.some(k => isPsasBab(k.bab_nama) && countScoresForClass(k.id, classNisns) > 0)
          const extraSumatif = matched.filter(k => {
            if (!k.guru_id || String(k.guru_id) === String(assignedGuruId)) return false
            if (isPstsBab(k.bab_nama) && !teacherHasPsts) return true
            if (isPsasBab(k.bab_nama) && !teacherHasPsas) return true
            return false
          })
          matched = [...teacherKomps, ...extraSumatif]
        }
      }

      // Deduplikasi PSTS/PSAS berdasarkan jumlah nilai SISWA KELAS INI terbanyak, lalu guru pengampu, lalu paling lama
      const hasPsts12 = matched.some(k => k.bab_nama === 'PSTS 1' || k.bab_nama === 'PSTS 2')
      const hasPsasT = matched.some(k => k.bab_nama === 'PSAS' || k.bab_nama === 'PSAT')
      const sorted = [...matched].sort((a, b) => {
        const diff = countScoresForClass(b.id, classNisns) - countScoresForClass(a.id, classNisns)
        if (diff !== 0) return diff
        if (assignedGuruId) {
          const aOwn = a.guru_id === assignedGuruId ? 1 : 0
          const bOwn = b.guru_id === assignedGuruId ? 1 : 0
          if (aOwn !== bOwn) return bOwn - aOwn
        }
        const ca = a.created_at ? new Date(a.created_at).getTime() : 0
        const cb = b.created_at ? new Date(b.created_at).getTime() : 0
        if (ca !== cb) return ca - cb
        return (a.urutan || 0) - (b.urutan || 0)
      })

      const seenSumatif = new Set()
      const deduped = sorted.filter(k => {
        const isPsts = isPstsBab(k.bab_nama) || isPstsBab(k.nama)
        const isPsas = isPsasBab(k.bab_nama) || isPsasBab(k.nama)
        if (isPsts && !showPsts) return false
        if (isPsas && !showPsas) return false
        if (hasPsts12 && k.bab_nama === 'PSTS') return false
        if (hasPsasT && k.bab_nama === 'PSAS/PSAT') return false
        if (k.bab_nama === 'PSTS' && k.nama === 'Nilai PSTS') return false
        if (isPsts || isPsas) {
          const key = `${String(k.bab_nama || '').trim().toUpperCase()}_${String(k.nama || '').trim().toUpperCase()}`
          if (seenSumatif.has(key)) return false
          seenSumatif.add(key)
        }
        return true
      })

      const orderedDeduped = [...deduped].sort((a, b) => (a.urutan || 0) - (b.urutan || 0))
      const byBab = {}
      for (const k of orderedDeduped) {
        const bab = k.bab_nama || 'Lainnya'
        if (!byBab[bab]) byBab[bab] = []
        byBab[bab].push(k)
      }
      indexedBabKomps[`${kelas}_${m.id}`] = {
        babs: Object.keys(byBab),
        byBab,
        all: orderedDeduped
      }
    }
  }

  // Filter hanya mapel yang memang ada komponen atau nilainya (tapi tetap tampilkan semua jika belum ada komponen)
  const activeMapels = allMapels.filter(m => (kompByMapel[m.id] || []).length > 0)
  const displayMapels = activeMapels.length > 0 ? activeMapels : allMapels

  // Fungsi hitung nilai siswa per mapel O(1) lookup
  const calcScore = (nisn, kelas, mapelId) => {
    const entry = indexedBabKomps[`${kelas}_${mapelId}`]
    if (!entry || entry.all.length === 0) return { score: null, detail: null }

    const cfg = configMap[`${mapelId}_${kelas}`]
    // Pengaturan Kurikulum (pengaturan_sekolah) berlaku seragam untuk semua guru & mapel
    const metode = masterMetode
    const incKar = masterIncludeKar

    const hitungRataBAB = (bab) => {
      const bKomps = entry.byBab[bab] || []
      const babMetode = bKomps[0]?.metode_hitung || 'rata_rata'
      let totalBobot = 0, totalNilai = 0, hasVal = false
      for (let i = 0; i < bKomps.length; i++) {
        const k = bKomps[i]
        if (!incKar && isKarakterKomponen(k.nama, k.deskripsi)) continue
        const val = getNilaiByNisn(nilaiMap[k.id], nisn)
        if (val !== null) {
          const w = babMetode === 'bobot_manual' ? (k.bobot || 1) : 1
          totalNilai += val * w
          totalBobot += w
          hasVal = true
        }
      }
      if (!hasVal || totalBobot === 0) return null
      return totalNilai / totalBobot
    }

    if (metode === METODE_BOBOT_KOMPONEN) {
      const babRata = entry.babs.map(bab => ({ bab, rata: hitungRataBAB(bab) }))
      const res = hitungBobotKomponen(babRata, bobotKomponen, presisiDesimal)
      return { score: roundNilaiAkhir(res.akhirRaw, presisiDesimal.akhir), detail: { babRata, ...res } }
    }

    if (metode === 'rata_rata_langsung') {
      let total = 0, count = 0
      for (let i = 0; i < entry.all.length; i++) {
        const k = entry.all[i]
        if (!incKar && isKarakterKomponen(k.nama, k.deskripsi)) continue
        const val = getNilaiByNisn(nilaiMap[k.id], nisn)
        if (val !== null) {
          total += val
          count++
        }
      }
      return { score: count > 0 ? roundNilaiAkhir(total / count, presisiDesimal.akhir) : null, detail: null }
    }

    if (metode === 'bobot_manual') {
      let total = 0, totalBobot = 0
      for (const bab of entry.babs) {
        const rBab = hitungRataBAB(bab)
        if (rBab !== null) {
          const b = Number(cfg?.bobot_detail?.[bab] || 0)
          total += rBab * b
          totalBobot += b
        }
      }
      return { score: totalBobot > 0 ? roundNilaiAkhir(total / totalBobot, presisiDesimal.akhir) : null, detail: null }
    }

    // Default: rata_rata bertingkat per BAB
    const vals = entry.babs.map(hitungRataBAB).filter(v => v !== null)
    return {
      score: vals.length > 0 ? roundNilaiAkhir(vals.reduce((a, b) => a + b, 0) / vals.length, presisiDesimal.akhir) : null,
      detail: null
    }
  }

  // 4. Bangun baris siswa lengkap
  const studentRows = allStudents.map(s => {
    const nisn = String(s.nisn || '').trim()
    const kelas = String(s.kelas || '').trim().toUpperCase()
    const tingkat = kelas.replace(/\D/g, '') || '-'
    const jk = normalizeJk(s.jenis_kelamin)
    const att = attendanceMap[nisn] || { S: 0, I: 0, A: 0 }

    const mapelScores = {}
    const mapelDetails = {}
    const belowKkmMapels = []
    let totalScore = 0
    let scoredCount = 0

    for (const m of displayMapels) {
      const { score, detail } = calcScore(nisn, kelas, m.id)
      mapelScores[m.id] = score
      if (detail) mapelDetails[m.id] = detail
      if (score !== null && !isNaN(score)) {
        totalScore += score
        scoredCount++
        if (score < kkm) {
          belowKkmMapels.push({ mapelId: m.id, mapelNama: m.nama, singkatan: m.singkatan || m.nama, score })
        }
      }
    }

    const rawAvgScore = scoredCount > 0 ? (totalScore / scoredCount) : null
    const avgScore = rawAvgScore !== null ? +rawAvgScore.toFixed(2) : null
    const eks = ekskulMap[nisn] || {
      summary: '-',
      pramuka: '-',
      pramukaKeterangan: '',
      englishPlus: '',
      utamaNama: '',
      utamaNilai: '-',
      utamaKeterangan: '',
      pilihanNama: '',
      pilihanNilai: '-',
      pilihanKeterangan: ''
    }
    const totalPoin = getStudentPoin(nisn)
    const prevSemAvg = prevSemAvgMap[nisn] ?? null
    // Selalu hitung arah kemajuan Sem 1 -> Sem 2:
    // Jika sedang di Sem 2: Sem2 - Sem1; jika sedang di Sem 1: Sem2 - Sem1
    const trendDelta = (avgScore !== null && prevSemAvg !== null)
      ? +(compareSemNomor === 1 ? (avgScore - prevSemAvg) : (prevSemAvg - avgScore)).toFixed(2)
      : null

    const attentionReasons = []
    if (belowKkmMapels.length >= 3) attentionReasons.push(`${belowKkmMapels.length} mapel < KKM`)
    if (att.A >= 5) attentionReasons.push(`${att.A} hari Alpha`)
    if (totalPoin !== null && totalPoin < 50) attentionReasons.push(`Poin ${totalPoin}`)

    return {
      nisn,
      nipd: s.nipd || '-',
      nama: s.nama_lengkap || '-',
      kelas,
      tingkat,
      jk,
      mapelScores,
      mapelDetails,
      totalScore: scoredCount > 0 ? +totalScore.toFixed(2) : null,
      totalScoreRaw: scoredCount > 0 ? totalScore : null,
      avgScore,
      avgScoreRaw: rawAvgScore,
      prevSemAvg,
      trendDelta,
      scoredCount,
      predikat: getPredikatNilai(avgScore),
      belowKkmCount: belowKkmMapels.length,
      belowKkmMapels,
      sakit: att.S,
      izin: att.I,
      alpha: att.A,
      ekskulSummary: eks.summary,
      ekskulDetail: eks,
      totalPoin,
      needsAttention: attentionReasons.length > 0,
      attentionReasons,
      rankKelas: null,
      rankAngkatan: null
    }
  })

  // 5. Hitung Peringkat per Kelas & per Angkatan (Tingkat 7, 8, 9)
  // Menggunakan avgScore (2 desimal) + totalScore sebagai tie-breaker agar siswa dengan total lebih besar selalu unggul
  const assignRanks = (rows, field) => {
    const keyOf = (r) => `${Number(r.avgScore).toFixed(2)}_${Number(r.totalScore ?? 0).toFixed(2)}`
    const ranked = rows
      .filter(r => r.avgScore !== null)
      .sort((a, b) => (b.avgScore - a.avgScore) || ((b.totalScore ?? 0) - (a.totalScore ?? 0)))
    const rankMap = new Map()
    ranked.forEach((r, idx) => {
      const k = keyOf(r)
      if (!rankMap.has(k)) rankMap.set(k, idx + 1)
    })
    rows.forEach(r => {
      r[field] = r.avgScore !== null ? rankMap.get(keyOf(r)) : null
    })
  }

  const rowsByClass = {}
  allClassesList.forEach(k => {
    const list = studentRows.filter(r => r.kelas === k)
    assignRanks(list, 'rankKelas')
    rowsByClass[k] = list
  })

  const gradeList = [...new Set(allClassesList.map(k => k.replace(/\D/g, '')).filter(Boolean))].sort((a, b) => Number(a) - Number(b))
  const topByGrade = {}
  gradeList.forEach(g => {
    const list = studentRows.filter(r => r.tingkat === g)
    assignRanks(list, 'rankAngkatan')
    topByGrade[g] = [...list]
      .filter(r => r.avgScore !== null)
      .sort((a, b) => (b.avgScore - a.avgScore) || (b.totalScore - a.totalScore) || a.nama.localeCompare(b.nama))
      .slice(0, 10)
  })

  // 6. Ringkasan per Kelas
  const classSummaries = allClassesList.map(kelas => {
    const list = rowsByClass[kelas] || []
    const avgs = list.map(r => r.avgScore).filter(v => v !== null)
    const avgKelas = avgs.length > 0 ? +(avgs.reduce((a, b) => a + b, 0) / avgs.length).toFixed(2) : null
    const highest = avgs.length > 0 ? Math.max(...avgs) : null
    const lowest = avgs.length > 0 ? Math.min(...avgs) : null
    const tuntasCount = avgs.filter(v => v >= kkm).length
    const tuntasPercent = avgs.length > 0 ? Math.round((tuntasCount / avgs.length) * 100) : 0
    const remedialStudentsCount = list.filter(r => r.belowKkmCount > 0).length
    const rank1 = list.find(r => r.rankKelas === 1)

    const mapelAvgs = {}
    displayMapels.forEach(m => {
      const mVals = list.map(r => r.mapelScores[m.id]).filter(v => v !== null)
      mapelAvgs[m.id] = mVals.length > 0 ? +(mVals.reduce((a, b) => a + b, 0) / mVals.length).toFixed(2) : null
    })

    return {
      kelas,
      tingkat: kelas.replace(/\D/g, '') || '-',
      waliKelas: waliKelasMap[kelas] || '-',
      totalSiswa: list.length,
      countL: list.filter(r => r.jk === 'L').length,
      countP: list.filter(r => r.jk === 'P').length,
      avgKelas,
      highest,
      lowest,
      tuntasCount,
      tuntasPercent,
      remedialStudentsCount,
      rank1Nama: rank1?.nama || '-',
      rank1Score: rank1?.avgScore ?? null,
      mapelAvgs
    }
  })

  // 7. Analisis per Mata Pelajaran (Radar Remedial + Audit Kelengkapan Kelas)
  const subjectAnalysis = displayMapels.map(m => {
    const vals = studentRows.map(r => r.mapelScores[m.id]).filter(v => v !== null)
    const avg = vals.length > 0 ? +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2) : null
    const highest = vals.length > 0 ? Math.max(...vals) : null
    const lowest = vals.length > 0 ? Math.min(...vals) : null
    const tuntasCount = vals.filter(v => v >= kkm).length
    const remedialCount = vals.length - tuntasCount
    const tuntasPercent = vals.length > 0 ? Math.round((tuntasCount / vals.length) * 100) : 0

    const incompleteClasses = []
    allClassesList.forEach(kelas => {
      const clsRows = rowsByClass[kelas] || []
      if (clsRows.length === 0) return
      const filled = clsRows.filter(r => r.mapelScores[m.id] !== null).length
      if (filled < clsRows.length) {
        incompleteClasses.push({ kelas, filled, total: clsRows.length })
      }
    })

    return {
      id: m.id,
      nama: m.nama,
      singkatan: m.singkatan || m.nama,
      ratedCount: vals.length,
      totalStudents: studentRows.length,
      avg,
      highest,
      lowest,
      tuntasCount,
      remedialCount,
      tuntasPercent,
      incompleteClasses
    }
  })

  if (onProgress) onProgress('Selesai!', 100)

  const metodeLabel =
    masterMetode === METODE_BOBOT_KOMPONEN
      ? `Rata-rata BAB + Bobot Komponen (${describeBobotKomponen(bobotKomponen)})`
      : masterMetode === 'rata_rata_langsung'
      ? 'Rata-rata Langsung Semua Komponen'
      : masterMetode === 'bobot_manual'
      ? 'Bobot Manual (%)'
      : 'Rata-rata Bertingkat per BAB'

  const hasCompareData = Object.keys(prevSemAvgMap).length > 0

  return {
    hasPrevSemTrend: Boolean(compareSemObj && hasCompareData),
    compareSemNomor,
    semester: semObj,
    compareSemesterId: compareSemObj?.id || null,
    tahunAjaranId: taId,
    tahunAjaran: activeTa?.nama || '-',
    kepalaSekolah: settingsMap.nama_kepala_sekolah || 'Kepala Sekolah',
    nipKepalaSekolah: settingsMap.nip_kepala_sekolah || '',
    wakaKurikulum: settingsMap.nama_waka_kurikulum || '',
    masterMetode,
    metodeLabel,
    bobotKomponen,
    kkm,
    allMapels,
    mapels: displayMapels,
    classes: allClassesList,
    grades: gradeList,
    studentRows,
    rowsByClass,
    classSummaries,
    topByGrade,
    subjectAnalysis
  }
}

/**
 * Export Master Leger Excel Profesional (siap cetak, rumus hidup, kop resmi, & ringkasan eksekutif).
 */
export async function exportMasterLegerExcel({
  dataset,
  scope = 'all', // 'all' | 'grade' | 'kelas'
  selectedTingkat = 'ALL',
  selectedKelas = 'ALL',
  decimalPlaces = 2,
  onProgress
}) {
  const safeDecimals = Math.max(0, Math.min(4, Number.isFinite(Number(decimalPlaces)) ? Number(decimalPlaces) : 2))
  const excelDecFmt = safeDecimals === 0 ? '0' : `0.${'0'.repeat(safeDecimals)}`
  if (!dataset || !dataset.studentRows || dataset.studentRows.length === 0) {
    throw new Error('Data Master Leger belum tersedia.')
  }

  if (onProgress) onProgress('Menyiapkan workbook Excel profesional...', 15)
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'eBudiMulia - Kurikulum SMP Budi Mulia'
  wb.created = new Date()

  const {
    semester,
    tahunAjaran,
    kepalaSekolah,
    metodeLabel,
    kkm,
    mapels,
    classes,
    rowsByClass,
    classSummaries,
    topByGrade,
    subjectAnalysis
  } = dataset

  const semNo = semester?.nomor || '-'
  const sekolah = 'SMP BUDI MULIA JAKARTA'

  const targetClasses =
    scope === 'kelas' && selectedKelas !== 'ALL'
      ? classes.filter(c => c === selectedKelas)
      : scope === 'grade' && selectedTingkat !== 'ALL'
      ? classes.filter(c => c.replace(/\D/g, '') === selectedTingkat)
      : classes

  const targetSummaries = classSummaries.filter(cs => targetClasses.includes(cs.kelas))
  const targetGrades = [...new Set(targetClasses.map(c => c.replace(/\D/g, '')).filter(Boolean))]

  const colLetter = (n) => {
    let s = ''
    let num = n
    while (num > 0) {
      const m = (num - 1) % 26
      s = String.fromCharCode(65 + m) + s
      num = Math.floor((num - 1) / 26)
    }
    return s
  }

  const BORDER_THIN = {
    top: { style: 'thin', color: { argb: 'CBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'CBD5E1' } },
    left: { style: 'thin', color: { argb: 'CBD5E1' } },
    right: { style: 'thin', color: { argb: 'CBD5E1' } }
  }
  const BORDER_HEADER = {
    top: { style: 'medium', color: { argb: '0F172A' } },
    bottom: { style: 'medium', color: { argb: '0F172A' } },
    left: { style: 'thin', color: { argb: '334155' } },
    right: { style: 'thin', color: { argb: '334155' } }
  }
  const BORDER_SUMMARY = {
    top: { style: 'thin', color: { argb: '475569' } },
    bottom: { style: 'double', color: { argb: '0F172A' } },
    left: { style: 'thin', color: { argb: '94A3B8' } },
    right: { style: 'thin', color: { argb: '94A3B8' } }
  }

  // ── SHEET 1: RINGKASAN SEKOLAH (jika lebih dari 1 kelas) ──────────────────
  if (targetClasses.length > 1) {
    if (onProgress) onProgress('Menyusun Sheet Ringkasan Eksekutif Sekolah...', 30)
    const ws = wb.addWorksheet('Ringkasan Sekolah', {
      views: [{ state: 'frozen', ySplit: 5, showGridLines: true }],
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    })

    ws.mergeCells('A1:J1')
    ws.getCell('A1').value = `RINGKASAN EKSEKUTIF MASTER LEGER NILAI — ${sekolah}`
    ws.getCell('A1').font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFF' } }
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F3460' } }
    ws.getRow(1).height = 30

    ws.mergeCells('A2:J2')
    ws.getCell('A2').value = `Semester ${semNo} • Tahun Ajaran ${tahunAjaran} • KKM: ${kkm} • Metode: ${metodeLabel}`
    ws.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: '334155' } }
    ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } }
    ws.getRow(2).height = 20

    ws.getRow(4).values = ['REKAPITULASI PER KELAS']
    ws.getCell('A4').font = { name: 'Calibri', size: 11, bold: true, color: { argb: '0F3460' } }

    const sumHeaders = ['No', 'Kelas', 'Wali Kelas', 'Siswa (L/P)', 'Rata-rata', 'Tertinggi', 'Terendah', '% Tuntas', 'Perlu Remedial', 'Peringkat 1']
    const hr = ws.getRow(5)
    hr.values = sumHeaders
    hr.height = 26
    hr.eachCell(cell => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E293B' } }
      cell.border = BORDER_HEADER
    })

    targetSummaries.forEach((cs, idx) => {
      const r = ws.getRow(6 + idx)
      r.height = 21
      r.values = [
        idx + 1,
        `Kelas ${cs.kelas}`,
        cs.waliKelas,
        `${cs.totalSiswa} (${cs.countL}L/${cs.countP}P)`,
        cs.avgKelas ?? '-',
        cs.highest ?? '-',
        cs.lowest ?? '-',
        `${cs.tuntasPercent}%`,
        cs.remedialStudentsCount,
        cs.rank1Score !== null ? `${cs.rank1Nama} (${cs.rank1Score})` : '-'
      ]
      r.eachCell((cell, col) => {
        cell.font = { name: 'Calibri', size: 10, bold: col === 2 || col === 5 }
        cell.alignment = { horizontal: col === 3 || col === 10 ? 'left' : 'center', vertical: 'middle' }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } }
        cell.border = BORDER_THIN
        if (col === 9 && cs.remedialStudentsCount > 0) {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'B91C1C' } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FEE2E2' } }
        }
      })
    })

    // Top 10 per Tingkat di bawah tabel rekap
    let curRow = 6 + targetSummaries.length + 2
    for (const g of targetGrades) {
      const topList = topByGrade[g] || []
      if (topList.length === 0) continue

      ws.mergeCells(`A${curRow}:G${curRow}`)
      ws.getCell(`A${curRow}`).value = `TOP 10 PERINGKAT PARALEL — TINGKAT KELAS ${g}`
      ws.getCell(`A${curRow}`).font = { name: 'Calibri', size: 11, bold: true, color: { argb: '0F3460' } }
      ws.getRow(curRow).height = 22
      curRow++

      const tHead = ws.getRow(curRow)
      tHead.values = ['Rank', 'NISN', 'Nama Siswa', 'Kelas', 'Jumlah Nilai', 'Rata-rata', 'Predikat']
      tHead.height = 24
      tHead.eachCell(cell => {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
        cell.alignment = { horizontal: 'center', vertical: 'middle' }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F766E' } }
        cell.border = BORDER_HEADER
      })
      curRow++

      topList.forEach((s, idx) => {
        const tr = ws.getRow(curRow)
        tr.height = 20
        tr.values = [s.rankAngkatan || idx + 1, s.nisn, s.nama, s.kelas, s.totalScore ?? '-', s.avgScore ?? '-', s.predikat]
        tr.eachCell((cell, col) => {
          cell.font = { name: 'Calibri', size: 10, bold: col === 1 || col === 6 }
          cell.alignment = { horizontal: col === 3 ? 'left' : 'center', vertical: 'middle' }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx < 3 ? 'FEF9C3' : idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } }
          cell.border = BORDER_THIN
        })
        curRow++
      })
      curRow++
    }

    const widths = [6, 14, 28, 16, 12, 12, 12, 12, 15, 34]
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w })
  }

  // ── SHEET 2: ANALISIS MAPEL (RADAR REMEDIAL) ──────────────────────────────
  if (targetClasses.length > 1 && subjectAnalysis.length > 0) {
    if (onProgress) onProgress('Menyusun Sheet Analisis Mapel & Ketuntasan...', 45)
    const wsM = wb.addWorksheet('Analisis Mapel', {
      views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    })

    wsM.mergeCells('A1:I1')
    wsM.getCell('A1').value = `ANALISIS KETUNTASAN & REMEDIAL PER MATA PELAJARAN — ${sekolah}`
    wsM.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } }
    wsM.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
    wsM.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F3460' } }
    wsM.getRow(1).height = 28

    wsM.mergeCells('A2:I2')
    wsM.getCell('A2').value = `Semester ${semNo} • Tahun Ajaran ${tahunAjaran} • KKM: ${kkm}`
    wsM.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: '334155' } }
    wsM.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }
    wsM.getRow(2).height = 19

    const mHead = wsM.getRow(4)
    mHead.values = ['No', 'Mata Pelajaran', 'Singkatan', 'Siswa Dinilai', 'Rata-rata', 'Tertinggi', 'Terendah', 'Belum Tuntas (<KKM)', '% Tuntas']
    mHead.height = 25
    mHead.eachCell(cell => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E293B' } }
      cell.border = BORDER_HEADER
    })

    subjectAnalysis.forEach((sa, idx) => {
      const r = wsM.getRow(5 + idx)
      r.height = 21
      r.values = [idx + 1, sa.nama, sa.singkatan, sa.ratedCount, sa.avg ?? '-', sa.highest ?? '-', sa.lowest ?? '-', sa.remedialCount, `${sa.tuntasPercent}%`]
      r.eachCell((cell, col) => {
        cell.font = { name: 'Calibri', size: 10, bold: col === 2 || col === 5 || col === 9 }
        cell.alignment = { horizontal: col === 2 ? 'left' : 'center', vertical: 'middle' }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } }
        cell.border = BORDER_THIN
        if (col === 8 && sa.remedialCount > 0) {
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'B91C1C' } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FEE2E2' } }
        }
      })
    })

    ;[6, 34, 14, 14, 12, 12, 12, 20, 13].forEach((w, i) => { wsM.getColumn(i + 1).width = w })
  }

  // ── SHEET PER KELAS: LEGER LENGKAP + RUMUS HIDUP + SIAP CETAK ─────────────
  const mapelCount = mapels.length
  const FIXED_LEFT = 5 // No, NISN, NIPD, Nama Siswa, L/P
  const firstMapelCol = FIXED_LEFT + 1
  const lastMapelCol = FIXED_LEFT + mapelCount
  const totalCol = lastMapelCol + 1
  const avgCol = lastMapelCol + 2
  const predCol = lastMapelCol + 3
  const rankCol = lastMapelCol + 4
  const sakitCol = lastMapelCol + 5
  const izinCol = lastMapelCol + 6
  const alphaCol = lastMapelCol + 7
  const remedialCol = lastMapelCol + 8
  const totalCols = remedialCol

  const firstMapelLetter = colLetter(firstMapelCol)
  const lastMapelLetter = colLetter(lastMapelCol)
  const avgLetter = colLetter(avgCol)
  const lastColLetter = colLetter(totalCols)

  for (let i = 0; i < targetClasses.length; i++) {
    const kelas = targetClasses[i]
    const list = rowsByClass[kelas] || []
    if (list.length === 0) continue

    if (onProgress) {
      const pct = Math.round(50 + ((i + 1) / targetClasses.length) * 42)
      onProgress(`Menyusun Sheet Leger Kelas ${kelas} (${i + 1}/${targetClasses.length})...`, pct)
    }

    const cs = classSummaries.find(c => c.kelas === kelas)
    const ws = wb.addWorksheet(`Leger ${kelas}`.substring(0, 31), {
      views: [{ state: 'frozen', xSplit: FIXED_LEFT, ySplit: 6, showGridLines: true }],
      pageSetup: {
        orientation: 'landscape',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: '1:6'
      }
    })

    // Kop Sekolah
    ws.mergeCells(`A1:${lastColLetter}1`)
    ws.getCell('A1').value = `LEGER NILAI HASIL BELAJAR PESERTA DIDIK — ${sekolah}`
    ws.getCell('A1').font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFF' } }
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F3460' } }
    ws.getRow(1).height = 28

    ws.mergeCells(`A2:${lastColLetter}2`)
    ws.getCell('A2').value = `Kelas: ${kelas}  |  Wali Kelas: ${cs?.waliKelas || '-'}  |  Semester: ${semNo}  |  Tahun Ajaran: ${tahunAjaran}  |  KKM: ${kkm}`
    ws.getCell('A2').font = { name: 'Calibri', size: 10, bold: true, color: { argb: '1E293B' } }
    ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } }
    ws.getRow(2).height = 20

    ws.mergeCells(`A3:${lastColLetter}3`)
    ws.getCell('A3').value = `Metode Perhitungan: ${metodeLabel}`
    ws.getCell('A3').font = { name: 'Calibri', size: 9, italic: true, color: { argb: '475569' } }
    ws.getCell('A3').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getRow(3).height = 17

    // Group Header Row 5
    ws.mergeCells('A5:E5')
    ws.getCell('A5').value = 'IDENTITAS PESERTA DIDIK'
    if (mapelCount > 0) {
      ws.mergeCells(`${firstMapelLetter}5:${lastMapelLetter}5`)
      ws.getCell(`${firstMapelLetter}5`).value = 'NILAI AKHIR MATA PELAJARAN'
    }
    ws.mergeCells(`${colLetter(totalCol)}5:${colLetter(rankCol)}5`)
    ws.getCell(`${colLetter(totalCol)}5`).value = 'REKAP & PERINGKAT'
    ws.mergeCells(`${colLetter(sakitCol)}5:${colLetter(remedialCol)}5`)
    ws.getCell(`${colLetter(sakitCol)}5`).value = 'KEHADIRAN & TUNTAS'

    const r5 = ws.getRow(5)
    r5.height = 20
    for (let c = 1; c <= totalCols; c++) {
      const cell = r5.getCell(c)
      cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFF' } }
      cell.alignment = { horizontal: 'center', vertical: 'middle' }
      const bg = c <= FIXED_LEFT ? '334155' : c <= lastMapelCol ? '0F3460' : c <= rankCol ? '312E81' : '115E59'
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } }
      cell.border = BORDER_HEADER
    }

    // Column Header Row 6
    const headers = [
      'No', 'NISN', 'NIPD', 'Nama Siswa', 'L/P',
      ...mapels.map(m => m.singkatan || m.nama),
      'Jumlah', 'Rata-rata', 'Pred', 'Rank', 'S', 'I', 'A', '< KKM'
    ]
    const r6 = ws.getRow(6)
    r6.values = headers
    r6.height = 30
    r6.eachCell((cell, c) => {
      cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFF' } }
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      const bg = c <= FIXED_LEFT ? '475569' : c <= lastMapelCol ? '1E3A8A' : c <= rankCol ? '4338CA' : '0F766E'
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } }
      cell.border = BORDER_HEADER
    })

    const firstDataRow = 7
    const lastDataRow = firstDataRow + list.length - 1

    // Data Rows (dengan rumus Excel hidup!)
    list.forEach((s, idx) => {
      const rowNum = firstDataRow + idx
      const row = ws.getRow(rowNum)
      row.height = 20
      const zebra = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF'

      row.getCell(1).value = idx + 1
      row.getCell(2).value = s.nisn
      row.getCell(3).value = s.nipd
      row.getCell(4).value = s.nama
      row.getCell(5).value = s.jk

      mapels.forEach((m, mi) => {
        const val = s.mapelScores[m.id]
        row.getCell(firstMapelCol + mi).value = val !== null && val !== undefined ? val : ''
      })

      const rangeMapel = `${firstMapelLetter}${rowNum}:${lastMapelLetter}${rowNum}`
      row.getCell(totalCol).value = mapelCount > 0 ? { formula: `IF(COUNT(${rangeMapel})=0,"",ROUND(SUM(${rangeMapel}),2))` } : ''
      row.getCell(avgCol).value = mapelCount > 0 ? { formula: `IF(COUNT(${rangeMapel})=0,"",ROUND(AVERAGE(${rangeMapel}),2))` } : ''
      row.getCell(predCol).value = {
        formula: `IF(${avgLetter}${rowNum}="","",IF(${avgLetter}${rowNum}>=90,"A",IF(${avgLetter}${rowNum}>=80,"B",IF(${avgLetter}${rowNum}>=70,"C",IF(${avgLetter}${rowNum}>=60,"D","E")))))`
      }
      row.getCell(rankCol).value = {
        formula: `IF(${avgLetter}${rowNum}="","",RANK(${avgLetter}${rowNum},$${avgLetter}$${firstDataRow}:$${avgLetter}$${lastDataRow}))`
      }
      row.getCell(sakitCol).value = s.sakit
      row.getCell(izinCol).value = s.izin
      row.getCell(alphaCol).value = s.alpha
      row.getCell(remedialCol).value = mapelCount > 0 ? { formula: `COUNTIF(${rangeMapel},"<${kkm}")` } : 0

      for (let c = 1; c <= totalCols; c++) {
        const cell = row.getCell(c)
        cell.font = { name: 'Calibri', size: 9, bold: c === avgCol || c === rankCol }
        cell.alignment = { horizontal: c === 4 ? 'left' : 'center', vertical: 'middle' }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: zebra } }
        cell.border = BORDER_THIN

        if (c >= firstMapelCol && c <= lastMapelCol) {
          const val = cell.value
          if (typeof val === 'number') {
            cell.numFmt = '0'
            if (val < kkm) {
              cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'B91C1C' } }
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FEE2E2' } }
            } else if (val >= 90) {
              cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: '15803D' } }
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'DCFCE7' } }
            }
          }
        }
        if (c === totalCol) {
          cell.numFmt = excelDecFmt
        }
        if (c === avgCol) {
          cell.numFmt = excelDecFmt
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'EEF2FF' } }
        }
        if (c === remedialCol && s.belowKkmCount > 0) {
          cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'B91C1C' } }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FEE2E2' } }
        }
      }
    })

    // Footer Statistik Kelas (Rata-rata, Tertinggi, Terendah, Belum Tuntas)
    const footerSpecs = [
      { label: 'RATA-RATA KELAS', fn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"-",ROUND(AVERAGE(${L}${firstDataRow}:${L}${lastDataRow}),2))`, bg: 'E2E8F0', fg: '0F172A' },
      { label: 'NILAI TERTINGGI', fn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"-",MAX(${L}${firstDataRow}:${L}${lastDataRow}))`, bg: 'DCFCE7', fg: '14532D' },
      { label: 'NILAI TERENDAH', fn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"-",MIN(${L}${firstDataRow}:${L}${lastDataRow}))`, bg: 'FEF3C7', fg: '78350F' },
      { label: `BELUM TUNTAS (< ${kkm})`, fn: (L) => `COUNTIF(${L}${firstDataRow}:${L}${lastDataRow},"<${kkm}")`, bg: 'FEE2E2', fg: '991B1B' }
    ]

    footerSpecs.forEach((spec, fi) => {
      const rNum = lastDataRow + 1 + fi
      const fRow = ws.getRow(rNum)
      fRow.height = 20
      ws.mergeCells(`A${rNum}:E${rNum}`)
      fRow.getCell(1).value = spec.label
      for (let c = firstMapelCol; c <= avgCol; c++) {
        if (c === totalCol) continue
        const L = colLetter(c)
        fRow.getCell(c).value = { formula: spec.fn(L) }
      }
      for (let c = 1; c <= totalCols; c++) {
        const cell = fRow.getCell(c)
        cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: spec.fg } }
        cell.alignment = { horizontal: c <= 5 ? 'right' : 'center', vertical: 'middle' }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: spec.bg } }
        cell.border = fi === footerSpecs.length - 1 ? BORDER_SUMMARY : BORDER_THIN
      }
    })

    // Blok Tanda Tangan Resmi (Wali Kelas & Kepala Sekolah)
    const sigStart = lastDataRow + footerSpecs.length + 3
    const rightSigCol = Math.max(firstMapelCol, totalCols - 4)
    ws.getCell(sigStart, 2).value = 'Mengetahui,'
    ws.getCell(sigStart + 1, 2).value = 'Kepala Sekolah'
    ws.getCell(sigStart + 5, 2).value = kepalaSekolah
    ws.getCell(sigStart + 5, 2).font = { name: 'Calibri', size: 10, bold: true, underline: true }

    const todayStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
    ws.getCell(sigStart, rightSigCol).value = `Jakarta, ${todayStr}`
    ws.getCell(sigStart + 1, rightSigCol).value = `Wali Kelas ${kelas}`
    ws.getCell(sigStart + 5, rightSigCol).value = cs?.waliKelas || '________________________'
    ws.getCell(sigStart + 5, rightSigCol).font = { name: 'Calibri', size: 10, bold: true, underline: true }

    // Lebar kolom proporsional
    ws.getColumn(1).width = 5
    ws.getColumn(2).width = 14
    ws.getColumn(3).width = 11
    ws.getColumn(4).width = 30
    ws.getColumn(5).width = 5.5
    for (let c = firstMapelCol; c <= lastMapelCol; c++) ws.getColumn(c).width = 10.5
    ws.getColumn(totalCol).width = 10
    ws.getColumn(avgCol).width = 10.5
    ws.getColumn(predCol).width = 6.5
    ws.getColumn(rankCol).width = 6.5
    ws.getColumn(sakitCol).width = 5
    ws.getColumn(izinCol).width = 5
    ws.getColumn(alphaCol).width = 5
    ws.getColumn(remedialCol).width = 8
  }

  if (onProgress) onProgress('Menyimpan file Excel...', 96)
  const buffer = await wb.xlsx.writeBuffer()
  const scopeTag =
    scope === 'kelas' && selectedKelas !== 'ALL'
      ? `Kelas_${selectedKelas}`
      : scope === 'grade' && selectedTingkat !== 'ALL'
      ? `Tingkat_${selectedTingkat}`
      : 'Seluruh_Sekolah'
  const filename = `Master_Leger_${scopeTag}_Sem${semNo}_${String(tahunAjaran).replace(/[\/\s]+/g, '_')}.xlsx`
  await downloadFile(buffer, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  if (onProgress) onProgress('Berhasil diunduh!', 100)
}

/**
 * Export Daftar Siswa Perhatian Khusus & Remedial (Excel siap rapat dewan guru)
 */
export async function exportRemedialExcel({ dataset, selectedTingkat = 'ALL', selectedKelas = 'ALL' }) {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const semNo = dataset.semester?.nomor || '-'
  const kkm = dataset.kkm || 75

  let rows = dataset.studentRows.filter(r => r.belowKkmCount > 0 || r.needsAttention)
  if (selectedTingkat !== 'ALL') rows = rows.filter(r => r.tingkat === selectedTingkat)
  if (selectedKelas !== 'ALL') rows = rows.filter(r => r.kelas === selectedKelas)

  const ws = wb.addWorksheet('Daftar Remedial & Pembinaan', {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  })

  ws.mergeCells('A1:I1')
  ws.getCell('A1').value = `DAFTAR SISWA REMEDIAL & PERHATIAN KHUSUS — SMP BUDI MULIA JAKARTA`
  ws.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } }
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '991B1B' } }
  ws.getRow(1).height = 28

  ws.mergeCells('A2:I2')
  ws.getCell('A2').value = `Semester ${semNo} • Tahun Ajaran ${dataset.tahunAjaran} • KKM: ${kkm} • Total: ${rows.length} Siswa`
  ws.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: '334155' } }
  ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(2).height = 19

  const head = ws.getRow(4)
  head.values = ['No', 'NISN', 'Nama Siswa', 'Kelas', 'Rerata', 'S/I/A', 'Poin', 'Jml <KKM', 'Daftar Mapel Remedial & Catatan']
  head.height = 24
  head.eachCell(c => {
    c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
    c.alignment = { horizontal: 'center', vertical: 'middle' }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E293B' } }
  })

  rows.forEach((s, idx) => {
    const r = ws.getRow(5 + idx)
    r.height = 21
    const mapelText = s.belowKkmMapels.map(m => `${m.singkatan} (${m.score})`).join(', ') || '-'
    const extra = s.attentionReasons.length > 0 ? ` [${s.attentionReasons.join('; ')}]` : ''
    r.values = [idx + 1, s.nisn, s.nama, s.kelas, s.avgScore ?? '-', `${s.sakit}/${s.izin}/${s.alpha}`, s.totalPoin ?? '-', s.belowKkmCount, `${mapelText}${extra}`]
    r.eachCell((cell, col) => {
      cell.font = { name: 'Calibri', size: 9.5, bold: col === 3 || col === 8 }
      cell.alignment = { horizontal: col === 3 || col === 9 ? 'left' : 'center', vertical: 'middle', wrapText: col === 9 }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } }
    })
  })

  ;[5, 14, 28, 8, 9, 10, 8, 10, 52].forEach((w, i) => { ws.getColumn(i + 1).width = w })
  const buffer = await wb.xlsx.writeBuffer()
  await downloadFile(buffer, `Daftar_Remedial_Pembinaan_Sem${semNo}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
}

/**
 * Export Leger Per Mata Pelajaran (1 Sheet Rekap Per Mapel + 1 Sheet per Mapel + 1 Sheet English Plus)
 */
export async function exportLegerPerMapelExcel({ dataset, selectedTingkat = 'ALL', selectedKelas = 'ALL', decimalPlaces = 2, onProgress }) {
  const safeDecimals = Math.max(0, Math.min(4, Number.isFinite(Number(decimalPlaces)) ? Number(decimalPlaces) : 2))
  const numFmt = safeDecimals === 0 ? '0' : `0.${'0'.repeat(safeDecimals)}`
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'eBudiMulia - Kurikulum'
  wb.created = new Date()

  const {
    semester,
    tahunAjaran = '-',
    kkm = 75,
    metodeLabel = 'Rata-rata BAB',
    mapels = [],
    studentRows = [],
    studentMapelRankMap = {}
  } = dataset

  const semNo = semester?.nomor || '-'
  const sekolah = 'SMP BUDI MULIA JAKARTA'
  const scopeLabel = selectedKelas !== 'ALL'
    ? `Kelas ${selectedKelas}`
    : selectedTingkat !== 'ALL'
    ? `Tingkat Kelas ${selectedTingkat}`
    : 'Seluruh Sekolah'

  const filteredStudents = studentRows
    .filter(r => {
      if (selectedTingkat !== 'ALL' && r.tingkat !== selectedTingkat) return false
      if (selectedKelas !== 'ALL' && r.kelas !== selectedKelas) return false
      return true
    })
    .slice()
    .sort((a, b) => {
      const kc = sortKelasNatural(a.kelas, b.kelas)
      if (kc !== 0) return kc
      return String(a.nama || '').localeCompare(String(b.nama || ''))
    })

  const targetClasses = [...new Set(filteredStudents.map(s => s.kelas).filter(Boolean))].sort(sortKelasNatural)

  const BORDER_THIN = {
    top: { style: 'thin', color: { argb: 'CBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'CBD5E1' } },
    left: { style: 'thin', color: { argb: 'CBD5E1' } },
    right: { style: 'thin', color: { argb: 'CBD5E1' } }
  }
  const BORDER_HEADER = {
    top: { style: 'medium', color: { argb: '0F172A' } },
    bottom: { style: 'medium', color: { argb: '0F172A' } },
    left: { style: 'thin', color: { argb: '334155' } },
    right: { style: 'thin', color: { argb: '334155' } }
  }
  const BORDER_SUMMARY = {
    top: { style: 'thin', color: { argb: '475569' } },
    bottom: { style: 'double', color: { argb: '0F172A' } },
    left: { style: 'thin', color: { argb: '94A3B8' } },
    right: { style: 'thin', color: { argb: '94A3B8' } }
  }

  const usedSheetNames = new Set(['rekap per mapel'])
  const sanitizeSheetName = (raw) => {
    const cleaned = String(raw || 'Mapel')
      .replace(/[\\/*?:[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Mapel'
    let candidate = cleaned.slice(0, 31)
    let counter = 2
    while (usedSheetNames.has(candidate.toLowerCase())) {
      const suffix = ` ${counter}`
      candidate = `${cleaned.slice(0, Math.max(1, 31 - suffix.length))}${suffix}`
      counter++
    }
    usedSheetNames.add(candidate.toLowerCase())
    return candidate
  }

  const computeCompetitionRank = (entries) => {
    const sorted = entries
      .filter(item => item.score !== null && item.score !== undefined && !isNaN(Number(item.score)))
      .map(item => ({ nisn: item.nisn, score: Number(item.score) }))
      .sort((a, b) => b.score - a.score)
    const rankByNisn = {}
    let currentRank = 0
    let prevScore = null
    sorted.forEach((item, idx) => {
      if (idx === 0 || item.score !== prevScore) {
        currentRank = idx + 1
        prevScore = item.score
      }
      rankByNisn[item.nisn] = currentRank
    })
    return rankByNisn
  }

  const roundStat = (val) => (val === null || val === undefined || isNaN(Number(val)) ? '-' : Number(Number(val).toFixed(safeDecimals)))

  // ── SHEET 1: REKAP PER MATA PELAJARAN ────────────────────────────────────
  if (onProgress) onProgress('Menyusun Sheet Rekap Per Mapel...', 15)
  const wsRekap = wb.addWorksheet('Rekap Per Mapel', {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:4' }
  })

  wsRekap.mergeCells('A1:M1')
  wsRekap.getCell('A1').value = `REKAPITULASI LEGER PER MATA PELAJARAN — ${sekolah}`
  wsRekap.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } }
  wsRekap.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
  wsRekap.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F3460' } }
  wsRekap.getRow(1).height = 28

  wsRekap.mergeCells('A2:M2')
  wsRekap.getCell('A2').value = `Semester ${semNo} • Tahun Ajaran ${tahunAjaran} • KKM: ${kkm} • Cakupan: ${scopeLabel} • Metode: ${metodeLabel}`
  wsRekap.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: '334155' } }
  wsRekap.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }
  wsRekap.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } }
  wsRekap.getRow(2).height = 19

  const rekapHead = wsRekap.getRow(4)
  rekapHead.values = [
    'No', 'Mata Pelajaran', 'Singkatan', 'Siswa Dinilai',
    'Rata-rata', 'Rata Kls 7', 'Rata Kls 8', 'Rata Kls 9',
    'Tertinggi', 'Terendah', 'Tuntas (≥KKM)', 'Remedial (<KKM)', '% Tuntas'
  ]
  rekapHead.height = 26
  rekapHead.eachCell(cell => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E293B' } }
    cell.border = BORDER_HEADER
  })

  const gradeAvgForMapel = (mapelId, tingkatStr) => {
    const vals = filteredStudents
      .filter(s => s.tingkat === tingkatStr)
      .map(s => s.mapelScores?.[mapelId])
      .filter(v => v !== null && v !== undefined && !isNaN(Number(v)))
      .map(Number)
    if (vals.length === 0) return '-'
    return roundStat(vals.reduce((a, b) => a + b, 0) / vals.length)
  }

  mapels.forEach((m, idx) => {
    const vals = filteredStudents
      .map(s => s.mapelScores?.[m.id])
      .filter(v => v !== null && v !== undefined && !isNaN(Number(v)))
      .map(Number)
    const ratedCount = vals.length
    const avg = ratedCount > 0 ? roundStat(vals.reduce((a, b) => a + b, 0) / ratedCount) : '-'
    const highest = ratedCount > 0 ? roundStat(Math.max(...vals)) : '-'
    const lowest = ratedCount > 0 ? roundStat(Math.min(...vals)) : '-'
    const tuntasCount = vals.filter(v => v >= kkm).length
    const remedialCount = vals.filter(v => v < kkm).length
    const tuntasPct = ratedCount > 0 ? Math.round((tuntasCount / ratedCount) * 100) : 0

    const row = wsRekap.getRow(5 + idx)
    row.height = 21
    row.values = [
      idx + 1,
      m.nama,
      m.singkatan || m.nama,
      ratedCount,
      avg,
      gradeAvgForMapel(m.id, '7'),
      gradeAvgForMapel(m.id, '8'),
      gradeAvgForMapel(m.id, '9'),
      highest,
      lowest,
      tuntasCount,
      remedialCount,
      `${tuntasPct}%`
    ]
    row.eachCell((cell, col) => {
      cell.font = { name: 'Calibri', size: 10, bold: col === 2 || col === 5 || col === 13 }
      cell.alignment = { horizontal: col === 2 ? 'left' : 'center', vertical: 'middle' }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } }
      cell.border = BORDER_THIN
      if (col >= 5 && col <= 10 && typeof cell.value === 'number') {
        cell.numFmt = numFmt
      }
      if (col === 12 && remedialCount > 0) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'B91C1C' } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FEE2E2' } }
      }
    })
  })
  ;[5, 32, 12, 13, 11, 11, 11, 11, 11, 11, 14, 15, 11].forEach((w, i) => { wsRekap.getColumn(i + 1).width = w })

  // ── SHEET PER MATA PELAJARAN ─────────────────────────────────────────────
  for (let mi = 0; mi < mapels.length; mi++) {
    const m = mapels[mi]
    if (onProgress) {
      const pct = Math.round(25 + ((mi + 1) / Math.max(1, mapels.length)) * 65)
      onProgress(`Menyusun Leger Mapel ${m.singkatan || m.nama} (${mi + 1}/${mapels.length})...`, pct)
    }

    // Rank kelas per mapel (dari filteredStudents per kelas)
    const rankKelasByNisn = {}
    targetClasses.forEach(k => {
      const classEntries = filteredStudents
        .filter(s => s.kelas === k)
        .map(s => ({ nisn: s.nisn, score: s.mapelScores?.[m.id] }))
      Object.assign(rankKelasByNisn, computeCompetitionRank(classEntries))
    })

    // Rank paralel tingkat (dari seluruh kohort tingkat pada studentRows agar akurat walau difilter 1 kelas)
    const fallbackRankTktByNisn = {}
    const allGrades = [...new Set(studentRows.map(s => s.tingkat).filter(Boolean))]
    allGrades.forEach(g => {
      const gradeEntries = studentRows
        .filter(s => s.tingkat === g)
        .map(s => ({ nisn: s.nisn, score: s.mapelScores?.[m.id] }))
      Object.assign(fallbackRankTktByNisn, computeCompetitionRank(gradeEntries))
    })

    const sheetName = sanitizeSheetName(m.singkatan || m.nama)
    const ws = wb.addWorksheet(sheetName, {
      views: [{ state: 'frozen', xSplit: 4, ySplit: 5, showGridLines: true }],
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:5' }
    })

    ws.mergeCells('A1:N1')
    ws.getCell('A1').value = `LEGER NILAI MATA PELAJARAN: ${String(m.nama || '').toUpperCase()} — ${sekolah}`
    ws.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } }
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F3460' } }
    ws.getRow(1).height = 28

    ws.mergeCells('A2:N2')
    ws.getCell('A2').value = `Semester: ${semNo}  |  Tahun Ajaran: ${tahunAjaran}  |  KKM: ${kkm}  |  Cakupan: ${scopeLabel}`
    ws.getCell('A2').font = { name: 'Calibri', size: 10, bold: true, color: { argb: '1E293B' } }
    ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } }
    ws.getRow(2).height = 20

    ws.mergeCells('A3:N3')
    ws.getCell('A3').value = `Metode Perhitungan: ${metodeLabel}`
    ws.getCell('A3').font = { name: 'Calibri', size: 9, italic: true, color: { argb: '475569' } }
    ws.getCell('A3').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getRow(3).height = 17

    const headRow = ws.getRow(5)
    headRow.values = [
      'No', 'NISN', 'NIPD', 'Nama Siswa', 'Kelas', 'L/P',
      'Rata BAB', 'PSTS', 'PSAS', 'Nilai Akhir', 'Predikat', 'Status KKM',
      'Rank Kelas', 'Rank Paralel Tkt'
    ]
    headRow.height = 26
    headRow.eachCell((cell, col) => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: col === 10 ? '0F3460' : col >= 13 ? '312E81' : '1E293B' } }
      cell.border = BORDER_HEADER
    })

    const dataStartRow = 6
    filteredStudents.forEach((s, idx) => {
      const det = s.mapelDetails?.[m.id] || null
      const babSource = det?.nilaiAkhirBabUsed ?? det?.nilaiAkhirBab
      const babVal = babSource !== undefined && babSource !== null && !isNaN(Number(babSource))
        ? Number(babSource) : null
      const pstsSource = det?.pstsRaw ?? det?.psts
      const pstsVal = pstsSource !== undefined && pstsSource !== null && !isNaN(Number(pstsSource))
        ? Number(pstsSource) : null
      const psasSource = det?.psasRaw ?? det?.psas
      const psasVal = psasSource !== undefined && psasSource !== null && !isNaN(Number(psasSource))
        ? Number(psasSource) : null
      const rawFinal = s.mapelScores?.[m.id]
      const finalVal = rawFinal !== undefined && rawFinal !== null && !isNaN(Number(rawFinal))
        ? Number(rawFinal) : null

      const predikat = finalVal !== null ? getPredikatNilai(finalVal) : '-'
      const statusKkm = finalVal === null ? '-' : (finalVal >= kkm ? 'Tuntas' : 'Remedial')
      const rankKelas = rankKelasByNisn[s.nisn] ?? null
      const rankTkt = studentMapelRankMap?.[s.nisn]?.[m.id]?.rank ?? fallbackRankTktByNisn[s.nisn] ?? null

      const row = ws.getRow(dataStartRow + idx)
      row.height = 20
      row.values = [
        idx + 1,
        s.nisn,
        s.nipd || '-',
        s.nama,
        s.kelas,
        s.jk,
        babVal !== null ? babVal : '-',
        pstsVal !== null ? pstsVal : '-',
        psasVal !== null ? psasVal : '-',
        finalVal !== null ? finalVal : '-',
        predikat,
        statusKkm,
        rankKelas !== null ? rankKelas : '-',
        rankTkt !== null ? rankTkt : '-'
      ]

      const baseFill = idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF'
      row.eachCell((cell, col) => {
        cell.font = { name: 'Calibri', size: 10, bold: col === 4 || col === 10 || col === 11 }
        cell.alignment = { horizontal: col === 4 ? 'left' : 'center', vertical: 'middle' }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: baseFill } }
        cell.border = BORDER_THIN

        if (col >= 7 && col <= 10 && typeof cell.value === 'number') {
          cell.numFmt = numFmt
        }
        if ((col === 10 || col === 12) && finalVal !== null) {
          if (finalVal < kkm) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FEE2E2' } }
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'B91C1C' } }
          } else if (col === 10 && finalVal >= 90) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'DCFCE7' } }
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: '15803D' } }
          } else if (col === 12) {
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: '15803D' } }
          }
        }
      })
    })

    const dataEndRow = dataStartRow + filteredStudents.length - 1
    let nextRowIdx = dataEndRow + 1

    if (filteredStudents.length > 0) {
      const footerSpecs = [
        {
          label: 'RATA-RATA MAPEL',
          g: { formula: `IFERROR(AVERAGE(G${dataStartRow}:G${dataEndRow}),"-")` },
          h: { formula: `IFERROR(AVERAGE(H${dataStartRow}:H${dataEndRow}),"-")` },
          i: { formula: `IFERROR(AVERAGE(I${dataStartRow}:I${dataEndRow}),"-")` },
          j: { formula: `IFERROR(AVERAGE(J${dataStartRow}:J${dataEndRow}),"-")` },
          fmt: numFmt,
          fill: 'E2E8F0'
        },
        {
          label: 'NILAI TERTINGGI',
          g: '', h: '', i: '',
          j: { formula: `IFERROR(MAX(J${dataStartRow}:J${dataEndRow}),"-")` },
          fmt: numFmt,
          fill: 'F1F5F9'
        },
        {
          label: 'NILAI TERENDAH',
          g: '', h: '', i: '',
          j: { formula: `IFERROR(MIN(J${dataStartRow}:J${dataEndRow}),"-")` },
          fmt: numFmt,
          fill: 'F1F5F9'
        },
        {
          label: `JUMLAH TUNTAS (≥ KKM ${kkm})`,
          g: '', h: '', i: '',
          j: { formula: `COUNTIF(J${dataStartRow}:J${dataEndRow},">="&${kkm})` },
          fmt: '0',
          fill: 'ECFDF5'
        },
        {
          label: `JUMLAH REMEDIAL (< KKM ${kkm})`,
          g: '', h: '', i: '',
          j: { formula: `COUNTIF(J${dataStartRow}:J${dataEndRow},"<"&${kkm})` },
          fmt: '0',
          fill: 'FEF2F2'
        },
        {
          label: '% KETUNTASAN',
          g: '', h: '', i: '',
          j: { formula: `IFERROR(COUNTIF(J${dataStartRow}:J${dataEndRow},">="&${kkm})/COUNT(J${dataStartRow}:J${dataEndRow}),0)` },
          fmt: '0.0%',
          fill: 'E2E8F0',
          isLast: true
        }
      ]

      footerSpecs.forEach((spec, fi) => {
        const r = ws.getRow(nextRowIdx + fi)
        r.height = 20
        ws.mergeCells(`A${r.number}:F${r.number}`)
        r.getCell(1).value = spec.label
        r.getCell(7).value = spec.g
        r.getCell(8).value = spec.h
        r.getCell(9).value = spec.i
        r.getCell(10).value = spec.j
        for (let c = 1; c <= 14; c++) {
          const cell = r.getCell(c)
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: '0F172A' } }
          cell.alignment = { horizontal: c <= 6 ? 'right' : 'center', vertical: 'middle' }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: spec.fill } }
          cell.border = spec.isLast ? BORDER_SUMMARY : BORDER_THIN
          if ((c === 10 || (c >= 7 && c <= 9 && spec.g)) && cell.value) {
            cell.numFmt = spec.fmt
          }
        }
      })
      nextRowIdx += footerSpecs.length
    }

    // Mini-Table Ringkasan Per Kelas (jika lebih dari 1 kelas)
    if (targetClasses.length > 1) {
      nextRowIdx += 2
      const titleRow = ws.getRow(nextRowIdx)
      titleRow.height = 22
      ws.mergeCells(`A${nextRowIdx}:J${nextRowIdx}`)
      titleRow.getCell(1).value = `RINGKASAN ${String(m.singkatan || m.nama).toUpperCase()} PER KELAS`
      titleRow.getCell(1).font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFF' } }
      titleRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' }
      titleRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F3460' } }

      nextRowIdx += 1
      const sumHead = ws.getRow(nextRowIdx)
      sumHead.height = 24
      sumHead.values = ['No', 'Kelas', 'Siswa Dinilai', 'Rata-rata', 'Tertinggi', 'Terendah', 'Tuntas', 'Remedial', '% Tuntas', 'Nilai Tertinggi (Siswa)']
      sumHead.eachCell(cell => {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E293B' } }
        cell.border = BORDER_HEADER
      })

      targetClasses.forEach((kls, ci) => {
        const classStudents = filteredStudents.filter(s => s.kelas === kls)
        const scored = classStudents
          .map(s => ({ nama: s.nama, score: s.mapelScores?.[m.id] }))
          .filter(x => x.score !== null && x.score !== undefined && !isNaN(Number(x.score)))
          .map(x => ({ nama: x.nama, score: Number(x.score) }))
          .sort((a, b) => b.score - a.score)

        const cCount = scored.length
        const cAvg = cCount > 0 ? roundStat(scored.reduce((a, b) => a + b.score, 0) / cCount) : '-'
        const cHigh = cCount > 0 ? roundStat(scored[0].score) : '-'
        const cLow = cCount > 0 ? roundStat(scored[scored.length - 1].score) : '-'
        const cTuntas = scored.filter(x => x.score >= kkm).length
        const cRem = scored.filter(x => x.score < kkm).length
        const cPct = cCount > 0 ? `${Math.round((cTuntas / cCount) * 100)}%` : '0%'
        const topLabel = cCount > 0 ? `${scored[0].nama} (${roundStat(scored[0].score)})` : '-'

        const sr = ws.getRow(nextRowIdx + 1 + ci)
        sr.height = 20
        sr.values = [ci + 1, kls, cCount, cAvg, cHigh, cLow, cTuntas, cRem, cPct, topLabel]
        sr.eachCell((cell, col) => {
          cell.font = { name: 'Calibri', size: 10, bold: col === 2 || col === 4 || col === 9 }
          cell.alignment = { horizontal: col === 10 ? 'left' : 'center', vertical: 'middle' }
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ci % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } }
          cell.border = BORDER_THIN
          if (col >= 4 && col <= 6 && typeof cell.value === 'number') {
            cell.numFmt = numFmt
          }
          if (col === 8 && cRem > 0) {
            cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'B91C1C' } }
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FEE2E2' } }
          }
        })
      })
    }

    ;[5, 14, 10, 30, 8, 6, 11, 10, 10, 12, 10, 12, 12, 15].forEach((w, i) => { ws.getColumn(i + 1).width = w })
  }

  // ── SHEET BONUS: ENGLISH PLUS (PROGRAM KHUSUS NON-EKSKUL) ────────────────
  if (onProgress) onProgress('Menyusun Sheet English Plus...', 93)
  const epSheetName = sanitizeSheetName('English Plus')
  const wsEp = wb.addWorksheet(epSheetName, {
    views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
    pageSetup: { orientation: 'portrait', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:4' }
  })

  wsEp.mergeCells('A1:G1')
  wsEp.getCell('A1').value = `PROGRAM KHUSUS (NON-EKSKUL): ENGLISH PLUS — ${sekolah}`
  wsEp.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } }
  wsEp.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
  wsEp.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F3460' } }
  wsEp.getRow(1).height = 28

  wsEp.mergeCells('A2:G2')
  wsEp.getCell('A2').value = `Semester ${semNo} • Tahun Ajaran ${tahunAjaran} • Cakupan: ${scopeLabel}`
  wsEp.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: '334155' } }
  wsEp.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }
  wsEp.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } }
  wsEp.getRow(2).height = 19

  const epHead = wsEp.getRow(4)
  epHead.values = ['No', 'NISN', 'NIPD', 'Nama Siswa', 'Kelas', 'L/P', 'Predikat English Plus']
  epHead.height = 25
  epHead.eachCell(cell => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E293B' } }
    cell.border = BORDER_HEADER
  })

  const epCounts = { 'A': 0, 'A-': 0, 'B+': 0, 'B': 0, 'B-': 0, 'C+': 0, 'C': 0, 'D': 0, 'Belum Dinilai': 0 }
  filteredStudents.forEach((s, idx) => {
    const rawEp = s.ekskulDetail?.englishPlus || ''
    const normEp = String(rawEp).trim().toUpperCase().replace(/\s+/g, '')
    if (normEp && Object.prototype.hasOwnProperty.call(epCounts, normEp)) {
      epCounts[normEp] += 1
    } else if (!normEp) {
      epCounts['Belum Dinilai'] += 1
    }

    const r = wsEp.getRow(5 + idx)
    r.height = 20
    r.values = [idx + 1, s.nisn, s.nipd || '-', s.nama, s.kelas, s.jk, rawEp || '-']
    r.eachCell((cell, col) => {
      cell.font = { name: 'Calibri', size: 10, bold: col === 4 || col === 7 }
      cell.alignment = { horizontal: col === 4 ? 'left' : 'center', vertical: 'middle' }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } }
      cell.border = BORDER_THIN
    })
  })

  const epDistStart = 6 + filteredStudents.length
  const epDistTitle = wsEp.getRow(epDistStart)
  epDistTitle.height = 22
  wsEp.mergeCells(`A${epDistStart}:D${epDistStart}`)
  epDistTitle.getCell(1).value = 'REKAP DISTRIBUSI PREDIKAT ENGLISH PLUS'
  epDistTitle.getCell(1).font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFF' } }
  epDistTitle.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' }
  epDistTitle.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F3460' } }

  Object.entries(epCounts).forEach(([pred, cnt], pi) => {
    const dr = wsEp.getRow(epDistStart + 1 + pi)
    dr.height = 19
    dr.getCell(1).value = pred
    dr.getCell(2).value = cnt
    dr.getCell(3).value = filteredStudents.length > 0 ? `${Math.round((cnt / filteredStudents.length) * 100)}%` : '0%'
    ;[1, 2, 3].forEach(c => {
      const cell = dr.getCell(c)
      cell.font = { name: 'Calibri', size: 10, bold: c === 1 }
      cell.alignment = { horizontal: c === 1 ? 'left' : 'center', vertical: 'middle' }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: pi % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } }
      cell.border = BORDER_THIN
    })
  })
  ;[5, 14, 10, 32, 8, 6, 22].forEach((w, i) => { wsEp.getColumn(i + 1).width = w })

  const scopeTag = selectedKelas !== 'ALL'
    ? `Kelas_${selectedKelas}`
    : selectedTingkat !== 'ALL'
    ? `Tingkat_${selectedTingkat}`
    : 'Seluruh_Sekolah'
  const filename = `Leger_Per_Mapel_${scopeTag}_Sem${semNo}_${String(tahunAjaran).replace(/[\/\s]+/g, '_')}.xlsx`
  if (onProgress) onProgress('Menulis file Excel...', 97)
  const buffer = await wb.xlsx.writeBuffer()
  await downloadFile(buffer, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  if (onProgress) onProgress('Berhasil diunduh!', 100)
}

/**
 * Cetak / Download PDF Master Leger Resmi Landscape A4 (pure jsPDF, nol dependency tambahan)
 */
export async function exportMasterLegerPdf({ dataset, scope = 'kelas', selectedTingkat = 'ALL', selectedKelas = 'ALL', decimalPlaces = 2 }) {
  const safeDecimals = Math.max(0, Math.min(4, Number.isFinite(Number(decimalPlaces)) ? Number(decimalPlaces) : 2))
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const semNo = dataset.semester?.nomor || '-'
  const kkm = dataset.kkm || 75

  const targetClasses =
    scope === 'kelas' && selectedKelas !== 'ALL'
      ? dataset.classes.filter(c => c === selectedKelas)
      : scope === 'grade' && selectedTingkat !== 'ALL'
      ? dataset.classes.filter(c => c.replace(/\D/g, '') === selectedTingkat)
      : dataset.classes

  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const marginX = 8
  const usableW = pageW - marginX * 2

  targetClasses.forEach((kelas, cIdx) => {
    const list = dataset.rowsByClass[kelas] || []
    if (list.length === 0) return
    if (cIdx > 0) doc.addPage()

    const cs = dataset.classSummaries.find(c => c.kelas === kelas)

    const drawHeader = () => {
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(12)
      doc.setTextColor(15, 52, 96)
      doc.text('LEGER NILAI HASIL BELAJAR PESERTA DIDIK — SMP BUDI MULIA JAKARTA', pageW / 2, 11, { align: 'center' })
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8)
      doc.setTextColor(71, 85, 105)
      doc.text(
        `Kelas: ${kelas}  |  Wali Kelas: ${cs?.waliKelas || '-'}  |  Semester: ${semNo}  |  TA: ${dataset.tahunAjaran}  |  KKM: ${kkm}`,
        pageW / 2,
        16,
        { align: 'center' }
      )
    }

    const fixedLeft = [
      { label: 'No', w: 7, align: 'center' },
      { label: 'NISN', w: 18, align: 'center' },
      { label: 'Nama Siswa', w: 40, align: 'left' },
      { label: 'L/P', w: 6.5, align: 'center' }
    ]
    const fixedRight = [
      { label: 'Jml', w: 11, align: 'center' },
      { label: 'Rerata', w: 11, align: 'center' },
      { label: 'Prd', w: 7, align: 'center' },
      { label: 'Rnk', w: 7.5, align: 'center' },
      { label: 'S/I/A', w: 11, align: 'center' },
      { label: '<KKM', w: 8.5, align: 'center' }
    ]
    const fixedSum = [...fixedLeft, ...fixedRight].reduce((a, b) => a + b.w, 0)
    const mapelCount = Math.max(1, dataset.mapels.length)
    const mapelW = Math.max(8, (usableW - fixedSum) / mapelCount)
    const cols = [
      ...fixedLeft,
      ...dataset.mapels.map(m => ({ label: (m.singkatan || m.nama).slice(0, 6), w: mapelW, align: 'center', isMapel: true })),
      ...fixedRight
    ]

    const drawTableHead = (y) => {
      let x = marginX
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(6.5)
      cols.forEach(col => {
        doc.setFillColor(15, 52, 96)
        doc.setDrawColor(203, 213, 225)
        doc.rect(x, y, col.w, 6.5, 'FD')
        doc.setTextColor(255, 255, 255)
        doc.text(col.label, x + col.w / 2, y + 4.3, { align: 'center' })
        x += col.w
      })
      return y + 6.5
    }

    drawHeader()
    let y = drawTableHead(19.5)
    const rowH = 5.0

    const allRows = [
      ...list.map((s, idx) => ({
        isSummary: false,
        cells: [
          String(idx + 1),
          String(s.nisn),
          String(s.nama).slice(0, 26),
          String(s.jk),
          ...dataset.mapels.map(m => (s.mapelScores[m.id] !== null && s.mapelScores[m.id] !== undefined ? String(s.mapelScores[m.id]) : '-')),
          s.totalScore !== null ? Number(s.totalScore).toFixed(safeDecimals) : '-',
          s.avgScore !== null ? Number(s.avgScore).toFixed(safeDecimals) : '-',
          String(s.predikat),
          s.rankKelas ? String(s.rankKelas) : '-',
          `${s.sakit}/${s.izin}/${s.alpha}`,
          String(s.belowKkmCount)
        ]
      })),
      {
        isSummary: true,
        cells: [
          '', '', 'RATA-RATA KELAS', '',
          ...dataset.mapels.map(m => (cs?.mapelAvgs?.[m.id] !== null && cs?.mapelAvgs?.[m.id] !== undefined ? Number(cs.mapelAvgs[m.id]).toFixed(safeDecimals) : '-')),
          '', cs?.avgKelas !== null && cs?.avgKelas !== undefined ? Number(cs.avgKelas).toFixed(safeDecimals) : '-', '', '', '', `${cs?.tuntasPercent ?? 0}%`
        ]
      }
    ]

    allRows.forEach((rowObj, rIdx) => {
      if (y + rowH > pageH - 12) {
        doc.addPage()
        drawHeader()
        y = drawTableHead(19.5)
      }
      let x = marginX
      cols.forEach((col, ci) => {
        const val = rowObj.cells[ci]
        let fill = rowObj.isSummary ? [226, 232, 240] : (rIdx % 2 === 1 ? [248, 250, 252] : [255, 255, 255])
        let txtColor = [15, 23, 42]
        let bold = rowObj.isSummary

        if (!rowObj.isSummary && col.isMapel && val !== '-') {
          const num = Number(val)
          if (!isNaN(num)) {
            if (num < kkm) { fill = [254, 226, 226]; txtColor = [185, 28, 28]; bold = true }
            else if (num >= 90) { fill = [220, 252, 231]; txtColor = [21, 128, 61]; bold = true }
          }
        }

        doc.setFillColor(fill[0], fill[1], fill[2])
        doc.setDrawColor(203, 213, 225)
        doc.rect(x, y, col.w, rowH, 'FD')
        doc.setFont('helvetica', bold ? 'bold' : 'normal')
        doc.setFontSize(6.3)
        doc.setTextColor(txtColor[0], txtColor[1], txtColor[2])
        if (col.align === 'left') {
          doc.text(val, x + 1.2, y + 3.4)
        } else {
          doc.text(val, x + col.w / 2, y + 3.4, { align: 'center' })
        }
        x += col.w
      })
      y += rowH
    })

    // Blok Tanda Tangan
    if (y + 24 > pageH - 6) {
      doc.addPage()
      y = 18
    } else {
      y += 6
    }
    const todayStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.5)
    doc.setTextColor(15, 23, 42)
    doc.text('Mengetahui,', 24, y)
    doc.text('Kepala Sekolah', 24, y + 4.5)
    doc.setFont('helvetica', 'bold')
    doc.text(dataset.kepalaSekolah || 'Kepala Sekolah', 24, y + 18)

    doc.setFont('helvetica', 'normal')
    doc.text(`Jakarta, ${todayStr}`, pageW - 76, y)
    doc.text(`Wali Kelas ${kelas}`, pageW - 76, y + 4.5)
    doc.setFont('helvetica', 'bold')
    doc.text(cs?.waliKelas || '________________________', pageW - 76, y + 18)
  })

  const scopeTag = scope === 'kelas' && selectedKelas !== 'ALL' ? `Kelas_${selectedKelas}` : scope === 'grade' && selectedTingkat !== 'ALL' ? `Tingkat_${selectedTingkat}` : 'Seluruh_Sekolah'
  doc.save(`Master_Leger_${scopeTag}_Sem${semNo}.pdf`)
}

/**
 * Ambil peta No. Ujian (Kode Ujian) dari konfigurasi Kartu Ujian sekolah (kartu_ujian_code_config)
 * agar 100% identik dengan Kartu Peserta Ujian siswa.
 */
async function buildNoUjianMapForStudents(studentRows = [], tahunAjaran = '') {
  let codeConfig = null
  try {
    const { data } = await supabase
      .from('pengaturan_sekolah')
      .select('setting_value')
      .eq('setting_key', 'kartu_ujian_code_config')
      .maybeSingle()
    if (data?.setting_value) {
      codeConfig = typeof data.setting_value === 'string'
        ? JSON.parse(data.setting_value)
        : data.setting_value
    }
  } catch (e) {
    console.warn('[TopXExport] Gagal memuat kartu_ujian_code_config dari Supabase:', e)
  }

  if (!codeConfig && typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem('kartu_ujian_code_config')
      if (saved) codeConfig = JSON.parse(saved)
    } catch {}
  }

  let pattern = DEFAULT_EXAM_CODE_PATTERN
  if (codeConfig && typeof codeConfig === 'object') {
    const parts = [codeConfig.part1, codeConfig.part2, codeConfig.part3, codeConfig.part4]
      .filter(p => p && p !== 'none')
    if (parts.length > 0) {
      pattern = parts.join(codeConfig.separator || '')
    }
  }

  const ranked = calculateStudentExamRanks(studentRows, pattern, {
    activeTaName: tahunAjaran || '2026/2027'
  })

  const map = {}
  ranked.forEach(item => {
    const nisn = String(item.nisn || item.rawStudent?.nisn || '').trim()
    if (nisn && item.kodeUjian) {
      map[nisn] = item.kodeUjian
    }
  })
  return map
}

const DEFAULT_TOPX_RANK_CONFIG = {
  order: ['poin', 'presensi', 'ekskul'],
  enabled: { poin: true, presensi: true, ekskul: true },
  noTies: true
}

const parseTopXEkskulVal = (raw) => {
  if (raw === null || raw === undefined) return 0
  const s = String(raw).trim().toUpperCase()
  if (!s || s === '-' || s === '—') return 0
  const num = Number(s)
  if (!Number.isNaN(num)) {
    if (num >= 90) return 4
    if (num >= 80) return 3
    if (num >= 70) return 2
    if (num >= 60) return 1
    return num > 0 ? 0.5 : 0
  }
  if (s === 'A' || s === 'SB' || s.includes('SANGAT BAIK')) return 4
  if (s === 'B' || s === 'BAIK') return 3
  if (s === 'C' || s.includes('CUKUP')) return 2
  if (s === 'D' || s.includes('KURANG')) return 1
  return 0
}

const getTopXEkskulScore = (r) => {
  const det = r?.ekskulDetail || {}
  return parseTopXEkskulVal(det.pramuka) + parseTopXEkskulVal(det.utamaNilai)
}

const getTopXPresensiPenalty = (r) => {
  return (Number(r?.alpha) || 0) * 10000 + (Number(r?.izin) || 0) * 100 + (Number(r?.sakit) || 0)
}

const compareTopXStudents = (a, b, rankConfig = DEFAULT_TOPX_RANK_CONFIG) => {
  const avgDiff = (b.avgScore ?? -1) - (a.avgScore ?? -1)
  if (avgDiff !== 0) return avgDiff
  const totalDiff = (b.totalScore ?? -1) - (a.totalScore ?? -1)
  if (totalDiff !== 0) return totalDiff

  const order = Array.isArray(rankConfig?.order) ? rankConfig.order : DEFAULT_TOPX_RANK_CONFIG.order
  const enabled = rankConfig?.enabled || DEFAULT_TOPX_RANK_CONFIG.enabled
  for (const key of order) {
    if (!enabled[key]) continue
    if (key === 'poin') {
      const diff = (b.totalPoin ?? -9999) - (a.totalPoin ?? -9999)
      if (diff !== 0) return diff
    } else if (key === 'presensi') {
      const diff = getTopXPresensiPenalty(a) - getTopXPresensiPenalty(b)
      if (diff !== 0) return diff
    } else if (key === 'ekskul') {
      const diff = getTopXEkskulScore(b) - getTopXEkskulScore(a)
      if (diff !== 0) return diff
    }
  }
  return String(a.nama || '').localeCompare(String(b.nama || ''), 'id')
}

const buildTopXTieKey = (r, decimalPlaces, rankConfig = DEFAULT_TOPX_RANK_CONFIG) => {
  const parts = [
    Number(r.avgScore).toFixed(decimalPlaces),
    Number(r.totalScore ?? 0).toFixed(decimalPlaces)
  ]
  const order = Array.isArray(rankConfig?.order) ? rankConfig.order : DEFAULT_TOPX_RANK_CONFIG.order
  const enabled = rankConfig?.enabled || DEFAULT_TOPX_RANK_CONFIG.enabled
  for (const key of order) {
    if (!enabled[key]) continue
    if (key === 'poin') parts.push(`p:${r.totalPoin ?? -9999}`)
    else if (key === 'presensi') parts.push(`a:${getTopXPresensiPenalty(r)}`)
    else if (key === 'ekskul') parts.push(`e:${getTopXEkskulScore(r)}`)
  }
  return parts.join('|')
}

/**
 * Export Peringkat X Besar (Per Kelas atau Per Tingkat) Format Formal Sekolah (.xlsx)
 * - Hitung ulang JML, Rata-rata, Predikat, dan Rank hanya berdasarkan mapel terpilih
 * - Kolom: NO, NISN, NO. UJIAN, NAMA SISWA, KELAS, [Mapel terpilih...], JML, RATA-RATA, PREDIKAT, RANK
 * - Kop resmi sekolah, border formal, rumus Excel aktif, dan blok tanda tangan siap cetak A4 Landscape
 */
export async function exportTopXExcel({
  dataset,
  mode = 'per_kelas', // 'per_kelas' | 'per_tingkat'
  topN = 10,
  selectedMapelIds = [],
  selectedTingkat = 'ALL',
  selectedKelas = 'ALL',
  decimalPlaces = 2,
  rankConfig = DEFAULT_TOPX_RANK_CONFIG,
  onProgress
}) {
  if (!dataset) throw new Error('Dataset Master Leger belum tersedia.')

  const safeTopN = Math.max(1, Math.min(500, parseInt(topN, 10) || 10))
  const safeDecimals = Math.max(0, Math.min(4, Number.isFinite(Number(decimalPlaces)) ? Number(decimalPlaces) : 2))
  const numFmt = safeDecimals === 0 ? '0' : `0.${'0'.repeat(safeDecimals)}`
  const kkm = Number(dataset.kkm) || 75

  const mapelPool = dataset.mapels || []
  const selectedIdSet = new Set(selectedMapelIds || [])
  const activeMapels = selectedIdSet.size > 0
    ? mapelPool.filter(m => selectedIdSet.has(m.id))
    : mapelPool

  if (activeMapels.length === 0) {
    throw new Error('Pilih minimal 1 mata pelajaran sebelum melakukan export.')
  }

  if (onProgress) onProgress('Memuat No. Ujian siswa...', 15)
  const noUjianMap = await buildNoUjianMapForStudents(dataset.studentRows || [], dataset.tahunAjaran)

  if (onProgress) onProgress('Menghitung ulang peringkat X besar...', 35)
  const recomputedRows = (dataset.studentRows || []).map(r => {
    let totalScore = 0
    let scoredCount = 0
    const mapelScores = {}
    for (const m of activeMapels) {
      const sc = r.mapelScores?.[m.id]
      if (sc !== null && sc !== undefined && !Number.isNaN(Number(sc))) {
        const val = Number(sc)
        mapelScores[m.id] = val
        totalScore += val
        scoredCount++
      } else {
        mapelScores[m.id] = null
      }
    }
    const avgScoreRaw = scoredCount > 0 ? totalScore / scoredCount : null
    const avgScore = avgScoreRaw !== null ? +avgScoreRaw.toFixed(safeDecimals) : null
    const predikat = avgScore === null
      ? '-'
      : avgScore >= 90 ? 'A'
      : avgScore >= 80 ? 'B'
      : avgScore >= 70 ? 'C'
      : avgScore >= 60 ? 'D' : 'E'

    return {
      ...r,
      noUjian: noUjianMap[String(r.nisn || '').trim()] || r.nipd || '-',
      selectedMapelScores: mapelScores,
      totalScore: scoredCount > 0 ? +totalScore.toFixed(safeDecimals) : null,
      avgScore,
      scoredCount,
      predikat
    }
  })

  const rankAndSliceTop = (rows) => {
    const scored = rows
      .filter(r => r.avgScore !== null)
      .sort((a, b) => compareTopXStudents(a, b, rankConfig))

    if (rankConfig?.noTies !== false) {
      const withRank = scored.map((r, idx) => ({ ...r, computedRank: idx + 1 }))
      return { totalDinilai: scored.length, topRows: withRank.slice(0, safeTopN) }
    } else {
      const rankMap = new Map()
      const withRank = scored.map((r, idx) => {
        const k = buildTopXTieKey(r, safeDecimals, rankConfig)
        if (!rankMap.has(k)) rankMap.set(k, idx + 1)
        return { ...r, computedRank: rankMap.get(k) }
      })
      return { totalDinilai: scored.length, topRows: withRank.filter(r => r.computedRank <= safeTopN) }
    }
  }

  const waliByClass = {}
  ;(dataset.classSummaries || []).forEach(cs => {
    if (cs?.kelas) waliByClass[cs.kelas] = cs.waliKelas || '-'
  })

  const gradeRoman = { '7': 'VII', '8': 'VIII', '9': 'IX' }
  const groups = []

  if (mode === 'per_kelas') {
    let targetClasses = [...(dataset.classes || [])].sort(sortKelasNatural)
    if (selectedTingkat !== 'ALL') {
      targetClasses = targetClasses.filter(c => c.replace(/\D/g, '') === selectedTingkat)
    }
    if (selectedKelas !== 'ALL') {
      targetClasses = targetClasses.filter(c => c === selectedKelas)
    }
    targetClasses.forEach(kelas => {
      const classRows = recomputedRows.filter(r => r.kelas === kelas)
      const { totalDinilai, topRows } = rankAndSliceTop(classRows)
      groups.push({
        key: kelas,
        sheetLabel: kelas,
        title: `KELAS ${kelas}`,
        subtitle: `Wali Kelas: ${waliByClass[kelas] || '-'}  •  Menampilkan ${topRows.length} terbaik dari ${totalDinilai} siswa dinilai`,
        waliKelas: waliByClass[kelas] || '',
        totalDinilai,
        rows: topRows
      })
    })
  } else {
    let targetGrades = [...(dataset.grades || [])].sort((a, b) => Number(a) - Number(b))
    if (selectedTingkat !== 'ALL') {
      targetGrades = targetGrades.filter(g => g === selectedTingkat)
    }
    targetGrades.forEach(grade => {
      const gradeRows = recomputedRows.filter(r => r.tingkat === grade)
      const { totalDinilai, topRows } = rankAndSliceTop(gradeRows)
      const rom = gradeRoman[grade] || grade
      groups.push({
        key: `Kelas_${grade}`,
        sheetLabel: `Kelas ${grade}`,
        title: `TINGKAT KELAS ${rom} (${grade})`,
        subtitle: `Menampilkan ${topRows.length} peringkat paralel terbaik dari ${totalDinilai} siswa dinilai`,
        waliKelas: '',
        totalDinilai,
        rows: topRows
      })
    })
  }

  if (groups.length === 0) {
    throw new Error('Tidak ada kelas/tingkat yang sesuai dengan filter yang dipilih.')
  }

  if (onProgress) onProgress('Menyusun workbook Excel formal...', 60)
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'eBudiMulia - Kurikulum SMP Budi Mulia Jakarta'
  wb.created = new Date()

  const semNo = dataset.semester?.nomor || '-'
  const tahunAjaran = dataset.tahunAjaran || '-'
  const sekolah = 'SMP BUDI MULIA JAKARTA'
  const todayStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })

  const colLetter = (n) => {
    let s = ''
    let num = n
    while (num > 0) {
      const m = (num - 1) % 26
      s = String.fromCharCode(65 + m) + s
      num = Math.floor((num - 1) / 26)
    }
    return s
  }

  const sanitizeSheetName = (name) => {
    return String(name || 'Sheet').replace(/[\\/*?:[\]]/g, '').trim().slice(0, 31)
  }

  // Layout kolom:
  // 1: NO, 2: NISN, 3: NO. UJIAN, 4: NAMA SISWA, 5: KELAS,
  // 6 .. (5+M): Mapel terpilih,
  // 5+M+1: JML, 5+M+2: RATA-RATA, 5+M+3: PREDIKAT, 5+M+4: RANK
  const mapelCount = activeMapels.length
  const firstMapelCol = 6
  const lastMapelCol = 5 + mapelCount
  const colJml = lastMapelCol + 1
  const colRata = lastMapelCol + 2
  const colPred = lastMapelCol + 3
  const colRank = lastMapelCol + 4
  const totalCols = colRank
  const lastColLtr = colLetter(totalCols)

  const BORDER_CELL = {
    top: { style: 'thin', color: { argb: '94A3B8' } },
    bottom: { style: 'thin', color: { argb: '94A3B8' } },
    left: { style: 'thin', color: { argb: '94A3B8' } },
    right: { style: 'thin', color: { argb: '94A3B8' } }
  }
  const BORDER_HDR = {
    top: { style: 'medium', color: { argb: '0F294A' } },
    bottom: { style: 'medium', color: { argb: '0F294A' } },
    left: { style: 'thin', color: { argb: '334155' } },
    right: { style: 'thin', color: { argb: '334155' } }
  }
  const BORDER_FOOTER = {
    top: { style: 'thin', color: { argb: '0F294A' } },
    bottom: { style: 'double', color: { argb: '0F294A' } },
    left: { style: 'thin', color: { argb: '64748B' } },
    right: { style: 'thin', color: { argb: '64748B' } }
  }

  const setupColumnWidths = (ws) => {
    ws.getColumn(1).width = 5.5   // NO
    ws.getColumn(2).width = 14.5  // NISN
    ws.getColumn(3).width = 15.5  // NO. UJIAN
    ws.getColumn(4).width = 30    // NAMA SISWA
    ws.getColumn(5).width = 8.5   // KELAS
    for (let i = 0; i < mapelCount; i++) {
      const lbl = String(activeMapels[i].singkatan || activeMapels[i].nama || '')
      ws.getColumn(firstMapelCol + i).width = Math.max(9.5, Math.min(13, lbl.length + 3))
    }
    ws.getColumn(colJml).width = 10.5
    ws.getColumn(colRata).width = 11.5
    ws.getColumn(colPred).width = 10
    ws.getColumn(colRank).width = 8.5
  }

  const writeFormalKop = (ws, titleLine, subLine) => {
    ws.mergeCells(`A1:${lastColLtr}1`)
    ws.getCell('A1').value = sekolah
    ws.getCell('A1').font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFF' } }
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F294A' } }
    ws.getRow(1).height = 28

    ws.mergeCells(`A2:${lastColLtr}2`)
    ws.getCell('A2').value = titleLine
    ws.getCell('A2').font = { name: 'Calibri', size: 11.5, bold: true, color: { argb: 'FFFFFF' } }
    ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E3A5F' } }
    ws.getRow(2).height = 22

    ws.mergeCells(`A3:${lastColLtr}3`)
    ws.getCell('A3').value = subLine
    ws.getCell('A3').font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: '1E293B' } }
    ws.getCell('A3').alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell('A3').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'F1F5F9' } }
    ws.getRow(3).height = 19

    ws.mergeCells(`A4:${lastColLtr}4`)
    ws.getCell('A4').value = `Mata Pelajaran (${mapelCount}): ${activeMapels.map(m => m.singkatan || m.nama).join(' • ')}`
    ws.getCell('A4').font = { name: 'Calibri', size: 9, color: { argb: '334155' } }
    ws.getCell('A4').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    ws.getCell('A4').border = { bottom: { style: 'double', color: { argb: '0F294A' } } }
    ws.getRow(4).height = 19
  }

  const writeTableHeaders = (ws, rowIdx) => {
    const headers = [
      'NO',
      'NISN',
      'NO. UJIAN',
      'NAMA SISWA',
      'KELAS',
      ...activeMapels.map(m => String(m.singkatan || m.nama || '').toUpperCase()),
      'JML',
      'RATA-RATA',
      'PREDIKAT',
      'RANK'
    ]
    const hr = ws.getRow(rowIdx)
    hr.values = headers
    hr.height = 26
    hr.eachCell((cell, colNumber) => {
      const isSummaryCol = colNumber >= colJml
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFF' } }
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: isSummaryCol ? '0F294A' : '1E3A5F' }
      }
      cell.border = BORDER_HDR
    })
  }

  const writeGroupBlock = (ws, group, startRow, showGroupBanner = true) => {
    let curRow = startRow
    if (showGroupBanner) {
      ws.mergeCells(`A${curRow}:${lastColLtr}${curRow}`)
      const bannerCell = ws.getCell(`A${curRow}`)
      bannerCell.value = `${group.title}  —  ${group.subtitle}`
      bannerCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: '0F294A' } }
      bannerCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 }
      bannerCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } }
      bannerCell.border = {
        top: { style: 'thin', color: { argb: '0F294A' } },
        bottom: { style: 'thin', color: { argb: '0F294A' } },
        left: { style: 'medium', color: { argb: '0F294A' } },
        right: { style: 'thin', color: { argb: '94A3B8' } }
      }
      ws.getRow(curRow).height = 22
      curRow++
    }

    writeTableHeaders(ws, curRow)
    curRow++

    const firstDataRow = curRow
    const firstMapelLtr = colLetter(firstMapelCol)
    const lastMapelLtr = colLetter(lastMapelCol)

    if (group.rows.length === 0) {
      ws.mergeCells(`A${curRow}:${lastColLtr}${curRow}`)
      const emptyCell = ws.getCell(`A${curRow}`)
      emptyCell.value = 'Belum ada data nilai siswa untuk kelompok ini.'
      emptyCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: '64748B' } }
      emptyCell.alignment = { horizontal: 'center', vertical: 'middle' }
      emptyCell.border = BORDER_CELL
      ws.getRow(curRow).height = 21
      return curRow + 2
    }

    group.rows.forEach((stu, idx) => {
      const r = ws.getRow(curRow)
      r.height = 20

      const vals = [
        idx + 1,
        String(stu.nisn || '-'),
        String(stu.noUjian || '-'),
        stu.nama || '-',
        stu.kelas || '-',
        ...activeMapels.map(m => {
          const sc = stu.selectedMapelScores?.[m.id]
          return sc !== null && sc !== undefined ? +Number(sc).toFixed(safeDecimals) : null
        }),
        { formula: `SUM(${firstMapelLtr}${curRow}:${lastMapelLtr}${curRow})`, result: stu.totalScore ?? 0 },
        { formula: `IF(COUNT(${firstMapelLtr}${curRow}:${lastMapelLtr}${curRow})>0,AVERAGE(${firstMapelLtr}${curRow}:${lastMapelLtr}${curRow}),0)`, result: stu.avgScore ?? 0 },
        stu.predikat || '-',
        stu.computedRank
      ]
      r.values = vals

      const rankNum = stu.computedRank
      const rowBg = rankNum === 1
        ? 'FEF9C3'
        : rankNum === 2
        ? 'F1F5F9'
        : rankNum === 3
        ? 'FFEDD5'
        : idx % 2 === 1
        ? 'F8FAFC'
        : 'FFFFFF'

      r.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        if (colNumber > totalCols) return
        cell.border = BORDER_CELL
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } }

        const isNama = colNumber === 4
        const isTextId = colNumber === 2 || colNumber === 3
        const isMapel = colNumber >= firstMapelCol && colNumber <= lastMapelCol
        const isJml = colNumber === colJml
        const isRata = colNumber === colRata
        const isPred = colNumber === colPred
        const isRank = colNumber === colRank

        cell.alignment = {
          horizontal: isNama ? 'left' : 'center',
          vertical: 'middle',
          indent: isNama ? 1 : 0
        }

        if (isTextId) {
          cell.numFmt = '@'
        }

        if (isMapel) {
          const rawVal = cell.value
          if (typeof rawVal === 'number') {
            cell.numFmt = numFmt
            const below = rawVal < kkm
            cell.font = {
              name: 'Calibri',
              size: 9.5,
              bold: below,
              color: { argb: below ? 'B91C1C' : '0F172A' }
            }
          } else {
            cell.value = '-'
            cell.font = { name: 'Calibri', size: 9.5, color: { argb: '94A3B8' } }
          }
        } else if (isJml || isRata) {
          cell.numFmt = numFmt
          cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: '0F294A' } }
        } else if (isPred) {
          const pColor = stu.predikat === 'A' ? '15803D' : stu.predikat === 'B' ? '1D4ED8' : stu.predikat === 'C' ? 'B45309' : 'B91C1C'
          cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: pColor } }
        } else if (isRank) {
          cell.numFmt = '0'
          cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: rankNum <= 3 ? '92400E' : '0F294A' } }
        } else {
          cell.font = { name: 'Calibri', size: 9.5, bold: isNama || colNumber === 1, color: { argb: '0F172A' } }
        }
      })

      curRow++
    })

    const lastDataRow = curRow - 1

    // Baris Rata-rata Kelompok
    const avgRow = ws.getRow(curRow)
    avgRow.height = 22
    ws.mergeCells(`A${curRow}:E${curRow}`)
    ws.getCell(`A${curRow}`).value = `RATA-RATA ${group.rows.length} BESAR (${group.title})`
    for (let i = 0; i < mapelCount; i++) {
      const cIdx = firstMapelCol + i
      const ltr = colLetter(cIdx)
      const vals = group.rows.map(s => s.selectedMapelScores?.[activeMapels[i].id]).filter(v => v !== null && v !== undefined)
      const avgRes = vals.length > 0 ? +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(safeDecimals) : 0
      avgRow.getCell(cIdx).value = {
        formula: `IF(COUNT(${ltr}${firstDataRow}:${ltr}${lastDataRow})>0,AVERAGE(${ltr}${firstDataRow}:${ltr}${lastDataRow}),0)`,
        result: avgRes
      }
      avgRow.getCell(cIdx).numFmt = numFmt
    }
    const jmlLtr = colLetter(colJml)
    const rataLtr = colLetter(colRata)
    const avgJmlRes = group.rows.length > 0 ? +(group.rows.reduce((a, s) => a + (s.totalScore || 0), 0) / group.rows.length).toFixed(safeDecimals) : 0
    const avgRataRes = group.rows.length > 0 ? +(group.rows.reduce((a, s) => a + (s.avgScore || 0), 0) / group.rows.length).toFixed(safeDecimals) : 0
    avgRow.getCell(colJml).value = { formula: `AVERAGE(${jmlLtr}${firstDataRow}:${jmlLtr}${lastDataRow})`, result: avgJmlRes }
    avgRow.getCell(colJml).numFmt = numFmt
    avgRow.getCell(colRata).value = { formula: `AVERAGE(${rataLtr}${firstDataRow}:${rataLtr}${lastDataRow})`, result: avgRataRes }
    avgRow.getCell(colRata).numFmt = numFmt
    avgRow.getCell(colPred).value = '-'
    avgRow.getCell(colRank).value = '-'

    for (let c = 1; c <= totalCols; c++) {
      const cell = avgRow.getCell(c)
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: '0F294A' } }
      cell.alignment = { horizontal: c <= 5 ? 'right' : 'center', vertical: 'middle', indent: c <= 5 ? 1 : 0 }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } }
      cell.border = BORDER_FOOTER
    }

    return curRow + 2
  }

  const writeSignatureBlock = (ws, startRow, rightRoleTitle, rightPersonName) => {
    const leftEndCol = Math.max(4, Math.floor(totalCols * 0.42))
    const rightStartCol = Math.max(leftEndCol + 2, totalCols - 4)
    const leftEndLtr = colLetter(leftEndCol)
    const rightStartLtr = colLetter(rightStartCol)

    const r1 = startRow
    ws.mergeCells(`B${r1}:${leftEndLtr}${r1}`)
    ws.getCell(`B${r1}`).value = 'Mengetahui,'
    ws.getCell(`B${r1}`).font = { name: 'Calibri', size: 10, color: { argb: '1E293B' } }
    ws.getCell(`B${r1}`).alignment = { horizontal: 'center', vertical: 'middle' }

    ws.mergeCells(`${rightStartLtr}${r1}:${lastColLtr}${r1}`)
    ws.getCell(`${rightStartLtr}${r1}`).value = `Jakarta, ${todayStr}`
    ws.getCell(`${rightStartLtr}${r1}`).font = { name: 'Calibri', size: 10, color: { argb: '1E293B' } }
    ws.getCell(`${rightStartLtr}${r1}`).alignment = { horizontal: 'center', vertical: 'middle' }

    const r2 = startRow + 1
    ws.mergeCells(`B${r2}:${leftEndLtr}${r2}`)
    ws.getCell(`B${r2}`).value = 'Kepala SMP Budi Mulia Jakarta'
    ws.getCell(`B${r2}`).font = { name: 'Calibri', size: 10, bold: true, color: { argb: '0F172A' } }
    ws.getCell(`B${r2}`).alignment = { horizontal: 'center', vertical: 'middle' }

    ws.mergeCells(`${rightStartLtr}${r2}:${lastColLtr}${r2}`)
    ws.getCell(`${rightStartLtr}${r2}`).value = rightRoleTitle
    ws.getCell(`${rightStartLtr}${r2}`).font = { name: 'Calibri', size: 10, bold: true, color: { argb: '0F172A' } }
    ws.getCell(`${rightStartLtr}${r2}`).alignment = { horizontal: 'center', vertical: 'middle' }

    // Ruang tanda tangan 3 baris
    ws.getRow(startRow + 2).height = 18
    ws.getRow(startRow + 3).height = 18
    ws.getRow(startRow + 4).height = 18

    const rName = startRow + 5
    ws.mergeCells(`B${rName}:${leftEndLtr}${rName}`)
    ws.getCell(`B${rName}`).value = dataset.kepalaSekolah || '________________________'
    ws.getCell(`B${rName}`).font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: '0F172A' } }
    ws.getCell(`B${rName}`).alignment = { horizontal: 'center', vertical: 'middle' }

    ws.mergeCells(`${rightStartLtr}${rName}:${lastColLtr}${rName}`)
    ws.getCell(`${rightStartLtr}${rName}`).value = rightPersonName || '________________________'
    ws.getCell(`${rightStartLtr}${rName}`).font = { name: 'Calibri', size: 10, bold: true, underline: true, color: { argb: '0F172A' } }
    ws.getCell(`${rightStartLtr}${rName}`).alignment = { horizontal: 'center', vertical: 'middle' }

    if (dataset.nipKepalaSekolah) {
      const rNip = startRow + 6
      ws.mergeCells(`B${rNip}:${leftEndLtr}${rNip}`)
      ws.getCell(`B${rNip}`).value = `NIP. ${dataset.nipKepalaSekolah}`
      ws.getCell(`B${rNip}`).font = { name: 'Calibri', size: 9, color: { argb: '475569' } }
      ws.getCell(`B${rNip}`).alignment = { horizontal: 'center', vertical: 'middle' }
    }
  }

  const modeTitle = mode === 'per_kelas' ? 'PER KELAS' : 'PER TINGKAT'

  // 1. Jika lebih dari 1 kelompok, buat Sheet Rekap Gabungan sebagai sheet pertama
  if (groups.length > 1) {
    const wsRecap = wb.addWorksheet(sanitizeSheetName(`Rekap ${safeTopN} Besar`), {
      views: [{ state: 'frozen', ySplit: 4, showGridLines: true }],
      pageSetup: {
        orientation: 'landscape',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 }
      }
    })
    setupColumnWidths(wsRecap)
    writeFormalKop(
      wsRecap,
      `REKAPITULASI PERINGKAT ${safeTopN} BESAR ${modeTitle}`,
      `Semester ${semNo}  •  Tahun Ajaran ${tahunAjaran}  •  KKM: ${kkm}  •  Metode: ${dataset.metodeLabel || '-'}`
    )

    let nextRow = 6
    groups.forEach(group => {
      nextRow = writeGroupBlock(wsRecap, group, nextRow, true)
    })
    writeSignatureBlock(
      wsRecap,
      nextRow,
      'Wakil Kepala Sekolah Bidang Kurikulum',
      dataset.wakaKurikulum || '________________________'
    )
  }

  // 2. Buat Sheet individual formal siap cetak untuk tiap Kelas / Tingkat
  groups.forEach((group, gIdx) => {
    if (onProgress) {
      const pct = 65 + Math.round(((gIdx + 1) / groups.length) * 28)
      onProgress(`Menyusun sheet ${group.title}...`, pct)
    }
    const ws = wb.addWorksheet(sanitizeSheetName(`Top ${safeTopN} - ${group.sheetLabel}`), {
      views: [{ state: 'frozen', ySplit: 6, showGridLines: true }],
      pageSetup: {
        orientation: 'landscape',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 }
      }
    })
    setupColumnWidths(ws)
    writeFormalKop(
      ws,
      `DAFTAR PERINGKAT ${safeTopN} BESAR — ${group.title}`,
      `Semester ${semNo}  •  Tahun Ajaran ${tahunAjaran}  •  KKM: ${kkm}  •  ${group.subtitle}`
    )

    const nextRow = writeGroupBlock(ws, group, 6, false)
    const rightRole = mode === 'per_kelas' ? `Wali Kelas ${group.key}` : 'Wakil Kepala Sekolah Bidang Kurikulum'
    const rightName = mode === 'per_kelas' ? (group.waliKelas || '________________________') : (dataset.wakaKurikulum || '________________________')
    writeSignatureBlock(ws, nextRow, rightRole, rightName)
  })

  if (onProgress) onProgress('Menyimpan file Excel...', 96)
  const buffer = await wb.xlsx.writeBuffer()
  const modeFileTag = mode === 'per_kelas' ? 'PerKelas' : 'PerTingkat'
  const scopeTag = mode === 'per_kelas' && selectedKelas !== 'ALL'
    ? `Kelas_${selectedKelas}`
    : selectedTingkat !== 'ALL'
    ? `Tingkat_${selectedTingkat}`
    : 'Semua'
  await downloadFile(
    buffer,
    `Peringkat_${safeTopN}_Besar_${modeFileTag}_${scopeTag}_Sem${semNo}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )
}
