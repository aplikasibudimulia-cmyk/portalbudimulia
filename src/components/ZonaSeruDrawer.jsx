import { useState, useEffect, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { getTodayWIB } from '../utils/dateUtils'
import {
  MOOD_OPTIONS,
  MOOD_BY_ID,
  computePresensiStreak,
  computeStudentBadges,
} from '../utils/zonaSeruUtils'
import EbudimuliaWrappedModal from './EbudimuliaWrappedModal'

export default function ZonaSeruDrawer({
  studentData,
  activeTa,
  showWrapped = true,
  onNavigate,
}) {
  const nisn = studentData?.nisn ? String(studentData.nisn) : ''
  const namaSiswa = studentData?.nama_lengkap || studentData?.nama || 'Siswa'
  const kelasSiswa = studentData?.kelas || ''
  const activeTaId = activeTa?.id || studentData?.tahun_ajaran_id || null

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [wrappedOpen, setWrappedOpen] = useState(false)
  const [loading, setLoading] = useState(false)

  // 1. Streak & Lencana + Wrapped data
  const [streakStats, setStreakStats] = useState({
    currentStreak: 0,
    longestStreak: 0,
    totalHadir: 0,
    totalTepatWaktu: 0,
    totalTerlambat: 0,
    earlyBirdCount: 0,
    earliestCheckin: null,
    selfieEntries: [],
  })
  const [totalPositifPoin, setTotalPositifPoin] = useState(0)
  const [nilai100Count, setNilai100Count] = useState(0)
  const [topMapel, setTopMapel] = useState(null)
  const [approvedMotivasiCount, setApprovedMotivasiCount] = useState(0)
  const [totalMotivasiLikes, setTotalMotivasiLikes] = useState(0)

  // 2. Check-in Mood Pagi
  const [todayMood, setTodayMood] = useState(null)
  const [moodSaving, setMoodSaving] = useState(false)
  const [moodHistory, setMoodHistory] = useState([])
  const [moodTableMissing, setMoodTableMissing] = useState(false)

  // 3. Radar Ulang Tahun Hari Ini
  const [birthdays, setBirthdays] = useState([])
  const [myWishers, setMyWishers] = useState([])
  const [wishingNisn, setWishingNisn] = useState(null)

  const fetchZonaData = useCallback(async () => {
    if (!nisn) return
    setLoading(true)
    const todayStr = getTodayWIB()
    const currentYear = Number(todayStr.slice(0, 4))

    try {
      // Jalankan semua kueri ringan secara paralel (masing-masing aman jika tabel baru belum di-migrate)
      const [presensiRes, poinRes, nilaiRes, motivasiRes, moodRes, bdayRes] = await Promise.all([
        (activeTaId
          ? supabase
              .from('presensi_harian')
              .select('tanggal, status, waktu, tipe, selfie_url')
              .eq('siswa_nisn', nisn)
              .eq('tahun_ajaran_id', activeTaId)
              .order('tanggal', { ascending: true })
          : supabase
              .from('presensi_harian')
              .select('tanggal, status, waktu, tipe, selfie_url')
              .eq('siswa_nisn', nisn)
              .order('tanggal', { ascending: true })
        ).then(r => r).catch(() => ({ data: [] })),

        (activeTaId
          ? supabase
              .from('point_records')
              .select('poin_diberikan')
              .eq('siswa_nisn', nisn)
              .eq('tahun_ajaran_id', activeTaId)
          : supabase
              .from('point_records')
              .select('poin_diberikan')
              .eq('siswa_nisn', nisn)
        ).then(r => r).catch(() => ({ data: [] })),

        supabase
          .from('nilai_siswa')
          .select('nilai, nilai_komponen(is_nilai_visible, mata_pelajaran(nama))')
          .eq('siswa_nisn', nisn)
          .limit(300)
          .then(r => r)
          .catch(() => ({ data: [] })),

        supabase
          .from('motivasi_harian')
          .select('id, status, likes_count')
          .eq('nisn', nisn)
          .eq('status', 'approved')
          .then(r => r)
          .catch(() => ({ data: [] })),

        supabase
          .from('siswa_mood_harian')
          .select('tanggal, mood')
          .eq('nisn', nisn)
          .order('tanggal', { ascending: false })
          .limit(60)
          .then(r => r)
          .catch(() => ({ data: null, error: { code: '42P01' } })),

        supabase
          .rpc('fn_get_today_birthdays', { p_today: todayStr })
          .then(r => r)
          .catch(() => ({ data: [] })),
      ])

      // 1. Presensi Streak & Selfies
      const computedStreak = computePresensiStreak(presensiRes?.data || [])
      setStreakStats(computedStreak)

      // 2. Total Poin Positif
      const posTotal = (poinRes?.data || []).reduce(
        (acc, row) => acc + (Number(row.poin_diberikan) > 0 ? Number(row.poin_diberikan) : 0),
        0
      )
      setTotalPositifPoin(posTotal)

      // 3. Nilai 100 & Mapel Terkuat
      const visibleNilai = (nilaiRes?.data || []).filter(
        n => n.nilai !== null && n.nilai !== undefined && n.nilai_komponen?.is_nilai_visible !== false
      )
      const count100 = visibleNilai.filter(n => Number(n.nilai) >= 100).length
      setNilai100Count(count100)

      const mapelTotals = {}
      visibleNilai.forEach(n => {
        const mNama = n.nilai_komponen?.mata_pelajaran?.nama
        if (!mNama) return
        if (!mapelTotals[mNama]) mapelTotals[mNama] = { sum: 0, count: 0 }
        mapelTotals[mNama].sum += Number(n.nilai) || 0
        mapelTotals[mNama].count += 1
      })
      let best = null
      Object.entries(mapelTotals).forEach(([mNama, st]) => {
        const avg = Math.round((st.sum / st.count) * 10) / 10
        if (!best || avg > best.avg) best = { nama: mNama, avg, count: st.count }
      })
      setTopMapel(best)

      // 4. Motivasi Disetujui
      const motList = motivasiRes?.data || []
      setApprovedMotivasiCount(motList.length)
      setTotalMotivasiLikes(motList.reduce((acc, m) => acc + (Number(m.likes_count) || 0), 0))

      // 5. Mood Harian
      if (moodRes?.error && (moodRes.error.code === '42P01' || String(moodRes.error.message || '').includes('siswa_mood_harian'))) {
        setMoodTableMissing(true)
      } else {
        setMoodTableMissing(false)
        const mList = moodRes?.data || []
        setMoodHistory(mList)
        const foundToday = mList.find(m => m.tanggal === todayStr)
        setTodayMood(foundToday?.mood || null)
      }

      // 6. Radar Ultah
      const bList = Array.isArray(bdayRes?.data) ? bdayRes.data : []
      setBirthdays(bList)

      const isMyBirthday = bList.some(b => b.is_me)
      if (isMyBirthday) {
        const { data: wishRows } = await supabase
          .from('siswa_ucapan_ultah')
          .select('sender_nama, sender_kelas')
          .eq('target_nisn', nisn)
          .eq('tahun', currentYear)
          .order('created_at', { ascending: false })
          .limit(30)
        setMyWishers(wishRows || [])
      } else {
        setMyWishers([])
      }
    } finally {
      setLoading(false)
    }
  }, [nisn, activeTaId])

  useEffect(() => {
    fetchZonaData()
  }, [fetchZonaData])

  const badges = useMemo(
    () =>
      computeStudentBadges({
        streakStats,
        totalPositifPoin,
        nilai100Count,
        approvedMotivasiCount,
      }),
    [streakStats, totalPositifPoin, nilai100Count, approvedMotivasiCount]
  )

  const unlockedBadges = useMemo(() => badges.filter(b => b.unlocked), [badges])

  const topMoodSummary = useMemo(() => {
    if (!moodHistory.length) return { topMoodId: null, moodCount: 0 }
    const freq = {}
    moodHistory.forEach(m => {
      freq[m.mood] = (freq[m.mood] || 0) + 1
    })
    let bestId = null
    let bestCount = 0
    Object.entries(freq).forEach(([id, c]) => {
      if (c > bestCount) {
        bestId = id
        bestCount = c
      }
    })
    return { topMoodId: bestId, moodCount: moodHistory.length }
  }, [moodHistory])

  const handleSelectMood = async (moodId) => {
    if (!nisn || moodSaving || moodTableMissing) return
    const prevMood = todayMood
    setTodayMood(moodId)
    setMoodSaving(true)
    const todayStr = getTodayWIB()

    try {
      const { error } = await supabase
        .from('siswa_mood_harian')
        .upsert(
          {
            nisn,
            nama_siswa: namaSiswa,
            kelas: kelasSiswa || null,
            tanggal: todayStr,
            mood: moodId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'nisn,tanggal' }
        )
      if (error) throw error
      setMoodHistory(prev => {
        const rest = prev.filter(x => x.tanggal !== todayStr)
        return [{ tanggal: todayStr, mood: moodId }, ...rest]
      })
    } catch (err) {
      setTodayMood(prevMood)
      console.warn('[ZonaSeru] Gagal menyimpan mood:', err?.message || err)
    } finally {
      setMoodSaving(false)
    }
  }

  const handleSendBirthdayWish = async (targetNisn) => {
    if (!targetNisn || wishingNisn) return
    setWishingNisn(targetNisn)
    try {
      const { data, error } = await supabase.rpc('fn_send_birthday_wish', {
        p_target_nisn: targetNisn,
        p_sender_nama: namaSiswa,
        p_sender_kelas: kelasSiswa || null,
        p_today: getTodayWIB(),
      })
      if (!error && data?.ok) {
        setBirthdays(prev =>
          prev.map(b =>
            b.nisn === targetNisn
              ? { ...b, already_wished: true, ucapan_count: data.ucapan_count ?? (b.ucapan_count + 1) }
              : b
          )
        )
      }
    } finally {
      setWishingNisn(null)
    }
  }

  if (!nisn) return null

  const myBirthdayEntry = birthdays.find(b => b.is_me) || null
  const friendsBirthdays = birthdays.filter(b => !b.is_me)
  const hasAttentionDot = (!todayMood && !moodTableMissing) || birthdays.length > 0
  const activeMoodObj = todayMood ? MOOD_BY_ID[todayMood] : null

  const wrappedData = {
    streakStats,
    totalPositifPoin,
    nilai100Count,
    topMapel,
    unlockedBadges,
    topMoodId: topMoodSummary.topMoodId,
    moodCount: topMoodSummary.moodCount,
    approvedMotivasiCount,
    totalMotivasiLikes,
  }

  return (
    <>
      {/* TOMBOL KHUSUS DI SISI KANAN LAYAR (FLAT SOLID eBUDIMULIA, TIDAK MENUTUPI KONTEN / NAV BAWAH) */}
      <button
        type="button"
        onClick={() => {
          setDrawerOpen(prev => {
            const next = !prev
            if (next) fetchZonaData()
            return next
          })
        }}
        style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
        className="fixed right-0 top-[44%] -translate-y-1/2 z-[60] pl-2.5 pr-2 py-3 rounded-l-2xl border border-r-0 border-slate-700/60 shadow-lg hover:pl-3.5 transition-all flex flex-col items-center gap-1 cursor-pointer print:hidden"
        title="Buka Zona Seru (Streak, Mood, Ultah, Wrapped)"
        aria-label="Buka Zona Seru"
      >
        <div className="relative">
          <span
            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
            className="w-7 h-7 rounded-xl flex items-center justify-center text-sm font-black"
          >
            {streakStats.currentStreak > 0 ? '🔥' : '✨'}
          </span>
          {hasAttentionDot && (
            <span
              style={{ backgroundColor: '#E94560' }}
              className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 border-[#1A1A2E]"
            />
          )}
        </div>
        {streakStats.currentStreak > 0 ? (
          <span className="text-[11px] font-extrabold text-[#7AE582] tabular-nums leading-none">
            {streakStats.currentStreak}
          </span>
        ) : (
          <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-200 leading-none">
            Seru
          </span>
        )}
        <svg
          className={`w-3.5 h-3.5 text-slate-300 transition-transform duration-200 ${drawerOpen ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="2.5"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
      </button>

      {/* PANEL SLIDE-OVER KANAN (FLAT SOLID eBUDIMULIA) */}
      {drawerOpen && createPortal(
        <div
          className="fixed inset-0 z-[9990] bg-black/50 flex justify-end animate-fade-in"
          onClick={e => e.target === e.currentTarget && setDrawerOpen(false)}
        >
          <div className="bg-white w-[92vw] max-w-[390px] h-full border-l border-slate-200 shadow-2xl flex flex-col">
            {/* Drawer Header */}
            <div className="px-5 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                  className="w-9 h-9 rounded-xl flex items-center justify-center text-base font-black shrink-0"
                >
                  ✨
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-slate-900 leading-tight">Zona Seru</h3>
                  <p className="text-[11px] text-slate-500 truncate">
                    Streak, mood pagi, ultah &amp; rekapmu
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 font-bold text-sm flex items-center justify-center cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50">
              {/* 1. eBUDIMULIA WRAPPED (DIKONTROL SAKLAR ADMIN ON/OFF) */}
              {showWrapped && (
                <div
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="p-4 rounded-2xl border border-slate-800 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                      className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider"
                    >
                      Wrapped + Video Timelapse
                    </span>
                    <span className="text-[11px] font-bold text-slate-400">
                      {activeTa?.nama || studentData?.tahun_ajaran || ''}
                    </span>
                  </div>
                  <div>
                    <h4 className="text-sm font-extrabold text-white leading-snug">
                      eBudiMulia Wrapped Saya
                    </h4>
                    <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
                      Lihat rekap streak, nilai, lencana, dan buat video timelapse selfie presensimu!
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWrappedOpen(true)}
                    style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                    className="w-full py-2.5 px-3 rounded-xl text-xs font-extrabold hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
                  >
                    ✨ Buka eBudiMulia Wrapped →
                  </button>
                </div>
              )}

              {/* 2. RADAR ULANG TAHUN HARI INI */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-base">🎂</span>
                    <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                      Radar Ulang Tahun
                    </h4>
                  </div>
                  {birthdays.length > 0 && (
                    <span
                      style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                      className="px-2 py-0.5 rounded-md text-[10px] font-extrabold"
                    >
                      {birthdays.length} Hari Ini
                    </span>
                  )}
                </div>

                {myBirthdayEntry && (
                  <div
                    style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                    className="p-3.5 rounded-xl space-y-2"
                  >
                    <p className="text-xs font-extrabold text-[#7AE582]">
                      🎉 Selamat Ulang Tahun, {namaSiswa.split(' ')[0]}!
                    </p>
                    <p className="text-[11px] text-slate-200 leading-relaxed">
                      Semoga sehat selalu, makin berprestasi, dan penuh kebahagiaan di usia baru!
                    </p>
                    <div className="pt-1 border-t border-white/15 text-[11px] font-bold text-white">
                      {myBirthdayEntry.ucapan_count > 0
                        ? `🎈 ${myBirthdayEntry.ucapan_count} teman sudah mengucapkan selamat untukmu!`
                        : 'Teman-temanmu bisa mengirim ucapan selamat lewat tombol di sini.'}
                    </div>
                    {myWishers.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {myWishers.slice(0, 8).map((w, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-md bg-white/15 text-white text-[10px] font-semibold"
                          >
                            {w.sender_nama}{w.sender_kelas ? ` (${w.sender_kelas})` : ''}
                          </span>
                        ))}
                        {myWishers.length > 8 && (
                          <span className="text-[10px] text-slate-300 font-semibold self-center">
                            +{myWishers.length - 8} lainnya
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {friendsBirthdays.length > 0 ? (
                  <div className="space-y-2">
                    {friendsBirthdays.map(b => (
                      <div
                        key={b.nisn}
                        className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate">{b.nama_lengkap}</p>
                          <p className="text-[10px] text-slate-500">
                            Kelas {b.kelas || '-'} • 🎉 {b.ucapan_count || 0} ucapan
                          </p>
                        </div>
                        {b.already_wished ? (
                          <span
                            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                            className="px-2.5 py-1.5 rounded-lg text-[10px] font-extrabold shrink-0"
                          >
                            ✓ Terkirim
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={wishingNisn === b.nisn}
                            onClick={() => handleSendBirthdayWish(b.nisn)}
                            style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                            className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold hover:opacity-90 cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            {wishingNisn === b.nisn ? '...' : '🎉 Ucapkan'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : !myBirthdayEntry ? (
                  <p className="text-xs text-slate-400">
                    Tidak ada teman yang berulang tahun hari ini.
                  </p>
                ) : null}
              </div>

              {/* 3. CHECK-IN MOOD PAGI */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-base">😊</span>
                    <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                      Check-in Mood Pagi
                    </h4>
                  </div>
                  {todayMood && (
                    <span
                      style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                      className="px-2 py-0.5 rounded-md text-[10px] font-extrabold"
                    >
                      Sudah Isi
                    </span>
                  )}
                </div>

                {moodTableMissing ? (
                  <p className="text-[11px] text-slate-500">
                    Fitur Check-in Mood belum diaktifkan di database oleh Admin.
                  </p>
                ) : (
                  <>
                    <p className="text-[11px] text-slate-500">
                      Gimana perasaanmu berangkat sekolah hari ini?
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {MOOD_OPTIONS.map(m => {
                        const isSelected = todayMood === m.id
                        return (
                          <button
                            key={m.id}
                            type="button"
                            disabled={moodSaving}
                            onClick={() => handleSelectMood(m.id)}
                            style={isSelected ? { backgroundColor: m.bg, color: m.fg } : undefined}
                            className={`p-2.5 rounded-xl border text-left flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60 ${
                              isSelected
                                ? 'border-slate-900 font-extrabold'
                                : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800 font-bold'
                            }`}
                          >
                            <span className="text-lg leading-none">{m.emoji}</span>
                            <span className="text-xs truncate">{m.label}</span>
                          </button>
                        )
                      })}
                    </div>

                    {activeMoodObj && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 border-l-4 border-l-[#1A1A2E] space-y-2">
                        <p className="text-[11px] text-slate-700 leading-relaxed font-medium">
                          {activeMoodObj.reply}
                        </p>
                        {activeMoodObj.id === 'butuh_cerita' && typeof onNavigate === 'function' && (
                          <button
                            type="button"
                            onClick={() => {
                              setDrawerOpen(false)
                              onNavigate('KONSULTASI_BK')
                            }}
                            style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                            className="px-3 py-1.5 rounded-lg text-[11px] font-bold hover:opacity-90 cursor-pointer"
                          >
                            Jadwalkan Konsultasi BK →
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* 4. STREAK PRESENSI & LENCANA OTOMATIS */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-base">🔥</span>
                    <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                      Streak &amp; Lencana
                    </h4>
                  </div>
                  <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                    {unlockedBadges.length}/{badges.length} terbuka
                  </span>
                </div>

                {/* Strip Statistik Streak */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="p-2.5 rounded-xl">
                    <p className="text-[9px] font-bold uppercase text-slate-400">Streak Aktif</p>
                    <p className="text-lg font-black text-[#7AE582] tabular-nums mt-0.5">
                      {streakStats.currentStreak}
                    </p>
                    <p className="text-[9px] text-slate-300">Hari</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[9px] font-bold uppercase text-slate-400">Rekor</p>
                    <p className="text-lg font-black text-slate-900 tabular-nums mt-0.5">
                      {streakStats.longestStreak}
                    </p>
                    <p className="text-[9px] text-slate-500">Hari</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[9px] font-bold uppercase text-slate-400">Terpagi</p>
                    <p className="text-sm font-black text-slate-900 tabular-nums mt-1.5">
                      {streakStats.earliestCheckin ? streakStats.earliestCheckin.waktu : '--:--'}
                    </p>
                    <p className="text-[9px] text-slate-500">WIB</p>
                  </div>
                </div>

                {/* Grid Lencana */}
                <div className="grid grid-cols-2 gap-2">
                  {badges.map(b => (
                    <div
                      key={b.id}
                      className={`p-2.5 rounded-xl border space-y-1 ${
                        b.unlocked
                          ? 'bg-white border-slate-300 border-l-4 border-l-[#7AE582]'
                          : 'bg-slate-50 border-slate-200 opacity-70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-base leading-none">{b.icon}</span>
                        {b.unlocked ? (
                          <span
                            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                            className="px-1.5 py-0.5 rounded text-[9px] font-extrabold"
                          >
                            Aktif
                          </span>
                        ) : (
                          <span className="text-[9px] font-bold text-slate-400 tabular-nums">
                            {b.progress}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-extrabold text-slate-900 leading-tight">{b.name}</p>
                      <p className="text-[10px] text-slate-500 leading-snug">{b.desc}</p>
                    </div>
                  ))}
                </div>
              </div>

              {loading && (
                <p className="text-center text-[11px] text-slate-400">Menyinkronkan data...</p>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL FULL-SCREEN eBUDIMULIA WRAPPED + VIDEO TIMELAPSE */}
      <EbudimuliaWrappedModal
        open={wrappedOpen}
        onClose={() => setWrappedOpen(false)}
        studentData={studentData}
        activeTa={activeTa}
        wrappedData={wrappedData}
      />
    </>
  )
}
