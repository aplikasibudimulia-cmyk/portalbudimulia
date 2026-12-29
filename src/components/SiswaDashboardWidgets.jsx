import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { getTodayWIB } from '../utils/dateUtils'
import { evaluatePresensiSession } from '../utils/presensiSessionUtils'

// Constants
const STATUS_LABELS = { H: 'Hadir', T: 'Terlambat', S: 'Sakit', I: 'Izin', A: 'Alpha', P: 'Pulang' }

const getPoinMeta = (p, max = 100) => {
  const pct = max > 0 ? Math.max(0, Math.min(100, (p / max) * 100)) : 0
  if (p > 75) return { bar: 'from-emerald-400 to-emerald-600', badge: 'bg-emerald-100 text-emerald-700 border-emerald-300', label: 'Baik', emoji: '🟢' }
  if (p > 50) return { bar: 'from-yellow-400 to-yellow-600', badge: 'bg-yellow-100 text-yellow-700 border-yellow-300', label: 'Perlu Perhatian', emoji: '🟡' }
  if (p > 25) return { bar: 'from-orange-400 to-orange-600', badge: 'bg-orange-100 text-orange-700 border-orange-300', label: 'Waspada', emoji: '🟠' }
  return { bar: 'from-red-400 to-red-600', badge: 'bg-red-100 text-red-700 border-red-300', label: 'Kritis', emoji: '🔴' }
}

export default function SiswaDashboardWidgets({ studentData, menuTypes, onNavigate, isOrangTua = false, showFeatureConfig = { presensi: true, nilai: true, poin: true } }) {
  const [presensiHariIni, setPresensiHariIni] = useState(null)
  const [sesiPresensiAktif, setSesiPresensiAktif] = useState(false)
  const [sesiPulangAktif, setSesiPulangAktif] = useState(false)
  const [rekapBulan, setRekapBulan] = useState({ H: 0, T: 0, S: 0, I: 0, A: 0, total: 0 })
  const [nilaiTerbaru, setNilaiTerbaru] = useState([])
  const [dokumenStatus, setDokumenStatus] = useState([])
  const [berita, setBerita] = useState([])
  const [motivasi, setMotivasi] = useState('')
  const [countdown, setCountdown] = useState(null)
  const [poinData, setPoinData] = useState(null)
  const [selectedNews, setSelectedNews] = useState(null)
  const [showFullImage, setShowFullImage] = useState(false)
  const [loading, setLoading] = useState(true)

  const MOTIVASI_LIST = [
    "Pendidikan adalah senjata paling mematikan di dunia, karena dengan pendidikan, Anda dapat mengubah dunia.",
    "Jangan pernah berhenti belajar, karena hidup tak pernah berhenti mengajarkan.",
    "Bukan seberapa pintar kamu, tapi seberapa rajin kamu.",
    "Sukses berawal dari disiplin kecil setiap harinya.",
    "Masa depan adalah milik mereka yang menyiapkan hari ini.",
    "Tidak ada jalan pintas ke tempat yang layak dituju.",
    "Kesalahan adalah bukti bahwa kamu sedang mencoba.",
    "Lakukan yang terbaik, biarkan Tuhan yang mengurus sisanya.",
    "Buku adalah jendela dunia, bacalah setiap hari.",
    "Orang sukses tidak takut gagal, mereka mengerti bahwa kegagalan diperlukan untuk belajar dan tumbuh."
  ]

  useEffect(() => {
    fetchAllWidgets()
    
    if (!studentData?.nisn) return

    let channel = null
    try {
      const channelName = `sdw-${studentData.nisn}`
      channel = supabase.channel(channelName)
        .on('postgres_changes', { 
          event: '*', 
          schema: 'public', 
          table: 'presensi_harian', 
          filter: `siswa_nisn=eq.${studentData.nisn}` 
        }, () => {
          fetchPresensi()
          fetchRekapBulan()
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'sesi_presensi' }, () => {
          fetchPresensi()
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'pengaturan_sekolah' }, () => {
          fetchPresensi()
        })
        .subscribe()
    } catch (err) {
      console.warn('Realtime subscription error in SiswaDashboardWidgets:', err)
    }

    return () => {
      if (channel) supabase.removeChannel(channel)
    }
  }, [studentData?.nisn])

  useEffect(() => {
    fetchDokumenStatus()
  }, [menuTypes])

  const fetchPresensi = async () => {
    const today = getTodayWIB()
    const [{ data: prData }, { data: sesi }, { data: settings }] = await Promise.all([
      supabase.from('presensi_harian').select('*').eq('tanggal', today).eq('siswa_nisn', studentData.nisn),
      supabase.from('sesi_presensi').select('*').eq('tanggal', today).maybeSingle(),
      supabase.from('pengaturan_sekolah').select('setting_key, setting_value').not('setting_key', 'like', 'kartu_%')
    ])
    setPresensiHariIni(prData || [])
    const evalResult = evaluatePresensiSession({ settings: settings || [], sesiPresensiRow: sesi })
    setSesiPresensiAktif(evalResult.isSesiAktif)
    setSesiPulangAktif(evalResult.isSesiPulangAktif)
  }

  const fetchRekapBulan = async () => {
    if (!studentData?.nisn) return
    try {
      const todayStr = getTodayWIB()
      const [yearNum, monthNum] = todayStr.split('-').map(Number)
      const thisMonthPrefix = todayStr.slice(0, 7)
      const startOfMonth = `${thisMonthPrefix}-01`
      const lastDay = new Date(yearNum, monthNum, 0).getDate()
      const endOfMonth = `${thisMonthPrefix}-${String(lastDay).padStart(2, '0')}`

      const { data, error } = await supabase
        .from('presensi_harian')
        .select('status, tipe')
        .eq('siswa_nisn', studentData.nisn)
        .gte('tanggal', startOfMonth)
        .lte('tanggal', endOfMonth)

      if (error) throw error

      if (data) {
        const records = data.filter(p => !p.tipe || p.tipe !== 'pulang')
        const rekap = { H: 0, T: 0, S: 0, I: 0, A: 0, total: records.length }
        records.forEach(p => { if (rekap[p.status] !== undefined) rekap[p.status]++ })
        setRekapBulan(rekap)
      }
    } catch (err) {
      console.warn('Widget rekap error:', err)
    }
  }

  const fetchAllWidgets = async () => {
    if (!studentData?.nisn) {
      setLoading(false)
      return
    }
    
    const todayStr = getTodayWIB()
    const now = new Date()

    // Set motivasi immediately
    setMotivasi(MOTIVASI_LIST[Math.floor(Math.random() * MOTIVASI_LIST.length)])
    
    // Immediately stop loading - widgets will populate as data arrives
    setLoading(false)

    // Fire all queries independently - each one updates its own state when done
    // No Promise.all or Promise.allSettled - so a slow/failing query never blocks others

    // 1. Presensi Hari Ini
    supabase.from('presensi_harian').select('*').eq('tanggal', todayStr).eq('siswa_nisn', studentData.nisn)
      .then(({ data }) => { if (data) setPresensiHariIni(data) })
      .catch(err => console.warn('Widget presensi error:', err))

    // 2. Rekap Presensi Bulan Ini
    fetchRekapBulan()

    // 3. Nilai Terbaru
    supabase.from('nilai_siswa')
      .select('nilai, nilai_komponen(nama, is_nilai_visible, mata_pelajaran(nama))')
      .eq('siswa_nisn', studentData.nisn)
      .order('id', { ascending: false })
      .limit(6)
      .then(({ data }) => {
        if (data) {
          const valid = data.filter(n => n.nilai_komponen?.is_nilai_visible !== false).slice(0, 3)
          setNilaiTerbaru(valid)
        }
      })
      .catch(err => console.warn('Widget nilai error:', err))

    // 4. Berita Sekolah
    supabase.from('berita_sekolah')
      .select('*')
      .eq('is_published', true)
      .contains('target_role', ['siswa'])
      .order('published_at', { ascending: false })
      .limit(3)
      .then(({ data }) => {
        if (data) {
          const applicable = data.filter(b => {
            if (!b.target_kelas || b.target_kelas.length === 0) return true
            return b.target_kelas.includes(studentData.kelas)
          })
          setBerita(applicable)
        }
      })
      .catch(err => console.warn('Widget berita error:', err))

    // 5. Settings (Countdown & Presensi)
    supabase.from('pengaturan_sekolah').select('setting_key, setting_value').not('setting_key', 'like', 'kartu_%')
      .then(async ({ data: settingsData }) => {
        if (!settingsData) return

        // Evaluate presensi session accurately
        try {
          const { data: sesiData } = await supabase.from('sesi_presensi').select('*').eq('tanggal', todayStr).maybeSingle()
          const evalResult = evaluatePresensiSession({ settings: settingsData, sesiPresensiRow: sesiData })
          setSesiPresensiAktif(evalResult.isSesiAktif)
          setSesiPulangAktif(evalResult.isSesiPulangAktif)
        } catch (err) {
          console.warn('Widget evaluatePresensiSession error:', err)
        }

        // Set countdown
        const labelStr = settingsData.find(s => s.setting_key === 'countdown_label')?.setting_value
        const dateStr = settingsData.find(s => s.setting_key === 'countdown_date')?.setting_value
        const poinStr = settingsData.find(s => s.setting_key === 'poin_default_siswa')?.setting_value
        const defaultPoin = poinStr ? parseInt(poinStr) : 100

        if (labelStr && dateStr) {
          const targetDate = new Date(dateStr)
          if (targetDate >= now) {
            const diffTime = Math.abs(targetDate - now)
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24))
            setCountdown({ label: labelStr, days: diffDays })
          }
        }

        // Fetch poin Full Tahun Ajaran: poin_default + akumulasi seluruh point_records di tahun ajaran aktif
        Promise.all([
          supabase
            .from('student_points')
            .select('poin_default')
            .eq('nisn', studentData.nisn)
            .eq('tahun_ajaran_id', studentData.tahun_ajaran_id)
            .order('semester', { ascending: true })
            .limit(1)
            .maybeSingle(),
          supabase
            .from('point_records')
            .select('poin_diberikan')
            .eq('nisn', studentData.nisn)
            .eq('tahun_ajaran_id', studentData.tahun_ajaran_id)
            .limit(5000)
        ])
          .then(([{ data: poinResData }, { data: recRows }]) => {
            const maxPoin = poinResData?.poin_default ?? defaultPoin
            const deltaPoin = (recRows || []).reduce((sum, r) => sum + (Number(r.poin_diberikan) || 0), 0)
            const currentPoin = maxPoin + deltaPoin
            setPoinData({ current: currentPoin, max: maxPoin })
          })
          .catch(() => setPoinData({ current: defaultPoin, max: defaultPoin }))
      })
      .catch(err => console.warn('Widget settings error:', err))
  }

  const fetchDokumenStatus = async () => {
    if (!menuTypes || menuTypes.length === 0 || !studentData?.kode) return
    try {
      const { data: berkas } = await supabase.from('berkas_pengumuman').select('*').eq('kode_siswa', studentData.kode)
      
      const status = menuTypes.map(type => {
        const b = berkas?.find(x => x.kode_jenis === (type.dokumen_kode_jenis || type.kode_jenis))
        const hasFile = b?.file_url && b.file_url !== '-'
        // Check persyaratan
        let accessible = hasFile
        if (accessible && type.persyaratan && type.persyaratan.length > 0) {
          const notMet = type.persyaratan.find(req => !b?.persyaratan_terpenuhi?.[req.id])
          if (notMet) accessible = false
        }
        if (b?.is_accessible === false) accessible = false
        
        return {
          id: type.id,
          nama: type.nama,
          hasFile,
          accessible,
          isNew: false
        }
      })
      setDokumenStatus(status)
    } catch (err) {
      console.warn("Error fetching dokumen status:", err)
    }
  }

  if (loading && !presensiHariIni && !rekapBulan.total && nilaiTerbaru.length === 0) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-pulse">
        <div className="h-36 bg-slate-100 rounded-2xl"></div>
        <div className="h-36 bg-slate-100 rounded-2xl"></div>
      </div>
    )
  }

  // Calculate kehadiran %
  const hadirTepat = rekapBulan.H + rekapBulan.T
  const persentaseHadir = rekapBulan.total > 0 ? Math.round((hadirTepat / rekapBulan.total) * 100) : 0
  const pbColor = persentaseHadir >= 80 ? 'bg-emerald-500' : persentaseHadir >= 60 ? 'bg-amber-400' : 'bg-rose-500'

  return (
    <div className="animate-slide-up space-y-6">
      
      {/* WIDGET 1: Status Presensi Hari Ini */}
      {!isOrangTua && showFeatureConfig.presensi && (((presensiHariIni && presensiHariIni.length > 0)) || sesiPresensiAktif) && (() => {
        const hasMasuk = presensiHariIni?.some(p => !p.tipe || p.tipe === 'masuk')
        const hasPulang = presensiHariIni?.some(p => p.tipe === 'pulang')
        const isSelesaiHariIni = hasPulang
        const isWaktunyaPulang = !hasPulang && sesiPulangAktif
        const isBelumMasuk = !hasMasuk && !sesiPulangAktif

        const cardBg = isBelumMasuk ? '#E94560' : isWaktunyaPulang ? '#0F3460' : '#16213E'

        return (
          <div
            style={{ backgroundColor: cardBg, color: '#F9F7F7' }}
            className="p-4 sm:p-5 rounded-2xl"
          >
            <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
              <div className="min-w-0">
                <h3 className="font-bold text-sm sm:text-base text-[#F9F7F7] leading-snug">
                  {isWaktunyaPulang
                    ? 'Sesi Presensi Pulang Dibuka'
                    : isBelumMasuk
                    ? 'Belum Presensi Masuk Hari Ini'
                    : 'Catatan Presensi Harian'}
                </h3>
                {presensiHariIni && presensiHariIni.length > 0 ? (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {presensiHariIni.map(p => (
                      <span
                        key={p.id}
                        style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold"
                      >
                        <span className="capitalize">{p.tipe || 'masuk'}:</span>
                        <span className="font-extrabold">{STATUS_LABELS[p.status] || p.status}</span>
                        <span className="font-mono opacity-80">({p.waktu})</span>
                      </span>
                    ))}
                    {isWaktunyaPulang && (
                      <span className="text-[11px] font-semibold text-[#F9F7F7]/85 self-center">
                        Silakan lakukan presensi pulang
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#F9F7F7]/85 mt-1">
                    Anda belum melakukan presensi hari ini. Silakan tekan tombol di samping.
                  </p>
                )}
              </div>

              {/* Action Buttons */}
              {isWaktunyaPulang ? (
                <button 
                  onClick={() => onNavigate('PRESENSI')}
                  style={{ backgroundColor: '#F9F7F7', color: '#1A1A2E' }}
                  className="px-4 py-2 font-bold text-xs rounded-xl transition-all active:scale-95 whitespace-nowrap cursor-pointer"
                >
                  Presensi Pulang
                </button>
              ) : isBelumMasuk ? (
                <button 
                  onClick={() => onNavigate('PRESENSI')}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="px-4 py-2 font-bold text-xs rounded-xl transition-all active:scale-95 whitespace-nowrap cursor-pointer"
                >
                  Presensi Masuk
                </button>
              ) : null}
            </div>
          </div>
        )
      })()}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        
        {/* WIDGET 2: Ringkasan Kehadiran */}
        {showFeatureConfig.presensi && (
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 cursor-pointer hover:shadow-md transition-shadow group" onClick={() => onNavigate('PRESENSI')}>
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-800 flex items-center gap-2">
                <svg className="w-5 h-5 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
                Kehadiran Bulan Ini
              </h3>
              <svg className="w-5 h-5 text-slate-300 group-hover:text-indigo-400 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7"/></svg>
            </div>
            <div className="grid grid-cols-4 gap-2 mb-4 text-center">
              {[
                { label: 'Hadir', value: rekapBulan.H + rekapBulan.T, bg: '#7AE582', text: '#0F172A', sub: 'rgba(15,23,42,0.75)' },
                { label: 'Sakit', value: rekapBulan.S, bg: '#7CD4FD', text: '#0F172A', sub: 'rgba(15,23,42,0.75)' },
                { label: 'Izin', value: rekapBulan.I, bg: '#FF9248', text: '#0F172A', sub: 'rgba(15,23,42,0.75)' },
                { label: 'Alpha', value: rekapBulan.A, bg: '#E94560', text: '#F9F7F7', sub: 'rgba(249,247,247,0.85)' },
              ].map((st) => (
                <div
                  key={st.label}
                  style={{ backgroundColor: st.bg, color: st.text }}
                  className="rounded-xl p-2.5"
                >
                  <p className="font-cirrus-display text-xl font-extrabold" style={{ color: st.text }}>{st.value}</p>
                  <p className="text-[10px] font-extrabold uppercase tracking-wide mt-0.5" style={{ color: st.sub }}>
                    {st.label}
                  </p>
                </div>
              ))}
            </div>
            <div className="w-full bg-slate-100 rounded-full h-2 mb-1.5 overflow-hidden">
              <div className={`h-2 rounded-full ${pbColor}`} style={{ width: `${persentaseHadir}%` }}></div>
            </div>
            <p className="text-xs font-bold text-slate-500 text-right">Tingkat Kehadiran: <span className="text-slate-700">{persentaseHadir}%</span></p>
          </div>
        )}


        {/* WIDGET 3: Nilai Terbaru */}
        {showFeatureConfig.nilai && (
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-800 flex items-center gap-2">
                <svg className="w-5 h-5 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
                Nilai Terbaru
              </h3>
              <button onClick={() => onNavigate('NILAI')} className="text-xs font-bold text-indigo-500 hover:text-indigo-600">Lihat Semua &rarr;</button>
            </div>
            {nilaiTerbaru.length > 0 ? (
              <div className="space-y-3">
                {nilaiTerbaru.map((n, idx) => (
                  <div key={idx} className="flex justify-between items-center p-3 bg-slate-50 rounded-xl border border-slate-100">
                    <div className="truncate pr-3">
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">{n.nilai_komponen?.mata_pelajaran?.nama}</p>
                      <p className="text-sm font-bold text-slate-700 truncate">{n.nilai_komponen?.nama}</p>
                    </div>
                    <div
                      style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                      className="w-10 h-10 shrink-0 font-black rounded-xl flex items-center justify-center"
                    >
                      {n.nilai}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-6">
                <p className="text-sm text-slate-400">Belum ada nilai yang dipublikasikan.</p>
              </div>
            )}
          </div>
        )}

      </div>

      {/* WIDGET 4: Dokumen Siap Diambil */}
      {!isOrangTua && dokumenStatus.length > 0 && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
          <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
            <svg className="w-5 h-5 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
            Status Dokumen Anda
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {dokumenStatus.map(doc => (
              <div 
                key={doc.id} 
                onClick={() => onNavigate(menuTypes.find(m => m.id === doc.id))}
                className={`p-3 rounded-xl border flex items-center gap-3 cursor-pointer transition-colors ${doc.accessible ? 'bg-emerald-50 border-emerald-100 hover:bg-emerald-100' : doc.hasFile ? 'bg-amber-50 border-amber-100 hover:bg-amber-100' : 'bg-slate-50 border-slate-100 hover:bg-slate-100'}`}
              >
                <div className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${doc.accessible ? 'bg-emerald-100 text-emerald-600' : doc.hasFile ? 'bg-amber-100 text-amber-600' : 'bg-slate-200 text-slate-400'}`}>
                  {doc.accessible ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7"/></svg>
                  ) : doc.hasFile ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  )}
                </div>
                <div className="truncate">
                  <p className="text-sm font-bold text-slate-700 truncate">{doc.nama}</p>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {doc.accessible ? 'Tersedia' : doc.hasFile ? 'Terkunci' : 'Belum Ada File'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* WIDGET 5: Berita Sekolah */}
      {berita.length > 0 && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
          <h3 className="font-bold text-slate-800 flex items-center gap-2 mb-4">
            <svg className="w-5 h-5 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9.5L18.5 7H20"/></svg>
            Berita & Pengumuman
          </h3>
          <div className="space-y-4">
            {berita.map(b => {
              const dateObj = new Date(b.published_at)
              const diffDays = Math.ceil(Math.abs(new Date() - dateObj) / (1000 * 60 * 60 * 24))
              const isNew = diffDays <= 3
              
              return (
                <div key={b.id} className="flex gap-4 p-4 rounded-xl border border-slate-100 hover:bg-slate-50 cursor-pointer transition-colors"
                     onClick={() => setSelectedNews(b)}>
                  {b.gambar_url && (
                    <img src={b.gambar_url} alt={b.judul} className="w-20 h-20 md:w-24 md:h-24 object-cover rounded-lg shrink-0 border border-slate-200" />
                  )}
                  <div className="flex-1">
                    <div className="flex gap-2 items-center mb-1">
                      {isNew && <span className="bg-indigo-100 text-indigo-700 text-[9px] font-black uppercase px-2 py-0.5 rounded-full">Baru</span>}
                      <span className="text-xs text-slate-400 font-medium">{dateObj.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}</span>
                    </div>
                    <h4 className="font-bold text-slate-800 text-sm md:text-base line-clamp-1 mb-1">{b.judul}</h4>
                    <p className="text-xs text-slate-500 line-clamp-2">{b.konten}</p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* WIDGET 6 & 7: Motivasi & Countdown */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white p-6 rounded-2xl border border-slate-200 flex items-start gap-4 shadow-xs">
          <svg className="w-7 h-7 text-sky-500 shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
          <div>
            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Motivasi Hari Ini</p>
            <p className="text-sm font-medium text-slate-700 italic leading-relaxed">"{motivasi}"</p>
          </div>
        </div>

        {countdown && (
          <div className="bg-gradient-to-br from-slate-800 to-slate-900 p-6 rounded-2xl shadow-lg flex items-center justify-between text-white relative overflow-hidden">
            <div className="relative z-10">
              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Hitung Mundur</p>
              <h3 className="text-lg font-black">{countdown.label}</h3>
            </div>
            <div className="relative z-10 bg-white/10 backdrop-blur-sm rounded-xl px-4 py-2 border border-white/20 text-center">
              <span className="block text-2xl font-black">{countdown.days}</span>
              <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-300">Hari Lagi</span>
            </div>
            <svg className="absolute top-0 right-0 w-32 h-32 text-white/5 transform translate-x-8 -translate-y-8" fill="currentColor" viewBox="0 0 24 24"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg>
          </div>
        )}
      </div>

      {/* MODAL BACA BERITA DETAIL */}
      {selectedNews && createPortal(
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-md z-[9999] flex items-center justify-center p-4" onClick={() => { setSelectedNews(null); setShowFullImage(false); }}>
          <div className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden animate-scale-in flex flex-col max-h-[95vh] border border-slate-100" onClick={(e) => e.stopPropagation()}>
            
            {/* Header / Gambar Berita */}
            {selectedNews.gambar_url ? (
              <div className="relative shrink-0 bg-slate-900 flex justify-center group overflow-hidden max-h-[50vh]">
                <img 
                  src={selectedNews.gambar_url} 
                  alt={selectedNews.judul} 
                  onClick={() => setShowFullImage(true)}
                  className="w-full object-contain max-h-[50vh] cursor-zoom-in transition-transform duration-350 hover:scale-[1.01]" 
                />
                <div className="absolute bottom-3 left-3 bg-black/60 backdrop-blur-sm text-[10px] text-white px-2.5 py-1 rounded-lg pointer-events-none flex items-center gap-1.5 font-bold uppercase tracking-wider">
                  <span>🔍 Klik gambar untuk memperbesar</span>
                </div>
                <button 
                  onClick={() => setSelectedNews(null)}
                  className="absolute top-4 right-4 w-9 h-9 bg-black/40 hover:bg-black/60 text-white rounded-full flex items-center justify-center transition-colors shadow-md z-10"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
            ) : (
              <div className="p-6 pb-2 shrink-0 flex justify-between items-start border-b border-slate-100">
                <span className="bg-indigo-50 text-indigo-700 text-[10px] font-black uppercase px-2.5 py-1 rounded-full border border-indigo-100">Pengumuman Sekolah</span>
                <button 
                  onClick={() => setSelectedNews(null)}
                  className="text-slate-400 hover:text-slate-600 p-1.5 hover:bg-slate-50 rounded-xl transition-all"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
            )}

            {/* Scrollable Content */}
            <div className="p-6 overflow-y-auto space-y-4 flex-1">
              <div>
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                  Diterbitkan pada {new Date(selectedNews.published_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}
                </span>
                <h3 className="text-xl md:text-2xl font-black text-slate-800 leading-snug mt-1">{selectedNews.judul}</h3>
              </div>

              <div className="text-sm text-slate-600 leading-relaxed whitespace-pre-line border-t border-slate-100 pt-4 font-medium">
                {selectedNews.konten}
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end shrink-0">
              <button 
                onClick={() => setSelectedNews(null)}
                className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs rounded-xl transition-all uppercase tracking-wider"
              >
                Tutup Bacaan
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* LIGHTBOX / FULL SCREEN IMAGE VIEWER */}
      {showFullImage && selectedNews?.gambar_url && createPortal(
        <div 
          className="fixed inset-0 bg-black/95 z-[99999] flex items-center justify-center p-4 cursor-zoom-out animate-fade-in"
          onClick={() => setShowFullImage(false)}
        >
          <img 
            src={selectedNews.gambar_url} 
            alt={selectedNews.judul} 
            className="max-w-full max-h-full object-contain animate-scale-in"
          />
          <div className="absolute top-4 right-4 bg-white/10 hover:bg-white/20 text-white rounded-full p-2.5 transition-colors">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
