import { useState, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]

const POS_PKET_CATALOG_ID = 'bbee71cd-1424-4497-8795-54980b5ed0f9'
const REWARD_POINTS = 4

const POS_PKET2_CATALOG_ID = '0e9d7790-50d3-402d-bf31-fd1e6da66489'
const SEMESTER_REWARD_POINTS = 15

/**
 * Mengambil NISN siswa yang SUDAH menerima / mengajukan reward POS-PKET-2 (1 Semester)
 * pada tahun ajaran & semester tertentu.
 */
async function fetchClaimedSemesterNisnSet(tahunAjaranId, targetSemester) {
  const claimed = new Set()
  const pageSize = 1000

  const paginate = async (buildQuery, onRow) => {
    let from = 0
    while (true) {
      const { data, error } = await buildQuery().range(from, from + pageSize - 1)
      if (error) throw error
      if (!data || data.length === 0) break
      for (const r of data) onRow(r)
      if (data.length < pageSize) break
      from += pageSize
    }
  }

  await paginate(
    () => {
      let q = supabase
        .from('point_records')
        .select('nisn')
        .eq('kode_katalog', 'POS-PKET-2')
        .eq('semester', targetSemester)
        .order('id', { ascending: true })
      if (tahunAjaranId) q = q.eq('tahun_ajaran_id', tahunAjaranId)
      return q
    },
    (r) => { if (r.nisn) claimed.add(r.nisn) }
  )

  try {
    await paginate(
      () => {
        let q = supabase
          .from('pengajuan_poin_positif')
          .select('nisn')
          .eq('kode_katalog', 'POS-PKET-2')
          .eq('semester', targetSemester)
          .in('status', ['pending', 'disetujui'])
          .order('id', { ascending: true })
        if (tahunAjaranId) q = q.eq('tahun_ajaran_id', tahunAjaranId)
        return q
      },
      (r) => { if (r.nisn) claimed.add(r.nisn) }
    )
  } catch (e) {
    console.warn('Gagal memeriksa pengajuan_poin_positif POS-PKET-2:', e)
  }

  return claimed
}

async function resolveSemesterDateRange(activeTa, targetSemester) {
  if (activeTa?.id) {
    try {
      const { data } = await supabase
        .from('semester')
        .select('tanggal_mulai, tanggal_selesai')
        .eq('tahun_ajaran_id', activeTa.id)
        .eq('nomor', targetSemester)
        .maybeSingle()
      if (data?.tanggal_mulai && data?.tanggal_selesai) {
        return {
          startDate: String(data.tanggal_mulai).slice(0, 10),
          endDate: String(data.tanggal_selesai).slice(0, 10)
        }
      }
    } catch {
      // fallback ke tahun ajaran
    }
  }
  const tahunMulai = activeTa?.nama ? parseInt(activeTa.nama.split('/')[0], 10) : new Date().getFullYear()
  if (Number(targetSemester) === 2) {
    return { startDate: `${tahunMulai + 1}-01-01`, endDate: `${tahunMulai + 1}-06-30` }
  }
  return { startDate: `${tahunMulai}-07-01`, endDate: `${tahunMulai}-12-31` }
}

/**
 * Mengecek apakah sebuah teks (keterangan/alasan) secara eksplisit menyebut bulan lain
 * selain targetMonthName (misal: "Oktober" saat sedang mengevaluasi "November").
 */
function mentionsOtherMonthOnly(text, targetMonthName) {
  const lower = String(text || '').toLowerCase()
  const targetLower = targetMonthName.toLowerCase()
  if (lower.includes(targetLower)) return false
  return MONTH_NAMES.some(m => m.toLowerCase() !== targetLower && lower.includes(m.toLowerCase()))
}

/**
 * Mengambil NISN siswa yang SUDAH menerima / mengajukan reward POS-PKET-1 khusus untuk BULAN EVALUASI tertentu.
 * - TIDAK lagi memakai created_at (karena reward bulan lalu selalu diproses/diajukan di bulan berikutnya!).
 * - Jika keterangan/alasan eksplisit menyebut bulan lain (mis. "Oktober" yang disetujui tgl 19 Nov),
 *   tidak akan salah dihitung sebagai klaim bulan November.
 */
async function fetchClaimedNisnSet(year, month, namaBulan) {
  const mm = String(month).padStart(2, '0')
  const lastDay = new Date(year, month, 0).getDate()
  const startDate = `${year}-${mm}-01`
  const endOfMonthStart = `${year}-${mm}-${String(Math.min(28, lastDay)).padStart(2, '0')}`
  const endDate = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`
  const claimed = new Set()
  const pageSize = 1000
  const targetLower = namaBulan.toLowerCase()

  const paginate = async (buildQuery, onRow) => {
    let from = 0
    while (true) {
      const { data, error } = await buildQuery().range(from, from + pageSize - 1)
      if (error) throw error
      if (!data || data.length === 0) break
      for (const r of data) onRow(r)
      if (data.length < pageSize) break
      from += pageSize
    }
  }

  // 1. point_records: cocok jika keterangan menyebut "<Bulan> <Tahun>" ATAU tanggal di bulan tsb (dan keterangan tidak menyebut bulan lain)
  await paginate(
    () => supabase
      .from('point_records')
      .select('nisn, tanggal, keterangan')
      .eq('kode_katalog', 'POS-PKET-1')
      .or(`and(tanggal.gte.${startDate},tanggal.lte.${endDate}),keterangan.ilike.%${namaBulan} ${year}%,keterangan.ilike.%bulan ${namaBulan}%`)
      .order('id', { ascending: true }),
    (r) => {
      if (!r.nisn) return
      const ket = String(r.keterangan || '')
      const ketLower = ket.toLowerCase()
      // Jika keterangan eksplisit menyebut bulan evaluasi ini (beserta tahun jika ada), valid!
      if (ketLower.includes(targetLower)) {
        // Pastikan bukan tahun berbeda jika tahun disebut di keterangan
        const yearMatch = ket.match(/\b(20\d{2})\b/)
        if (!yearMatch || Number(yearMatch[1]) === Number(year)) {
          claimed.add(r.nisn)
        }
        return
      }
      // Jika keterangan menyebut bulan LAIN (mis. "Oktober" yang di-approve pada tgl 19 November), ABAIKAN!
      if (mentionsOtherMonthOnly(ket, namaBulan)) return
      // Fallback: hanya anggap klaim bulan ini jika tanggal berada di akhir bulan (>= tgl 28).
      // Pengajuan di awal/pertengahan bulan (tgl 1–27) tanpa menyebut nama bulan adalah klaim bulan SEBELUMNYA!
      if (r.tanggal >= endOfMonthStart && r.tanggal <= endDate) {
        claimed.add(r.nisn)
      }
    }
  )

  // 2. pengajuan mandiri siswa (pending / disetujui) yang memang untuk bulan evaluasi ini
  try {
    await paginate(
      () => supabase
        .from('pengajuan_poin_positif')
        .select('nisn, alasan, tanggal_kegiatan')
        .eq('kode_katalog', 'POS-PKET-1')
        .in('status', ['pending', 'disetujui'])
        .or(`alasan.ilike.%${namaBulan}%,and(tanggal_kegiatan.gte.${startDate},tanggal_kegiatan.lte.${endDate})`)
        .order('id', { ascending: true }),
      (r) => {
        if (!r.nisn) return
        const alasan = String(r.alasan || '')
        const alasanLower = alasan.toLowerCase()
        if (alasanLower.includes(targetLower)) {
          const yearMatch = alasan.match(/\b(20\d{2})\b/)
          if (!yearMatch || Number(yearMatch[1]) === Number(year)) {
            claimed.add(r.nisn)
          }
          return
        }
        if (mentionsOtherMonthOnly(alasan, namaBulan)) return
        if (r.tanggal_kegiatan && r.tanggal_kegiatan >= endOfMonthStart && r.tanggal_kegiatan <= endDate) {
          claimed.add(r.nisn)
        }
      }
    )
  } catch (e) {
    console.warn('Gagal membaca pengajuan_poin_positif untuk cek duplikat:', e)
  }

  return claimed
}

export default function MonthlyDisciplineRewardModal({
  isOpen,
  onClose,
  activeTa,
  semester = 1,
  currentUser = null,
  allStudents = [],
  onSuccess
}) {
  const now = new Date()
  // Default ke bulan kemarin
  const defaultMonth = now.getMonth() === 0 ? 12 : now.getMonth() // 1-indexed
  const defaultYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()

  const [rewardMode, setRewardMode] = useState('monthly') // 'monthly' (POS-PKET-1 +4) | 'semester' (POS-PKET-2 +15)
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth)
  const [selectedYear, setSelectedYear] = useState(defaultYear)
  const [selectedSemester, setSelectedSemester] = useState(semester || 1)
  const [strictNoSickPermit, setStrictNoSickPermit] = useState(false)
  const [evaluatedRangeLabel, setEvaluatedRangeLabel] = useState('')
  const [analyzing, setAnalyzing] = useState(false)
  const [hasCalculated, setHasCalculated] = useState(false)
  const [eligibleList, setEligibleList] = useState([])
  const [disqualifiedList, setDisqualifiedList] = useState([])
  const [selectedNisns, setSelectedNisns] = useState(new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [tabFilter, setTabFilter] = useState('eligible') // 'eligible' | 'disqualified'
  
  // Execution states
  const [processing, setProcessing] = useState(false)
  const [progress, setProgress] = useState({ current: 0, total: 0, percent: 0 })
  const [alert, setAlert] = useState(null)

  // Map siswa_lengkap untuk lookup cepat nama & kelas
  const studentMap = useMemo(() => {
    const map = new Map()
    for (const s of allStudents) {
      if (s.nisn) map.set(s.nisn, s)
    }
    return map
  }, [allStudents])

  // Filtered List for Table — HARUS sebelum early return agar jumlah hooks selalu sama
  const displayList = useMemo(() => {
    const list = tabFilter === 'eligible' ? eligibleList : disqualifiedList
    if (!searchQuery.trim()) return list
    const q = searchQuery.toLowerCase().trim()
    return list.filter(s =>
      s.nama_lengkap.toLowerCase().includes(q) ||
      s.nisn.includes(q) ||
      (s.kelas || '').toLowerCase().includes(q)
    )
  }, [tabFilter, eligibleList, disqualifiedList, searchQuery])

  if (!isOpen) return null

  const isSemesterMode = rewardMode === 'semester'
  const activeRewardPoints = isSemesterMode ? SEMESTER_REWARD_POINTS : REWARD_POINTS
  const activeCatalogCode = isSemesterMode ? 'POS-PKET-2' : 'POS-PKET-1'

  const handleSwitchMode = (nextMode) => {
    if (nextMode === rewardMode || analyzing || processing) return
    setRewardMode(nextMode)
    setHasCalculated(false)
    setEligibleList([])
    setDisqualifiedList([])
    setSelectedNisns(new Set())
    setAlert(null)
    setEvaluatedRangeLabel('')
  }

  // 1. Hitung & Pratinjau Siswa Lolos Disiplin (Bulanan atau 1 Semester)
  const handleCalculate = async () => {
    setAnalyzing(true)
    setAlert(null)
    setHasCalculated(false)
    setEligibleList([])
    setDisqualifiedList([])
    setSelectedNisns(new Set())

    try {
      let startDate = ''
      let endDate = ''
      let periodLabel = ''
      const namaBulan = MONTH_NAMES[selectedMonth - 1]

      if (isSemesterMode) {
        const range = await resolveSemesterDateRange(activeTa, selectedSemester)
        startDate = range.startDate
        endDate = range.endDate
        periodLabel = `Semester ${selectedSemester} (${startDate} s.d. ${endDate})`
      } else {
        const monthStr = String(selectedMonth).padStart(2, '0')
        startDate = `${selectedYear}-${monthStr}-01`
        const lastDay = new Date(selectedYear, selectedMonth, 0).getDate()
        endDate = `${selectedYear}-${monthStr}-${String(lastDay).padStart(2, '0')}`
        periodLabel = `1 s.d. ${lastDay} ${namaBulan} ${selectedYear}`
      }
      setEvaluatedRangeLabel(periodLabel)

      // A. Ambil semua data presensi_harian pada rentang periode (paginasi penuh)
      let allPresensi = []
      let from = 0
      const pageSize = 1000
      let hasMore = true

      while (hasMore) {
        const { data, error } = await supabase
          .from('presensi_harian')
          .select('siswa_nisn, status, tipe')
          .gte('tanggal', startDate)
          .lte('tanggal', endDate)
          .order('id', { ascending: true })
          .range(from, from + pageSize - 1)

        if (error) throw error

        if (data && data.length > 0) {
          allPresensi.push(...data)
          from += pageSize
          if (data.length < pageSize) hasMore = false
        } else {
          hasMore = false
        }
      }

      // B. Cek ke server (dipaginasi penuh) siapa saja yang sudah dapat/mengajukan reward periode ini
      let claimedNisnSet = new Set()
      try {
        claimedNisnSet = isSemesterMode
          ? await fetchClaimedSemesterNisnSet(activeTa?.id, selectedSemester)
          : await fetchClaimedNisnSet(selectedYear, selectedMonth, namaBulan)
      } catch (recErr) {
        throw new Error('Gagal memeriksa riwayat reward periode ini (' + (recErr.message || recErr) + '). Proses dibatalkan agar tidak terjadi poin ganda.')
      }

      // C. Agregasi data presensi per siswa
      const presensiMap = new Map()
      for (const p of allPresensi) {
        if (!p.siswa_nisn) continue
        if (!presensiMap.has(p.siswa_nisn)) {
          presensiMap.set(p.siswa_nisn, { H: 0, S: 0, I: 0, T: 0, A: 0, totalHari: 0 })
        }
        const st = presensiMap.get(p.siswa_nisn)
        const s = (p.status || '').toUpperCase()
        if (s === 'H' || s === 'T' || s === 'S' || s === 'I' || s === 'A') {
          st[s] = (st[s] || 0) + 1
          st.totalHari++
        }
      }

      // D. Klasifikasi Lolos vs Diskualifikasi
      const eligible = []
      const disqualified = []
      const initialSelected = new Set()

      for (const [nisn, stats] of presensiMap.entries()) {
        const info = studentMap.get(nisn) || {
          nisn,
          nama_lengkap: `Siswa (${nisn})`,
          kelas: '-'
        }

        const isClaimed = claimedNisnSet.has(nisn)
        const isEligible = isSemesterMode && strictNoSickPermit
          ? (stats.T === 0 && stats.A === 0 && stats.S === 0 && stats.I === 0 && stats.H > 0)
          : (stats.T === 0 && stats.A === 0 && (stats.H > 0 || stats.S > 0 || stats.I > 0))

        const studentItem = {
          nisn,
          nama_lengkap: info.nama_lengkap,
          kelas: info.kelas,
          stats,
          isClaimed
        }

        if (isEligible) {
          eligible.push(studentItem)
          if (!isClaimed) {
            initialSelected.add(nisn)
          }
        } else {
          disqualified.push(studentItem)
        }
      }

      eligible.sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama_lengkap.localeCompare(b.nama_lengkap))
      disqualified.sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama_lengkap.localeCompare(b.nama_lengkap))

      setEligibleList(eligible)
      setDisqualifiedList(disqualified)
      setSelectedNisns(initialSelected)
      setHasCalculated(true)

      if (eligible.length === 0) {
        setAlert({
          type: 'info',
          message: `Tidak ditemukan data presensi atau siswa yang memenuhi syarat pada periode ${periodLabel}.`
        })
      }
    } catch (err) {
      console.error('Error calculate discipline reward:', err)
      setAlert({
        type: 'error',
        message: err.message || 'Gagal menghitung data presensi siswa.'
      })
    } finally {
      setAnalyzing(false)
    }
  }

  // Toggle selection
  const handleToggleSelectAll = () => {
    const unclaimable = eligibleList.filter(s => !s.isClaimed).map(s => s.nisn)
    if (selectedNisns.size === unclaimable.length) {
      setSelectedNisns(new Set())
    } else {
      setSelectedNisns(new Set(unclaimable))
    }
  }

  const handleToggleNisn = (nisn) => {
    const next = new Set(selectedNisns)
    if (next.has(nisn)) next.delete(nisn)
    else next.add(nisn)
    setSelectedNisns(next)
  }

  // 2. Eksekusi Batch Insert Reward Poin Serentak
  const handleProcessRewards = async () => {
    if (selectedNisns.size === 0) {
      setAlert({ type: 'warning', message: 'Silakan pilih minimal 1 siswa yang akan dikreditkan poin reward.' })
      return
    }

    const namaBulan = MONTH_NAMES[selectedMonth - 1]
    const labelPeriode = isSemesterMode
      ? `Semester ${selectedSemester} (${activeTa?.nama || ''})`
      : `${namaBulan} ${selectedYear}`
    const confirmMsg = `Yakin ingin mengkreditkan +${activeRewardPoints} Poin Disiplin (${labelPeriode}) kepada ${selectedNisns.size} siswa terpilih?`
    if (!window.confirm(confirmMsg)) return

    setProcessing(true)
    setAlert(null)
    setProgress({ current: 0, total: selectedNisns.size, percent: 0 })

    try {
      const lastDay = new Date(selectedYear, selectedMonth, 0).getDate()
      const recordDate = isSemesterMode
        ? new Date().toISOString().slice(0, 10)
        : `${selectedYear}-${String(selectedMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
      const petugasName = currentUser?.nama_guru || currentUser?.nama || 'Petugas Piket'
      const nowIso = new Date().toISOString()

      // Cek ulang SEGAR dari server tepat sebelum insert (anti-duplikat)
      const freshClaimed = isSemesterMode
        ? await fetchClaimedSemesterNisnSet(activeTa?.id, selectedSemester)
        : await fetchClaimedNisnSet(selectedYear, selectedMonth, namaBulan)
      const allSelected = eligibleList.filter(s => selectedNisns.has(s.nisn))
      const targetStudents = allSelected.filter(s => !freshClaimed.has(s.nisn))
      const skippedCount = allSelected.length - targetStudents.length
      if (targetStudents.length === 0) {
        setEligibleList(prev => prev.map(s => freshClaimed.has(s.nisn) ? { ...s, isClaimed: true } : s))
        setSelectedNisns(new Set())
        setAlert({ type: 'warning', message: `Semua ${skippedCount} siswa terpilih ternyata sudah mendapat/mengajukan reward periode ini. Tidak ada poin yang ditambahkan.` })
        setProcessing(false)
        return
      }

      const targetSem = isSemesterMode ? selectedSemester : (semester || 1)
      const recordsToInsert = targetStudents.map(s => ({
        nisn: s.nisn,
        nama_siswa: s.nama_lengkap,
        kelas: s.kelas,
        tahun_ajaran_id: activeTa?.id || null,
        semester: targetSem,
        catalog_id: isSemesterMode ? POS_PKET2_CATALOG_ID : POS_PKET_CATALOG_ID,
        kode_katalog: activeCatalogCode,
        jenis: isSemesterMode
          ? 'Kehadiran sempurna (tanpa absen / alpha) selama 1 semester'
          : 'Tidak pernah terlambat dalam 1 bulan penuh',
        poin_diberikan: activeRewardPoints,
        keterangan: isSemesterMode
          ? `Reward Disiplin 1 Semester - Kehadiran Sempurna (Semester ${selectedSemester} ${activeTa?.nama || ''})`
          : `Reward Disiplin Bulanan - Tidak Pernah Terlambat / Alpa (Bulan ${namaBulan} ${selectedYear})`,
        dicatat_oleh: petugasName,
        tanggal: recordDate,
        created_at: nowIso
      }))

      // Batch insert per 50 rows
      const chunkSize = 50
      let insertedCount = 0

      for (let i = 0; i < recordsToInsert.length; i += chunkSize) {
        const chunk = recordsToInsert.slice(i, i + chunkSize)
        const { error: insErr } = await supabase.from('point_records').insert(chunk)
        if (insErr) throw insErr

        insertedCount += chunk.length
        const pct = Math.round((insertedCount / recordsToInsert.length) * 100)
        setProgress({
          current: insertedCount,
          total: recordsToInsert.length,
          percent: pct
        })
      }

      setAlert({
        type: 'success',
        message: `🎉 Berhasil! Sebanyak ${insertedCount} siswa telah menerima +${activeRewardPoints} Poin Disiplin (${labelPeriode}). Total poin siswa otomatis diperbarui di database!${skippedCount > 0 ? ` (${skippedCount} siswa dilewati karena sudah mendapat/mengajukan reward periode ini)` : ''}`
      })

      setEligibleList(prev => prev.map(s => (selectedNisns.has(s.nisn) || freshClaimed.has(s.nisn)) ? { ...s, isClaimed: true } : s))
      setSelectedNisns(new Set())

      if (onSuccess) onSuccess()
    } catch (err) {
      console.error('Error inserting reward records:', err)
      setAlert({
        type: 'error',
        message: err.message || 'Gagal memproses kredit poin reward ke database.'
      })
    } finally {
      setProcessing(false)
    }
  }

  const namaBulanAktif = MONTH_NAMES[selectedMonth - 1]
  const unclaimableEligibleCount = eligibleList.filter(s => !s.isClaimed).length
  const alreadyClaimedCount = eligibleList.filter(s => s.isClaimed).length

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5 bg-black/60" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 }}>
      <div className="bg-white w-full max-w-4xl max-h-[92vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-slate-200">
        
        {/* Header Flat Solid */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center text-xl font-black">
              🏆
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black tracking-tight">
                {isSemesterMode ? 'Kredit Poin Disiplin 1 Semester' : 'Kredit Poin Disiplin Bulanan'}
              </h2>
              <p className="text-xs text-slate-300 font-medium">
                {isSemesterMode
                  ? `Reward +${SEMESTER_REWARD_POINTS} Poin Otomatis (POS-PKET-2): Kehadiran Sempurna Selama 1 Semester`
                  : `Reward +${REWARD_POINTS} Poin Otomatis (POS-PKET-1): 0 Terlambat & 0 Alfa dalam 1 Bulan`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={processing}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-sm font-bold transition-all disabled:opacity-50 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1 bg-slate-50">
          
          {/* Mode Switcher: Bulanan vs 1 Semester */}
          <div className="flex p-1 bg-slate-200 rounded-xl gap-1">
            <button
              type="button"
              onClick={() => handleSwitchMode('monthly')}
              disabled={analyzing || processing}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                !isSemesterMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              📅 Per Bulan (POS-PKET-1 • +4 Poin)
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('semester')}
              disabled={analyzing || processing}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                isSemesterMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              🎓 Per 1 Semester (POS-PKET-2 • +15 Poin)
            </button>
          </div>

          {/* Notification Alert */}
          {alert && (
            <div className={`p-4 rounded-xl border text-xs font-semibold flex items-start gap-2.5 shadow-2xs ${
              alert.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : alert.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}>
              <span className="text-base shrink-0">
                {alert.type === 'success' ? '✅' : alert.type === 'error' ? '❌' : 'ℹ️'}
              </span>
              <div className="flex-1 leading-relaxed">{alert.message}</div>
              <button onClick={() => setAlert(null)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>
          )}

          {/* Filter Periode */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="text-xs font-bold text-slate-700">Pilih Periode:</label>

                {isSemesterMode ? (
                  <select
                    value={selectedSemester}
                    onChange={(e) => setSelectedSemester(Number(e.target.value))}
                    disabled={analyzing || processing}
                    className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 outline-none"
                  >
                    <option value={1}>Semester 1 (Ganjil) — {activeTa?.nama || ''}</option>
                    <option value={2}>Semester 2 (Genap) — {activeTa?.nama || ''}</option>
                  </select>
                ) : (
                  <>
                    <select
                      value={selectedMonth}
                      onChange={(e) => setSelectedMonth(Number(e.target.value))}
                      disabled={analyzing || processing}
                      className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 outline-none"
                    >
                      {MONTH_NAMES.map((name, idx) => (
                        <option key={idx} value={idx + 1}>{name}</option>
                      ))}
                    </select>

                    <select
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(Number(e.target.value))}
                      disabled={analyzing || processing}
                      className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 outline-none"
                    >
                      {[2025, 2026, 2027].map(yr => (
                        <option key={yr} value={yr}>{yr}</option>
                      ))}
                    </select>
                  </>
                )}

                <button
                  onClick={handleCalculate}
                  disabled={analyzing || processing}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 active:scale-95 text-white font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {analyzing ? (
                    <>
                      <span className="animate-spin text-sm">⏳</span>
                      <span>Menganalisis Presensi...</span>
                    </>
                  ) : (
                    <>
                      <span>🔍</span>
                      <span>Hitung &amp; Pratinjau Siswa Lolos</span>
                    </>
                  )}
                </button>
              </div>

              <div className="text-[11px] text-slate-500 font-medium">
                Katalog: <strong className="text-slate-900">{activeCatalogCode}</strong> (+{activeRewardPoints} Poin)
              </div>
            </div>

            {isSemesterMode && (
              <label className="flex items-center gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={strictNoSickPermit}
                  onChange={(e) => setStrictNoSickPermit(e.target.checked)}
                  disabled={analyzing || processing}
                  className="w-4 h-4 rounded text-slate-900"
                />
                <span>
                  <strong>Mode Ketat (100% Hadir):</strong> Wajib 0 Sakit &amp; 0 Izin juga (jika tidak dicentang: cukup 0 Terlambat &amp; 0 Alfa).
                </span>
              </label>
            )}
          </div>

          {/* Summary Cards */}
          {hasCalculated && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div
                onClick={() => setTabFilter('eligible')}
                className={`p-4 rounded-xl border transition-all cursor-pointer ${
                  tabFilter === 'eligible'
                    ? 'bg-amber-50 border-amber-300 ring-2 ring-amber-200'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">Memenuhi Syarat (+{activeRewardPoints})</span>
                  <span className="text-xl">🌟</span>
                </div>
                <div className="text-2xl font-black text-amber-800 mt-1">{eligibleList.length} Siswa</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {unclaimableEligibleCount} siap dikreditkan, {alreadyClaimedCount} sudah pernah
                </div>
              </div>

              <div
                onClick={() => setTabFilter('disqualified')}
                className={`p-4 rounded-xl border transition-all cursor-pointer ${
                  tabFilter === 'disqualified'
                    ? 'bg-rose-50 border-rose-300 ring-2 ring-rose-200'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">
                    {isSemesterMode && strictNoSickPermit ? 'Ada Terlambat / Absen' : 'Pernah Terlambat / Alfa'}
                  </span>
                  <span className="text-xl">⚠️</span>
                </div>
                <div className="text-2xl font-black text-rose-800 mt-1">{disqualifiedList.length} Siswa</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Gugur reward disiplin periode ini
                </div>
              </div>

              <div className="bg-white p-4 rounded-xl border border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-500">Terpilih Siap Diproses</span>
                  <span className="text-xl">🎯</span>
                </div>
                <div className="text-2xl font-black text-emerald-800 mt-1">{selectedNisns.size} Siswa</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Total poin yang akan dikreditkan: +{selectedNisns.size * activeRewardPoints} Poin
                </div>
              </div>
            </div>
          )}

          {/* Progress Bar saat Eksekusi Batch */}
          {processing && (
            <div className="bg-amber-50 p-4 rounded-xl border border-amber-300 shadow-xs space-y-2">
              <div className="flex justify-between items-center text-xs font-bold text-amber-900">
                <span>Sedang mengkreditkan poin ke database...</span>
                <span>{progress.current} / {progress.total} Siswa ({progress.percent}%)</span>
              </div>
              <div className="w-full h-3 bg-amber-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-600 transition-all duration-200 rounded-full"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* Table Pratinjau Siswa */}
          {hasCalculated && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="p-3.5 border-b border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-slate-50/50">
                <div className="flex items-center gap-2">
                  {tabFilter === 'eligible' && (
                    <button
                      onClick={handleToggleSelectAll}
                      disabled={processing || unclaimableEligibleCount === 0}
                      className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-xs rounded-lg transition-all cursor-pointer shadow-2xs"
                    >
                      {selectedNisns.size === unclaimableEligibleCount && unclaimableEligibleCount > 0
                        ? 'Batal Pilih Semua'
                        : `Pilih Semua (${unclaimableEligibleCount})`}
                    </button>
                  )}
                  <span className="text-xs font-bold text-slate-600">
                    Menampilkan {displayList.length} Siswa ({tabFilter === 'eligible' ? 'Lolos' : 'Gugur'})
                  </span>
                </div>

                <div className="relative">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama, kelas, NISN..."
                    className="w-full sm:w-60 pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                  />
                  <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
                </div>
              </div>

              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 uppercase text-[10px] font-black sticky top-0 z-10">
                    <tr>
                      {tabFilter === 'eligible' && (
                        <th className="py-2.5 px-3 w-10 text-center">Pilih</th>
                      )}
                      <th className="py-2.5 px-3">Siswa</th>
                      <th className="py-2.5 px-3 text-center">Kelas</th>
                      <th className="py-2.5 px-3 text-center">Hadir</th>
                      <th className="py-2.5 px-3 text-center">Sakit</th>
                      <th className="py-2.5 px-3 text-center">Izin</th>
                      <th className="py-2.5 px-3 text-center">Terlambat</th>
                      <th className="py-2.5 px-3 text-center">Alfa</th>
                      <th className="py-2.5 px-3 text-center">Status Reward</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {displayList.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-slate-400 font-medium">
                          Tidak ada data siswa pada filter ini.
                        </td>
                      </tr>
                    ) : (
                      displayList.map(s => {
                        const isSelected = selectedNisns.has(s.nisn)
                        return (
                          <tr
                            key={s.nisn}
                            className={`hover:bg-slate-50 transition-colors ${
                              s.isClaimed ? 'bg-slate-50/60 opacity-75' : isSelected ? 'bg-amber-50/50' : ''
                            }`}
                          >
                            {tabFilter === 'eligible' && (
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() => handleToggleNisn(s.nisn)}
                                  disabled={s.isClaimed || processing}
                                  className="w-4 h-4 rounded text-amber-600 focus:ring-amber-500 cursor-pointer disabled:opacity-40"
                                />
                              </td>
                            )}
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-slate-800">{s.nama_lengkap}</div>
                              <div className="text-[10px] text-slate-400 font-mono">{s.nisn}</div>
                            </td>
                            <td className="py-2.5 px-3 text-center font-bold text-slate-700">{s.kelas}</td>
                            <td className="py-2.5 px-3 text-center font-bold text-emerald-600">{s.stats.H}</td>
                            <td className="py-2.5 px-3 text-center text-blue-600">{s.stats.S}</td>
                            <td className="py-2.5 px-3 text-center text-purple-600">{s.stats.I}</td>
                            <td className={`py-2.5 px-3 text-center font-bold ${s.stats.T > 0 ? 'text-rose-600 bg-rose-50' : 'text-slate-400'}`}>
                              {s.stats.T}
                            </td>
                            <td className={`py-2.5 px-3 text-center font-bold ${s.stats.A > 0 ? 'text-rose-600 bg-rose-50' : 'text-slate-400'}`}>
                              {s.stats.A}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              {s.isClaimed ? (
                                <span className="inline-block px-2 py-0.5 bg-blue-50 text-blue-700 text-[10px] font-bold rounded-md" title={`Siswa ini sudah mendapat reward ${activeCatalogCode} di periode ini`}>
                                  ✅ Sudah Diterima
                                </span>
                              ) : tabFilter === 'eligible' ? (
                                <span className="inline-block px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-bold rounded-md">
                                  Siap +{activeRewardPoints} Poin
                                </span>
                              ) : (
                                <span className="inline-block px-2 py-0.5 bg-rose-100 text-rose-800 text-[10px] font-bold rounded-md">
                                  Tidak Lolos
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-white border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-500 font-medium text-center sm:text-left">
            {hasCalculated ? (
              <span>Periode evaluasi: <strong>{evaluatedRangeLabel || `1 s.d. ${new Date(selectedYear, selectedMonth, 0).getDate()} ${namaBulanAktif} ${selectedYear}`}</strong></span>
            ) : (
              <span>Pilih periode, lalu klik tombol Hitung untuk memuat pratinjau.</span>
            )}
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
            <button
              onClick={onClose}
              disabled={processing}
              className="px-4 py-2 border border-slate-300 hover:bg-slate-100 active:scale-95 text-slate-700 font-bold text-xs rounded-xl transition-all cursor-pointer disabled:opacity-50"
            >
              Tutup
            </button>

            {hasCalculated && (
              <button
                onClick={handleProcessRewards}
                disabled={processing || selectedNisns.size === 0}
                className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 active:scale-95 text-white font-bold text-xs rounded-xl transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <span>🏆</span>
                <span>Proses &amp; Kreditkan +{activeRewardPoints} Poin ({selectedNisns.size} Siswa)</span>
              </button>
            )}
          </div>
        </div>

      </div>
    </div>,
    document.body
  )
}

