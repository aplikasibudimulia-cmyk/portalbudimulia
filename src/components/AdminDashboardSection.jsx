import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../supabaseClient'
import { fetchHiddenKelasSet, isHiddenKelas } from '../utils/kelasHelper'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
} from 'recharts'
import {
  Users,
  Book,
  ShieldCheck,
  File,
  ChartBarVertical,
  Bell,
  QrCode,
  Folder,
  Award,
  Settings,
  Reload,
  ArrowRight,
  ChatCircle,
  LayoutBento,
  TrendingUp,
  ChevronRight,
} from '@coolicons/react'
import { useThemeMode } from './ThemeModeToggle'

export default function AdminDashboardSection({ onNavigate }) {
  const { isDark } = useThemeMode()
  const [stats, setStats] = useState({
    totalSiswa: 0,
    totalGuru: 0,
    totalRole: 0,
    totalPengumuman: 0,
    totalBerkas: 0,
  })

  const [chartData, setChartData] = useState({
    kelasDist: [],
    presensiTren: [],
    berkasDist: [],
  })

  const [activeChartTab, setActiveChartTab] = useState('kelas')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const quickAccessItems = [
    {
      id: 'manajemen_akun',
      title: 'Manajemen Akun',
      tag: 'Pengguna',
      desc: 'Kelola data murid, guru, wali kelas, & orang tua.',
      icon: <Users size={20} strokeWidth={1.85} />,
      tileBg: '#99B4FF',
    },
    {
      id: 'leger_nilai',
      title: 'Leger Nilai',
      tag: 'Kurikulum',
      desc: 'Master rekapitulasi nilai rapor seluruh kelas & progres guru realtime.',
      icon: <ChartBarVertical size={20} strokeWidth={1.85} />,
      tileBg: '#7AE582',
    },
    {
      id: 'notifikasi',
      title: 'Notifikasi Siswa',
      tag: 'Siaran',
      desc: 'Kirim pengumuman langsung/notifikasi siaran ke murid.',
      icon: <Bell size={20} strokeWidth={1.85} />,
      tileBg: '#FFA0B4',
    },
    {
      id: 'presensi_qr',
      title: 'Presensi QR Code',
      tag: 'Harian',
      desc: 'Atur sesi presensi harian berbasis QR Code & geofencing.',
      icon: <QrCode size={20} strokeWidth={1.85} />,
      tileBg: '#6EE3D8',
    },
    {
      id: 'kumpulan_dokumen',
      title: 'Kumpulan Dokumen',
      tag: 'Arsip',
      desc: 'Akses cepat unggah berkas, rapor, & dokumen digital.',
      icon: <Folder size={20} strokeWidth={1.85} />,
      tileBg: '#7CD4FD',
    },
    {
      id: 'tata_tertib',
      title: 'Tata Tertib',
      tag: 'Kesiswaan',
      desc: 'Lihat, kelola, & perbarui aturan tata tertib siswa.',
      icon: <File size={20} strokeWidth={1.85} />,
      tileBg: '#FFD166',
    },
    {
      id: 'katalog_poin',
      title: 'Katalog Poin',
      tag: 'Disiplin',
      desc: 'Daftar skor poin pelanggaran & pembinaan siswa.',
      icon: <Award size={20} strokeWidth={1.85} />,
      tileBg: '#FF9248',
    },
    {
      id: 'konfigurasi',
      title: 'Pengaturan Sistem',
      tag: 'Sistem',
      desc: 'Konfigurasi Tahun Ajaran, Semester, & Mata Pelajaran.',
      icon: <Settings size={20} strokeWidth={1.85} />,
      tileBg: '#C4A5FF',
    },
  ]

  useEffect(() => {
    fetchStats()
  }, [])

  const fetchStats = async (isManual = false) => {
    if (isManual) setRefreshing(true)
    else setLoading(true)
    try {
      const [
        { data: rawSiswaData },
        { count: guruCount },
        { count: roleCount },
        { count: pengumumanCount },
        { count: berkasCount, data: berkasData },
        { data: presensiData },
        hiddenSet,
      ] = await Promise.all([
        supabase.from('siswa_lengkap').select('kelas').eq('is_aktif', true),
        supabase.from('guru').select('id', { count: 'exact', head: true }),
        supabase.from('roles').select('*', { count: 'exact', head: true }),
        supabase.from('jenis_pengumuman').select('*', { count: 'exact', head: true }),
        supabase.from('berkas_pengumuman').select('kode_jenis', { count: 'exact' }),
        supabase
          .from('presensi_harian')
          .select('tanggal, status, tipe')
          .or('tipe.eq.masuk,tipe.is.null')
          .order('tanggal', { ascending: false })
          .limit(5000),
        fetchHiddenKelasSet(supabase),
      ])

      const siswaData = (rawSiswaData || []).filter(s => !isHiddenKelas(s.kelas, hiddenSet))
      const siswaCount = siswaData.length

      setStats({
        totalSiswa: siswaCount || 0,
        totalGuru: guruCount || 0,
        totalRole: roleCount || 0,
        totalPengumuman: pengumumanCount || 0,
        totalBerkas: berkasCount || 0,
      })

      // Distribusi Kelas
      const classCount = {}
      siswaData?.forEach((s) => {
        const k = s.kelas || 'Belum Ada'
        classCount[k] = (classCount[k] || 0) + 1
      })
      const kelasDist = Object.keys(classCount)
        .sort()
        .map((k) => ({ name: k, Siswa: classCount[k] }))

      // Distribusi Berkas
      const berkasCountMap = {}
      berkasData?.forEach((b) => {
        const k = b.kode_jenis
        berkasCountMap[k] = (berkasCountMap[k] || 0) + 1
      })
      const berkasDist = Object.keys(berkasCountMap).map((k) => ({
        name: k,
        value: berkasCountMap[k],
      }))

      // Tren Presensi Masuk (7 hari terakhir)
      const trenMap = {}
      presensiData?.forEach((p) => {
        if (p.tipe && p.tipe !== 'masuk') return
        if (!trenMap[p.tanggal]) {
          const shortDate = p.tanggal ? p.tanggal.slice(5) : p.tanggal
          trenMap[p.tanggal] = { rawDate: p.tanggal, name: shortDate, Hadir: 0, TidakHadir: 0 }
        }
        if (p.status === 'H' || p.status === 'T') trenMap[p.tanggal].Hadir++
        else trenMap[p.tanggal].TidakHadir++
      })
      const presensiTren = Object.values(trenMap)
        .sort((a, b) => a.rawDate.localeCompare(b.rawDate))
        .slice(-7)

      setChartData({ kelasDist, presensiTren, berkasDist })
    } catch (err) {
      console.error('Error fetching stats', err)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  // Hitung metrik turunan dari data asli Supabase
  const attendanceMetrics = useMemo(() => {
    const totalHadir = chartData.presensiTren.reduce((acc, d) => acc + (d.Hadir || 0), 0)
    const totalTidak = chartData.presensiTren.reduce((acc, d) => acc + (d.TidakHadir || 0), 0)
    const totalAll = totalHadir + totalTidak
    const rate = totalAll > 0 ? Math.round((totalHadir / totalAll) * 1000) / 10 : 100
    return { totalHadir, totalTidak, totalAll, rate }
  }, [chartData.presensiTren])

  const ratioGuruSiswa = useMemo(() => {
    if (!stats.totalGuru) return '-'
    return `1 : ${Math.max(1, Math.round(stats.totalSiswa / stats.totalGuru))}`
  }, [stats.totalSiswa, stats.totalGuru])

  // Progress bar segments (Cirrus signature multi-color bar)
  const segments = useMemo(() => {
    const total = Math.max(1, stats.totalSiswa + stats.totalGuru + stats.totalBerkas)
    const pSiswa = Math.max(18, Math.min(55, Math.round((stats.totalSiswa / total) * 100)))
    const pBerkas = Math.max(15, Math.min(35, Math.round((stats.totalBerkas / total) * 100)))
    const pGuru = Math.max(10, Math.min(25, Math.round((stats.totalGuru / total) * 100)))
    return { pSiswa, pBerkas, pGuru }
  }, [stats])

  // Semicircle gauge dash offset (circumference of r=72 semicircle = pi * 72 ~= 226.19)
  const gaugeArcLength = 226.19
  const gaugeOffset = gaugeArcLength - (gaugeArcLength * Math.min(100, Math.max(0, attendanceMetrics.rate))) / 100

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-44 rounded-[28px] bg-sky-100/70 border border-white/80" />
        <div className="h-96 rounded-[28px] bg-white border border-slate-200/70" />
      </div>
    )
  }

  return (
    <div className="animate-fade-in space-y-6 pb-8">
      {/* 1. MIDNIGHT ELEGANCE HERO BANNER (Solid Pekat) */}
      <section className="cirrus-sky-hero rounded-[22px] p-5 sm:p-7 relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="max-w-2xl">
            <div style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="inline-flex items-center gap-2 px-3 py-1 rounded-full mb-3">
              <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="w-2 h-2 rounded-full" />
              <span className="text-[11px] font-bold tracking-tight">
                eBudiMulia · SMP Budi Mulia Jakarta
              </span>
            </div>

            <h1 className="font-cirrus-display text-xl sm:text-2xl lg:text-3xl font-bold leading-snug tracking-tight">
              Kelola operasional sekolah{' '}
              <span className="font-cirrus-serif italic font-normal">
                lebih tenang &amp; terukur.
              </span>
            </h1>
            <p className="text-xs sm:text-sm mt-2 max-w-xl leading-relaxed opacity-90">
              Pantau data siswa aktif, tren presensi harian, distribusi kelas, dan dokumen akademik secara real-time dalam satu ruang kerja.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate && onNavigate('manajemen_akun')}
              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
              className="px-4 py-2 rounded-xl hover:opacity-90 text-xs font-extrabold transition-all active:scale-95 cursor-pointer flex items-center gap-1.5"
            >
              <span>Manajemen Akun</span>
              <ArrowRight size={14} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={() => onNavigate && onNavigate('presensi_qr')}
              style={{ backgroundColor: '#F9F7F7', color: '#1A1A2E' }}
              className="px-4 py-2 rounded-xl hover:opacity-90 text-xs font-bold transition-all active:scale-95 cursor-pointer"
            >
              Presensi QR
            </button>
            <button
              type="button"
              onClick={() => fetchStats(true)}
              disabled={refreshing}
              title="Muat Ulang Data"
              style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
              className="w-9 h-9 rounded-xl hover:opacity-90 flex items-center justify-center transition-all active:scale-95 cursor-pointer disabled:opacity-60"
            >
              <Reload size={16} strokeWidth={2} className={refreshing ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>
      </section>

      {/* 2. CIRRUS MAIN OVERVIEW SURFACE */}
      <section className="cirrus-card p-4 sm:p-6 space-y-5">
        {/* Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-cirrus-display text-lg sm:text-xl font-bold text-slate-900">
              Ringkasan Sekolah
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Data real-time dari database akademik eBudiMulia.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0F172A]" />
              Tersinkronisasi
            </span>
            <button
              type="button"
              onClick={() => onNavigate && onNavigate('leger_nilai')}
              style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
              className="px-3.5 py-1.5 rounded-xl hover:opacity-90 text-[11px] font-bold transition-all cursor-pointer"
            >
              Buka Leger &rarr;
            </button>
          </div>
        </div>

        {/* 4 Key Metrics Grid (Warna Muda Cerah di Light Mode, Warna Tua di Dark Mode) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <div
            style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
            className="p-3.5 sm:p-4 rounded-2xl"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold opacity-85 mb-1.5">
              <Users size={15} strokeWidth={2} />
              <span>Total Siswa Aktif</span>
            </div>
            <p className="font-cirrus-display text-2xl font-extrabold tracking-tight leading-none">
              {stats.totalSiswa.toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] font-bold opacity-80 mt-1.5">
              {chartData.kelasDist.length} rombel terdaftar
            </p>
          </div>

          <div
            style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
            className="p-3.5 sm:p-4 rounded-2xl"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold opacity-85 mb-1.5">
              <Book size={15} strokeWidth={2} />
              <span>Dewan Guru</span>
            </div>
            <p className="font-cirrus-display text-2xl font-extrabold tracking-tight leading-none">
              {stats.totalGuru.toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] font-bold opacity-80 mt-1.5">
              Rasio {ratioGuruSiswa} siswa
            </p>
          </div>

          <div
            style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }}
            className="p-3.5 sm:p-4 rounded-2xl"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold opacity-85 mb-1.5">
              <ShieldCheck size={15} strokeWidth={2} />
              <span>Total Roles</span>
            </div>
            <p className="font-cirrus-display text-2xl font-extrabold tracking-tight leading-none">
              {stats.totalRole.toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] font-bold opacity-80 mt-1.5">
              Hak akses aktif
            </p>
          </div>

          <div
            style={isDark ? { backgroundColor: '#472614', color: '#FB923C' } : { backgroundColor: '#FF9248', color: '#0F172A' }}
            className="p-3.5 sm:p-4 rounded-2xl"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold opacity-85 mb-1.5">
              <File size={15} strokeWidth={2} />
              <span>Total Dokumen</span>
            </div>
            <p className="font-cirrus-display text-2xl font-extrabold tracking-tight leading-none">
              {stats.totalBerkas.toLocaleString('id-ID')}
            </p>
            <p className="text-[10px] font-bold opacity-80 mt-1.5">
              {stats.totalPengumuman} jenis pengumuman
            </p>
          </div>
        </div>

        {/* Signature Cirrus Multi-Color Segmented Bar */}
        <div className="space-y-2">
          <div className="h-2.5 w-full rounded-full overflow-hidden flex gap-1 bg-slate-100 p-0.5">
            <div
              style={{ width: `${segments.pSiswa}%` }}
              className="h-full rounded-full bg-blue-600 transition-all duration-500"
              title={`Siswa Aktif: ${stats.totalSiswa}`}
            />
            <div
              style={{ width: `${segments.pBerkas}%` }}
              className="h-full rounded-full bg-orange-500 transition-all duration-500"
              title={`Dokumen: ${stats.totalBerkas}`}
            />
            <div
              style={{ width: `${segments.pGuru}%` }}
              className="h-full rounded-full bg-emerald-500 transition-all duration-500"
              title={`Guru: ${stats.totalGuru}`}
            />
            <div className="h-full flex-1 rounded-full cirrus-stripe-bg" />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] font-medium text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-blue-600" /> Siswa Aktif
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-orange-500" /> Dokumen & Berkas
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" /> Dewan Guru
            </span>
          </div>
        </div>

        {/* Main Chart + Right Radial Gauge Row */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 pt-2">
          {/* Left 8 Cols: Cirrus Capsule Bar Chart */}
          <div className="xl:col-span-8 rounded-[22px] border border-slate-200/80 bg-slate-50/40 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
              <div>
                <h3 className="font-cirrus-display font-bold text-slate-900 text-base">
                  {activeChartTab === 'kelas' ? 'Distribusi Siswa per Kelas' : 'Tren Presensi Harian (7 Hari)'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeChartTab === 'kelas'
                    ? `Total ${stats.totalSiswa} siswa tersebar di ${chartData.kelasDist.length} kelas aktif`
                    : `${attendanceMetrics.totalHadir} hadir · ${attendanceMetrics.totalTidak} tidak hadir`}
                </p>
              </div>

              <div className="inline-flex p-1 rounded-full bg-white border border-slate-200/80 shadow-2xs self-start">
                <button
                  type="button"
                  onClick={() => setActiveChartTab('kelas')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                    activeChartTab === 'kelas'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Per Kelas
                </button>
                <button
                  type="button"
                  onClick={() => setActiveChartTab('presensi')}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                    activeChartTab === 'presensi'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tren Presensi
                </button>
              </div>
            </div>

            <div key={activeChartTab} className={`h-72 w-full ${activeChartTab === 'presensi' ? 'cirrus-anim-right' : 'cirrus-anim-left'}`}>
              {activeChartTab === 'kelas' ? (
                chartData.kelasDist.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                    <BarChart data={chartData.kelasDist} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'} />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: isDark ? '#a3a3a3' : '#64748b' }} tickLine={false} axisLine={false} />
                      <YAxis tick={{ fontSize: 11, fill: isDark ? '#a3a3a3' : '#64748b' }} tickLine={false} axisLine={false} />
                      <RechartsTooltip
                        cursor={{ fill: isDark ? 'rgba(13, 153, 255, 0.12)' : 'rgba(37, 99, 235, 0.06)', radius: 8 }}
                        contentStyle={{
                          borderRadius: '14px',
                          backgroundColor: isDark ? '#2c2c2c' : '#ffffff',
                          border: isDark ? '1px solid rgba(255,255,255,0.12)' : '1px solid #e2e8f0',
                          color: isDark ? '#f5f5f5' : '#0f172a',
                          boxShadow: isDark ? '0 16px 32px -10px rgba(0,0,0,0.6)' : '0 12px 28px -10px rgba(15, 23, 42, 0.14)',
                          fontSize: '12px',
                        }}
                        itemStyle={{ color: isDark ? '#52b8ff' : '#2563eb' }}
                        labelStyle={{ color: isDark ? '#f5f5f5' : '#0f172a', fontWeight: 700 }}
                      />
                      <Bar dataKey="Siswa" fill={isDark ? '#0d99ff' : '#2563eb'} radius={[8, 8, 8, 8]} maxBarSize={36} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-slate-400 text-sm">
                    Belum ada data kelas aktif.
                  </div>
                )
              ) : chartData.presensiTren.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={chartData.presensiTren} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={isDark ? 'rgba(255,255,255,0.08)' : '#e2e8f0'} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: isDark ? '#a3a3a3' : '#64748b' }} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: isDark ? '#a3a3a3' : '#64748b' }} tickLine={false} axisLine={false} />
                    <RechartsTooltip
                      cursor={{ fill: isDark ? 'rgba(13, 153, 255, 0.12)' : 'rgba(37, 99, 235, 0.06)', radius: 8 }}
                      contentStyle={{
                        borderRadius: '14px',
                        backgroundColor: isDark ? '#2c2c2c' : '#ffffff',
                        border: isDark ? '1px solid rgba(255,255,255,0.12)' : '1px solid #e2e8f0',
                        color: isDark ? '#f5f5f5' : '#0f172a',
                        boxShadow: isDark ? '0 16px 32px -10px rgba(0,0,0,0.6)' : '0 12px 28px -10px rgba(15, 23, 42, 0.14)',
                        fontSize: '12px',
                      }}
                      labelStyle={{ color: isDark ? '#f5f5f5' : '#0f172a', fontWeight: 700 }}
                    />
                    <Bar dataKey="Hadir" stackId="a" fill={isDark ? '#0d99ff' : '#2563eb'} radius={[6, 6, 6, 6]} maxBarSize={34} />
                    <Bar dataKey="TidakHadir" name="Tidak Hadir" stackId="a" fill="#f97316" radius={[6, 6, 6, 6]} maxBarSize={34} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-slate-400 text-sm">
                  Belum ada data presensi yang cukup untuk grafik.
                </div>
              )}
            </div>
          </div>

          {/* Right 4 Cols: Cirrus Radial Speedometer Gauge + Live Status */}
          <div className="xl:col-span-4 flex flex-col gap-5">
            {/* Semicircular Gauge Card (Lead Quality style) */}
            <div className="rounded-[22px] border border-slate-200/80 bg-white p-5 flex-1 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <h3 className="font-cirrus-display font-bold text-slate-900 text-sm">
                  Mutu Kehadiran
                </h3>
                <span className="text-[11px] font-semibold text-slate-400">7 Hari Terakhir</span>
              </div>

              <div className="relative flex flex-col items-center justify-center my-2">
                <svg viewBox="0 0 180 104" className="w-full max-w-[210px] overflow-visible">
                  <defs>
                    <linearGradient id="cirrusGaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#2563eb" />
                      <stop offset="55%" stopColor="#0ea5e9" />
                      <stop offset="100%" stopColor="#10b981" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M 18 90 A 72 72 0 0 1 162 90"
                    fill="none"
                    stroke={isDark ? '#383838' : '#e2e8f0'}
                    strokeWidth="12"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 18 90 A 72 72 0 0 1 162 90"
                    fill="none"
                    stroke="url(#cirrusGaugeGrad)"
                    strokeWidth="12"
                    strokeLinecap="round"
                    strokeDasharray={gaugeArcLength}
                    strokeDashoffset={gaugeOffset}
                    className="transition-all duration-700 ease-out"
                  />
                </svg>
                <div className="absolute bottom-1 text-center">
                  <p className="font-cirrus-display text-3xl font-bold text-slate-900 leading-none">
                    {attendanceMetrics.rate}%
                  </p>
                  <p className="text-[11px] font-medium text-slate-500 mt-1">
                    {attendanceMetrics.totalHadir.toLocaleString('id-ID')} presensi hadir
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                <span className="text-slate-500">Tidak hadir</span>
                <span className="font-bold text-slate-800">{attendanceMetrics.totalTidak} catatan</span>
              </div>
            </div>

            {/* Compact Live Channels Card */}
            <div className="rounded-[22px] border border-slate-200/80 bg-slate-50/60 p-4 space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold text-slate-800">Layanan Terhubung</span>
                <span className="text-[10px] font-semibold text-slate-400">Realtime</span>
              </div>
              {[
                { name: 'Presensi QR & Geofence', status: 'live', bg: '#7AE582', color: '#0F172A' },
                { name: 'Notifikasi Push FCM', status: 'aktif', bg: '#7CD4FD', color: '#0F172A' },
                { name: 'Leger & Rapor Digital', status: 'live', bg: '#7AE582', color: '#0F172A' },
              ].map((svc) => (
                <div
                  key={svc.name}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-white border border-slate-200/70"
                >
                  <span className="text-xs font-medium text-slate-700 truncate">{svc.name}</span>
                  <span
                    style={{ backgroundColor: svc.bg, color: svc.color }}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold"
                  >
                    {svc.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 3. CIRRUS 3 BENTO FEATURE CARDS (Unified / Pipelines / Honest Analytics) */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Card 1: Kanal Sekolah Terpadu */}
        <div className="cirrus-card p-6 flex flex-col justify-between gap-5">
          <div>
            <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-[#383838] text-white dark:text-[#0d99ff] border border-transparent dark:border-white/10 flex items-center justify-center mb-4 shadow-sm">
              <ChatCircle size={20} strokeWidth={1.65} />
            </div>
            <h3 className="font-cirrus-display text-lg font-bold text-slate-900">Komunikasi Terpadu</h3>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              Kirim berita sekolah, surat sebaran, dan notifikasi langsung ke akun siswa maupun orang tua dari satu tempat.
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50/90 border border-slate-200/60 p-3 space-y-2">
            <button
              type="button"
              onClick={() => onNavigate && onNavigate('notifikasi')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white transition-colors text-xs text-slate-700 cursor-pointer"
            >
              <span className="font-medium">Notifikasi Siaran</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-semibold text-emerald-600">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> live
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate && onNavigate('surat_sebaran')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white transition-colors text-xs text-slate-700 cursor-pointer"
            >
              <span className="font-medium">Surat Sebaran</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-semibold text-emerald-600">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> live
              </span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate && onNavigate('berita_sekolah')}
              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg hover:bg-white transition-colors text-xs text-slate-700 cursor-pointer"
            >
              <span className="font-medium">Berita Sekolah</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-semibold text-blue-600">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-500" /> aktif
              </span>
            </button>
          </div>
        </div>

        {/* Card 2: Pipelines Akademik */}
        <div className="cirrus-card p-6 flex flex-col justify-between gap-5">
          <div>
            <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-[#383838] text-white dark:text-[#0d99ff] border border-transparent dark:border-white/10 flex items-center justify-center mb-4 shadow-sm">
              <LayoutBento size={20} strokeWidth={1.65} />
            </div>
            <h3 className="font-cirrus-display text-lg font-bold text-slate-900">Alur Data Terstruktur</h3>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              Proporsi entitas utama di dalam sistem akademik SMP Budi Mulia yang terpantau secara otomatis.
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50/90 border border-slate-200/60 p-3.5 space-y-3">
            <div className="flex items-center gap-3 text-xs">
              <span className="w-16 text-slate-500 font-medium shrink-0">Siswa</span>
              <div className="flex-1 h-2 rounded-full bg-slate-200/70 overflow-hidden">
                <div className="h-full rounded-full bg-blue-600" style={{ width: `${segments.pSiswa}%` }} />
              </div>
              <span className="w-10 text-right font-bold text-slate-800">{stats.totalSiswa}</span>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="w-16 text-slate-500 font-medium shrink-0">Dokumen</span>
              <div className="flex-1 h-2 rounded-full bg-slate-200/70 overflow-hidden">
                <div className="h-full rounded-full bg-orange-500" style={{ width: `${segments.pBerkas}%` }} />
              </div>
              <span className="w-10 text-right font-bold text-slate-800">{stats.totalBerkas}</span>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="w-16 text-slate-500 font-medium shrink-0">Guru</span>
              <div className="flex-1 h-2 rounded-full bg-slate-200/70 overflow-hidden">
                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${segments.pGuru}%` }} />
              </div>
              <span className="w-10 text-right font-bold text-slate-800">{stats.totalGuru}</span>
            </div>
          </div>
        </div>

        {/* Card 3: Honest Analytics */}
        <div className="cirrus-card p-6 flex flex-col justify-between gap-5">
          <div>
            <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-[#383838] text-white dark:text-[#0d99ff] border border-transparent dark:border-white/10 flex items-center justify-center mb-4 shadow-sm">
              <TrendingUp size={20} strokeWidth={1.65} />
            </div>
            <h3 className="font-cirrus-display text-lg font-bold text-slate-900">Analitik Transparan</h3>
            <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
              Angka ringkas tanpa distraksi untuk membantu pengambilan keputusan harian pimpinan dan wali kelas.
            </p>
          </div>
          <div className="rounded-2xl bg-slate-50/90 border border-slate-200/60 p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Rasio Guru : Siswa</span>
              <span className="font-bold text-slate-900">{ratioGuruSiswa}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Tingkat Kehadiran</span>
              <span className="font-bold text-emerald-600">{attendanceMetrics.rate}%</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Jenis Pengumuman</span>
              <span className="font-bold text-slate-900">{stats.totalPengumuman} modul</span>
            </div>
          </div>
        </div>
      </section>

      {/* 4. QUICK ACCESS MODULES GRID */}
      <section className="cirrus-card p-5 sm:p-7">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h3 className="font-cirrus-display text-lg font-bold text-slate-900">Akses Cepat Fitur Admin</h3>
            <p className="text-xs text-slate-500 mt-0.5">Langsung menuju modul operasional yang paling sering digunakan.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {quickAccessItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate && onNavigate(item.id)}
              className="group flex flex-col text-left p-4 rounded-2xl bg-slate-50/60 hover:bg-white border border-slate-200/75 hover:border-slate-300 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_24px_-12px_rgba(15,23,42,0.12)] cursor-pointer"
            >
              <div className="flex items-center justify-between w-full mb-3">
                <div
                  style={{ backgroundColor: item.tileBg || '#99B4FF', color: '#0F172A' }}
                  className="w-10 h-10 rounded-[13px] flex items-center justify-center transition-transform duration-200 group-hover:scale-105"
                >
                  {item.icon}
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold text-slate-600">
                  {item.tag}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <h4 className="font-bold text-sm text-slate-900 leading-tight">{item.title}</h4>
                <ChevronRight
                  size={16}
                  strokeWidth={1.8}
                  className="text-slate-300 dark:text-slate-600 group-hover:text-slate-900 dark:group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
                />
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">{item.desc}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
