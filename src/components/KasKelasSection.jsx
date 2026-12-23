import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { useConfirm } from '../utils/useConfirm'
import { useThemeMode } from './ThemeModeToggle'
import { fetchHiddenKelasSet, isHiddenKelas } from '../utils/kelasHelper'

const NAMA_BULAN = [
  '', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]

const NAMA_BULAN_SINGKAT = [
  '', 'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
]

const KATEGORI_PENGELUARAN = [
  'Perlengkapan Kelas',
  'Kebersihan',
  'Fotokopi / Materi',
  'Sosial / Jenguk Teman',
  'Kegiatan / Acara Kelas',
  'Dekorasi / Mading',
  'Lainnya'
]

function formatRupiah(val) {
  const num = Number(val || 0)
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(num)
}

function formatRupiahSingkat(val) {
  const num = Number(val || 0)
  if (num >= 1000000) return `Rp${(num / 1000000).toFixed(1).replace(/\.0$/, '')}jt`
  if (num >= 1000) return `Rp${(num / 1000).toFixed(1).replace(/\.0$/, '')}rb`
  return `Rp${num}`
}

function formatTanggalID(dateStr) {
  if (!dateStr) return '-'
  try {
    return new Date(dateStr).toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    })
  } catch {
    return dateStr
  }
}

function getTodayDateWIB() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date())
    const y = parts.find(p => p.type === 'year')?.value
    const m = parts.find(p => p.type === 'month')?.value
    const d = parts.find(p => p.type === 'day')?.value
    return `${y}-${m}-${d}`
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

function buildAcademicMonths(taNama) {
  const now = new Date()
  let startYear = now.getMonth() + 1 >= 7 ? now.getFullYear() : now.getFullYear() - 1
  if (taNama && typeof taNama === 'string') {
    const m = taNama.match(/(\d{4})\s*[/\-]\s*(\d{4})/)
    if (m) {
      startYear = parseInt(m[1], 10)
    }
  }
  const endYear = startYear + 1
  const months = []
  for (let b = 7; b <= 12; b++) {
    months.push({ tahun: startYear, bulan: b, key: `${startYear}-${b}`, label: `${NAMA_BULAN[b]} ${startYear}`, short: NAMA_BULAN_SINGKAT[b] })
  }
  for (let b = 1; b <= 6; b++) {
    months.push({ tahun: endYear, bulan: b, key: `${endYear}-${b}`, label: `${NAMA_BULAN[b]} ${endYear}`, short: NAMA_BULAN_SINGKAT[b] })
  }
  return months
}

export default function KasKelasSection({
  session = null,
  activeTa = null,
  mode = 'guru', // 'admin' | 'guru' | 'siswa'
  studentData = null,
  initialBendaharaView = false
}) {
  const { isDark } = useThemeMode()
  const { requestConfirm, ConfirmModalComponent } = useConfirm()

  const [resolvedTa, setResolvedTa] = useState(activeTa || null)
  const [loading, setLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [toast, setToast] = useState(null) // { type: 'success'|'error', text: string }

  // Role & class state
  const [semuaKelas, setSemuaKelas] = useState([])
  const [selectedKelas, setSelectedKelas] = useState('')
  const [semuaSiswaKelas, setSemuaSiswaKelas] = useState([]) // students of selectedKelas
  const [tabunganBendaharaNisnSet, setTabunganBendaharaNisnSet] = useState(new Set())
  const [kasBendaharaList, setKasBendaharaList] = useState([]) // [{ id, siswa_nisn, kelas }]
  const [isBendaharaKas, setIsBendaharaKas] = useState(false)
  const [bendaharaKasKelas, setBendaharaKasKelas] = useState('')

  // For siswa who is ALSO bendahara: switcher between 'petugas' & 'pribadi'
  const [siswaViewMode, setSiswaViewMode] = useState(initialBendaharaView ? 'petugas' : 'pribadi')

  // Kas config, iuran, pengeluaran, student read-only summary
  const [kasConfig, setKasConfig] = useState({ nominal_bulanan: 10000, saldo_awal: 0, catatan_saldo_awal: '' })
  const [iuranList, setIuranList] = useState([])
  const [pengeluaranList, setPengeluaranList] = useState([])
  const [ringkasanSiswa, setRingkasanSiswa] = useState(null)

  // Period & UI filters
  const academicMonths = useMemo(() => buildAcademicMonths(resolvedTa?.nama), [resolvedTa?.nama])
  const [selectedPeriodKey, setSelectedPeriodKey] = useState('')
  const [activeTab, setActiveTab] = useState('ceklis') // 'ceklis' | 'matrix' | 'pengeluaran' | 'riwayat'
  const [siswaReadTab, setSiswaReadTab] = useState('status_saya') // 'status_saya' | 'pemasukan' | 'pengeluaran'
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('semua') // 'semua' | 'lunas' | 'cicil' | 'belum'

  // Modals
  const [showConfigModal, setShowConfigModal] = useState(false)
  const [cfgNominal, setCfgNominal] = useState('10000')
  const [cfgSaldoAwal, setCfgSaldoAwal] = useState('0')
  const [cfgCatatanSaldo, setCfgCatatanSaldo] = useState('')

  const [showBendaharaModal, setShowBendaharaModal] = useState(false)
  const [selectedBendaharaNisns, setSelectedBendaharaNisns] = useState([])

  const [customPayModal, setCustomPayModal] = useState(null) // { siswa, periode }
  const [payNominal, setPayNominal] = useState('')
  const [payJumlahBulan, setPayJumlahBulan] = useState(1)
  const [payKeterangan, setPayKeterangan] = useState('')
  const [payTanggal, setPayTanggal] = useState(getTodayDateWIB())

  const [detailSiswaModal, setDetailSiswaModal] = useState(null) // siswa object

  const [showPengeluaranModal, setShowPengeluaranModal] = useState(false)
  const [editingPengeluaran, setEditingPengeluaran] = useState(null)
  const [expTanggal, setExpTanggal] = useState(getTodayDateWIB())
  const [expKategori, setExpKategori] = useState(KATEGORI_PENGELUARAN[0])
  const [expNominal, setExpNominal] = useState('')
  const [expKeterangan, setExpKeterangan] = useState('')
  const [expNotaFile, setExpNotaFile] = useState(null)
  const [expNotaPreview, setExpNotaPreview] = useState('')
  const [expExistingBuktiUrl, setExpExistingBuktiUrl] = useState('')

  const [lightboxImg, setLightboxImg] = useState(null)
  const [busyNisn, setBusyNisn] = useState(null)

  // Admin Feature Visibility Toggles (persis seperti Tabungan Siswa)
  const [showKasSiswa, setShowKasSiswa] = useState(true)
  const [showKasWaliKelas, setShowKasWaliKelas] = useState(true)
  const [isTogglingSettings, setIsTogglingSettings] = useState(false)

  const fetchKasVisibilitySettings = useCallback(async () => {
    if (mode !== 'admin') return
    try {
      const { data } = await supabase
        .from('pengaturan_sekolah')
        .select('setting_key, setting_value')
        .in('setting_key', ['show_kas_kelas_siswa', 'show_kas_kelas_wali_kelas'])
      if (data) {
        data.forEach(item => {
          if (item.setting_key === 'show_kas_kelas_siswa') setShowKasSiswa(item.setting_value === 'true')
          if (item.setting_key === 'show_kas_kelas_wali_kelas') setShowKasWaliKelas(item.setting_value === 'true')
        })
      }
    } catch (err) {
      console.error('[KasKelas] fetchKasVisibilitySettings err:', err)
    }
  }, [mode])

  useEffect(() => {
    fetchKasVisibilitySettings()
  }, [fetchKasVisibilitySettings])

  const handleToggleKasVisibility = async (key, currentVal) => {
    const newValue = !currentVal
    setIsTogglingSettings(true)
    if (key === 'show_kas_kelas_siswa') setShowKasSiswa(newValue)
    if (key === 'show_kas_kelas_wali_kelas') setShowKasWaliKelas(newValue)
    try {
      supabase.channel('ebudimulia-global-settings-broadcast').send({
        type: 'broadcast',
        event: 'toggle_kas_kelas_feature',
        payload: { key, value: newValue }
      })

      const { error } = await supabase
        .from('pengaturan_sekolah')
        .upsert({
          setting_key: key,
          setting_value: String(newValue),
          updated_at: new Date().toISOString()
        }, { onConflict: 'setting_key' })
      if (error) throw error

      showToast(
        'success',
        `Menu Kas Kelas untuk ${key === 'show_kas_kelas_siswa' ? 'Siswa' : 'Wali Kelas'} berhasil ${newValue ? 'DITAMPILKAN' : 'DISEMBUNYIKAN'}.`
      )
    } catch (err) {
      showToast('error', err.message || 'Gagal mengubah pengaturan visibilitas.')
      fetchKasVisibilitySettings()
    } finally {
      setIsTogglingSettings(false)
    }
  }

  const initialClassSetRef = useRef(false)
  const toastTimerRef = useRef(null)

  const showToast = useCallback((type, text) => {
    setToast({ type, text })
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(null), 3600)
  }, [])

  // Resolve active tahun_ajaran if not passed with nama
  useEffect(() => {
    let mounted = true
    const resolveTA = async () => {
      if (activeTa?.id && activeTa?.nama) {
        setResolvedTa(activeTa)
        return
      }
      const { data } = await supabase
        .from('tahun_ajaran')
        .select('id, nama, is_aktif')
        .eq('is_aktif', true)
        .maybeSingle()
      if (mounted && data) setResolvedTa(data)
    }
    resolveTA()
    return () => { mounted = false }
  }, [activeTa])

  // Default selectedPeriodKey to current month if inside academic year, else July
  useEffect(() => {
    if (!academicMonths.length) return
    if (selectedPeriodKey && academicMonths.some(m => m.key === selectedPeriodKey)) return
    const now = new Date()
    const curKey = `${now.getFullYear()}-${now.getMonth() + 1}`
    const match = academicMonths.find(m => m.key === curKey)
    setSelectedPeriodKey(match ? match.key : academicMonths[0].key)
  }, [academicMonths, selectedPeriodKey])

  const selectedPeriod = useMemo(
    () => academicMonths.find(m => m.key === selectedPeriodKey) || academicMonths[0],
    [academicMonths, selectedPeriodKey]
  )

  // Determine Wali Kelas classes
  const waliClassesForActiveTa = useMemo(() => {
    if (!session?.kelas || session.kelas.length === 0) return []
    if (resolvedTa?.id) {
      const filtered = session.kelas.filter(k => String(k.tahun_ajaran_id) === String(resolvedTa.id))
      if (filtered.length > 0) return filtered.map(k => k.kelas).filter(Boolean)
    }
    return session.kelas.map(k => k.kelas).filter(Boolean)
  }, [session, resolvedTa])

  const isStaffManager = useMemo(() => mode === 'admin' || mode === 'guru', [mode])

  const isWaliOnly = useMemo(() => {
    if (mode !== 'guru') return false
    if (waliClassesForActiveTa.length === 0) return false
    const roleStr = String(session?.role || session?.app_role || '').toLowerCase()
    if (roleStr.includes('admin') || roleStr.includes('superadmin')) return false
    const hasAdminOrPiketRole = session?.roles?.some(r => {
      const n = String(r.nama || r || '').toLowerCase()
      return n.includes('admin') || n.includes('superadmin') || n.includes('piket') || n.includes('tata usaha')
    })
    return !hasAdminOrPiketRole
  }, [mode, session, waliClassesForActiveTa])

  // Can current user edit/manage kas? (Admin, Guru/Wali, or Siswa Bendahara in petugas view)
  const isPetugasActive = useMemo(() => {
    if (isStaffManager) return true
    return mode === 'siswa' && isBendaharaKas && siswaViewMode === 'petugas'
  }, [isStaffManager, mode, isBendaharaKas, siswaViewMode])

  const actorInfo = useMemo(() => {
    if (mode === 'admin') {
      return {
        role: 'admin',
        id: String(session?.user?.id || session?.id || 'admin'),
        nama: session?.nama_guru || session?.user?.email || 'Administrator'
      }
    }
    if (mode === 'guru') {
      return {
        role: 'guru',
        id: String(session?.id || session?.akun_id || 'guru'),
        nama: session?.nama_guru || 'Wali Kelas'
      }
    }
    return {
      role: 'bendahara',
      id: String(studentData?.nisn || ''),
      nama: studentData?.nama_lengkap || studentData?.nama || 'Bendahara Kelas'
    }
  }, [mode, session, studentData])

  // 1. Load available classes & detect Bendahara Kas for student
  const loadInitialClasses = useCallback(async () => {
    if (!resolvedTa?.id) return
    try {
      if (mode === 'siswa') {
        const myKelas = studentData?.kelas || ''
        if (myKelas) {
          setSemuaKelas([myKelas])
          setSelectedKelas(myKelas)
        }
        if (studentData?.nisn) {
          const { data: bkRows } = await supabase
            .from('kas_kelas_bendahara')
            .select('id, kelas, siswa_nisn, tahun_ajaran_id')
            .eq('siswa_nisn', studentData.nisn)
            .eq('tahun_ajaran_id', String(resolvedTa.id))
          if (bkRows && bkRows.length > 0) {
            setIsBendaharaKas(true)
            setBendaharaKasKelas(bkRows[0].kelas)
            setSelectedKelas(bkRows[0].kelas)
            if (initialBendaharaView) setSiswaViewMode('petugas')
          } else {
            setIsBendaharaKas(false)
            setBendaharaKasKelas('')
            setSiswaViewMode('pribadi')
          }
        }
        return
      }

      // Admin or Guru
      let query = supabase
        .from('siswa_lengkap')
        .select('kelas')
        .eq('is_aktif', true)
      if (isWaliOnly && waliClassesForActiveTa.length > 0) {
        query = query.in('kelas', waliClassesForActiveTa)
      }
      const [{ data: rows }, hiddenSet] = await Promise.all([
        query,
        fetchHiddenKelasSet(supabase, resolvedTa.id)
      ])
      const uniqueClasses = [...new Set((rows || []).map(r => r.kelas).filter(Boolean))]
        .filter(k => !isHiddenKelas(k, hiddenSet))
        .sort()
      setSemuaKelas(uniqueClasses)

      if (!initialClassSetRef.current && uniqueClasses.length > 0) {
        initialClassSetRef.current = true
        if (isWaliOnly && waliClassesForActiveTa.length > 0) {
          setSelectedKelas(waliClassesForActiveTa[0])
        } else {
          setSelectedKelas(uniqueClasses[0])
        }
      }
    } catch (err) {
      console.error('[KasKelas] loadInitialClasses error:', err)
    }
  }, [resolvedTa, mode, studentData, isWaliOnly, waliClassesForActiveTa, initialBendaharaView])

  useEffect(() => {
    loadInitialClasses()
  }, [loadInitialClasses])

  // 2. Load data for selectedKelas
  const fetchClassData = useCallback(async () => {
    if (!resolvedTa?.id || !selectedKelas) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const taIdStr = String(resolvedTa.id)

      // Config, Bendahara Kas, & Pengeluaran (accessible to Staff + Students of that class)
      const [cfgRes, bkRes, expRes] = await Promise.all([
        supabase
          .from('kas_kelas_config')
          .select('*')
          .eq('kelas', selectedKelas)
          .eq('tahun_ajaran_id', taIdStr)
          .maybeSingle(),
        supabase
          .from('kas_kelas_bendahara')
          .select('*')
          .eq('kelas', selectedKelas)
          .eq('tahun_ajaran_id', taIdStr)
          .order('created_at', { ascending: true }),
        supabase
          .from('kas_kelas_pengeluaran')
          .select('*')
          .eq('kelas', selectedKelas)
          .eq('tahun_ajaran_id', taIdStr)
          .order('tanggal', { ascending: false })
          .order('created_at', { ascending: false })
      ])

      if (cfgRes.data) {
        setKasConfig({
          nominal_bulanan: Number(cfgRes.data.nominal_bulanan || 0),
          saldo_awal: Number(cfgRes.data.saldo_awal || 0),
          catatan_saldo_awal: cfgRes.data.catatan_saldo_awal || ''
        })
      } else {
        setKasConfig({ nominal_bulanan: 10000, saldo_awal: 0, catatan_saldo_awal: '' })
      }
      setKasBendaharaList(bkRes.data || [])
      setPengeluaranList(expRes.data || [])

      const canManageClass = isStaffManager || (mode === 'siswa' && isBendaharaKas && selectedKelas === bendaharaKasKelas)

      if (canManageClass) {
        // Fetch student list via secure RPC (works for both Staff & Bendahara Kas!)
        const [siswaRpc, iuranRes, tabBenRes] = await Promise.all([
          supabase.rpc('fn_kas_kelas_get_siswa', {
            p_kelas: selectedKelas,
            p_tahun_ajaran_id: taIdStr
          }),
          supabase
            .from('kas_kelas_iuran')
            .select('*')
            .eq('kelas', selectedKelas)
            .eq('tahun_ajaran_id', taIdStr)
            .order('created_at', { ascending: false }),
          isStaffManager
            ? supabase.from('bendahara_kelas').select('siswa_nisn').eq('kelas', selectedKelas)
            : Promise.resolve({ data: [] })
        ])

        setSemuaSiswaKelas(siswaRpc.data || [])
        setIuranList(iuranRes.data || [])
        setTabunganBendaharaNisnSet(new Set((tabBenRes.data || []).map(x => String(x.siswa_nisn))))
      } else if (mode === 'siswa' && studentData?.nisn) {
        // Regular student (read-only): own iuran + class transparency summary RPC
        const [myIuranRes, summaryRpc] = await Promise.all([
          supabase
            .from('kas_kelas_iuran')
            .select('*')
            .eq('kelas', selectedKelas)
            .eq('tahun_ajaran_id', taIdStr)
            .eq('siswa_nisn', studentData.nisn)
            .order('created_at', { ascending: false }),
          supabase.rpc('fn_kas_kelas_ringkasan_siswa', {
            p_kelas: selectedKelas,
            p_tahun_ajaran_id: taIdStr
          })
        ])
        setIuranList(myIuranRes.data || [])
        setRingkasanSiswa(summaryRpc.data || null)
        setSemuaSiswaKelas([{
          nisn: studentData.nisn,
          nama_lengkap: studentData.nama_lengkap || studentData.nama || studentData.nisn,
          kelas: selectedKelas
        }])
      }

      // If Bendahara Kas is viewing personal tab too, also load summary for consistency
      if (mode === 'siswa' && isBendaharaKas && selectedKelas) {
        const { data: sumData } = await supabase.rpc('fn_kas_kelas_ringkasan_siswa', {
          p_kelas: selectedKelas,
          p_tahun_ajaran_id: taIdStr
        })
        if (sumData) setRingkasanSiswa(sumData)
      }
    } catch (err) {
      console.error('[KasKelas] fetchClassData error:', err)
    } finally {
      setLoading(false)
    }
  }, [resolvedTa, selectedKelas, isStaffManager, mode, isBendaharaKas, bendaharaKasKelas, studentData])

  useEffect(() => {
    fetchClassData()
  }, [fetchClassData])

  // Realtime sync
  useEffect(() => {
    if (!selectedKelas) return
    const ch = supabase
      .channel(`kas-kelas-rt-${selectedKelas}-${Math.random().toString(36).slice(2, 7)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kas_kelas_iuran' }, () => fetchClassData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kas_kelas_pengeluaran' }, () => fetchClassData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kas_kelas_config' }, () => fetchClassData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kas_kelas_bendahara' }, () => {
        loadInitialClasses()
        fetchClassData()
      })
      .subscribe()

    return () => {
      supabase.removeChannel(ch)
    }
  }, [selectedKelas, fetchClassData, loadInitialClasses])

  // Maps & calculations
  const nominalBulanan = Number(kasConfig?.nominal_bulanan || 10000)
  const saldoAwal = Number(kasConfig?.saldo_awal || 0)

  const siswaNameMap = useMemo(() => {
    const m = {}
    semuaSiswaKelas.forEach(s => { m[s.nisn] = s.nama_lengkap })
    return m
  }, [semuaSiswaKelas])

  const bendaharaNisnSet = useMemo(
    () => new Set(kasBendaharaList.map(b => String(b.siswa_nisn))),
    [kasBendaharaList]
  )

  // paidMap[nisn][periodKey] = { total, entries: [] }
  const paidMap = useMemo(() => {
    const map = {}
    iuranList.forEach(row => {
      const nisn = String(row.siswa_nisn)
      const pKey = `${row.tahun}-${row.bulan}`
      if (!map[nisn]) map[nisn] = {}
      if (!map[nisn][pKey]) map[nisn][pKey] = { total: 0, entries: [] }
      map[nisn][pKey].total += Number(row.jumlah || 0)
      map[nisn][pKey].entries.push(row)
    })
    return map
  }, [iuranList])

  const getCellStatus = useCallback((nisn, periodKey) => {
    const cell = paidMap[String(nisn)]?.[periodKey]
    const total = cell?.total || 0
    if (nominalBulanan > 0 && total >= nominalBulanan) {
      return { state: 'lunas', total, remaining: 0, entries: cell?.entries || [] }
    }
    if (total > 0) {
      return { state: 'cicil', total, remaining: Math.max(0, nominalBulanan - total), entries: cell?.entries || [] }
    }
    return { state: 'belum', total: 0, remaining: nominalBulanan, entries: [] }
  }, [paidMap, nominalBulanan])

  // Financial summary
  const summaryStats = useMemo(() => {
    if (!isPetugasActive && mode === 'siswa' && ringkasanSiswa) {
      return {
        totalIuran: Number(ringkasanSiswa.total_iuran || 0),
        totalPemasukan: Number(ringkasanSiswa.total_pemasukan || 0),
        totalPengeluaran: Number(ringkasanSiswa.total_pengeluaran || 0),
        saldoAkhir: Number(ringkasanSiswa.saldo_akhir || 0)
      }
    }
    const totalIuran = iuranList.reduce((acc, r) => acc + Number(r.jumlah || 0), 0)
    const totalPengeluaran = pengeluaranList.reduce((acc, r) => acc + Number(r.jumlah || 0), 0)
    const totalPemasukan = saldoAwal + totalIuran
    return {
      totalIuran,
      totalPemasukan,
      totalPengeluaran,
      saldoAkhir: totalPemasukan - totalPengeluaran
    }
  }, [isPetugasActive, mode, ringkasanSiswa, iuranList, pengeluaranList, saldoAwal])

  // Current period progress (for petugas/staff view)
  const periodStats = useMemo(() => {
    if (!selectedPeriod) return { lunas: 0, cicil: 0, belum: 0, totalNominalBulan: 0 }
    let lunas = 0, cicil = 0, belum = 0, totalNominalBulan = 0
    semuaSiswaKelas.forEach(s => {
      const st = getCellStatus(s.nisn, selectedPeriod.key)
      totalNominalBulan += st.total
      if (st.state === 'lunas') lunas++
      else if (st.state === 'cicil') cicil++
      else belum++
    })
    return { lunas, cicil, belum, totalNominalBulan }
  }, [semuaSiswaKelas, selectedPeriod, getCellStatus])

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return semuaSiswaKelas.filter(s => {
      if (q && !s.nama_lengkap.toLowerCase().includes(q) && !String(s.nisn).includes(q)) {
        return false
      }
      if (statusFilter !== 'semua' && selectedPeriod) {
        const st = getCellStatus(s.nisn, selectedPeriod.key)
        if (st.state !== statusFilter) return false
      }
      return true
    })
  }, [semuaSiswaKelas, searchQuery, statusFilter, selectedPeriod, getCellStatus])

  // Combined ledger (Buku Kas)
  const bukuKasList = useMemo(() => {
    const items = []
    iuranList.forEach(r => {
      items.push({
        id: `in-${r.id}`,
        rawId: r.id,
        kind: 'MASUK',
        tanggal: r.tanggal_bayar || (r.created_at || '').slice(0, 10),
        created_at: r.created_at,
        judul: siswaNameMap[r.siswa_nisn] || r.siswa_nisn,
        subjudul: `Iuran ${NAMA_BULAN[r.bulan] || r.bulan} ${r.tahun} (${r.tipe_bayar === 'CICIL' ? 'Cicilan' : 'Lunas'})`,
        keterangan: r.keterangan || '',
        jumlah: Number(r.jumlah || 0),
        olehNama: r.diinput_oleh_nama || r.diinput_oleh_role,
        olehRole: r.diinput_oleh_role,
        raw: r
      })
    })
    pengeluaranList.forEach(r => {
      items.push({
        id: `out-${r.id}`,
        rawId: r.id,
        kind: 'KELUAR',
        tanggal: r.tanggal || (r.created_at || '').slice(0, 10),
        created_at: r.created_at,
        judul: r.kategori,
        subjudul: r.keterangan,
        keterangan: '',
        jumlah: Number(r.jumlah || 0),
        bukti_url: r.bukti_url,
        olehNama: r.diinput_oleh_nama || r.diinput_oleh_role,
        olehRole: r.diinput_oleh_role,
        raw: r
      })
    })
    items.sort((a, b) => new Date(b.created_at || b.tanggal) - new Date(a.created_at || a.tanggal))
    return items
  }, [iuranList, pengeluaranList, siswaNameMap])

  // ========================================================================
  // HANDLERS
  // ========================================================================

  const canModifyEntry = useCallback((entryRole) => {
    if (isStaffManager) return true
    if (mode === 'siswa' && isBendaharaKas) return entryRole === 'bendahara'
    return false
  }, [isStaffManager, mode, isBendaharaKas])

  // 1-Click Checklist toggle for a student on selectedPeriod
  const handleQuickChecklist = async (siswa, periode) => {
    if (!isPetugasActive || !resolvedTa?.id || !selectedKelas) return
    const st = getCellStatus(siswa.nisn, periode.key)
    setBusyNisn(`${siswa.nisn}-${periode.key}`)
    try {
      if (st.state === 'lunas') {
        // Check if user is allowed to uncheck all entries of this period
        const lockedByStaff = !isStaffManager && st.entries.some(e => e.diinput_oleh_role !== 'bendahara')
        if (lockedByStaff) {
          showToast('error', 'Catatan ini diinput oleh Guru/Admin. Hubungi Wali Kelas untuk mengubahnya.')
          return
        }
        const ok = await requestConfirm({
          title: 'Batalkan Ceklis Lunas?',
          message: `Hapus catatan pembayaran kas ${siswa.nama_lengkap} untuk bulan ${periode.label} (${formatRupiah(st.total)})?`,
          confirmLabel: 'Batalkan',
          confirmColor: 'red',
          icon: 'warning'
        })
        if (!ok) return
        const ids = st.entries.map(e => e.id)
        const { error } = await supabase.from('kas_kelas_iuran').delete().in('id', ids)
        if (error) throw error
        showToast('success', `Pembayaran ${siswa.nama_lengkap} (${periode.short}) dibatalkan.`)
        await fetchClassData()
      } else {
        // Pay remaining amount to mark LUNAS
        const amountToPay = st.remaining > 0 ? st.remaining : nominalBulanan
        if (amountToPay <= 0) {
          showToast('error', 'Atur nominal kas bulanan terlebih dahulu di Pengaturan Kas.')
          return
        }
        const { error } = await supabase.from('kas_kelas_iuran').insert({
          kelas: selectedKelas,
          tahun_ajaran_id: String(resolvedTa.id),
          siswa_nisn: siswa.nisn,
          bulan: periode.bulan,
          tahun: periode.tahun,
          jumlah: amountToPay,
          tipe_bayar: 'LUNAS',
          keterangan: st.state === 'cicil' ? 'Pelunasan sisa cicilan' : 'Bayar kas bulanan',
          diinput_oleh_role: actorInfo.role,
          diinput_oleh_id: actorInfo.id,
          diinput_oleh_nama: actorInfo.nama,
          tanggal_bayar: getTodayDateWIB()
        })
        if (error) throw error
        showToast('success', `${siswa.nama_lengkap} ditandai LUNAS (${periode.short} • ${formatRupiah(amountToPay)})`)
        await fetchClassData()
      }
    } catch (err) {
      showToast('error', err.message || 'Gagal memperbarui status kas.')
    } finally {
      setBusyNisn(null)
    }
  }

  // Open Custom / Cicil Modal
  const handleOpenCustomPay = (siswa, periode) => {
    const st = getCellStatus(siswa.nisn, periode.key)
    setCustomPayModal({ siswa, periode })
    setPayNominal(st.state === 'lunas' ? '' : String(st.remaining > 0 ? st.remaining : nominalBulanan))
    setPayJumlahBulan(1)
    setPayKeterangan('')
    setPayTanggal(getTodayDateWIB())
  }

  // Batalkan seluruh pembayaran pada 1 bulan (dari Matrix / Modal)
  const handleCancelMonthPayments = async (siswa, periode) => {
    const st = getCellStatus(siswa.nisn, periode.key)
    if (!st.entries.length) return
    const lockedByStaff = !isStaffManager && st.entries.some(e => e.diinput_oleh_role !== 'bendahara')
    if (lockedByStaff) {
      showToast('error', 'Catatan ini diinput oleh Guru/Admin. Hubungi Wali Kelas untuk membatalkannya.')
      return
    }
    const ok = await requestConfirm({
      title: 'Batalkan Pembayaran Bulan Ini?',
      message: `Hapus ${st.entries.length} catatan pembayaran ${siswa.nama_lengkap} untuk ${periode.label} (total ${formatRupiah(st.total)})?`,
      confirmLabel: 'Ya, Batalkan',
      confirmColor: 'red',
      icon: 'warning'
    })
    if (!ok) return
    setIsSaving(true)
    try {
      const ids = st.entries.map(e => e.id)
      const { error } = await supabase.from('kas_kelas_iuran').delete().in('id', ids)
      if (error) throw error
      setCustomPayModal(null)
      showToast('success', `Pembayaran ${siswa.nama_lengkap} (${periode.label}) dibatalkan.`)
      await fetchClassData()
    } catch (err) {
      showToast('error', err.message || 'Gagal membatalkan pembayaran.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleSaveCustomPay = async (e) => {
    e.preventDefault()
    if (!customPayModal || !resolvedTa?.id) return
    const { siswa, periode } = customPayModal
    const nominal = Number(String(payNominal).replace(/[^\d]/g, ''))
    if (!nominal || nominal <= 0) {
      showToast('error', 'Nominal pembayaran harus lebih dari Rp 0.')
      return
    }

    setIsSaving(true)
    try {
      const startIdx = academicMonths.findIndex(m => m.key === periode.key)
      const rowsToInsert = []

      if (payJumlahBulan > 1 && nominalBulanan > 0) {
        // Multi-month payment: split across consecutive unpaid months starting at selected period
        let sisaUang = nominal
        for (let i = startIdx; i < academicMonths.length && sisaUang > 0 && rowsToInsert.length < payJumlahBulan; i++) {
          const m = academicMonths[i]
          const st = getCellStatus(siswa.nisn, m.key)
          if (st.state === 'lunas') continue
          const butuh = st.remaining > 0 ? st.remaining : nominalBulanan
          const bayar = Math.min(sisaUang, butuh)
          const jadiLunas = (st.total + bayar) >= nominalBulanan
          rowsToInsert.push({
            kelas: selectedKelas,
            tahun_ajaran_id: String(resolvedTa.id),
            siswa_nisn: siswa.nisn,
            bulan: m.bulan,
            tahun: m.tahun,
            jumlah: bayar,
            tipe_bayar: jadiLunas ? 'LUNAS' : 'CICIL',
            keterangan: payKeterangan.trim() || `Bayar sekaligus (${payJumlahBulan} bln)`,
            diinput_oleh_role: actorInfo.role,
            diinput_oleh_id: actorInfo.id,
            diinput_oleh_nama: actorInfo.nama,
            tanggal_bayar: payTanggal || getTodayDateWIB()
          })
          sisaUang -= bayar
        }
        if (rowsToInsert.length === 0) {
          showToast('error', 'Bulan yang dipilih sudah lunas semua.')
          setIsSaving(false)
          return
        }
      } else {
        const st = getCellStatus(siswa.nisn, periode.key)
        const totalSetelah = st.total + nominal
        const tipeBayar = (nominalBulanan > 0 && totalSetelah >= nominalBulanan) ? 'LUNAS' : 'CICIL'
        rowsToInsert.push({
          kelas: selectedKelas,
          tahun_ajaran_id: String(resolvedTa.id),
          siswa_nisn: siswa.nisn,
          bulan: periode.bulan,
          tahun: periode.tahun,
          jumlah: nominal,
          tipe_bayar: tipeBayar,
          keterangan: payKeterangan.trim() || (tipeBayar === 'CICIL' ? 'Cicilan kas' : 'Bayar kas'),
          diinput_oleh_role: actorInfo.role,
          diinput_oleh_id: actorInfo.id,
          diinput_oleh_nama: actorInfo.nama,
          tanggal_bayar: payTanggal || getTodayDateWIB()
        })
      }

      const { error } = await supabase.from('kas_kelas_iuran').insert(rowsToInsert)
      if (error) throw error

      setCustomPayModal(null)
      showToast('success', `Pembayaran ${siswa.nama_lengkap} (${formatRupiah(nominal)}) berhasil dicatat.`)
      await fetchClassData()
    } catch (err) {
      showToast('error', err.message || 'Gagal mencatat pembayaran.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleDeleteIuran = async (entry) => {
    if (!canModifyEntry(entry.diinput_oleh_role)) {
      showToast('error', 'Catatan ini hanya dapat dihapus oleh Guru / Admin.')
      return
    }
    const ok = await requestConfirm({
      title: 'Hapus Catatan Iuran?',
      message: `Hapus pembayaran ${siswaNameMap[entry.siswa_nisn] || entry.siswa_nisn} sebesar ${formatRupiah(entry.jumlah)} (${NAMA_BULAN[entry.bulan]} ${entry.tahun})?`,
      confirmLabel: 'Hapus',
      confirmColor: 'red',
      icon: 'danger'
    })
    if (!ok) return
    setIsSaving(true)
    try {
      const { error } = await supabase.from('kas_kelas_iuran').delete().eq('id', entry.id)
      if (error) throw error
      showToast('success', 'Catatan iuran dihapus.')
      await fetchClassData()
    } catch (err) {
      showToast('error', err.message || 'Gagal menghapus iuran.')
    } finally {
      setIsSaving(false)
    }
  }

  // Save Config (Staff only)
  const handleOpenConfig = () => {
    setCfgNominal(String(nominalBulanan))
    setCfgSaldoAwal(String(saldoAwal))
    setCfgCatatanSaldo(kasConfig.catatan_saldo_awal || '')
    setShowConfigModal(true)
  }

  const handleSaveConfig = async (e) => {
    e.preventDefault()
    if (!isStaffManager || !resolvedTa?.id || !selectedKelas) return
    const nom = Math.max(0, Number(String(cfgNominal).replace(/[^\d]/g, '')) || 0)
    const sa = Math.max(0, Number(String(cfgSaldoAwal).replace(/[^\d]/g, '')) || 0)
    setIsSaving(true)
    try {
      const { error } = await supabase
        .from('kas_kelas_config')
        .upsert({
          kelas: selectedKelas,
          tahun_ajaran_id: String(resolvedTa.id),
          nominal_bulanan: nom,
          saldo_awal: sa,
          catatan_saldo_awal: cfgCatatanSaldo.trim() || null,
          updated_by: actorInfo.nama,
          updated_at: new Date().toISOString()
        }, { onConflict: 'kelas,tahun_ajaran_id' })
      if (error) throw error
      setShowConfigModal(false)
      showToast('success', `Pengaturan Kas Kelas ${selectedKelas} disimpan!`)
      await fetchClassData()
    } catch (err) {
      showToast('error', err.message || 'Gagal menyimpan pengaturan.')
    } finally {
      setIsSaving(false)
    }
  }

  // Assign Bendahara Kas (Staff only, supports multi-select & same/different student from Tabungan)
  const handleOpenBendaharaModal = () => {
    setSelectedBendaharaNisns(kasBendaharaList.map(b => String(b.siswa_nisn)))
    setShowBendaharaModal(true)
  }

  const toggleBendaharaNisn = (nisn) => {
    const str = String(nisn)
    setSelectedBendaharaNisns(prev =>
      prev.includes(str) ? prev.filter(x => x !== str) : [...prev, str]
    )
  }

  const handleSaveBendahara = async () => {
    if (!isStaffManager || !resolvedTa?.id || !selectedKelas) return
    setIsSaving(true)
    try {
      const taIdStr = String(resolvedTa.id)
      const currentSet = new Set(kasBendaharaList.map(b => String(b.siswa_nisn)))
      const nextSet = new Set(selectedBendaharaNisns)

      const toRemove = [...currentSet].filter(n => !nextSet.has(n))
      const toAdd = [...nextSet].filter(n => !currentSet.has(n))

      if (toRemove.length > 0) {
        const { error: delErr } = await supabase
          .from('kas_kelas_bendahara')
          .delete()
          .eq('kelas', selectedKelas)
          .eq('tahun_ajaran_id', taIdStr)
          .in('siswa_nisn', toRemove)
        if (delErr) throw delErr
      }

      if (toAdd.length > 0) {
        const { error: insErr } = await supabase
          .from('kas_kelas_bendahara')
          .insert(toAdd.map(nisn => ({
            kelas: selectedKelas,
            siswa_nisn: nisn,
            tahun_ajaran_id: taIdStr,
            ditunjuk_oleh: actorInfo.nama
          })))
        if (insErr) throw insErr
      }

      setShowBendaharaModal(false)
      showToast('success', `Petugas Bendahara Kas Kelas ${selectedKelas} berhasil diperbarui.`)
      await fetchClassData()
    } catch (err) {
      showToast('error', err.message || 'Gagal menyimpan bendahara kas.')
    } finally {
      setIsSaving(false)
    }
  }

  // Pengeluaran Handlers
  const handleOpenAddPengeluaran = () => {
    setEditingPengeluaran(null)
    setExpTanggal(getTodayDateWIB())
    setExpKategori(KATEGORI_PENGELUARAN[0])
    setExpNominal('')
    setExpKeterangan('')
    setExpNotaFile(null)
    setExpNotaPreview('')
    setExpExistingBuktiUrl('')
    setShowPengeluaranModal(true)
  }

  const handleOpenEditPengeluaran = (item) => {
    if (!canModifyEntry(item.diinput_oleh_role)) {
      showToast('error', 'Catatan pengeluaran ini hanya dapat diubah oleh Guru / Admin.')
      return
    }
    setEditingPengeluaran(item)
    setExpTanggal(item.tanggal || getTodayDateWIB())
    setExpKategori(item.kategori || KATEGORI_PENGELUARAN[0])
    setExpNominal(String(Math.round(Number(item.jumlah || 0))))
    setExpKeterangan(item.keterangan || '')
    setExpNotaFile(null)
    setExpNotaPreview(item.bukti_url || '')
    setExpExistingBuktiUrl(item.bukti_url || '')
    setShowPengeluaranModal(true)
  }

  const handleNotaFileChange = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      showToast('error', 'Ukuran file maksimal 5 MB.')
      return
    }
    setExpNotaFile(file)
    if (file.type.startsWith('image/')) {
      setExpNotaPreview(URL.createObjectURL(file))
    } else {
      setExpNotaPreview('')
    }
  }

  const handleSavePengeluaran = async (e) => {
    e.preventDefault()
    if (!isPetugasActive || !resolvedTa?.id || !selectedKelas) return
    const jumlah = Number(String(expNominal).replace(/[^\d]/g, ''))
    if (!jumlah || jumlah <= 0) {
      showToast('error', 'Nominal pengeluaran harus lebih dari Rp 0.')
      return
    }
    if (!expKeterangan.trim()) {
      showToast('error', 'Keterangan pengeluaran wajib diisi.')
      return
    }

    // Warn if expense exceeds current balance
    const saldoTersedia = summaryStats.saldoAkhir + (editingPengeluaran ? Number(editingPengeluaran.jumlah || 0) : 0)
    if (jumlah > saldoTersedia) {
      const lanjut = await requestConfirm({
        title: 'Nominal Melebihi Saldo Kas',
        message: `Saldo kas kelas saat ini ${formatRupiah(saldoTersedia)}, sedangkan pengeluaran ${formatRupiah(jumlah)}. Saldo akan menjadi minus. Tetap simpan?`,
        confirmLabel: 'Tetap Simpan',
        confirmColor: 'amber',
        icon: 'warning'
      })
      if (!lanjut) return
    }

    setIsSaving(true)
    try {
      let buktiUrl = expExistingBuktiUrl || null

      if (expNotaFile) {
        const ext = (expNotaFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
        const cleanKelas = selectedKelas.replace(/[^a-zA-Z0-9_-]/g, '_')
        const path = `${cleanKelas}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`
        const { error: upErr } = await supabase.storage
          .from('kas-kelas-nota')
          .upload(path, expNotaFile, { upsert: true, contentType: expNotaFile.type })
        if (upErr) throw upErr
        const { data: pub } = supabase.storage.from('kas-kelas-nota').getPublicUrl(path)
        buktiUrl = pub?.publicUrl || buktiUrl
      }

      if (editingPengeluaran) {
        const { error } = await supabase
          .from('kas_kelas_pengeluaran')
          .update({
            tanggal: expTanggal,
            kategori: expKategori,
            jumlah,
            keterangan: expKeterangan.trim(),
            bukti_url: buktiUrl,
            updated_at: new Date().toISOString()
          })
          .eq('id', editingPengeluaran.id)
        if (error) throw error
        showToast('success', 'Catatan pengeluaran diperbarui.')
      } else {
        const { error } = await supabase
          .from('kas_kelas_pengeluaran')
          .insert({
            kelas: selectedKelas,
            tahun_ajaran_id: String(resolvedTa.id),
            tanggal: expTanggal,
            kategori: expKategori,
            jumlah,
            keterangan: expKeterangan.trim(),
            bukti_url: buktiUrl,
            diinput_oleh_role: actorInfo.role,
            diinput_oleh_id: actorInfo.id,
            diinput_oleh_nama: actorInfo.nama
          })
        if (error) throw error
        showToast('success', `Pengeluaran ${formatRupiah(jumlah)} berhasil dicatat.`)
      }

      setShowPengeluaranModal(false)
      await fetchClassData()
    } catch (err) {
      showToast('error', err.message || 'Gagal menyimpan pengeluaran.')
    } finally {
      setIsSaving(false)
    }
  }

  const handleDeletePengeluaran = async (item) => {
    if (!canModifyEntry(item.diinput_oleh_role)) {
      showToast('error', 'Catatan pengeluaran ini hanya dapat dihapus oleh Guru / Admin.')
      return
    }
    const ok = await requestConfirm({
      title: 'Hapus Catatan Pengeluaran?',
      message: `Hapus pengeluaran "${item.keterangan}" sebesar ${formatRupiah(item.jumlah)}?`,
      confirmLabel: 'Hapus',
      confirmColor: 'red',
      icon: 'danger'
    })
    if (!ok) return
    setIsSaving(true)
    try {
      const { error } = await supabase.from('kas_kelas_pengeluaran').delete().eq('id', item.id)
      if (error) throw error
      showToast('success', 'Pengeluaran dihapus.')
      await fetchClassData()
    } catch (err) {
      showToast('error', err.message || 'Gagal menghapus pengeluaran.')
    } finally {
      setIsSaving(false)
    }
  }

  // Export Excel Laporan Kas Kelas
  const handleExportExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default
      const wb = new ExcelJS.Workbook()

      // Sheet 1: Matrix Iuran Bulanan
      const ws1 = wb.addWorksheet(`Iuran Kas ${selectedKelas}`)
      ws1.addRow([`LAPORAN KAS KELAS ${selectedKelas} - TAHUN AJARAN ${resolvedTa?.nama || ''}`])
      ws1.addRow([`Nominal Kas/Bulan: ${formatRupiah(nominalBulanan)} | Saldo Awal: ${formatRupiah(saldoAwal)} | Total Pemasukan: ${formatRupiah(summaryStats.totalPemasukan)} | Total Pengeluaran: ${formatRupiah(summaryStats.totalPengeluaran)} | Saldo Akhir: ${formatRupiah(summaryStats.saldoAkhir)}`])
      ws1.addRow([])
      const header1 = ['No', 'NISN', 'Nama Siswa', ...academicMonths.map(m => `${m.short} ${String(m.tahun).slice(-2)}`), 'Total Bayar']
      const hRow1 = ws1.addRow(header1)
      hRow1.font = { bold: true }

      semuaSiswaKelas.forEach((s, idx) => {
        let totalSiswa = 0
        const vals = academicMonths.map(m => {
          const st = getCellStatus(s.nisn, m.key)
          totalSiswa += st.total
          return st.total
        })
        ws1.addRow([idx + 1, s.nisn, s.nama_lengkap, ...vals, totalSiswa])
      })

      // Sheet 2: Catatan Pengeluaran
      const ws2 = wb.addWorksheet('Pengeluaran')
      const hRow2 = ws2.addRow(['No', 'Tanggal', 'Kategori', 'Keterangan', 'Nominal (Rp)', 'Dicatat Oleh'])
      hRow2.font = { bold: true }
      pengeluaranList.forEach((p, idx) => {
        ws2.addRow([idx + 1, p.tanggal, p.kategori, p.keterangan, Number(p.jumlah || 0), p.diinput_oleh_nama || p.diinput_oleh_role])
      })

      const buf = await wb.xlsx.writeBuffer()
      const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Kas_Kelas_${selectedKelas}_${(resolvedTa?.nama || '').replace('/', '-')}.xlsx`
      a.click()
      URL.revokeObjectURL(url)
      showToast('success', 'Laporan Excel berhasil diunduh!')
    } catch (err) {
      showToast('error', 'Gagal export Excel: ' + err.message)
    }
  }

  // Theme utility classes matching Cirrus eBudiMulia
  const cardCls = isDark
    ? 'bg-[#202020] border-[#2e2e2e] text-[#F9F7F7]'
    : 'bg-white border-slate-200/90 text-[#0F172A]'
  const subCardCls = isDark
    ? 'bg-[#262626] border-[#333333] text-[#F9F7F7]'
    : 'bg-slate-50 border-slate-200/80 text-slate-800'
  const mutedTextCls = isDark ? 'text-slate-400' : 'text-slate-500'
  const inputCls = isDark
    ? 'bg-[#1a1a1a] border-[#383838] text-[#F9F7F7] placeholder-slate-500 focus:border-sky-400'
    : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:border-[#0F3460] focus:bg-white'

  // ========================================================================
  // STUDENT READ-ONLY SECTION (Status Kas Saya + Transparansi Kelas)
  // ========================================================================
  const renderSiswaReadOnlyView = () => {
    const myNisn = studentData?.nisn
    const now = new Date()
    const curYear = now.getFullYear()
    const curMonth = now.getMonth() + 1

    let myLunasCount = 0
    let myCicilCount = 0
    let myBelumLewatCount = 0
    let myTotalPaid = 0

    const myMonthCards = academicMonths.map(m => {
      const st = getCellStatus(myNisn, m.key)
      myTotalPaid += st.total
      const isPastOrCurrent = m.tahun < curYear || (m.tahun === curYear && m.bulan <= curMonth)
      if (st.state === 'lunas') myLunasCount++
      else if (st.state === 'cicil') myCicilCount++
      else if (isPastOrCurrent) myBelumLewatCount++
      return { ...m, ...st, isPastOrCurrent }
    })

    const pemasukanBulanList = ringkasanSiswa?.pemasukan_per_bulan || []

    return (
      <div className="space-y-5 animate-fade-in">
        {/* Sub-Tabs Read Only Siswa */}
        <div className={`p-1.5 rounded-2xl border inline-flex flex-wrap gap-1 ${cardCls}`}>
          {[
            { id: 'status_saya', label: 'Status Kas Saya' },
            { id: 'pemasukan', label: 'Pemasukan Kelas' },
            { id: 'pengeluaran', label: `Pengeluaran Kelas (${pengeluaranList.length})` }
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSiswaReadTab(t.id)}
              style={siswaReadTab === t.id ? { backgroundColor: '#0F3460', color: '#F9F7F7' } : undefined}
              className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                siswaReadTab === t.id ? 'shadow-sm' : `${mutedTextCls} hover:opacity-80`
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 1: Status Kas Saya (12 Bulan) */}
        {siswaReadTab === 'status_saya' && (
          <div className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${cardCls}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-sm sm:text-base">Ceklis Uang Kas Saya ({selectedKelas})</h3>
                <p className={`text-xs mt-0.5 ${mutedTextCls}`}>
                  Iuran tetap <strong>{formatRupiah(nominalBulanan)}/bulan</strong> • Total dibayar tahun ini: <strong className="text-emerald-600 dark:text-emerald-400">{formatRupiah(myTotalPaid)}</strong>
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-extrabold">
                <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-2.5 py-1 rounded-full">
                  {myLunasCount} Lunas
                </span>
                {myCicilCount > 0 && (
                  <span style={{ backgroundColor: '#FFD166', color: '#0F172A' }} className="px-2.5 py-1 rounded-full">
                    {myCicilCount} Cicil
                  </span>
                )}
                {myBelumLewatCount > 0 && (
                  <span style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="px-2.5 py-1 rounded-full">
                    {myBelumLewatCount} Belum Bayar
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {myMonthCards.map(m => {
                const badgeStyle =
                  m.state === 'lunas'
                    ? { bg: '#7AE582', text: '#0F172A', label: 'LUNAS ✓' }
                    : m.state === 'cicil'
                      ? { bg: '#FFD166', text: '#0F172A', label: 'CICIL' }
                      : m.isPastOrCurrent
                        ? { bg: '#E94560', text: '#F9F7F7', label: 'BELUM BAYAR' }
                        : { bg: isDark ? '#333333' : '#E2E8F0', text: isDark ? '#CBD5E1' : '#475569', label: 'MENDATANG' }

                return (
                  <div
                    key={m.key}
                    className={`rounded-2xl border p-3.5 flex flex-col justify-between gap-2 transition-all ${subCardCls}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold">{NAMA_BULAN[m.bulan]}</p>
                        <p className={`text-[10px] font-semibold ${mutedTextCls}`}>{m.tahun}</p>
                      </div>
                      <span
                        style={{ backgroundColor: badgeStyle.bg, color: badgeStyle.text }}
                        className="px-2 py-0.5 rounded-full text-[9px] font-black shrink-0"
                      >
                        {badgeStyle.label}
                      </span>
                    </div>
                    <div className="pt-1 border-t border-slate-200/50 dark:border-slate-700/50">
                      <p className="text-xs font-black">
                        {formatRupiah(m.total)}
                        <span className={`text-[10px] font-semibold ${mutedTextCls}`}> / {formatRupiahSingkat(nominalBulanan)}</span>
                      </p>
                      {m.state === 'cicil' && (
                        <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                          Kurang {formatRupiah(m.remaining)}
                        </p>
                      )}
                      {m.entries.length > 0 && (
                        <p className={`text-[10px] mt-0.5 ${mutedTextCls}`}>
                          Tgl {formatTanggalID(m.entries[0].tanggal_bayar || m.entries[0].created_at)}
                        </p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Riwayat bayar saya sendiri */}
            {iuranList.filter(i => String(i.siswa_nisn) === String(myNisn)).length > 0 && (
              <div className="pt-3 border-t border-slate-200/70 dark:border-slate-700/70">
                <h4 className="text-xs font-extrabold uppercase tracking-wider mb-2.5 opacity-75">Riwayat Pembayaran Saya</h4>
                <div className="space-y-2">
                  {iuranList.filter(i => String(i.siswa_nisn) === String(myNisn)).slice(0, 15).map(tx => (
                    <div key={tx.id} className={`flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-xs ${subCardCls}`}>
                      <div>
                        <p className="font-bold">
                          {NAMA_BULAN[tx.bulan]} {tx.tahun}
                          <span className={`ml-1.5 text-[10px] font-semibold ${mutedTextCls}`}>({tx.tipe_bayar === 'CICIL' ? 'Cicilan' : 'Lunas'})</span>
                        </p>
                        <p className={`text-[11px] ${mutedTextCls}`}>
                          {formatTanggalID(tx.tanggal_bayar || tx.created_at)} • Dicatat oleh {tx.diinput_oleh_nama || tx.diinput_oleh_role}
                          {tx.keterangan ? ` • ${tx.keterangan}` : ''}
                        </p>
                      </div>
                      <span className="font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                        +{formatRupiah(tx.jumlah)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Pemasukan Kelas (Transparansi Read-Only) */}
        {siswaReadTab === 'pemasukan' && (
          <div className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${cardCls}`}>
            <div>
              <h3 className="font-extrabold text-sm sm:text-base">Transparansi Pemasukan Kas Kelas {selectedKelas}</h3>
              <p className={`text-xs mt-0.5 ${mutedTextCls}`}>
                Rekapitulasi total uang masuk kas kelas per bulan (mode lihat saja).
              </p>
            </div>

            {saldoAwal > 0 && (
              <div className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${subCardCls}`}>
                <div>
                  <p className="text-xs font-extrabold">Saldo Awal Kas Kelas</p>
                  <p className={`text-[11px] ${mutedTextCls}`}>{kasConfig.catatan_saldo_awal || 'Saldo bawaan awal periode'}</p>
                </div>
                <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">+{formatRupiah(saldoAwal)}</span>
              </div>
            )}

            {pemasukanBulanList.length === 0 ? (
              <div className={`py-10 text-center text-xs ${mutedTextCls}`}>
                Belum ada pemasukan iuran kas yang tercatat untuk kelas {selectedKelas}.
              </div>
            ) : (
              <div className="space-y-2">
                {pemasukanBulanList.map(row => (
                  <div key={`${row.tahun}-${row.bulan}`} className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${subCardCls}`}>
                    <div>
                      <p className="text-xs font-extrabold">{NAMA_BULAN[row.bulan]} {row.tahun}</p>
                      <p className={`text-[11px] ${mutedTextCls}`}>
                        {row.jumlah_siswa_bayar} siswa berpartisipasi • {row.jumlah_transaksi} kali setoran
                      </p>
                    </div>
                    <span className="text-sm font-black text-emerald-600 dark:text-emerald-400 shrink-0">
                      +{formatRupiah(row.total)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Pengeluaran Kelas (Transparansi Read-Only) */}
        {siswaReadTab === 'pengeluaran' && (
          <div className={`rounded-2xl border p-4 sm:p-5 space-y-4 ${cardCls}`}>
            <div>
              <h3 className="font-extrabold text-sm sm:text-base">Transparansi Pengeluaran Kas Kelas {selectedKelas}</h3>
              <p className={`text-xs mt-0.5 ${mutedTextCls}`}>
                Daftar seluruh penggunaan dana kas kelas {selectedKelas} (mode lihat saja).
              </p>
            </div>
            {pengeluaranList.length === 0 ? (
              <div className={`py-10 text-center text-xs ${mutedTextCls}`}>
                Belum ada pengeluaran kas kelas yang tercatat.
              </div>
            ) : (
              <div className="space-y-2.5">
                {pengeluaranList.map(item => (
                  <div key={item.id} className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${subCardCls}`}>
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }} className="px-2 py-0.5 rounded-md text-[10px] font-extrabold">
                          {item.kategori}
                        </span>
                        <span className={`text-[11px] font-semibold ${mutedTextCls}`}>{formatTanggalID(item.tanggal)}</span>
                      </div>
                      <p className="text-xs sm:text-sm font-bold">{item.keterangan}</p>
                      <p className={`text-[11px] ${mutedTextCls}`}>Dicatat oleh {item.diinput_oleh_nama || item.diinput_oleh_role}</p>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      {item.bukti_url && (
                        <button
                          type="button"
                          onClick={() => setLightboxImg(item.bukti_url)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-sky-300 text-sky-700 bg-sky-50 hover:bg-sky-100 cursor-pointer"
                        >
                          Lihat Nota
                        </button>
                      )}
                      <span className="text-sm font-black text-rose-600 dark:text-rose-400">
                        -{formatRupiah(item.jumlah)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  // ========================================================================
  // MAIN RENDER
  // ========================================================================
  const bendaharaNamesDisplay = useMemo(() => {
    if (kasBendaharaList.length === 0) return 'Belum ditunjuk'
    return kasBendaharaList.map(b => siswaNameMap[b.siswa_nisn] || b.siswa_nisn).join(', ')
  }, [kasBendaharaList, siswaNameMap])

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      {ConfirmModalComponent}

      {/* Floating Toast */}
      {toast && (
        <div
          style={{
            backgroundColor: toast.type === 'error' ? '#E94560' : '#1A1A2E',
            color: '#F9F7F7'
          }}
          className="fixed bottom-20 md:bottom-6 right-4 z-[9999] px-4 py-3 rounded-2xl shadow-xl text-xs font-extrabold flex items-center gap-2 max-w-sm animate-slide-up"
        >
          <span>{toast.type === 'error' ? '⚠️' : '✅'}</span>
          <span>{toast.text}</span>
        </div>
      )}

      {/* HERO BANNER — Cirrus Theme */}
      <div className="cirrus-sky-hero rounded-[22px] p-5 md:p-6 relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }} className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider">
                Kas Kelas • TA {resolvedTa?.nama || '-'}
              </span>
              {mode === 'siswa' && isBendaharaKas && (
                <span style={{ backgroundColor: '#FFD166', color: '#0F172A' }} className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase">
                  Petugas Bendahara Kas
                </span>
              )}
              {mode === 'siswa' && !isBendaharaKas && (
                <span style={{ backgroundColor: 'rgba(255,255,255,0.2)' }} className="px-2.5 py-0.5 rounded-full text-[10px] font-bold">
                  Mode Lihat Saja
                </span>
              )}
            </div>
            <h2 className="font-cirrus-display text-xl sm:text-2xl font-extrabold tracking-tight">
              Kas Kelas {selectedKelas || ''}
            </h2>
            <p className="text-xs sm:text-sm opacity-90">
              Iuran tetap <strong>{formatRupiah(nominalBulanan)}/bulan</strong>
              {isPetugasActive && (
                <span> • Bendahara Kas: <strong>{bendaharaNamesDisplay}</strong></span>
              )}
            </p>
          </div>

          {/* Controls: Class Selector + Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            {isStaffManager && semuaKelas.length > 1 && (
              <select
                value={selectedKelas}
                onChange={(e) => setSelectedKelas(e.target.value)}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="px-3.5 py-2 rounded-xl text-xs font-extrabold outline-none cursor-pointer border border-white/15"
              >
                {semuaKelas.map(k => (
                  <option key={k} value={k}>Kelas {k}</option>
                ))}
              </select>
            )}

            {isStaffManager && selectedKelas && (
              <>
                <button
                  type="button"
                  onClick={handleOpenConfig}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="px-3.5 py-2 rounded-xl text-xs font-extrabold hover:opacity-90 active:scale-95 transition-all cursor-pointer"
                >
                  ⚙️ Atur Nominal
                </button>
                <button
                  type="button"
                  onClick={handleOpenBendaharaModal}
                  style={{ backgroundColor: '#FFD166', color: '#0F172A' }}
                  className="px-3.5 py-2 rounded-xl text-xs font-extrabold hover:brightness-95 active:scale-95 transition-all cursor-pointer"
                >
                  👑 Bendahara Kas ({kasBendaharaList.length})
                </button>
              </>
            )}

            {isPetugasActive && selectedKelas && (
              <button
                type="button"
                onClick={handleExportExcel}
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-3.5 py-2 rounded-xl text-xs font-extrabold hover:brightness-95 active:scale-95 transition-all cursor-pointer"
              >
                📊 Export Excel
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Panel Admin: Toggle Hide/Unhide Menu Kas Kelas (Siswa & Wali Kelas) */}
      {mode === 'admin' && (
        <div className={`rounded-2xl border p-4 grid grid-cols-1 md:grid-cols-2 gap-3 ${cardCls}`}>
          <div className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${subCardCls}`}>
            <div className="min-w-0">
              <p className="text-xs font-extrabold">Tampilkan di Portal Siswa</p>
              <p className={`text-[11px] ${mutedTextCls}`}>
                Status: {showKasSiswa
                  ? <span className="text-emerald-600 dark:text-emerald-400 font-extrabold">🟢 DITAMPILKAN</span>
                  : <span className="text-rose-600 dark:text-rose-400 font-extrabold">🔴 DISEMBUNYIKAN</span>}
              </p>
            </div>
            <button
              type="button"
              disabled={isTogglingSettings}
              onClick={() => handleToggleKasVisibility('show_kas_kelas_siswa', showKasSiswa)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${
                showKasSiswa ? 'bg-emerald-600' : 'bg-slate-400'
              }`}
              title="Toggle menu Kas Kelas di Siswa"
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                  showKasSiswa ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${subCardCls}`}>
            <div className="min-w-0">
              <p className="text-xs font-extrabold">Tampilkan di Portal Wali Kelas</p>
              <p className={`text-[11px] ${mutedTextCls}`}>
                Status: {showKasWaliKelas
                  ? <span className="text-emerald-600 dark:text-emerald-400 font-extrabold">🟢 DITAMPILKAN</span>
                  : <span className="text-rose-600 dark:text-rose-400 font-extrabold">🔴 DISEMBUNYIKAN</span>}
              </p>
            </div>
            <button
              type="button"
              disabled={isTogglingSettings}
              onClick={() => handleToggleKasVisibility('show_kas_kelas_wali_kelas', showKasWaliKelas)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 disabled:opacity-50 ${
                showKasWaliKelas ? 'bg-emerald-600' : 'bg-slate-400'
              }`}
              title="Toggle menu Kas Kelas di Wali Kelas"
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                  showKasWaliKelas ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {/* 4 Summary Metric Cards — di luar .cirrus-sky-hero agar kontras teks tajam di Light & Dark Mode */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className={`rounded-2xl border p-4 shadow-2xs ${cardCls}`}>
          <p className={`text-[10px] font-extrabold uppercase tracking-wider ${mutedTextCls}`}>Saldo Kas Saat Ini</p>
          <p className={`text-lg sm:text-xl font-black mt-1 ${summaryStats.saldoAkhir < 0 ? 'text-rose-600' : isDark ? 'text-sky-300' : 'text-[#0F3460]'}`}>
            {formatRupiah(summaryStats.saldoAkhir)}
          </p>
          {saldoAwal > 0 && (
            <p className={`text-[10px] mt-0.5 ${mutedTextCls}`}>Termasuk saldo awal {formatRupiahSingkat(saldoAwal)}</p>
          )}
        </div>
        <div className={`rounded-2xl border p-4 shadow-2xs ${cardCls}`}>
          <p className={`text-[10px] font-extrabold uppercase tracking-wider ${mutedTextCls}`}>Total Pemasukan</p>
          <p className="text-lg sm:text-xl font-black mt-1 text-emerald-600 dark:text-emerald-400">
            {formatRupiah(summaryStats.totalPemasukan)}
          </p>
          <p className={`text-[10px] mt-0.5 ${mutedTextCls}`}>Iuran terkumpul {formatRupiahSingkat(summaryStats.totalIuran)}</p>
        </div>
        <div className={`rounded-2xl border p-4 shadow-2xs ${cardCls}`}>
          <p className={`text-[10px] font-extrabold uppercase tracking-wider ${mutedTextCls}`}>Total Pengeluaran</p>
          <p className="text-lg sm:text-xl font-black mt-1 text-rose-600 dark:text-rose-400">
            {formatRupiah(summaryStats.totalPengeluaran)}
          </p>
          <p className={`text-[10px] mt-0.5 ${mutedTextCls}`}>{pengeluaranList.length} catatan pengeluaran</p>
        </div>
        <div className={`rounded-2xl border p-4 shadow-2xs ${cardCls}`}>
          <p className={`text-[10px] font-extrabold uppercase tracking-wider ${mutedTextCls}`}>
            {isPetugasActive ? `Lunas ${selectedPeriod?.short || ''}` : 'Iuran Tetap / Bln'}
          </p>
          {isPetugasActive ? (
            <>
              <p className="text-lg sm:text-xl font-black mt-1">
                {periodStats.lunas} <span className={`text-xs font-bold ${mutedTextCls}`}>/ {semuaSiswaKelas.length} siswa</span>
              </p>
              <p className={`text-[10px] mt-0.5 ${mutedTextCls}`}>
                Terkumpul {formatRupiahSingkat(periodStats.totalNominalBulan)}
              </p>
            </>
          ) : (
            <>
              <p className="text-lg sm:text-xl font-black mt-1">
                {formatRupiah(nominalBulanan)}
              </p>
              <p className={`text-[10px] mt-0.5 ${mutedTextCls}`}>
                {ringkasanSiswa?.jumlah_siswa || '-'} siswa di kelas {selectedKelas}
              </p>
            </>
          )}
        </div>
      </div>

      {/* Mode Switcher khusus Siswa yang merangkap Bendahara Kas */}
      {mode === 'siswa' && isBendaharaKas && (
        <div className={`rounded-2xl border p-2 flex items-center gap-2 ${cardCls}`}>
          <button
            type="button"
            onClick={() => setSiswaViewMode('petugas')}
            style={siswaViewMode === 'petugas' ? { backgroundColor: '#0F3460', color: '#F9F7F7' } : undefined}
            className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
              siswaViewMode === 'petugas' ? 'shadow-xs' : mutedTextCls
            }`}
          >
            ✍️ Kelola Kas Kelas (Petugas Bendahara)
          </button>
          <button
            type="button"
            onClick={() => setSiswaViewMode('pribadi')}
            style={siswaViewMode === 'pribadi' ? { backgroundColor: '#0F3460', color: '#F9F7F7' } : undefined}
            className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
              siswaViewMode === 'pribadi' ? 'shadow-xs' : mutedTextCls
            }`}
          >
            👤 Status Kas Saya &amp; Transparansi
          </button>
        </div>
      )}

      {/* Loading or Empty */}
      {loading && semuaSiswaKelas.length === 0 ? (
        <div className={`rounded-2xl border p-12 text-center text-xs font-semibold ${cardCls} ${mutedTextCls}`}>
          Memuat data Kas Kelas...
        </div>
      ) : !selectedKelas ? (
        <div className={`rounded-2xl border p-12 text-center text-xs font-semibold ${cardCls} ${mutedTextCls}`}>
          Belum ada kelas aktif yang terdaftar untuk akun ini.
        </div>
      ) : !isPetugasActive ? (
        /* SISWA BIASA (READ-ONLY) */
        renderSiswaReadOnlyView()
      ) : (
        /* ADMIN / GURU WALI KELAS / BENDAHARA KAS */
        <div className="space-y-4">
          {/* Navigation Tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className={`p-1.5 rounded-2xl border inline-flex flex-wrap gap-1 ${cardCls}`}>
              {[
                { id: 'ceklis', label: '☑️ Ceklis Bulanan' },
                { id: 'matrix', label: '📅 Matrix 12 Bulan' },
                { id: 'pengeluaran', label: `🧾 Pengeluaran (${pengeluaranList.length})` },
                { id: 'riwayat', label: `📒 Buku Kas (${bukuKasList.length})` }
              ].map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  style={activeTab === t.id ? { backgroundColor: '#0F3460', color: '#F9F7F7' } : undefined}
                  className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                    activeTab === t.id ? 'shadow-xs' : `${mutedTextCls} hover:opacity-80`
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {activeTab === 'pengeluaran' && (
              <button
                type="button"
                onClick={handleOpenAddPengeluaran}
                style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                className="px-4 py-2.5 rounded-xl text-xs font-extrabold shadow-sm hover:brightness-95 active:scale-95 transition-all cursor-pointer self-start sm:self-auto"
              >
                + Catat Pengeluaran
              </button>
            )}
          </div>

          {/* ============================================================
              TAB 1: CEKLIS BULANAN
             ============================================================ */}
          {activeTab === 'ceklis' && (
            <div className={`rounded-2xl border overflow-hidden ${cardCls}`}>
              {/* Month Pills */}
              <div className="p-4 border-b border-slate-200/70 dark:border-[#2e2e2e] space-y-3">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {academicMonths.map(m => {
                    const active = m.key === selectedPeriodKey
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => setSelectedPeriodKey(m.key)}
                        style={active ? { backgroundColor: '#1A1A2E', color: '#7AE582' } : undefined}
                        className={`px-3 py-1.5 rounded-xl text-xs font-extrabold whitespace-nowrap transition-all cursor-pointer border ${
                          active
                            ? 'border-transparent shadow-xs'
                            : isDark
                              ? 'bg-[#262626] border-[#333] text-slate-300 hover:bg-[#303030]'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {m.short} {String(m.tahun).slice(-2)}
                      </button>
                    )
                  })}
                </div>

                {/* Search + Filter */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama siswa atau NISN..."
                    className={`w-full sm:w-72 px-3.5 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                  />
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[
                      { id: 'semua', label: `Semua (${semuaSiswaKelas.length})` },
                      { id: 'lunas', label: `Lunas (${periodStats.lunas})` },
                      { id: 'cicil', label: `Cicil (${periodStats.cicil})` },
                      { id: 'belum', label: `Belum (${periodStats.belum})` }
                    ].map(f => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setStatusFilter(f.id)}
                        style={statusFilter === f.id ? { backgroundColor: '#0F3460', color: '#F9F7F7' } : undefined}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold transition-all cursor-pointer border ${
                          statusFilter === f.id
                            ? 'border-transparent'
                            : isDark ? 'border-[#333] text-slate-400' : 'border-slate-200 text-slate-600'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Checklist Rows */}
              <div className="divide-y divide-slate-200/70 dark:divide-[#2e2e2e]">
                {filteredStudents.length === 0 ? (
                  <div className={`py-10 text-center text-xs ${mutedTextCls}`}>
                    Tidak ada siswa yang sesuai filter.
                  </div>
                ) : (
                  filteredStudents.map((siswa, idx) => {
                    const st = selectedPeriod ? getCellStatus(siswa.nisn, selectedPeriod.key) : { state: 'belum', total: 0, remaining: nominalBulanan, entries: [] }
                    const isBusy = busyNisn === `${siswa.nisn}-${selectedPeriod?.key}`
                    const isKasBen = bendaharaNisnSet.has(String(siswa.nisn))

                    return (
                      <div
                        key={siswa.nisn}
                        className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                          isDark ? 'hover:bg-[#262626]' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {/* Big Tactile Checkbox Button */}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleQuickChecklist(siswa, selectedPeriod)}
                            title={st.state === 'lunas' ? 'Klik untuk batalkan lunas' : `Klik untuk ceklis LUNAS (${formatRupiah(st.remaining || nominalBulanan)})`}
                            style={
                              st.state === 'lunas'
                                ? { backgroundColor: '#7AE582', borderColor: '#22C55E', color: '#0F172A' }
                                : st.state === 'cicil'
                                  ? { backgroundColor: '#FFD166', borderColor: '#F59E0B', color: '#0F172A' }
                                  : undefined
                            }
                            className={`w-9 h-9 rounded-xl border-2 flex items-center justify-center font-black text-base shrink-0 transition-all active:scale-90 cursor-pointer disabled:opacity-50 ${
                              st.state === 'belum'
                                ? isDark
                                  ? 'bg-[#1a1a1a] border-slate-600 text-slate-500 hover:border-emerald-400'
                                  : 'bg-white border-slate-300 text-slate-300 hover:border-emerald-500'
                                : 'shadow-xs'
                            }`}
                          >
                            {isBusy ? '·' : st.state === 'lunas' ? '✓' : st.state === 'cicil' ? '½' : ''}
                          </button>

                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className={`text-[11px] font-bold ${mutedTextCls}`}>{idx + 1}.</span>
                              <button
                                type="button"
                                onClick={() => setDetailSiswaModal(siswa)}
                                className="text-xs sm:text-sm font-extrabold truncate hover:underline text-left cursor-pointer"
                                title="Lihat rincian kas siswa 12 bulan"
                              >
                                {siswa.nama_lengkap}
                              </button>
                              {isKasBen && (
                                <span style={{ backgroundColor: '#FFD166', color: '#0F172A' }} className="px-1.5 py-0.5 rounded-md text-[9px] font-black">
                                  Bendahara Kas
                                </span>
                              )}
                            </div>
                            <p className={`text-[11px] font-mono ${mutedTextCls}`}>
                              {siswa.nisn}
                              {st.entries.length > 0 && (
                                <span className="font-sans"> • Tgl {formatTanggalID(st.entries[0].tanggal_bayar || st.entries[0].created_at)}</span>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-2.5 pl-12 sm:pl-0 shrink-0">
                          {/* Status Badge */}
                          <div className="text-right">
                            {st.state === 'lunas' ? (
                              <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-2.5 py-1 rounded-full text-[10px] font-black">
                                LUNAS • {formatRupiahSingkat(st.total)}
                              </span>
                            ) : st.state === 'cicil' ? (
                              <span style={{ backgroundColor: '#FFD166', color: '#0F172A' }} className="px-2.5 py-1 rounded-full text-[10px] font-black">
                                CICIL {formatRupiahSingkat(st.total)} / {formatRupiahSingkat(nominalBulanan)}
                              </span>
                            ) : (
                              <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${isDark ? 'bg-[#2a2a2a] text-slate-400' : 'bg-slate-100 text-slate-500'}`}>
                                Belum Bayar
                              </span>
                            )}
                          </div>

                          {/* Custom / Cicil Button */}
                          <button
                            type="button"
                            onClick={() => handleOpenCustomPay(siswa, selectedPeriod)}
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition-all active:scale-95 cursor-pointer ${
                              isDark
                                ? 'bg-[#262626] border-[#3a3a3a] text-sky-300 hover:bg-[#303030]'
                                : 'bg-slate-50 border-slate-200 text-[#0F3460] hover:bg-slate-100'
                            }`}
                            title="Input nominal custom, cicilan, atau bayar beberapa bulan sekaligus"
                          >
                            Rp Custom
                          </button>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}

          {/* ============================================================
              TAB 2: MATRIX 12 BULAN
             ============================================================ */}
          {activeTab === 'matrix' && (
            <div className={`rounded-2xl border overflow-hidden ${cardCls}`}>
              <div className="p-4 border-b border-slate-200/70 dark:border-[#2e2e2e] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold">Matrix Iuran Kas 12 Bulan — Kelas {selectedKelas}</h3>
                  <p className={`text-[11px] ${mutedTextCls}`}>Klik sel bulan mana saja untuk ceklis cepat atau input nominal custom.</p>
                </div>
                <div className="flex items-center gap-2 text-[10px] font-extrabold">
                  <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-2 py-0.5 rounded-md">✓ Lunas</span>
                  <span style={{ backgroundColor: '#FFD166', color: '#0F172A' }} className="px-2 py-0.5 rounded-md">½ Cicil</span>
                  <span className={`px-2 py-0.5 rounded-md ${isDark ? 'bg-[#2e2e2e] text-slate-400' : 'bg-slate-100 text-slate-500'}`}>– Belum</span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className={isDark ? 'bg-[#1a1a1a] text-slate-400 border-b border-[#2e2e2e]' : 'bg-slate-50 text-slate-500 border-b border-slate-200'}>
                      <th className="py-3 px-3 font-extrabold sticky left-0 z-10 min-w-[180px]" style={{ backgroundColor: isDark ? '#1a1a1a' : '#f8fafc' }}>Nama Siswa</th>
                      {academicMonths.map(m => (
                        <th key={m.key} className="py-3 px-2 text-center font-extrabold whitespace-nowrap">{m.short}</th>
                      ))}
                      <th className="py-3 px-3 text-right font-extrabold whitespace-nowrap">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-[#2e2e2e]">
                    {semuaSiswaKelas.map((s, idx) => {
                      let totalSiswa = 0
                      return (
                        <tr key={s.nisn} className={isDark ? 'hover:bg-[#262626]' : 'hover:bg-slate-50/70'}>
                          <td
                            className="py-2.5 px-3 font-bold sticky left-0 z-10 whitespace-nowrap"
                            style={{ backgroundColor: isDark ? '#202020' : '#ffffff' }}
                          >
                            <button
                              type="button"
                              onClick={() => setDetailSiswaModal(s)}
                              className="hover:underline text-left cursor-pointer"
                            >
                              {idx + 1}. {s.nama_lengkap}
                            </button>
                          </td>
                          {academicMonths.map(m => {
                            const st = getCellStatus(s.nisn, m.key)
                            totalSiswa += st.total
                            return (
                              <td key={m.key} className="py-2 px-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleOpenCustomPay(s, m)}
                                  title={`${s.nama_lengkap} • ${m.label}: ${formatRupiah(st.total)} / ${formatRupiah(nominalBulanan)}`}
                                  style={
                                    st.state === 'lunas'
                                      ? { backgroundColor: '#7AE582', color: '#0F172A' }
                                      : st.state === 'cicil'
                                        ? { backgroundColor: '#FFD166', color: '#0F172A' }
                                        : undefined
                                  }
                                  className={`w-8 h-7 rounded-lg text-[10px] font-black transition-all active:scale-90 cursor-pointer ${
                                    st.state === 'belum'
                                      ? isDark ? 'bg-[#2a2a2a] text-slate-500 hover:bg-[#363636]' : 'bg-slate-100 text-slate-400 hover:bg-slate-200'
                                      : 'shadow-2xs'
                                  }`}
                                >
                                  {st.state === 'lunas' ? '✓' : st.state === 'cicil' ? `${Math.round(st.total / 1000)}k` : '–'}
                                </button>
                              </td>
                            )
                          })}
                          <td className="py-2.5 px-3 text-right font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                            {formatRupiahSingkat(totalSiswa)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ============================================================
              TAB 3: CATATAN PENGELUARAN
             ============================================================ */}
          {activeTab === 'pengeluaran' && (
            <div className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${cardCls}`}>
              {pengeluaranList.length === 0 ? (
                <div className={`py-12 text-center space-y-2 ${mutedTextCls}`}>
                  <p className="text-xs font-bold">Belum ada catatan pengeluaran kas kelas {selectedKelas}.</p>
                  <button
                    type="button"
                    onClick={handleOpenAddPengeluaran}
                    style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                    className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer"
                  >
                    + Tambah Pengeluaran Pertama
                  </button>
                </div>
              ) : (
                pengeluaranList.map(item => {
                  const editable = canModifyEntry(item.diinput_oleh_role)
                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${subCardCls}`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }} className="px-2.5 py-0.5 rounded-lg text-[10px] font-extrabold">
                            {item.kategori}
                          </span>
                          <span className={`text-[11px] font-semibold ${mutedTextCls}`}>{formatTanggalID(item.tanggal)}</span>
                        </div>
                        <p className="text-xs sm:text-sm font-extrabold">{item.keterangan}</p>
                        <p className={`text-[11px] ${mutedTextCls}`}>
                          Dicatat oleh <strong>{item.diinput_oleh_nama || item.diinput_oleh_role}</strong> ({item.diinput_oleh_role})
                        </p>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 flex-wrap">
                        <span className="text-sm sm:text-base font-black text-rose-600 dark:text-rose-400">
                          -{formatRupiah(item.jumlah)}
                        </span>
                        {item.bukti_url && (
                          <button
                            type="button"
                            onClick={() => setLightboxImg(item.bukti_url)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-sky-300 text-sky-700 bg-sky-50 hover:bg-sky-100 cursor-pointer"
                          >
                            📷 Nota
                          </button>
                        )}
                        {editable && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEditPengeluaran(item)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                isDark ? 'border-[#3a3a3a] text-slate-200 hover:bg-[#333]' : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeletePengeluaran(item)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                            >
                              Hapus
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}

          {/* ============================================================
              TAB 4: BUKU KAS (RIWAYAT GABUNGAN)
             ============================================================ */}
          {activeTab === 'riwayat' && (
            <div className={`rounded-2xl border p-4 sm:p-5 space-y-2.5 ${cardCls}`}>
              {bukuKasList.length === 0 ? (
                <div className={`py-12 text-center text-xs ${mutedTextCls}`}>
                  Belum ada mutasi kas masuk atau keluar di kelas {selectedKelas}.
                </div>
              ) : (
                bukuKasList.slice(0, 150).map(item => {
                  const editable = canModifyEntry(item.olehRole)
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${subCardCls}`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <span
                          style={
                            item.kind === 'MASUK'
                              ? { backgroundColor: '#7AE582', color: '#0F172A' }
                              : { backgroundColor: '#E94560', color: '#F9F7F7' }
                          }
                          className="px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0 mt-0.5"
                        >
                          {item.kind}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold truncate">{item.judul}</p>
                          <p className={`text-[11px] ${mutedTextCls}`}>
                            {item.subjudul}{item.keterangan ? ` • ${item.keterangan}` : ''}
                          </p>
                          <p className={`text-[10px] ${mutedTextCls}`}>
                            {formatTanggalID(item.tanggal)} • oleh {item.olehNama}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                        <span className={`text-sm font-black ${item.kind === 'MASUK' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {item.kind === 'MASUK' ? '+' : '-'}{formatRupiah(item.jumlah)}
                        </span>
                        {item.bukti_url && (
                          <button
                            type="button"
                            onClick={() => setLightboxImg(item.bukti_url)}
                            className="px-2 py-1 rounded-lg text-[10px] font-bold border border-sky-300 text-sky-700 bg-sky-50 cursor-pointer"
                          >
                            Nota
                          </button>
                        )}
                        {editable && (
                          <button
                            type="button"
                            onClick={() => item.kind === 'MASUK' ? handleDeleteIuran(item.raw) : handleDeletePengeluaran(item.raw)}
                            className="px-2 py-1 rounded-lg text-[10px] font-bold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            Hapus
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================================================================
          MODAL 1: BAYAR CUSTOM / CICILAN / BATALKAN PEMBAYARAN BULAN
         ================================================================== */}
      {customPayModal && (() => {
        const liveStatus = getCellStatus(customPayModal.siswa.nisn, customPayModal.periode.key)
        const canCancelAll = liveStatus.entries.length > 0 && liveStatus.entries.every(e => canModifyEntry(e.diinput_oleh_role))
        return createPortal(
          <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
            <form onSubmit={handleSaveCustomPay} className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto ${cardCls}`}>
              <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-[#2e2e2e] pb-3">
                <div>
                  <h3 className="text-base font-extrabold">
                    {liveStatus.state === 'lunas' ? 'Status Pembayaran Bulan Ini' : 'Bayar Custom / Cicilan'}
                  </h3>
                  <p className={`text-xs ${mutedTextCls}`}>{customPayModal.siswa.nama_lengkap} • {customPayModal.periode.label}</p>
                </div>
                <button type="button" onClick={() => setCustomPayModal(null)} className="text-slate-400 hover:text-slate-600 font-bold text-lg cursor-pointer">✕</button>
              </div>

              {/* Existing payments for this month + Batalkan Centang */}
              {liveStatus.entries.length > 0 && (
                <div className={`rounded-2xl border p-3.5 space-y-2.5 ${subCardCls}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold">
                      Terbayar: <strong className="text-emerald-600 dark:text-emerald-400">{formatRupiah(liveStatus.total)}</strong> / {formatRupiah(nominalBulanan)}
                    </span>
                    <span
                      style={
                        liveStatus.state === 'lunas'
                          ? { backgroundColor: '#7AE582', color: '#0F172A' }
                          : { backgroundColor: '#FFD166', color: '#0F172A' }
                      }
                      className="px-2 py-0.5 rounded-full text-[10px] font-black"
                    >
                      {liveStatus.state === 'lunas' ? 'LUNAS ✓' : `Sisa ${formatRupiahSingkat(liveStatus.remaining)}`}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {liveStatus.entries.map(tx => (
                      <div key={tx.id} className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-[11px] ${cardCls}`}>
                        <div className="min-w-0">
                          <p className="font-extrabold">{formatRupiah(tx.jumlah)} <span className={`font-normal ${mutedTextCls}`}>• {formatTanggalID(tx.tanggal_bayar || tx.created_at)}</span></p>
                          <p className={`text-[10px] truncate ${mutedTextCls}`}>
                            oleh {tx.diinput_oleh_nama || tx.diinput_oleh_role}{tx.keterangan ? ` • ${tx.keterangan}` : ''}
                          </p>
                        </div>
                        {canModifyEntry(tx.diinput_oleh_role) && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleDeleteIuran(tx)}
                            className="px-2.5 py-1 rounded-lg text-[10px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            Hapus
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {canCancelAll && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleCancelMonthPayments(customPayModal.siswa, customPayModal.periode)}
                      style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                      className="w-full py-2.5 px-3 rounded-xl text-xs font-extrabold hover:brightness-95 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50"
                    >
                      🗑️ Batalkan Centang / Hapus Pembayaran Bulan Ini
                    </button>
                  )}
                </div>
              )}

              {/* Quick 1-click Lunas button if not yet lunas */}
              {liveStatus.state !== 'lunas' && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={async () => {
                    const target = customPayModal
                    setCustomPayModal(null)
                    await handleQuickChecklist(target.siswa, target.periode)
                  }}
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="w-full py-2.5 px-3 rounded-xl text-xs font-black hover:brightness-95 active:scale-[0.99] transition-all cursor-pointer"
                >
                  ✓ Langsung Ceklis Lunas ({formatRupiah(liveStatus.remaining > 0 ? liveStatus.remaining : nominalBulanan)})
                </button>
              )}

              {/* Form input nominal custom / cicilan */}
              <div className="pt-1 border-t border-slate-200/70 dark:border-[#2e2e2e] space-y-3">
                <div>
                  <label className="block text-xs font-extrabold mb-1.5">
                    {liveStatus.state === 'lunas' ? 'Tambah Nominal Tambahan (Opsional, Rp)' : 'Atau Input Nominal Custom / Cicilan (Rp)'}
                  </label>
                  <input
                    type="number"
                    min="100"
                    step="100"
                    required
                    value={payNominal}
                    onChange={(e) => setPayNominal(e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-black outline-none ${inputCls}`}
                    placeholder="Contoh: 5000"
                  />
                  <div className="flex items-center gap-1.5 flex-wrap mt-2">
                    {[2000, 5000, nominalBulanan, nominalBulanan * 2, nominalBulanan * 3]
                      .filter((v, i, a) => v > 0 && a.indexOf(v) === i)
                      .map(preset => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setPayNominal(String(preset))
                            if (nominalBulanan > 0 && preset > nominalBulanan) {
                              setPayJumlahBulan(Math.ceil(preset / nominalBulanan))
                            } else {
                              setPayJumlahBulan(1)
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                            isDark ? 'border-[#3a3a3a] bg-[#262626] hover:bg-[#333]' : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                          }`}
                        >
                          {formatRupiahSingkat(preset)}
                        </button>
                      ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-extrabold mb-1">Alokasi Bulan</label>
                    <select
                      value={payJumlahBulan}
                      onChange={(e) => setPayJumlahBulan(Number(e.target.value))}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${inputCls}`}
                    >
                      <option value={1}>Hanya {customPayModal.periode.short}</option>
                      <option value={2}>Bagi 2 bulan berurutan</option>
                      <option value={3}>Bagi 3 bulan berurutan</option>
                      <option value={6}>Bagi 6 bulan berurutan</option>
                      <option value={12}>Bagi s/d 12 bulan</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-extrabold mb-1">Tanggal Bayar</label>
                    <input
                      type="date"
                      value={payTanggal}
                      onChange={(e) => setPayTanggal(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${inputCls}`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-extrabold mb-1">Catatan (Opsional)</label>
                  <input
                    type="text"
                    value={payKeterangan}
                    onChange={(e) => setPayKeterangan(e.target.value)}
                    placeholder="Mis: Cicilan ke-1, titip teman, dll."
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCustomPayModal(null)} className={`px-4 py-2 text-xs font-bold cursor-pointer ${mutedTextCls}`}>
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                  className="px-5 py-2.5 rounded-xl text-xs font-extrabold shadow-md hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? 'Menyimpan...' : 'Simpan Pembayaran'}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )
      })()}

      {/* ==================================================================
          MODAL 2: PENGATURAN NOMINAL & SALDO AWAL (STAFF ONLY)
         ================================================================== */}
      {showConfigModal && createPortal(
        <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <form onSubmit={handleSaveConfig} className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl space-y-4 ${cardCls}`}>
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-[#2e2e2e] pb-3">
              <h3 className="text-base font-extrabold">⚙️ Pengaturan Kas Kelas {selectedKelas}</h3>
              <button type="button" onClick={() => setShowConfigModal(false)} className="text-slate-400 font-bold text-lg cursor-pointer">✕</button>
            </div>

            <div>
              <label className="block text-xs font-extrabold mb-1">Nominal Iuran Kas per Bulan (Rp)</label>
              <input
                type="number"
                min="0"
                step="500"
                required
                value={cfgNominal}
                onChange={(e) => setCfgNominal(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-black outline-none ${inputCls}`}
              />
              <p className={`text-[10px] mt-1 ${mutedTextCls}`}>Nominal ini menjadi target 1-klik Ceklis Lunas per bulan.</p>
            </div>

            <div>
              <label className="block text-xs font-extrabold mb-1">Saldo Awal Kas (Opsional, Rp)</label>
              <input
                type="number"
                min="0"
                step="500"
                value={cfgSaldoAwal}
                onChange={(e) => setCfgSaldoAwal(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-black outline-none ${inputCls}`}
              />
              <p className={`text-[10px] mt-1 ${mutedTextCls}`}>Isi jika kelas sudah punya sisa uang kas sebelum memakai aplikasi.</p>
            </div>

            <div>
              <label className="block text-xs font-extrabold mb-1">Catatan Saldo Awal</label>
              <input
                type="text"
                value={cfgCatatanSaldo}
                onChange={(e) => setCfgCatatanSaldo(e.target.value)}
                placeholder="Mis: Sisa kas semester lalu"
                className={`w-full px-3.5 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowConfigModal(false)} className={`px-4 py-2 text-xs font-bold cursor-pointer ${mutedTextCls}`}>Batal</button>
              <button
                type="submit"
                disabled={isSaving}
                style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                className="px-5 py-2.5 rounded-xl text-xs font-extrabold shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* ==================================================================
          MODAL 3: TUNJUK BENDAHARA KAS (STAFF ONLY)
         ================================================================== */}
      {showBendaharaModal && createPortal(
        <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col ${cardCls}`}>
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-[#2e2e2e] pb-3 shrink-0">
              <div>
                <h3 className="text-base font-extrabold">👑 Pilih Bendahara Kas {selectedKelas}</h3>
                <p className={`text-[11px] mt-0.5 ${mutedTextCls}`}>
                  Bisa pilih 1 atau lebih siswa (boleh sama dengan bendahara tabungan).
                </p>
              </div>
              <button type="button" onClick={() => setShowBendaharaModal(false)} className="text-slate-400 font-bold text-lg cursor-pointer">✕</button>
            </div>

            <div className="overflow-y-auto space-y-1.5 pr-1 flex-1">
              {semuaSiswaKelas.map(s => {
                const checked = selectedBendaharaNisns.includes(String(s.nisn))
                const isTabBen = tabunganBendaharaNisnSet.has(String(s.nisn))
                return (
                  <button
                    key={s.nisn}
                    type="button"
                    onClick={() => toggleBendaharaNisn(s.nisn)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      checked
                        ? isDark ? 'bg-amber-950/40 border-amber-500/60' : 'bg-amber-50 border-amber-400'
                        : subCardCls
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold truncate">{s.nama_lengkap}</p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className={`text-[10px] font-mono ${mutedTextCls}`}>{s.nisn}</span>
                        {isTabBen && (
                          <span className="px-1.5 py-0.2 rounded-md text-[9px] font-extrabold bg-emerald-100 text-emerald-800">
                            Bendahara Tabungan
                          </span>
                        )}
                      </div>
                    </div>
                    <span
                      style={checked ? { backgroundColor: '#FFD166', color: '#0F172A' } : undefined}
                      className={`w-6 h-6 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                        checked ? '' : 'border border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {checked ? '✓' : ''}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-[#2e2e2e] shrink-0">
              <span className={`text-xs font-bold ${mutedTextCls}`}>{selectedBendaharaNisns.length} siswa dipilih</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setShowBendaharaModal(false)} className={`px-3 py-2 text-xs font-bold cursor-pointer ${mutedTextCls}`}>Batal</button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSaveBendahara}
                  style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                  className="px-5 py-2.5 rounded-xl text-xs font-extrabold shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? 'Menyimpan...' : 'Simpan Petugas'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ==================================================================
          MODAL 4: TAMBAH / EDIT PENGELUARAN
         ================================================================== */}
      {showPengeluaranModal && createPortal(
        <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <form onSubmit={handleSavePengeluaran} className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto ${cardCls}`}>
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-[#2e2e2e] pb-3">
              <h3 className="text-base font-extrabold">
                {editingPengeluaran ? 'Edit Pengeluaran Kas' : '🧾 Catat Pengeluaran Kas'}
              </h3>
              <button type="button" onClick={() => setShowPengeluaranModal(false)} className="text-slate-400 font-bold text-lg cursor-pointer">✕</button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-extrabold mb-1">Tanggal</label>
                <input
                  type="date"
                  required
                  value={expTanggal}
                  onChange={(e) => setExpTanggal(e.target.value)}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-xs font-extrabold mb-1">Kategori</label>
                <select
                  value={expKategori}
                  onChange={(e) => setExpKategori(e.target.value)}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-bold outline-none ${inputCls}`}
                >
                  {KATEGORI_PENGELUARAN.map(k => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-extrabold mb-1">Nominal Pengeluaran (Rp)</label>
              <input
                type="number"
                min="100"
                step="100"
                required
                value={expNominal}
                onChange={(e) => setExpNominal(e.target.value)}
                placeholder="Contoh: 25000"
                className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-black outline-none ${inputCls}`}
              />
              <p className={`text-[10px] mt-1 ${mutedTextCls}`}>Saldo kas tersedia: <strong>{formatRupiah(summaryStats.saldoAkhir)}</strong></p>
            </div>

            <div>
              <label className="block text-xs font-extrabold mb-1">Keterangan / Keperluan</label>
              <textarea
                rows={2}
                required
                value={expKeterangan}
                onChange={(e) => setExpKeterangan(e.target.value)}
                placeholder="Contoh: Beli spidol papan tulis 3 pcs & penghapus"
                className={`w-full px-3.5 py-2 rounded-xl border text-xs font-semibold outline-none ${inputCls}`}
              />
            </div>

            <div>
              <label className="block text-xs font-extrabold mb-1">Foto Nota / Struk (Opsional, maks 5MB)</label>
              <input
                type="file"
                accept="image/*,.pdf"
                onChange={handleNotaFileChange}
                className={`w-full text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-slate-200 file:text-slate-800 cursor-pointer ${mutedTextCls}`}
              />
              {expNotaPreview && (
                <img src={expNotaPreview} alt="Preview Nota" className="mt-2 max-h-36 rounded-xl border border-slate-200 object-contain" />
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowPengeluaranModal(false)} className={`px-4 py-2 text-xs font-bold cursor-pointer ${mutedTextCls}`}>Batal</button>
              <button
                type="submit"
                disabled={isSaving}
                style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                className="px-5 py-2.5 rounded-xl text-xs font-extrabold shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? 'Menyimpan...' : 'Simpan Pengeluaran'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* ==================================================================
          MODAL 5: DETAIL 12 BULAN PER SISWA
         ================================================================== */}
      {detailSiswaModal && createPortal(
        <div className="fixed inset-0 z-[9990] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className={`w-full max-w-lg rounded-3xl border p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col ${cardCls}`}>
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-[#2e2e2e] pb-3 shrink-0">
              <div>
                <h3 className="text-base font-extrabold">{detailSiswaModal.nama_lengkap}</h3>
                <p className={`text-xs font-mono ${mutedTextCls}`}>{detailSiswaModal.nisn} • Kelas {selectedKelas}</p>
              </div>
              <button type="button" onClick={() => setDetailSiswaModal(null)} className="text-slate-400 font-bold text-lg cursor-pointer">✕</button>
            </div>

            <div className="overflow-y-auto space-y-3 pr-1 flex-1">
              <div className="grid grid-cols-3 gap-2">
                {academicMonths.map(m => {
                  const st = getCellStatus(detailSiswaModal.nisn, m.key)
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => {
                        setDetailSiswaModal(null)
                        handleOpenCustomPay(detailSiswaModal, m)
                      }}
                      className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer ${subCardCls}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-extrabold">{m.short} {String(m.tahun).slice(-2)}</span>
                        <span
                          style={
                            st.state === 'lunas'
                              ? { backgroundColor: '#7AE582', color: '#0F172A' }
                              : st.state === 'cicil'
                                ? { backgroundColor: '#FFD166', color: '#0F172A' }
                                : undefined
                          }
                          className={`px-1.5 py-0.5 rounded text-[9px] font-black ${
                            st.state === 'belum' ? 'bg-slate-200 dark:bg-[#333] text-slate-500' : ''
                          }`}
                        >
                          {st.state === 'lunas' ? '✓' : st.state === 'cicil' ? '½' : '–'}
                        </span>
                      </div>
                      <p className="text-xs font-black mt-1">{formatRupiahSingkat(st.total)}</p>
                    </button>
                  )
                })}
              </div>

              {/* Individual payment entries with delete button */}
              <div className="pt-2 border-t border-slate-200/70 dark:border-[#2e2e2e]">
                <h4 className="text-xs font-extrabold uppercase tracking-wider mb-2 opacity-75">Riwayat Setoran Siswa</h4>
                {iuranList.filter(i => String(i.siswa_nisn) === String(detailSiswaModal.nisn)).length === 0 ? (
                  <p className={`text-xs ${mutedTextCls}`}>Belum ada setoran kas.</p>
                ) : (
                  <div className="space-y-1.5">
                    {iuranList.filter(i => String(i.siswa_nisn) === String(detailSiswaModal.nisn)).map(tx => (
                      <div key={tx.id} className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${subCardCls}`}>
                        <div>
                          <p className="font-bold">{NAMA_BULAN[tx.bulan]} {tx.tahun} • {formatRupiah(tx.jumlah)}</p>
                          <p className={`text-[10px] ${mutedTextCls}`}>
                            {formatTanggalID(tx.tanggal_bayar || tx.created_at)} • {tx.diinput_oleh_nama || tx.diinput_oleh_role}
                            {tx.keterangan ? ` • ${tx.keterangan}` : ''}
                          </p>
                        </div>
                        {canModifyEntry(tx.diinput_oleh_role) && (
                          <button
                            type="button"
                            onClick={() => handleDeleteIuran(tx)}
                            className="text-[10px] font-extrabold text-rose-600 hover:underline cursor-pointer shrink-0"
                          >
                            Hapus
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ==================================================================
          LIGHTBOX FOTO NOTA
         ================================================================== */}
      {lightboxImg && createPortal(
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 z-[9995] bg-black/80 flex items-center justify-center p-4 cursor-pointer"
        >
          <div onClick={(e) => e.stopPropagation()} className="relative max-w-2xl w-full">
            <button
              type="button"
              onClick={() => setLightboxImg(null)}
              className="absolute -top-10 right-0 text-white text-sm font-extrabold bg-white/15 px-3 py-1.5 rounded-xl cursor-pointer"
            >
              ✕ Tutup
            </button>
            <img src={lightboxImg} alt="Nota Pengeluaran" className="w-full max-h-[80vh] object-contain rounded-2xl shadow-2xl bg-white" />
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
