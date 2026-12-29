import { useState, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { useConfirm } from '../utils/useConfirm'
import { sendFCMPushNotification } from '../utils/fcmSender'

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]

const POS_PKET_CATALOG_ID = 'bbee71cd-1424-4497-8795-54980b5ed0f9'
const REWARD_POINTS = 4

const POS_PKET2_CATALOG_ID = '0e9d7790-50d3-402d-bf31-fd1e6da66489'
const SEMESTER_REWARD_POINTS = 15

/**
 * Ekstrak jam HH:MM dari field waktu (bisa "07:15:00" atau ISO timestamp).
 */
function formatJamPresensi(waktu) {
  if (!waktu) return '-'
  const str = String(waktu).trim()
  const timeMatch = str.match(/(\d{2}):(\d{2})/)
  return timeMatch ? `${timeMatch[1]}:${timeMatch[2]}` : str
}

/**
 * Deteksi apakah catatan Terlambat (T) kemungkinan besar adalah presensi susulan / mandiri siang hari
 * (bukan terlambat datang pagi sungguhan).
 */
function getSuspectLateReason(p) {
  const ket = String(p?.keterangan || '').toLowerCase()
  const metode = String(p?.metode || '').toLowerCase()
  const jam = formatJamPresensi(p?.waktu)
  const hourMatch = jam.match(/^(\d{2}):(\d{2})$/)
  const hour = hourMatch ? parseInt(hourMatch[1], 10) : -1

  if (hour >= 9) return `Presensi siang (${jam})`
  if (/susulan|kendala|manual|lupa|koreksi|sistem|error/.test(ket)) return 'Ket. susulan/manual'
  if (metode.includes('manual')) return 'Input manual'
  return null
}

/**
 * Mengambil NISN siswa yang BENAR-BENAR SUDAH menerima reward POS-PKET-2 (1 Semester)
 * di tabel point_records pada tahun ajaran & semester tertentu.
 * (Pengajuan 'pending' TIDAK dianggap sudah diterima agar bisa diproses massal & dibersihkan.)
 */
async function fetchClaimedSemesterNisnSet(tahunAjaranId, targetSemester) {
  const claimed = new Set()
  const pageSize = 1000

  let from = 0
  while (true) {
    let q = supabase
      .from('point_records')
      .select('nisn')
      .eq('kode_katalog', 'POS-PKET-2')
      .eq('semester', targetSemester)
      .order('id', { ascending: true })
    if (tahunAjaranId) q = q.eq('tahun_ajaran_id', tahunAjaranId)

    const { data, error } = await q.range(from, from + pageSize - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    for (const r of data) {
      if (r.nisn) claimed.add(r.nisn)
    }
    if (data.length < pageSize) break
    from += pageSize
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
  const [onlySuspectLate, setOnlySuspectLate] = useState(false)
  const [inspectStudentNisn, setInspectStudentNisn] = useState(null)
  const [fixingRecordId, setFixingRecordId] = useState(null)
  
  // Execution states
  const [processing, setProcessing] = useState(false)
  const [progress, setProgress] = useState({ current: 0, total: 0, percent: 0 })
  const [alert, setAlert] = useState(null)
  const { requestConfirm, ConfirmModalComponent } = useConfirm()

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
    let list = tabFilter === 'eligible' ? eligibleList : disqualifiedList
    if (tabFilter === 'disqualified' && onlySuspectLate) {
      list = list.filter(s => (s.suspectLateCount || 0) > 0)
    }
    if (!searchQuery.trim()) return list
    const q = searchQuery.toLowerCase().trim()
    return list.filter(s =>
      s.nama_lengkap.toLowerCase().includes(q) ||
      s.nisn.includes(q) ||
      (s.kelas || '').toLowerCase().includes(q)
    )
  }, [tabFilter, eligibleList, disqualifiedList, searchQuery, onlySuspectLate])

  const suspectDisqualifiedCount = useMemo(
    () => disqualifiedList.filter(s => (s.suspectLateCount || 0) > 0).length,
    [disqualifiedList]
  )

  const inspectStudent = useMemo(
    () => disqualifiedList.find(s => s.nisn === inspectStudentNisn) || eligibleList.find(s => s.nisn === inspectStudentNisn) || null,
    [inspectStudentNisn, disqualifiedList, eligibleList]
  )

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
    setInspectStudentNisn(null)
    setOnlySuspectLate(false)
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
          .select('id, tanggal, siswa_nisn, status, tipe, metode, waktu, keterangan, diinput_oleh')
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

      // C. Agregasi data presensi per siswa (abaikan tipe === 'pulang' agar hitungan hari akurat)
      const presensiMap = new Map()
      for (const p of allPresensi) {
        if (!p.siswa_nisn) continue
        if (String(p.tipe || '').toLowerCase() === 'pulang') continue
        if (!presensiMap.has(p.siswa_nisn)) {
          presensiMap.set(p.siswa_nisn, {
            H: 0, S: 0, I: 0, T: 0, A: 0, totalHari: 0,
            lateRecords: [], alfaRecords: [], suspectLateCount: 0
          })
        }
        const st = presensiMap.get(p.siswa_nisn)
        const s = (p.status || '').toUpperCase()
        if (s === 'H' || s === 'T' || s === 'S' || s === 'I' || s === 'A') {
          st[s] = (st[s] || 0) + 1
          st.totalHari++
          if (s === 'T') {
            const suspectReason = getSuspectLateReason(p)
            if (suspectReason) st.suspectLateCount++
            st.lateRecords.push({
              id: p.id,
              tanggal: p.tanggal,
              waktu: formatJamPresensi(p.waktu),
              metode: p.metode || '-',
              keterangan: p.keterangan || '',
              diinput_oleh: p.diinput_oleh || '',
              suspectReason
            })
          } else if (s === 'A') {
            st.alfaRecords.push({
              id: p.id,
              tanggal: p.tanggal,
              waktu: formatJamPresensi(p.waktu),
              metode: p.metode || '-',
              keterangan: p.keterangan || ''
            })
          }
        }
      }

      // D. Klasifikasi Lolos vs Diskualifikasi (HANYA siswa aktif terdaftar di studentMap — abaikan NISN hantu/percobaan)
      const eligible = []
      const disqualified = []
      const initialSelected = new Set()

      for (const [nisn, stats] of presensiMap.entries()) {
        const info = studentMap.get(nisn)
        if (!info) continue // Skip akun percobaan / hidden class / NISN tidak terdaftar

        stats.lateRecords.sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)))
        stats.alfaRecords.sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)))

        const isClaimed = claimedNisnSet.has(nisn)
        const isEligible = isSemesterMode && strictNoSickPermit
          ? (stats.T === 0 && stats.A === 0 && stats.S === 0 && stats.I === 0 && stats.H > 0)
          : (stats.T === 0 && stats.A === 0 && (stats.H > 0 || stats.S > 0 || stats.I > 0))

        const studentItem = {
          nisn,
          nama_lengkap: info.nama_lengkap,
          kelas: info.kelas,
          stats,
          lateRecords: stats.lateRecords,
          alfaRecords: stats.alfaRecords,
          suspectLateCount: stats.suspectLateCount,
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

  // Koreksi 1 catatan Terlambat (T) yang ternyata presensi susulan/siang -> ubah jadi Hadir (H) di database
  const handleFixLateToHadir = async (studentItem, rec) => {
    if (!rec?.id || fixingRecordId) return
    setFixingRecordId(rec.id)
    try {
      const { error } = await supabase
        .from('presensi_harian')
        .update({
          status: 'H',
          keterangan: rec.keterangan ? `${rec.keterangan} [Koreksi T->H]` : 'Koreksi susulan/mandiri -> Hadir'
        })
        .eq('id', rec.id)
      if (error) throw error

      const nextLateRecords = (studentItem.lateRecords || []).filter(r => r.id !== rec.id)
      const nextSuspectCount = nextLateRecords.filter(r => r.suspectReason).length
      const nextStats = {
        ...studentItem.stats,
        T: Math.max(0, (studentItem.stats.T || 0) - 1),
        H: (studentItem.stats.H || 0) + 1
      }
      const updatedStudent = {
        ...studentItem,
        stats: nextStats,
        lateRecords: nextLateRecords,
        suspectLateCount: nextSuspectCount
      }

      const nowEligible = isSemesterMode && strictNoSickPermit
        ? (nextStats.T === 0 && nextStats.A === 0 && nextStats.S === 0 && nextStats.I === 0 && nextStats.H > 0)
        : (nextStats.T === 0 && nextStats.A === 0)

      if (nowEligible) {
        setDisqualifiedList(prev => prev.filter(s => s.nisn !== studentItem.nisn))
        setEligibleList(prev => [...prev.filter(s => s.nisn !== studentItem.nisn), updatedStudent]
          .sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama_lengkap.localeCompare(b.nama_lengkap)))
        if (!updatedStudent.isClaimed) {
          setSelectedNisns(prev => new Set(prev).add(studentItem.nisn))
        }
        setInspectStudentNisn(null)
        setAlert({
          type: 'success',
          message: `Presensi ${studentItem.nama_lengkap} tgl ${rec.tanggal} dikoreksi ke Hadir (H) dan otomatis dipindahkan ke daftar Lolos!`
        })
      } else {
        setDisqualifiedList(prev => prev.map(s => s.nisn === studentItem.nisn ? updatedStudent : s))
      }
    } catch (err) {
      setAlert({ type: 'error', message: 'Gagal mengoreksi presensi: ' + (err.message || err) })
    } finally {
      setFixingRecordId(null)
    }
  }

  // Loloskan pengecualian manual ke daftar penerima reward tanpa mengubah tabel presensi
  const handlePromoteException = (studentItem) => {
    setDisqualifiedList(prev => prev.filter(s => s.nisn !== studentItem.nisn))
    setEligibleList(prev => [...prev.filter(s => s.nisn !== studentItem.nisn), studentItem]
      .sort((a, b) => a.kelas.localeCompare(b.kelas) || a.nama_lengkap.localeCompare(b.nama_lengkap)))
    if (!studentItem.isClaimed) {
      setSelectedNisns(prev => new Set(prev).add(studentItem.nisn))
    }
    setInspectStudentNisn(null)
    setAlert({
      type: 'success',
      message: `${studentItem.nama_lengkap} diloloskan (pengecualian) ke daftar penerima reward +${activeRewardPoints} poin.`
    })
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
    const confirmed = await requestConfirm({
      title: `Kreditkan +${activeRewardPoints} Poin Disiplin?`,
      message: `Yakin ingin mengkreditkan +${activeRewardPoints} Poin Disiplin (${labelPeriode}) kepada ${selectedNisns.size} siswa terpilih?`,
      confirmLabel: `Ya, Kreditkan (${selectedNisns.size})`,
      confirmColor: 'slate',
      icon: 'success'
    })
    if (!confirmed) return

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

      // Jika mode 1 Semester: bersihkan otomatis pengajuan mandiri POS-PKET-2 yang masih pending/revisi dari siswa
      let cleanedPendingCount = 0
      if (isSemesterMode) {
        try {
          let delQ = supabase
            .from('pengajuan_poin_positif')
            .delete({ count: 'exact' })
            .eq('kode_katalog', 'POS-PKET-2')
            .eq('semester', targetSem)
            .in('status', ['pending', 'revisi'])
          if (activeTa?.id) delQ = delQ.eq('tahun_ajaran_id', activeTa.id)
          const { count } = await delQ
          cleanedPendingCount = count || 0
        } catch (cleanErr) {
          console.warn('Gagal membersihkan pengajuan mandiri POS-PKET-2:', cleanErr)
        }
      }

      // Kirim Notifikasi Lonceng + Push Notification layar usap (khusus Murid) secara batch
      try {
        const notifJudul = isSemesterMode
          ? `🏆 Reward Disiplin 1 Semester (+${activeRewardPoints} Poin)`
          : `🏆 Reward Disiplin Bulanan (+${activeRewardPoints} Poin)`

        const notifRows = targetStudents.map(s => ({
          judul: notifJudul,
          pesan: isSemesterMode
            ? `Selamat ${s.nama_lengkap}! Kamu mendapatkan +${activeRewardPoints} Poin atas Kehadiran Sempurna selama 1 Semester (${labelPeriode}). Pertahankan terus kedisiplinanmu!`
            : `Selamat ${s.nama_lengkap}! Kamu mendapatkan +${activeRewardPoints} Poin karena tidak pernah terlambat & tidak pernah alfa pada bulan ${labelPeriode}. Pertahankan terus kedisiplinanmu!`,
          tipe: 'poin',
          target_nisn: s.nisn,
          target_kelas: s.kelas || null,
          dibuat_oleh: petugasName,
          created_at: nowIso
        }))

        // 1. Batch insert ke tabel notifikasi per 50 baris
        for (let i = 0; i < notifRows.length; i += 50) {
          await supabase.from('notifikasi').insert(notifRows.slice(i, i + 50))
        }

        // 2. Kirim FCM Push Notification layar usap khusus Murid secara paralel (per 10 murid agar ringan)
        const fcmBatchSize = 10
        ;(async () => {
          for (let i = 0; i < targetStudents.length; i += fcmBatchSize) {
            const slice = targetStudents.slice(i, i + fcmBatchSize)
            await Promise.allSettled(
              slice.map(s =>
                sendFCMPushNotification({
                  nisn: s.nisn,
                  role: 'Siswa',
                  title: notifJudul,
                  body: isSemesterMode
                    ? `Selamat ${s.nama_lengkap}! Kamu mendapat +${activeRewardPoints} Poin atas kehadiran sempurna (${labelPeriode}).`
                    : `Selamat ${s.nama_lengkap}! Kamu mendapat +${activeRewardPoints} Poin karena 0 terlambat & 0 alfa di bulan ${labelPeriode}.`,
                  targetMenu: 'POIN',
                  data: { url: '/dashboard?menu=POIN' }
                })
              )
            )
          }
        })().catch(fcmErr => console.warn('[Reward FCM] Background push error:', fcmErr))
      } catch (notifErr) {
        console.warn('Gagal mengirim notifikasi reward murid:', notifErr)
      }

      setAlert({
        type: 'success',
        message: `Berhasil! Sebanyak ${insertedCount} siswa telah menerima +${activeRewardPoints} Poin Disiplin (${labelPeriode}) & notifikasi layar usap sedang dikirim ke HP murid.${skippedCount > 0 ? ` (${skippedCount} dilewati karena sudah menerima sebelumnya)` : ''}${cleanedPendingCount > 0 ? ` • ${cleanedPendingCount} pengajuan mandiri POS-PKET-2 dari siswa ikut dibersihkan otomatis.` : ''}`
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
    <>
      {ConfirmModalComponent}
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5 bg-black/55" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 }}>
      <div className="bg-white w-full max-w-4xl max-h-[92vh] rounded-2xl shadow-xl flex flex-col overflow-hidden border border-slate-200">
        
        {/* Header Putih Bersih Khas eBudiMulia */}
        <div className="px-6 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Kredit Poin Massal • {activeCatalogCode} (+{activeRewardPoints} Poin)
            </p>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
              {isSemesterMode ? 'Reward Disiplin 1 Semester' : 'Reward Disiplin Bulanan'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isSemesterMode
                ? 'Otomatis mengkreditkan +15 poin & membersihkan pengajuan mandiri POS-PKET-2 yang tertunda.'
                : 'Otomatis mengkreditkan +4 poin untuk siswa yang 0 Terlambat & 0 Alfa dalam 1 bulan.'}
            </p>
          </div>
          <button
            onClick={onClose}
            disabled={processing}
            className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center text-sm font-bold transition-colors disabled:opacity-50 cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1 bg-slate-50">
          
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
              Per Bulan (POS-PKET-1 • +4 Poin)
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('semester')}
              disabled={analyzing || processing}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                isSemesterMode ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Per 1 Semester (POS-PKET-2 • +15 Poin)
            </button>
          </div>

          {/* Notification Alert */}
          {alert && (
            <div className={`p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2.5 ${
              alert.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : alert.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-white border-slate-300 text-slate-800'
            }`}>
              <div className="flex-1 leading-relaxed">{alert.message}</div>
              <button onClick={() => setAlert(null)} className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer">✕</button>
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
                    className="px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-slate-900"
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
                      className="px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-slate-900"
                    >
                      {MONTH_NAMES.map((name, idx) => (
                        <option key={idx} value={idx + 1}>{name}</option>
                      ))}
                    </select>

                    <select
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(Number(e.target.value))}
                      disabled={analyzing || processing}
                      className="px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 outline-none focus:border-slate-900"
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
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 active:scale-95 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {analyzing ? 'Menganalisis Presensi...' : 'Hitung & Pratinjau Siswa Lolos'}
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

          {/* Summary Cards Flat Solid */}
          {hasCalculated && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div
                onClick={() => setTabFilter('eligible')}
                className={`p-4 rounded-xl border transition-all cursor-pointer bg-white ${
                  tabFilter === 'eligible'
                    ? 'border-2 border-slate-900'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <span className="text-xs font-bold text-slate-500">Memenuhi Syarat (+{activeRewardPoints})</span>
                <div className="text-2xl font-black text-slate-900 mt-1">{eligibleList.length} Siswa</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {unclaimableEligibleCount} siap dikreditkan, {alreadyClaimedCount} sudah menerima
                </div>
              </div>

              <div
                onClick={() => setTabFilter('disqualified')}
                className={`p-4 rounded-xl border transition-all cursor-pointer bg-white ${
                  tabFilter === 'disqualified'
                    ? 'border-2 border-slate-900'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <span className="text-xs font-bold text-slate-500">
                  {isSemesterMode && strictNoSickPermit ? 'Ada Terlambat / Absen' : 'Pernah Terlambat / Alfa'}
                </span>
                <div className="text-2xl font-black text-rose-700 mt-1">{disqualifiedList.length} Siswa</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Gugur reward disiplin periode ini
                </div>
              </div>

              <div className="bg-white p-4 rounded-xl border border-slate-200">
                <span className="text-xs font-bold text-slate-500">Terpilih Siap Diproses</span>
                <div className="text-2xl font-black text-emerald-700 mt-1">{selectedNisns.size} Siswa</div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Total poin dikreditkan: +{selectedNisns.size * activeRewardPoints} Poin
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

          {/* Detail Inspeksi Terlambat / Susulan 1 Siswa */}
          {hasCalculated && inspectStudent ? (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInspectStudentNisn(null)}
                    className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-lg text-xs font-bold cursor-pointer"
                  >
                    ← Kembali ke Daftar
                  </button>
                  <div>
                    <p className="font-extrabold text-slate-900 text-sm">
                      {inspectStudent.nama_lengkap} <span className="text-slate-500 font-bold">({inspectStudent.kelas})</span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Hadir: <strong>{inspectStudent.stats.H}</strong> • Terlambat: <strong className="text-rose-700">{inspectStudent.stats.T}</strong> • Alfa: <strong className="text-rose-700">{inspectStudent.stats.A}</strong>
                    </p>
                  </div>
                </div>
                {disqualifiedList.some(s => s.nisn === inspectStudent.nisn) && (
                  <button
                    type="button"
                    onClick={() => handlePromoteException(inspectStudent)}
                    className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                  >
                    ✓ Loloskan ke Daftar Reward
                  </button>
                )}
              </div>

              <div className="p-4 space-y-4 text-xs">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 mb-2">
                    Catatan Terlambat ({inspectStudent.lateRecords?.length || 0})
                  </p>
                  {!inspectStudent.lateRecords || inspectStudent.lateRecords.length === 0 ? (
                    <p className="text-slate-400 italic">Tidak ada catatan terlambat.</p>
                  ) : (
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                      {inspectStudent.lateRecords.map(rec => (
                        <div
                          key={rec.id}
                          className={`p-3 flex items-center justify-between gap-3 flex-wrap ${
                            rec.suspectReason ? 'bg-slate-50 border-l-4 border-l-slate-900' : 'bg-white'
                          }`}
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-slate-900">
                                {new Date(rec.tanggal).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                              </span>
                              <span className="px-2 py-0.5 bg-slate-200 text-slate-800 rounded font-mono text-[11px] font-bold">
                                Jam {rec.waktu}
                              </span>
                              <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 text-slate-600 rounded text-[10px] font-bold uppercase">
                                {rec.metode}
                              </span>
                              {rec.suspectReason && (
                                <span className="px-2 py-0.5 bg-slate-900 text-white rounded text-[10px] font-bold">
                                  ⚠️ {rec.suspectReason}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600">
                              Keterangan: <strong>{rec.keterangan || '-'}</strong>
                              {rec.diinput_oleh ? ` • Oleh: ${rec.diinput_oleh}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={fixingRecordId === rec.id}
                            onClick={() => handleFixLateToHadir(inspectStudent, rec)}
                            className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-900 rounded-lg text-[11px] font-bold cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            {fixingRecordId === rec.id ? 'Mengubah...' : 'Ubah ke Hadir (H)'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {inspectStudent.alfaRecords?.length > 0 && (
                  <div>
                    <p className="text-[11px] font-extrabold uppercase tracking-wider text-rose-700 mb-2">
                      Catatan Alfa ({inspectStudent.alfaRecords.length})
                    </p>
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                      {inspectStudent.alfaRecords.map(rec => (
                        <div key={rec.id} className="p-2.5 bg-white flex items-center justify-between text-[11px]">
                          <span className="font-bold text-slate-800">
                            {new Date(rec.tanggal).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                          </span>
                          <span className="text-slate-500">{rec.keterangan || 'Tanpa keterangan'}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : hasCalculated && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-slate-50">
                <div className="flex items-center gap-2 flex-wrap">
                  {tabFilter === 'eligible' ? (
                    <button
                      onClick={handleToggleSelectAll}
                      disabled={processing || unclaimableEligibleCount === 0}
                      className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-lg transition-all cursor-pointer"
                    >
                      {selectedNisns.size === unclaimableEligibleCount && unclaimableEligibleCount > 0
                        ? 'Batal Pilih Semua'
                        : `Pilih Semua (${unclaimableEligibleCount})`}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setOnlySuspectLate(v => !v)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                        onlySuspectLate
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      ⚠️ Filter Indikasi Susulan/Siang ({suspectDisqualifiedCount})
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
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-800">{s.nama_lengkap}</span>
                                {tabFilter === 'disqualified' && s.suspectLateCount > 0 && (
                                  <span className="px-1.5 py-0.2 bg-slate-900 text-white text-[9px] font-bold rounded">
                                    ⚠️ Susulan/Siang ({s.suspectLateCount})
                                  </span>
                                )}
                              </div>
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
                                <button
                                  type="button"
                                  onClick={() => setInspectStudentNisn(s.nisn)}
                                  className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[10px] font-bold rounded-lg cursor-pointer"
                                >
                                  Cek Jam →
                                </button>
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
      </div>
    </>,
    document.body
  )
}

