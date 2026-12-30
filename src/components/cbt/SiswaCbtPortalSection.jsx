import React, { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../supabaseClient'
import SiswaCbtPembahasanModal from './SiswaCbtPembahasanModal'
import SiswaCbtTokenModal from './SiswaCbtTokenModal'
import { getOrCreateDeviceId, detectDeviceInfo } from '../../utils/cbt/cbtDeviceHelper'
import { getServerNow } from '../../utils/dateUtils'
import { useThemeMode } from '../ThemeModeToggle'

// Kolom aman cbt_sesi_ujian untuk siswa (TIDAK pernah mengambil token_ruang / token_ujian / scoped_tokens)
const SAFE_SESI_COLS_WITH_TOKEN_FLAG = 'id, bank_soal_id, judul, guru_id, mapel, kelas_ids, kategori, waktu_buka, waktu_tutup, durasi_menit, kkm, status, skema_pg_kompleks, acak_soal, acak_opsi, tampilkan_nilai, tampilkan_kunci, instruksi, anti_curang, freeze_started_at, created_at, token_wajib'
const SAFE_SESI_COLS_LEGACY = 'id, bank_soal_id, judul, guru_id, mapel, kelas_ids, kategori, waktu_buka, waktu_tutup, durasi_menit, kkm, status, skema_pg_kompleks, acak_soal, acak_opsi, tampilkan_nilai, tampilkan_kunci, instruksi, anti_curang, freeze_started_at, created_at'

// Subject styling matcher khas aplikasi eBudimulia (Flat Solid Pekat)
function getSubjectTheme(mapelName = '') {
  const name = String(mapelName || '').toLowerCase()
  if (name.includes('matematika') || name.includes('mat') || name.includes('tik') || name.includes('informatika')) {
    return {
      badge: 'bg-[#0F3460] text-white border-[#0F3460]',
      cardBorder: 'border-slate-200 hover:border-slate-400',
      pill: 'bg-[#0F3460] text-white'
    }
  }
  if (name.includes('ipa') || name.includes('biologi') || name.includes('fisika')) {
    return {
      badge: 'bg-emerald-600 text-white border-emerald-600',
      cardBorder: 'border-slate-200 hover:border-slate-400',
      pill: 'bg-emerald-600 text-white'
    }
  }
  if (name.includes('ips') || name.includes('sejarah') || name.includes('geografi') || name.includes('ekonomi')) {
    return {
      badge: 'bg-amber-500 text-slate-950 border-amber-500',
      cardBorder: 'border-slate-200 hover:border-slate-400',
      pill: 'bg-amber-500 text-slate-950'
    }
  }
  if (name.includes('indonesia') || name.includes('inggris') || name.includes('bahasa') || name.includes('b.ing') || name.includes('b.ind')) {
    return {
      badge: 'bg-violet-700 text-white border-violet-700',
      cardBorder: 'border-slate-200 hover:border-slate-400',
      pill: 'bg-violet-700 text-white'
    }
  }
  if (name.includes('agama') || name.includes('katolik') || name.includes('kristen') || name.includes('budi pekerti')) {
    return {
      badge: 'bg-rose-600 text-white border-rose-600',
      cardBorder: 'border-slate-200 hover:border-slate-400',
      pill: 'bg-rose-600 text-white'
    }
  }
  if (name.includes('pjok') || name.includes('olahraga') || name.includes('penjas')) {
    return {
      badge: 'bg-lime-600 text-white border-lime-600',
      cardBorder: 'border-slate-200 hover:border-slate-400',
      pill: 'bg-lime-600 text-white'
    }
  }
  if (name.includes('seni') || name.includes('musik') || name.includes('prakarya')) {
    return {
      badge: 'bg-fuchsia-700 text-white border-fuchsia-700',
      cardBorder: 'border-slate-200 hover:border-slate-400',
      pill: 'bg-fuchsia-700 text-white'
    }
  }
  return {
    badge: 'bg-[#1A1A2E] text-white border-[#1A1A2E]',
    cardBorder: 'border-slate-200 hover:border-slate-400',
    pill: 'bg-[#1A1A2E] text-white'
  }
}

export default function SiswaCbtPortalSection({ student: studentProp }) {
  const navigate = useNavigate()
  const { isDark } = useThemeMode()
  const [activeTab, setActiveTab] = useState('active') // 'active', 'upcoming', 'history'
  const [loading, setLoading] = useState(true)

  // Ambil student dari prop atau localStorage sebagai fallback
  const localStudent = (() => {
    try {
      return JSON.parse(localStorage.getItem('siswa_session') || '{}')
    } catch {
      return {}
    }
  })()
  const student = studentProp?.nisn ? studentProp : localStudent

  // Data Sesi
  const [activeSessions, setActiveSessions] = useState([])
  const [upcomingSessions, setUpcomingSessions] = useState([])
  const [pastSessions, setPastSessions] = useState([])

  // Kesiapan Perangkat (Battery, Ping Latency, Connectivity)
  const [batteryLevel, setBatteryLevel] = useState(null)
  const [isCharging, setIsCharging] = useState(false)
  const [pingLatency, setPingLatency] = useState(null)
  const [isOnline, setIsOnline] = useState(navigator.onLine)

  // State Mulai Ujian & Modal Token Ruang (jika token_wajib = true)
  const [launchingSesiId, setLaunchingSesiId] = useState(null)
  const [tokenModalSesi, setTokenModalSesi] = useState(null)
  const [tokenModalError, setTokenModalError] = useState(null)
  const [tokenModalLoading, setTokenModalLoading] = useState(false)

  // Modal Pembahasan
  const [reviewModalOpen, setReviewModalOpen] = useState(false)
  const [reviewTarget, setReviewTarget] = useState(null)

  // Inisialisasi Readiness Check & Data Fetch + Realtime Subscription
  useEffect(() => {
    checkBattery()
    checkPing()

    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    const handleAppRefresh = () => {
      fetchStudentExamData()
    }
    window.addEventListener('app_refresh_data', handleAppRefresh)

    if (student?.nisn) {
      fetchStudentExamData()

      // Realtime subscription agar saat Guru mengaktifkan Ujian Ulang,
      // data di siswa langsung berpindah secara otomatis tanpa reload!
      const channel = supabase
        .channel(`cbt_student_sync_${student.nisn}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'cbt_peserta_ujian',
            filter: `siswa_nisn=eq.${String(student.nisn).trim()}`
          },
          () => {
            fetchStudentExamData()
          }
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'cbt_sesi_ujian'
          },
          () => {
            fetchStudentExamData()
          }
        )
        .subscribe()

      return () => {
        supabase.removeChannel(channel)
        window.removeEventListener('online', handleOnline)
        window.removeEventListener('offline', handleOffline)
        window.removeEventListener('app_refresh_data', handleAppRefresh)
      }
    }

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('app_refresh_data', handleAppRefresh)
    }
  }, [student])

  // Cek Status Baterai
  const checkBattery = async () => {
    try {
      if ('getBattery' in navigator) {
        const battery = await navigator.getBattery()
        setBatteryLevel(Math.round(battery.level * 100))
        setIsCharging(battery.charging)
        battery.addEventListener('levelchange', () => {
          setBatteryLevel(Math.round(battery.level * 100))
        })
        battery.addEventListener('chargingchange', () => {
          setIsCharging(battery.charging)
        })
      }
    } catch {
      // Browser tidak mendukung Battery API
    }
  }

  // Cek Latency Jaringan
  const checkPing = async () => {
    try {
      const start = Date.now()
      await supabase.from('cbt_pengaturan').select('id').limit(1)
      setPingLatency(Date.now() - start)
    } catch {
      setPingLatency(null)
    }
  }

  // Ambil Data Sesi Ujian untuk Siswa
  const fetchStudentExamData = useCallback(async () => {
    if (!student?.nisn) return
    setLoading(true)
    try {
      const now = getServerNow()

      // 1. Ambil Sesi yang tidak berstatus draft (hanya kolom aman, tanpa token_ruang)
      let { data: sesiList, error: errSesi } = await supabase
        .from('cbt_sesi_ujian')
        .select(SAFE_SESI_COLS_WITH_TOKEN_FLAG)
        .neq('status', 'draft')
        .order('waktu_buka', { ascending: true })

      if (errSesi && (errSesi.code === '42703' || errSesi.code === 'PGRST204' || String(errSesi.message || '').includes('token_wajib'))) {
        const legacyRes = await supabase
          .from('cbt_sesi_ujian')
          .select(SAFE_SESI_COLS_LEGACY)
          .neq('status', 'draft')
          .order('waktu_buka', { ascending: true })
        sesiList = legacyRes.data
        errSesi = legacyRes.error
      }

      if (errSesi) throw errSesi

      // Filter sesi sesuai kelas siswa (case-insensitive & toleran spasi)
      const studentClassNorm = (student?.kelas || '').trim().toLowerCase()
      const targetedSesi = (sesiList || []).filter(s => {
        if (!s.kelas_ids || !Array.isArray(s.kelas_ids)) return false
        return s.kelas_ids.some(k => String(k).trim().toLowerCase() === studentClassNorm)
      })

      // 2. Ambil Status Peserta Siswa
      const { data: pesertaList } = await supabase
        .from('cbt_peserta_ujian')
        .select('*')
        .eq('siswa_nisn', String(student.nisn).trim())

      const pesertaMap = {}
      pesertaList?.forEach(p => { pesertaMap[p.sesi_id] = p })

      const active = []
      const upcoming = []
      const history = []

      targetedSesi.forEach(sesi => {
        const peserta = pesertaMap[sesi.id]
        const waktuBuka = sesi.waktu_buka ? new Date(sesi.waktu_buka) : null
        const waktuTutup = sesi.waktu_tutup ? new Date(sesi.waktu_tutup) : null

        const isExpired = waktuTutup && now > waktuTutup
        const isSelesai = sesi.status === 'selesai' || isExpired

        const item = {
          ...sesi,
          status: isExpired && sesi.status !== 'draft' ? 'selesai' : sesi.status,
          peserta_data: peserta || null
        }

        if (peserta && peserta.status === 'selesai') {
          history.push(item)
        } else if (isSelesai) {
          // Ujian sudah ditutup / melewati batas waktu pengerjaan
          history.push(item)
        } else if (peserta && (peserta.status === 'sedang_mengerjakan' || peserta.status === 'belum_melanjutkan')) {
          // Masuk tab aktif (sedang berlangsung atau ujian ulang dengan jawaban terakhir)
          active.push(item)
        } else if (sesi.status === 'berlangsung' || sesi.status === 'aktif') {
          active.push(item)
        } else if (waktuBuka && waktuTutup && now >= waktuBuka && now <= waktuTutup) {
          active.push(item)
        } else if (waktuBuka && now < waktuBuka) {
          upcoming.push(item)
        } else {
          // Ujian lewat waktu tanpa dikerjakan
          history.push(item)
        }
      })

      setActiveSessions(active)
      setUpcomingSessions(upcoming)
      setPastSessions(history)
    } catch (err) {
      console.error('[CBT Portal] Gagal memuat sesi siswa:', err)
    } finally {
      setLoading(false)
    }
  }, [student])

  // Eksekusi RPC verifikasi & mulai sesi (mendukung akses langsung maupun token_wajib)
  const executeStartExamRpc = async (sesi, enteredToken = 'DIRECT_ACCESS') => {
    const myDevId = getOrCreateDeviceId()
    const myDevInfo = detectDeviceInfo()
    const studentNisn = student?.nisn || localStudent?.nisn
    if (!studentNisn) {
      throw new Error('NISN tidak terdeteksi pada sesi login siswa. Silakan periksa akun atau login kembali.')
    }

    const activeKelas = String(student?.kelas || localStudent?.kelas || '').trim()
    const cleanToken = String(enteredToken || 'DIRECT_ACCESS').trim().toUpperCase()

    const { data: verifyData, error: verifyErr } = await supabase.rpc('cbt_verify_token', {
      p_sesi_id: sesi.id,
      p_token: cleanToken,
      p_siswa_nisn: String(studentNisn).trim(),
      p_kelas: activeKelas || null
    })

    let finalPesertaId = null

    if (verifyErr) {
      // Fallback: panggil cbt_start_exam
      const { data: startData, error: startErr } = await supabase.rpc('cbt_start_exam', {
        p_sesi_id: sesi.id,
        p_token: cleanToken,
        p_nisn: String(studentNisn).trim(),
        p_kelas: activeKelas || null
      })

      if (startErr) {
        throw new Error(startErr.message || verifyErr.message)
      }

      if (startData?.peserta_id) {
        finalPesertaId = startData.peserta_id
      }
    } else if (verifyData) {
      if (verifyData.success === false) {
        throw new Error(verifyData.message || 'Kelas Anda bukan sasaran sesi penilaian ini atau token tidak sesuai.')
      }
      if (verifyData.peserta_id) {
        finalPesertaId = verifyData.peserta_id
      }
    }

    if (finalPesertaId) {
      // Langsung ikat sesi ujian ke perangkat fisik ini
      await supabase
        .from('cbt_peserta_ujian')
        .update({
          device_id: myDevId,
          device_info: myDevInfo
        })
        .eq('id', finalPesertaId)

      navigate(`/cbt/ujian/${sesi.id}?peserta_id=${finalPesertaId}`)
      return
    }

    throw new Error('Gagal menyiapkan lembar ujian Anda.')
  }

  // Masuk Lembar Ujian (membuka modal token jika token_wajib = true)
  const handleStartExamFlow = async (sesi) => {
    const waktuTutup = sesi.waktu_tutup ? new Date(sesi.waktu_tutup) : null
    if ((waktuTutup && getServerNow() > waktuTutup) || sesi.status === 'selesai') {
      alert('Batas waktu pengerjaan untuk penilaian ini telah berakhir.')
      return
    }

    const myDevId = getOrCreateDeviceId()
    const peserta = sesi.peserta_data
    if (peserta?.device_id && peserta.device_id !== myDevId && peserta.status !== 'selesai') {
      alert(`Peringatan Akses Ujian:\n\nUjian ini sedang aktif dan terkunci pada perangkat lain (${peserta.device_info || 'Perangkat Lain'}).\n\n1 akun siswa tidak diperbolehkan membuka ujian dari 2 perangkat secara bersamaan. Silakan lanjutkan pengerjaan di perangkat tersebut. Jika perangkat Anda rusak atau kehabisan baterai, mintalah Pengawas Ruang untuk melakukan Reset Perangkat.`)
      return
    }

    // Jika sesi mewajibkan token ruang, tampilkan modal input token
    if (sesi.token_wajib) {
      setTokenModalError(null)
      setTokenModalSesi(sesi)
      return
    }

    setLaunchingSesiId(sesi.id)
    try {
      await executeStartExamRpc(sesi, 'DIRECT_ACCESS')
    } catch (err) {
      alert(err.message || 'Gagal memulai lembar ujian.')
    } finally {
      setLaunchingSesiId(null)
    }
  }

  const handleSubmitRoomToken = async (enteredToken) => {
    if (!tokenModalSesi) return
    setTokenModalLoading(true)
    setTokenModalError(null)
    try {
      await executeStartExamRpc(tokenModalSesi, enteredToken)
      setTokenModalSesi(null)
    } catch (err) {
      setTokenModalError(err.message || 'Token ujian tidak valid atau gagal memverifikasi.')
    } finally {
      setTokenModalLoading(false)
    }
  }

  // Lanjutkan Ujian (reconnection atau ujian ulang dengan jawaban terakhir)
  const handleResumeExam = (sesi) => {
    const peserta = sesi.peserta_data
    const myDevId = getOrCreateDeviceId()
    if (peserta?.device_id && peserta.device_id !== myDevId && peserta.status !== 'selesai') {
      alert(`Peringatan Akses Ujian:\n\nUjian ini sedang aktif dan terkunci pada perangkat lain (${peserta.device_info || 'Perangkat Lain'}).\n\n1 akun siswa tidak dapat membuka ujian dari 2 perangkat secara bersamaan. Silakan lanjutkan pengerjaan di perangkat tersebut. Jika perangkat Anda rusak atau kehabisan baterai, mintalah Pengawas Ruang untuk melakukan Reset Perangkat.`)
      return
    }
    const pesertaId = sesi.peserta_data?.id
    navigate(`/cbt/ujian/${sesi.id}?peserta_id=${pesertaId}`)
  }

  // Buka Modal Pembahasan
  const handleOpenReview = (item) => {
    setReviewTarget(item)
    setReviewModalOpen(true)
  }

  return (
    <div className="space-y-5">
      {/* 1. Baris Navigasi Tab Utama (1 Baris Rapi) & Status Ringkas Daya/Jaringan */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        {/* Navigasi Tab Utama: Hari Ini | Mendatang | Riwayat (Strictly 1 Row) */}
        <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-2xl w-full sm:w-auto sm:inline-grid">
          <button
            type="button"
            onClick={() => setActiveTab('active')}
            style={
              activeTab === 'active'
                ? isDark
                  ? { backgroundColor: '#0F3460', color: '#F9F7F7' }
                  : { backgroundColor: '#7CD4FD', color: '#0F172A' }
                : undefined
            }
            className={`px-2.5 sm:px-4 py-2 text-xs font-extrabold rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'active'
                ? ''
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: isDark ? '#7AE582' : '#0F172A' }} />
            <span>Hari Ini</span>
            {activeSessions.length > 0 && (
              <span
                style={isDark ? { backgroundColor: '#7AE582', color: '#0F172A' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-1.5 py-0.5 rounded-md text-[10px] font-black leading-none"
              >
                {activeSessions.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('upcoming')}
            style={
              activeTab === 'upcoming'
                ? isDark
                  ? { backgroundColor: '#0F3460', color: '#F9F7F7' }
                  : { backgroundColor: '#FFD166', color: '#0F172A' }
                : undefined
            }
            className={`px-2.5 sm:px-4 py-2 text-xs font-extrabold rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'upcoming'
                ? ''
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>Mendatang</span>
            {upcomingSessions.length > 0 && (
              <span
                style={activeTab === 'upcoming' ? (isDark ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : { backgroundColor: '#FFFFFF', color: '#0F172A' }) : undefined}
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-black leading-none ${activeTab === 'upcoming' ? '' : 'bg-slate-200 text-slate-700'}`}
              >
                {upcomingSessions.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('history')}
            style={
              activeTab === 'history'
                ? isDark
                  ? { backgroundColor: '#0F3460', color: '#F9F7F7' }
                  : { backgroundColor: '#7AE582', color: '#0F172A' }
                : undefined
            }
            className={`px-2.5 sm:px-4 py-2 text-xs font-extrabold rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              activeTab === 'history'
                ? ''
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <span>Riwayat</span>
            {pastSessions.length > 0 && (
              <span
                style={activeTab === 'history' ? (isDark ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : { backgroundColor: '#FFFFFF', color: '#0F172A' }) : undefined}
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-black leading-none ${activeTab === 'history' ? '' : 'bg-slate-200 text-slate-700'}`}
              >
                {pastSessions.length}
              </span>
            )}
          </button>
        </div>

        {/* Status Ringkas: Baterai & Koneksi (Cerah di Light Mode, Tua di Dark Mode) */}
        <div className="flex items-center gap-2 shrink-0">
          <div
            style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold"
            title={batteryLevel !== null ? `Baterai: ${batteryLevel}% ${isCharging ? '(Mengisi Daya)' : ''}` : 'Status Baterai'}
          >
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: isDark ? '#FCD34D' : '#0F172A' }} />
            <span>Baterai {batteryLevel !== null ? `${batteryLevel}%` : '100%'}</span>
          </div>

          <div
            style={
              isOnline
                ? isDark
                  ? { backgroundColor: '#163D3B', color: '#5EEAD4' }
                  : { backgroundColor: '#7AE582', color: '#0F172A' }
                : { backgroundColor: '#E94560', color: '#F9F7F7' }
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold"
            title={`Jaringan: ${isOnline ? 'Terhubung (Online)' : 'Terputus (Offline)'} ${pingLatency ? `| Latency: ${pingLatency}ms` : ''}`}
          >
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: isOnline ? (isDark ? '#5EEAD4' : '#0F172A') : '#F9F7F7' }} />
            <span>{isOnline ? (pingLatency ? `${pingLatency}ms` : 'Online') : 'Offline'}</span>
          </div>
        </div>
      </div>

      {/* 4. Konten Sesi Ujian */}
      {loading ? (
        <div className="py-14 text-center text-slate-400 space-y-2 bg-white rounded-2xl border border-slate-200">
          <div className="animate-spin inline-block text-xl">⟳</div>
          <p className="text-xs">Memuat agenda penilaian siswa...</p>
        </div>
      ) : (
        <>
          {/* TAB 1: HARI INI */}
          {activeTab === 'active' && (
            <div className="space-y-3.5">
              {activeSessions.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center border border-slate-200 space-y-2.5">
                  <div
                    style={isDark ? { backgroundColor: '#0F3460', color: '#F9F7F7' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                    className="w-11 h-11 rounded-xl mx-auto flex items-center justify-center"
                  >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Tidak Ada Ujian Aktif Saat Ini
                  </h3>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                    Belum ada sesi penilaian berlangsung untuk kelasmu. Periksa tab Mendatang untuk persiapan belajar.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {activeSessions.map((sesi) => {
                    const peserta = sesi.peserta_data
                    const isResume = peserta?.status === 'sedang_mengerjakan' || peserta?.status === 'belum_melanjutkan' || Boolean(peserta?.waktu_mulai && peserta?.status !== 'selesai')

                    return (
                      <div 
                        key={sesi.id}
                        className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm flex flex-col justify-between space-y-3.5"
                      >
                        <div className="space-y-2.5">
                          {/* Top Row: Mapel Badge + KKTP (Warna Muda di Light, Tua di Dark) */}
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span
                              style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold"
                            >
                              {sesi.mapel}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span
                                style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                                className="text-[10px] font-extrabold px-2 py-0.5 rounded-md"
                              >
                                KKTP {sesi.kkm || 75}
                              </span>
                              <span
                                style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }}
                                className="text-[10px] font-extrabold px-2 py-0.5 rounded-md uppercase"
                              >
                                {sesi.kategori || 'Ujian'}
                              </span>
                            </div>
                          </div>

                          {/* Judul & Detail */}
                          <div>
                            <h3 className="text-sm font-extrabold text-slate-900 leading-snug">
                              {sesi.judul}
                            </h3>
                            <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-2">
                              <span>Durasi: <strong className="text-slate-800">{sesi.durasi_menit} Menit</strong></span>
                              <span>•</span>
                              <span className="font-mono">{sesi.id.substring(0, 8)}</span>
                            </p>
                          </div>

                          {/* Info Jadwal Waktu Buka & Tutup (Orange Muda di Light, Tua di Dark) */}
                          <div
                            style={isDark ? { backgroundColor: '#16213E', color: '#F9F7F7' } : { backgroundColor: '#FF9248', color: '#0F172A' }}
                            className="rounded-xl p-3 text-[11px] space-y-1"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold opacity-80">Waktu Buka</span>
                              <span className="font-extrabold">
                                {new Date(sesi.waktu_buka).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="font-semibold opacity-80">Batas Pengumpulan</span>
                              <span className="font-extrabold">
                                {new Date(sesi.waktu_tutup).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB
                              </span>
                            </div>
                          </div>

                          {/* Status Khusus Ujian Ulang / Device Conflict */}
                          {isResume && (
                            <div
                              style={
                                peserta?.device_id && peserta.device_id !== getOrCreateDeviceId() && peserta.status !== 'selesai'
                                  ? { backgroundColor: '#E94560', color: '#F9F7F7' }
                                  : isDark
                                  ? { backgroundColor: '#453314', color: '#FCD34D' }
                                  : { backgroundColor: '#FFD166', color: '#0F172A' }
                              }
                              className="p-2.5 rounded-xl text-[11px] font-bold flex items-center gap-2"
                            >
                              <span>
                                {peserta?.device_id && peserta.device_id !== getOrCreateDeviceId() && peserta.status !== 'selesai'
                                  ? `Terkunci di: ${peserta?.device_info || 'Perangkat Lain'}`
                                  : (peserta?.status === 'belum_melanjutkan' || !peserta?.device_id)
                                  ? 'Perangkat telah di-reset. Ketuk tombol di bawah untuk melanjutkan.'
                                  : 'Ujian sedang berlangsung / Diizinkan melanjutkan'}
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Tombol Aksi */}
                        <div>
                          {isResume && peserta?.device_id && peserta.device_id !== getOrCreateDeviceId() && peserta.status !== 'selesai' ? (
                            <button
                              type="button"
                              onClick={() => {
                                alert(`Peringatan Akses Ujian:\n\nUjian ini sedang aktif dan terkunci pada perangkat lain: ${peserta?.device_info || 'Perangkat Lain'}.\n\n1 akun siswa tidak diperbolehkan membuka ujian pada 2 perangkat secara bersamaan. Silakan lanjutkan pengerjaan di perangkat tersebut. Jika perangkat Anda rusak atau kehabisan baterai, mintalah Pengawas Ruang untuk melakukan Reset Perangkat.`)
                              }}
                              style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                              className="w-full py-2.5 px-4 hover:opacity-90 active:scale-[0.99] rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <span>Terkunci di {peserta?.device_info || 'Perangkat Lain'}</span>
                            </button>
                          ) : isResume ? (
                            <button
                              type="button"
                              onClick={() => handleResumeExam(sesi)}
                              style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }}
                              className="w-full py-2.5 px-4 hover:opacity-90 active:scale-[0.99] rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <span>Lanjutkan Pengerjaan &rarr;</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={launchingSesiId === sesi.id}
                              onClick={() => handleStartExamFlow(sesi)}
                              style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                              className="w-full py-2.5 px-4 hover:opacity-90 disabled:opacity-70 active:scale-[0.99] rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer"
                            >
                              {launchingSesiId === sesi.id ? (
                                <>
                                  <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                                  <span>Menyiapkan Ujian...</span>
                                </>
                              ) : (
                                <span>Mulai Mengerjakan Soal &rarr;</span>
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: MENDATANG */}
          {activeTab === 'upcoming' && (
            <div className="space-y-3">
              {upcomingSessions.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center border border-slate-200">
                  <p className="text-xs text-slate-500">Belum ada agenda ujian mendatang yang dijadwalkan.</p>
                </div>
              ) : (
                upcomingSessions.map((sesi) => (
                  <div
                    key={sesi.id}
                    className="bg-white rounded-2xl p-4 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                          className="px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold"
                        >
                          {sesi.mapel}
                        </span>
                        <span
                          style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }}
                          className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase"
                        >
                          {sesi.kategori}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900">{sesi.judul}</h4>
                      <p className="text-[11px] text-slate-500">
                        {new Date(sesi.waktu_buka).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} • {new Date(sesi.waktu_buka).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })} WIB
                      </p>
                    </div>
                    <div className="shrink-0">
                      <span
                        style={isDark ? { backgroundColor: '#472614', color: '#FB923C' } : { backgroundColor: '#FF9248', color: '#0F172A' }}
                        className="inline-block px-3 py-1 rounded-xl text-[11px] font-extrabold"
                      >
                        {sesi.durasi_menit} Menit
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 3: RIWAYAT (Ringkas: Mapel + Tanggal, Judul, Nilai + Panah Pembahasan) */}
          {activeTab === 'history' && (
            <div className="space-y-2.5">
              {pastSessions.length === 0 ? (
                <div className="bg-white rounded-2xl p-8 text-center border border-slate-200">
                  <p className="text-xs text-slate-500">Belum ada riwayat penilaian yang diselesaikan.</p>
                </div>
              ) : (
                pastSessions.map((sesi) => {
                  const peserta = sesi.peserta_data
                  const isShared = peserta?.is_nilai_shared
                  const nilaiAkhir = peserta?.nilai_akhir
                  const isTuntas = nilaiAkhir !== null && nilaiAkhir >= (sesi.kkm || 75.0)
                  const canOpenReview = Boolean(sesi.tampilkan_kunci)

                  return (
                    <div
                      key={sesi.id}
                      onClick={() => canOpenReview && handleOpenReview(sesi)}
                      role={canOpenReview ? 'button' : undefined}
                      tabIndex={canOpenReview ? 0 : undefined}
                      onKeyDown={(e) => {
                        if (canOpenReview && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          handleOpenReview(sesi)
                        }
                      }}
                      className={`bg-white rounded-2xl px-3.5 py-3 border border-slate-200 flex items-center justify-between gap-3 transition-all ${
                        canOpenReview ? 'hover:bg-slate-50 active:scale-[0.99] cursor-pointer' : ''
                      }`}
                    >
                      {/* Kiri: Mapel + Tanggal, lalu Judul */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                            className="px-2 py-0.5 rounded-md text-[10px] font-extrabold shrink-0"
                          >
                            {sesi.mapel}
                          </span>
                          <span className="text-[11px] font-medium text-slate-500">
                            {peserta?.waktu_selesai ? new Date(peserta.waktu_selesai).toLocaleDateString('id-ID') : '-'}
                          </span>
                        </div>
                        <h4 className="text-xs sm:text-sm font-bold text-slate-900 truncate mt-1">
                          {sesi.judul}
                        </h4>
                      </div>

                      {/* Kanan: Nilai (jika ada) + Panah ke Pembahasan (jika diizinkan guru) */}
                      <div className="flex items-center gap-2 shrink-0">
                        {isShared && nilaiAkhir !== null && (
                          <span
                            style={
                              isTuntas
                                ? isDark
                                  ? { backgroundColor: '#163D3B', color: '#5EEAD4' }
                                  : { backgroundColor: '#7AE582', color: '#0F172A' }
                                : isDark
                                  ? { backgroundColor: '#472614', color: '#FB923C' }
                                  : { backgroundColor: '#FF9248', color: '#0F172A' }
                            }
                            className="min-w-[40px] text-center px-2.5 py-1 rounded-xl text-xs font-extrabold"
                          >
                            {nilaiAkhir}
                          </span>
                        )}

                        {canOpenReview && (
                          <span
                            className="w-7 h-7 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"
                            title="Lihat Pembahasan & Detail Ujian"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2.4">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                            </svg>
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}
        </>
      )}



      {/* Modal Input Token Ruang (jika sesi mewajibkan token) */}
      <SiswaCbtTokenModal
        sesi={tokenModalSesi}
        student={student}
        isOpen={Boolean(tokenModalSesi)}
        onClose={() => {
          if (!tokenModalLoading) {
            setTokenModalSesi(null)
            setTokenModalError(null)
          }
        }}
        onSubmitToken={handleSubmitRoomToken}
        loading={tokenModalLoading}
        error={tokenModalError}
      />

      {/* Modal Pembahasan */}
      {reviewTarget && (
        <SiswaCbtPembahasanModal
          pesertaId={reviewTarget.peserta_data?.id}
          sesi={reviewTarget}
          isOpen={reviewModalOpen}
          onClose={() => setReviewModalOpen(false)}
        />
      )}
    </div>
  )
}
