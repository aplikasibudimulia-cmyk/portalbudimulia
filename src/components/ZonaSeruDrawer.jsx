import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { getTodayWIB } from '../utils/dateUtils'
import {
  MOOD_OPTIONS,
  computePresensiStreak,
  computeStudentBadges,
} from '../utils/zonaSeruUtils'
import EbudimuliaWrappedModal from './EbudimuliaWrappedModal'
import TantanganHarianSiswaSection from './quests/TantanganHarianSiswaSection'
import SpaceInfoModal, { InfoIconButton } from './quests/SpaceInfoModal'
import { trackBmSpaceEvent } from '../utils/bmSpaceAnalytics'

const HANDLE_POS_STORAGE_KEY = 'ebm_bm_space_handle_pos_v1'

function loadSavedHandlePos() {
  try {
    const raw = localStorage.getItem(HANDLE_POS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (
        parsed &&
        ['left', 'right', 'top', 'bottom'].includes(parsed.edge) &&
        typeof parsed.ratio === 'number' &&
        Number.isFinite(parsed.ratio)
      ) {
        return {
          edge: parsed.edge,
          ratio: Math.max(0.14, Math.min(0.84, parsed.ratio)),
        }
      }
    }
  } catch {}
  return { edge: 'right', ratio: 0.44 }
}

function saveHandlePos(pos) {
  try {
    localStorage.setItem(HANDLE_POS_STORAGE_KEY, JSON.stringify(pos))
  } catch {}
}

export default function ZonaSeruDrawer({
  studentData,
  activeTa,
  showWrapped = true,
  spaceConfig = null,
  onPointsClaimed = null,
}) {
  const nisn = studentData?.nisn ? String(studentData.nisn) : ''
  const namaSiswa = studentData?.nama_lengkap || studentData?.nama || 'Siswa'
  const kelasSiswa = studentData?.kelas || ''
  const activeTaId = activeTa?.id || studentData?.tahun_ajaran_id || null

  // Genie Modal Animation states: 'closed' | 'opening' | 'open' | 'closing'
  const [panelPhase, setPanelPhase] = useState('closed')
  const [genieVector, setGenieVector] = useState({ dx: 180, dy: 0, edge: 'right' })
  const closeTimerRef = useRef(null)

  const [wrappedOpen, setWrappedOpen] = useState(false)
  const [wishersModalOpen, setWishersModalOpen] = useState(false)
  const [badgesInfoOpen, setBadgesInfoOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [spaceTab, setSpaceTab] = useState('space') // 'space' | 'tantangan'
  const [questSummary, setQuestSummary] = useState({
    enabled: false,
    claimableCount: 0,
    quizReady: false,
  })

  // Draggable Handle Position (4-edge magnetic snap)
  const [handlePos, setHandlePos] = useState(loadSavedHandlePos)
  const [dragCoords, setDragCoords] = useState(null) // { x, y } while dragging
  const handleRef = useRef(null)
  const dragStateRef = useRef({
    active: false,
    moved: false,
    pointerId: null,
    startX: 0,
    startY: 0,
  })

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

  // 3. Radar Ulang Tahun Hari Ini + Privasi Ultah
  const [birthdays, setBirthdays] = useState([])
  const [myWishers, setMyWishers] = useState([])
  const [wishingNisn, setWishingNisn] = useState(null)
  const [hideMyBirthday, setHideMyBirthday] = useState(false)
  const [savingPrivacy, setSavingPrivacy] = useState(false)
  const [privacyTableMissing, setPrivacyTableMissing] = useState(false)

  const fetchZonaData = useCallback(async () => {
    if (!nisn) return
    setLoading(true)
    const todayStr = getTodayWIB()
    const currentYear = Number(todayStr.slice(0, 4))

    try {
      const [presensiRes, poinRes, nilaiRes, motivasiRes, moodRes, bdayRes, prefRes] = await Promise.all([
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
              .eq('nisn', nisn)
              .eq('tahun_ajaran_id', activeTaId)
          : supabase
              .from('point_records')
              .select('poin_diberikan')
              .eq('nisn', nisn)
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

        supabase
          .from('siswa_zona_preferensi')
          .select('hide_birthday')
          .eq('nisn', nisn)
          .maybeSingle()
          .then(r => r)
          .catch(() => ({ data: null, error: { code: '42P01' } })),
      ])

      if (prefRes?.error && (prefRes.error.code === '42P01' || String(prefRes.error.message || '').includes('siswa_zona_preferensi'))) {
        setPrivacyTableMissing(true)
      } else {
        setPrivacyTableMissing(false)
        setHideMyBirthday(Boolean(prefRes?.data?.hide_birthday))
      }

      const computedStreak = computePresensiStreak(presensiRes?.data || [])
      setStreakStats(computedStreak)

      const posTotal = (poinRes?.data || []).reduce(
        (acc, row) => acc + (Number(row.poin_diberikan) > 0 ? Number(row.poin_diberikan) : 0),
        0
      )
      setTotalPositifPoin(posTotal)

      const visibleNilai = (nilaiRes?.data || []).filter(
        n => n.nilai !== null && n.nilai !== undefined && n.nilai_komponen?.is_nilai_visible !== false
      )
      setNilai100Count(visibleNilai.filter(n => Number(n.nilai) >= 100).length)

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

      const motList = motivasiRes?.data || []
      setApprovedMotivasiCount(motList.length)
      setTotalMotivasiLikes(motList.reduce((acc, m) => acc + (Number(m.likes_count) || 0), 0))

      if (moodRes?.error && (moodRes.error.code === '42P01' || String(moodRes.error.message || '').includes('siswa_mood_harian'))) {
        setMoodTableMissing(true)
      } else {
        setMoodTableMissing(false)
        const mList = moodRes?.data || []
        setMoodHistory(mList)
        const foundToday = mList.find(m => m.tanggal === todayStr)
        setTodayMood(foundToday?.mood || null)
      }

      const bList = Array.isArray(bdayRes?.data) ? bdayRes.data : []
      setBirthdays(bList)

      const isMyBirthday = bList.some(b => b.is_me)
      if (isMyBirthday) {
        const { data: wishRows } = await supabase
          .from('siswa_ucapan_ultah')
          .select('id, sender_nama, sender_kelas, created_at')
          .eq('target_nisn', nisn)
          .eq('tahun', currentYear)
          .order('created_at', { ascending: false })
          .limit(200)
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

  // Cek ringkasan Tantangan Harian (untuk badge titik merah di tombol BM Space & auto-buka dari push pagi)
  const fetchQuestSummary = useCallback(async () => {
    if (!nisn) return
    try {
      const { data: qRes, error } = await supabase.rpc('fn_quest_get_student_dashboard', {
        p_nisn: nisn,
      })
      if (!error && qRes) {
        const claimList = Array.isArray(qRes.claimable) ? qRes.claimable : []
        const qState = qRes?.quiz?.today?.state
        const quizReady = Boolean(qRes?.settings?.quiz_enabled && (qState === 'ready' || qState === 'ongoing'))
        setQuestSummary({
          enabled: Boolean(qRes.enabled),
          claimableCount: claimList.length,
          quizReady,
        })
      }
    } catch {
      // Abaikan bila migrasi SQL belum aktif
    }
  }, [nisn])

  useEffect(() => {
    fetchQuestSummary()
  }, [fetchQuestSummary])

  // Bila siswa membuka aplikasi dari push pengingat pagi (?space=tantangan atau ?menu=TANTANGAN),
  // otomatis buka Budi Mulia Space langsung ke tab Tantangan Harian!
  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      const sp = url.searchParams.get('space')
      const mn = url.searchParams.get('menu')
      if (sp === 'tantangan' || mn === 'TANTANGAN') {
        setSpaceTab('tantangan')
        setPanelPhase('open')
        url.searchParams.delete('space')
        if (mn === 'TANTANGAN') url.searchParams.delete('menu')
        const nextSearch = url.searchParams.toString()
        window.history.replaceState({}, '', nextSearch ? `${url.pathname}?${nextSearch}` : url.pathname)
      }
    } catch {}
  }, [])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }
  }, [])

  // Hitung vektor asal/tujuan animasi "Jin Keluar & Masuk Toples" dari posisi tombol saat ini
  const computeGenieOrigin = useCallback(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 400
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800
    const rect = handleRef.current?.getBoundingClientRect()
    if (rect) {
      const hx = rect.left + rect.width / 2
      const hy = rect.top + rect.height / 2
      return { dx: Math.round(hx - vw / 2), dy: Math.round(hy - vh / 2), edge: handlePos.edge }
    }
    return { dx: Math.round(vw / 2 - 20), dy: 0, edge: handlePos.edge }
  }, [handlePos.edge])

  const openPanelWithGenie = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    setGenieVector(computeGenieOrigin())
    setPanelPhase('opening')
    fetchZonaData()
    trackBmSpaceEvent({ taKey: activeTaId, event: 'open_space' })
    // 2x window.requestAnimationFrame memastikan browser merender posisi collapsed dulu sebelum transisi keluar
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        setPanelPhase('open')
      })
    })
  }, [computeGenieOrigin, fetchZonaData])

  const closePanelWithGenie = useCallback(() => {
    setWishersModalOpen(false)
    setBadgesInfoOpen(false)
    setGenieVector(computeGenieOrigin())
    setPanelPhase('closing')
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      setPanelPhase('closed')
      closeTimerRef.current = null
    }, 300)
  }, [computeGenieOrigin])

  // Escape key closes panel cleanly
  useEffect(() => {
    if (panelPhase === 'closed' || wrappedOpen) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (badgesInfoOpen) setBadgesInfoOpen(false)
        else if (wishersModalOpen) setWishersModalOpen(false)
        else closePanelWithGenie()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panelPhase, wrappedOpen, wishersModalOpen, badgesInfoOpen, closePanelWithGenie])

  // ─── Pointer Drag Handlers untuk Memindahkan Tombol ke 4 Sisi Layar (Kiri / Kanan / Atas / Bawah) ───
  const handlePointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return
    dragStateRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {}
  }

  const handlePointerMove = (e) => {
    const st = dragStateRef.current
    if (!st.active || st.pointerId !== e.pointerId) return
    const dist = Math.hypot(e.clientX - st.startX, e.clientY - st.startY)
    if (!st.moved && dist >= 8) {
      st.moved = true
    }
    if (st.moved) {
      const vw = window.innerWidth
      const vh = window.innerHeight
      setDragCoords({
        x: Math.max(24, Math.min(vw - 24, e.clientX)),
        y: Math.max(24, Math.min(vh - 24, e.clientY)),
      })
    }
  }

  const finishDrag = (e) => {
    const st = dragStateRef.current
    if (!st.active || st.pointerId !== e.pointerId) return
    const wasMoved = st.moved
    dragStateRef.current = { active: false, moved: false, pointerId: null, startX: 0, startY: 0 }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {}

    if (wasMoved) {
      const vw = window.innerWidth
      const vh = window.innerHeight
      const x = Math.max(0, Math.min(vw, e.clientX))
      const y = Math.max(0, Math.min(vh, e.clientY))

      // Hitung jarak ke 4 tepi layar dan tempel magnetis ke tepi terdekat
      const dists = [
        { edge: 'left', d: x },
        { edge: 'right', d: vw - x },
        { edge: 'top', d: y },
        { edge: 'bottom', d: vh - y },
      ].sort((a, b) => a.d - b.d)

      const nearestEdge = dists[0].edge
      const rawRatio = (nearestEdge === 'left' || nearestEdge === 'right') ? y / vh : x / vw
      const nextPos = {
        edge: nearestEdge,
        ratio: Math.max(0.14, Math.min(0.84, rawRatio)),
      }
      setHandlePos(nextPos)
      saveHandlePos(nextPos)
      setDragCoords(null)
    } else {
      setDragCoords(null)
      if (panelPhase === 'open' || panelPhase === 'opening') {
        closePanelWithGenie()
      } else {
        openPanelWithGenie()
      }
    }
  }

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
    const isCancelling = prevMood === moodId
    const nextMood = isCancelling ? null : moodId
    setTodayMood(nextMood)
    setMoodSaving(true)
    const todayStr = getTodayWIB()

    try {
      if (isCancelling) {
        // Batalkan check-in mood hari ini saat diklik lagi
        const { error } = await supabase
          .from('siswa_mood_harian')
          .delete()
          .eq('nisn', nisn)
          .eq('tanggal', todayStr)
        if (error) throw error
        setMoodHistory(prev => prev.filter(x => x.tanggal !== todayStr))
      } else {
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
      }
    } catch (err) {
      setTodayMood(prevMood)
      console.warn('[Budi Mulia Space] Gagal memperbarui mood:', err?.message || err)
    } finally {
      setMoodSaving(false)
    }
  }

  // Toggle privasi sembunyikan ulang tahun dari teman
  const handleToggleHideBirthday = async () => {
    if (!nisn || savingPrivacy || privacyTableMissing) return
    const prevVal = hideMyBirthday
    const nextVal = !prevVal
    setHideMyBirthday(nextVal)
    setSavingPrivacy(true)
    try {
      const { error } = await supabase
        .from('siswa_zona_preferensi')
        .upsert(
          {
            nisn,
            hide_birthday: nextVal,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'nisn' }
        )
      if (error) throw error
    } catch (err) {
      setHideMyBirthday(prevVal)
      console.warn('[Budi Mulia Space] Gagal menyimpan privasi ultah:', err?.message || err)
    } finally {
      setSavingPrivacy(false)
    }
  }

  // Toggle Kirim / Batalkan Ucapan Ulang Tahun
  const handleToggleBirthdayWish = async (targetEntry) => {
    if (!targetEntry?.nisn || wishingNisn) return
    const targetNisn = targetEntry.nisn
    const todayStr = getTodayWIB()
    const currentYear = Number(todayStr.slice(0, 4))
    setWishingNisn(targetNisn)

    try {
      if (targetEntry.already_wished) {
        // Batalkan ucapan (kalau salah pencet)
        const { error } = await supabase
          .from('siswa_ucapan_ultah')
          .delete()
          .eq('target_nisn', targetNisn)
          .eq('sender_nisn', nisn)
          .eq('tahun', currentYear)
        if (!error) {
          setBirthdays(prev =>
            prev.map(b =>
              b.nisn === targetNisn
                ? { ...b, already_wished: false, ucapan_count: Math.max(0, (b.ucapan_count || 1) - 1) }
                : b
            )
          )
        }
      } else {
        // Kirim ucapan 1-tap
        const { data, error } = await supabase.rpc('fn_send_birthday_wish', {
          p_target_nisn: targetNisn,
          p_sender_nama: namaSiswa,
          p_sender_kelas: kelasSiswa || null,
          p_today: todayStr,
        })
        if (!error && data?.ok) {
          setBirthdays(prev =>
            prev.map(b =>
              b.nisn === targetNisn
                ? { ...b, already_wished: true, ucapan_count: data.ucapan_count ?? ((b.ucapan_count || 0) + 1) }
                : b
            )
          )
        }
      }
    } finally {
      setWishingNisn(null)
    }
  }

  if (!nisn) return null

  const cfg = {
    enabled: spaceConfig ? spaceConfig.enabled !== false : true,
    wrapped: spaceConfig ? spaceConfig.wrapped !== false : showWrapped !== false,
    wrappedVideo: spaceConfig ? spaceConfig.wrappedVideo !== false : true,
    birthday: spaceConfig ? spaceConfig.birthday !== false : true,
    mood: spaceConfig ? spaceConfig.mood !== false : true,
    streak: spaceConfig ? spaceConfig.streak !== false : true,
    wrappedScheduleEnabled: Boolean(spaceConfig?.wrappedScheduleEnabled),
    wrappedStart: spaceConfig?.wrappedStart || '',
    wrappedEnd: spaceConfig?.wrappedEnd || '',
    wrappedMessage: spaceConfig?.wrappedMessage || '',
    wrappedSigner: spaceConfig?.wrappedSigner || 'SMP Budi Mulia Jakarta',
  }

  const todayWibStr = getTodayWIB()
  const isWithinWrappedSchedule = !cfg.wrappedScheduleEnabled || (
    (!cfg.wrappedStart || todayWibStr >= cfg.wrappedStart) &&
    (!cfg.wrappedEnd || todayWibStr <= cfg.wrappedEnd)
  )
  const canShowWrapped = cfg.wrapped && isWithinWrappedSchedule
  const questBadgeCount = questSummary.claimableCount + (questSummary.quizReady ? 1 : 0)
  const hasAnyActiveModule =
    canShowWrapped || cfg.birthday || cfg.mood || cfg.streak || questSummary.enabled

  if (!cfg.enabled || !hasAnyActiveModule) return null

  const myBirthdayEntry = birthdays.find(b => b.is_me) || null
  const friendsBirthdays = birthdays.filter(b => !b.is_me)
  const hasAttentionDot =
    (cfg.mood && !todayMood && !moodTableMissing) ||
    (cfg.birthday && birthdays.length > 0) ||
    (questSummary.enabled && questBadgeCount > 0)
  const isPanelOpen = panelPhase === 'open'
  const isHorizontalEdge = handlePos.edge === 'top' || handlePos.edge === 'bottom'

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
    schoolMessage: cfg.wrappedMessage,
    schoolSigner: cfg.wrappedSigner,
  }

  // Gaya & posisi tombol tarik (bisa di kiri, kanan, atas, bawah, atau melayang saat sedang digeser)
  const getHandleStyleAndClass = () => {
    if (dragCoords) {
      return {
        style: {
          backgroundColor: '#1A1A2E',
          color: '#F9F7F7',
          left: `${dragCoords.x}px`,
          top: `${dragCoords.y}px`,
          transform: 'translate(-50%, -50%) scale(1.06)',
          touchAction: 'none',
        },
        className:
          'fixed z-[75] px-3 py-2.5 rounded-2xl border border-slate-600 shadow-2xl flex items-center gap-1.5 cursor-grabbing select-none print:hidden',
      }
    }

    const pct = `${Math.round(handlePos.ratio * 100)}%`
    if (handlePos.edge === 'left') {
      return {
        style: {
          backgroundColor: '#1A1A2E',
          color: '#F9F7F7',
          left: 0,
          top: pct,
          transform: 'translateY(-50%)',
          touchAction: 'none',
        },
        className:
          'fixed z-[65] pl-2 pr-2.5 py-2.5 rounded-r-2xl border border-l-0 border-slate-700/60 shadow-lg flex flex-col items-center gap-1 cursor-grab active:cursor-grabbing select-none transition-[top,left,right,bottom] duration-200 print:hidden',
      }
    }
    if (handlePos.edge === 'top') {
      return {
        style: {
          backgroundColor: '#1A1A2E',
          color: '#F9F7F7',
          top: 'env(safe-area-inset-top, 0px)',
          left: pct,
          transform: 'translateX(-50%)',
          touchAction: 'none',
        },
        className:
          'fixed z-[65] px-3 pt-1.5 pb-2 rounded-b-2xl border border-t-0 border-slate-700/60 shadow-lg flex flex-row items-center gap-1.5 cursor-grab active:cursor-grabbing select-none transition-[top,left,right,bottom] duration-200 print:hidden',
      }
    }
    if (handlePos.edge === 'bottom') {
      return {
        style: {
          backgroundColor: '#1A1A2E',
          color: '#F9F7F7',
          left: pct,
          transform: 'translateX(-50%)',
          touchAction: 'none',
        },
        className:
          'fixed bottom-[calc(env(safe-area-inset-bottom,0px)+68px)] md:bottom-0 z-[65] px-3 py-2 rounded-2xl md:rounded-b-none md:rounded-t-2xl border md:border-b-0 border-slate-700/60 shadow-lg flex flex-row items-center gap-1.5 cursor-grab active:cursor-grabbing select-none transition-[top,left,right,bottom] duration-200 print:hidden',
      }
    }
    // Default: right edge
    return {
      style: {
        backgroundColor: '#1A1A2E',
        color: '#F9F7F7',
        right: 0,
        top: pct,
        transform: 'translateY(-50%)',
        touchAction: 'none',
      },
      className:
        'fixed z-[65] pl-2.5 pr-2 py-2.5 rounded-l-2xl border border-r-0 border-slate-700/60 shadow-lg flex flex-col items-center gap-1 cursor-grab active:cursor-grabbing select-none transition-[top,left,right,bottom] duration-200 print:hidden',
    }
  }

  // Chevron path pointing LEFT by default (d="M15 19l-7-7 7-7")
  const getChevronClass = () => {
    if (handlePos.edge === 'right') return isPanelOpen ? 'rotate-180' : 'rotate-0'
    if (handlePos.edge === 'left') return isPanelOpen ? 'rotate-0' : 'rotate-180'
    if (handlePos.edge === 'top') return isPanelOpen ? 'rotate-90' : '-rotate-90'
    if (handlePos.edge === 'bottom') return isPanelOpen ? '-rotate-90' : 'rotate-90'
    return ''
  }

  // Transformasi Genie (keluar dari tombol & tersedot kembali ke dalam tombol!)
  const isGenieCollapsed = panelPhase === 'opening' || panelPhase === 'closing'
  const isHorizontalGenie = genieVector.edge === 'top' || genieVector.edge === 'bottom'
  const genieCardStyle = {
    transform: isGenieCollapsed
      ? `translate3d(${genieVector.dx}px, ${genieVector.dy}px, 0) scaleX(${isHorizontalGenie ? 0.16 : 0.05}) scaleY(${isHorizontalGenie ? 0.05 : 0.16})`
      : 'translate3d(0px, 0px, 0) scaleX(1) scaleY(1)',
    opacity: isGenieCollapsed ? 0 : 1,
    borderRadius: isGenieCollapsed ? '48px' : '24px',
    transition:
      panelPhase === 'closing'
        ? 'transform 280ms cubic-bezier(0.55, 0.02, 0.85, 0.25), opacity 220ms ease-in, border-radius 260ms ease-in'
        : 'transform 380ms cubic-bezier(0.22, 1.12, 0.36, 1), opacity 220ms ease-out, border-radius 320ms ease-out',
    willChange: 'transform, opacity',
  }

  const handleVisual = getHandleStyleAndClass()

  return (
    <>
      {/* TOMBOL KHUSUS BISA DIGESER KE 4 SISI LAYAR (KIRI / KANAN / ATAS / BAWAH) */}
      <button
        ref={handleRef}
        type="button"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        style={handleVisual.style}
        className={handleVisual.className}
        title="Ketuk untuk buka Budi Mulia Space • Tahan & geser untuk pindah posisi"
        aria-label="Buka Budi Mulia Space"
      >
        <div className="relative">
          <span
            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
            className="w-7 h-7 rounded-xl flex items-center justify-center text-sm font-black"
          >
            {cfg.streak && streakStats.currentStreak > 0 ? '🔥' : '✨'}
          </span>
          {hasAttentionDot && (
            <span
              style={{ backgroundColor: '#E94560' }}
              className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 border-[#1A1A2E]"
            />
          )}
        </div>

        {cfg.streak && streakStats.currentStreak > 0 ? (
          <span className="text-[11px] font-extrabold text-[#7AE582] tabular-nums leading-none">
            {streakStats.currentStreak}
          </span>
        ) : (
          <span className="text-[9px] font-extrabold uppercase tracking-wider text-slate-200 leading-none">
            {isHorizontalEdge ? 'Budi Mulia Space' : 'BM'}
          </span>
        )}

        <svg
          className={`w-3.5 h-3.5 text-slate-300 transition-transform duration-200 ${getChevronClass()}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="2.5"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
      </button>

      {/* POP-UP MELENGKUNG RESPONSIF DENGAN ANIMASI JIN KELUAR/MASUK TOPLES */}
      {panelPhase !== 'closed' && createPortal(
        <div
          className="fixed inset-0 z-[9990] p-4 sm:p-6 flex items-center justify-center"
          style={{
            backgroundColor: isGenieCollapsed ? 'rgba(0, 0, 0, 0)' : 'rgba(15, 23, 42, 0.55)',
            transition: 'background-color 260ms ease',
          }}
          onClick={e => e.target === e.currentTarget && closePanelWithGenie()}
        >
          <div
            style={genieCardStyle}
            className="bg-white w-[calc(100vw-1.75rem)] max-w-[400px] max-h-[82dvh] border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
          >
            {/* Header Panel */}
            <div className="px-4 sm:px-5 pt-3.5 pb-3 bg-white border-b border-slate-200 space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-base font-black shrink-0"
                  >
                    ✨
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-900 leading-tight">Budi Mulia Space</h3>
                    <p className="text-[11px] text-slate-500 truncate">
                      Tantangan harian, mood pagi, ultah &amp; rekapmu
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closePanelWithGenie}
                  className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 font-bold text-sm flex items-center justify-center cursor-pointer shrink-0"
                  aria-label="Tutup Budi Mulia Space"
                >
                  ✕
                </button>
              </div>

              {/* Sub-Tab Switcher di dalam Budi Mulia Space */}
              <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setSpaceTab('space')}
                  style={spaceTab === 'space' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                    spaceTab === 'space' ? '' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ✨ Space &amp; Mood
                </button>
                <button
                  type="button"
                  onClick={() => setSpaceTab('tantangan')}
                  style={spaceTab === 'tantangan' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                  className={`py-1.5 px-2.5 rounded-lg text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                    spaceTab === 'tantangan' ? '' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>🎯 Tantangan</span>
                  {questSummary.enabled && questBadgeCount > 0 && (
                    <span
                      style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                      className="px-1.5 py-0.2 rounded-full text-[10px] font-black leading-tight"
                    >
                      {questBadgeCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Body Panel */}
            <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3.5 bg-slate-50">
              {spaceTab === 'tantangan' ? (
                <TantanganHarianSiswaSection
                  studentData={studentData}
                  embeddedInSpace={true}
                  onPointsClaimed={onPointsClaimed}
                  onSummaryChange={setQuestSummary}
                />
              ) : (
                <>
                  {/* Banner Pengingat Singkat bila ada Hadiah Klaim / Kuis Kilat Aktif */}
                  {questSummary.enabled && questBadgeCount > 0 && (
                    <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-slate-900">
                          🎯 {questSummary.claimableCount > 0
                            ? `${questSummary.claimableCount} Hadiah Poin Siap Diklaim!`
                            : 'Kuis Kilat 30 Detik Hari Ini Dibuka!'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          Selesaikan misi harian &amp; klaim poin positifmu
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSpaceTab('tantangan')}
                        style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                        className="px-3 py-1.5 rounded-xl text-[11px] font-extrabold hover:opacity-90 cursor-pointer shrink-0"
                      >
                        Buka →
                      </button>
                    </div>
                  )}

              {/* 1. eBUDIMULIA WRAPPED (DIKONTROL SAKLAR & JADWAL ADMIN) */}
              {canShowWrapped && (
                <div
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="p-4 rounded-2xl border border-slate-800 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                      className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider"
                    >
                      {cfg.wrappedVideo ? 'Wrapped + Video Timelapse' : 'eBudiMulia Wrapped'}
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
                      {cfg.wrappedVideo
                        ? 'Lihat rekap streak, nilai, lencana, dan buat video timelapse selfie presensimu!'
                        : 'Lihat rekap kehadiran, streak, nilai, lencana, dan simpan poster Wrapped kamu!'}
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
              {cfg.birthday && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-3">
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
                    className="p-3.5 rounded-xl space-y-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <p className="text-xs font-extrabold text-[#7AE582]">
                          🎉 Selamat Ulang Tahun, {namaSiswa.split(' ')[0]}!
                        </p>
                        {hideMyBirthday && (
                          <span className="px-2 py-0.5 rounded-md bg-white/15 text-[9px] font-bold text-slate-200">
                            Disembunyikan dari teman
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-200 mt-1 leading-relaxed">
                        Semoga sehat selalu, makin berprestasi, dan penuh kebahagiaan di usia baru!
                      </p>
                    </div>

                    {myBirthdayEntry.ucapan_count > 0 ? (
                      <button
                        type="button"
                        onClick={() => setWishersModalOpen(true)}
                        style={{ backgroundColor: '#F9F7F7', color: '#0F172A' }}
                        className="w-full py-2 px-3 rounded-xl text-[11px] font-extrabold hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span>🎈 Lihat yang Mengucapkan ({myBirthdayEntry.ucapan_count})</span>
                        <span>→</span>
                      </button>
                    ) : (
                      <p className="text-[11px] text-slate-300 pt-1 border-t border-white/15">
                        Belum ada ucapan masuk hari ini.
                      </p>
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
                          <button
                            type="button"
                            disabled={wishingNisn === b.nisn}
                            onClick={() => handleToggleBirthdayWish(b)}
                            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                            className="px-2.5 py-1.5 rounded-lg text-[10px] font-extrabold shrink-0 hover:opacity-90 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                            title="Ketuk untuk batalkan ucapan"
                          >
                            <span>{wishingNisn === b.nisn ? '...' : '✓ Terkirim'}</span>
                            <span className="opacity-65 text-[9px]">✕</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={wishingNisn === b.nisn}
                            onClick={() => handleToggleBirthdayWish(b)}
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

                {/* Privasi: Sembunyikan Ulang Tahun Saya dari Radar Teman */}
                {!privacyTableMissing && (
                  <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600">
                      Sembunyikan ulang tahunku dari teman
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={hideMyBirthday}
                      disabled={savingPrivacy}
                      onClick={handleToggleHideBirthday}
                      style={{ backgroundColor: hideMyBirthday ? '#1A1A2E' : '#CBD5E1' }}
                      className="relative w-9 h-5 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                      title={hideMyBirthday ? 'Ulang tahunmu disembunyikan dari teman' : 'Ulang tahunmu tampil di radar teman'}
                    >
                      <span
                        className={`block w-3.5 h-3.5 rounded-full bg-white shadow-xs transition-transform ${
                          hideMyBirthday ? 'translate-x-[18px]' : 'translate-x-[3px]'
                        }`}
                      />
                    </button>
                  </div>
                )}
              </div>
              )}

              {/* 3. CHECK-IN MOOD PAGI (RINGKAS TANPA KOMENTAR DI BAWAHNYA) */}
              {cfg.mood && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-2.5">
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
                      {todayMood ? 'Ketuk lagi mood yang dipilih untuk membatalkan.' : 'Gimana perasaanmu berangkat sekolah hari ini?'}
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
                  </>
                )}
              </div>
              )}

              {/* 4. STREAK PRESENSI & LENCANA OTOMATIS */}
              {cfg.streak && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-base">🔥</span>
                    <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider truncate">
                      Streak &amp; Lencana
                    </h4>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                      {unlockedBadges.length}/{badges.length}
                    </span>
                    <InfoIconButton
                      title="Penjelasan lengkap Streak & syarat 6 Lencana"
                      onClick={() => setBadgesInfoOpen(true)}
                    />
                  </div>
                </div>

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

                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden bg-white">
                  {badges.map(b => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setBadgesInfoOpen(true)}
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 transition-colors text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-base leading-none shrink-0">{b.icon}</span>
                        <span
                          className={`text-xs font-extrabold truncate ${
                            b.unlocked ? 'text-slate-900' : 'text-slate-600'
                          }`}
                        >
                          {b.name}
                        </span>
                      </div>

                      {b.unlocked ? (
                        <span
                          style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                          className="px-2 py-0.5 rounded-md text-[10px] font-extrabold shrink-0"
                        >
                          Aktif ✓
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-slate-400 tabular-nums shrink-0">
                          {b.progress}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
              )}

              {loading && (
                <p className="text-center text-[11px] text-slate-400">Menyinkronkan data...</p>
              )}
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL INFORMASI DETAIL STREAK & 6 LENCANA OTOMATIS */}
      <SpaceInfoModal
        open={badgesInfoOpen}
        onClose={() => setBadgesInfoOpen(false)}
        badge="Streak & Lencana"
        title="Panduan Streak & Koleksi Lencana"
        subtitle="Lencana terbuka otomatis dari jejak presensi, prestasi nilai, dan aktivitas positifmu sepanjang tahun ajaran."
        sections={[
          {
            heading: 'Cara Perhitungan Statistik Presensi',
            items: [
              {
                title: 'Streak Aktif',
                text: 'Jumlah hari presensi tepat waktu (status Hadir) berturut-turut hingga catatan presensi terakhirmu. Izin/Sakit resmi tidak memutus streak.',
              },
              {
                title: 'Rekor Streak',
                text: 'Catatan hari presensi tepat waktu berturut-turut paling panjang yang pernah kamu capai di tahun ajaran ini.',
              },
              {
                title: 'Presensi Terpagi',
                text: 'Jam presensi masuk paling awal (WIB) yang tercatat atas namamu pada tahun ajaran berjalan.',
              },
            ],
          },
          {
            heading: 'Syarat Membuka 6 Lencana',
            items: badges.map((b) => ({
              title: `${b.icon} ${b.name} (${b.unlocked ? 'Sudah Terbuka ✓' : b.progress})`,
              text: b.desc,
            })),
          },
        ]}
      />

      {/* POP-UP DAFTAR TEMAN YANG MENGUCAPKAN ULANG TAHUN */}
      {wishersModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[10001] bg-black/60 p-4 flex items-center justify-center animate-fade-in"
          onClick={e => e.target === e.currentTarget && setWishersModalOpen(false)}
        >
          <div className="bg-white w-[calc(100vw-2rem)] max-w-sm max-h-[72dvh] rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="px-5 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h4 className="text-sm font-extrabold text-slate-900 leading-tight">
                  🎈 Ucapan Ulang Tahun ({myWishers.length})
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Teman-teman yang mengucapkan selamat untukmu
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWishersModalOpen(false)}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm flex items-center justify-center cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-white">
              {myWishers.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Belum ada ucapan yang masuk.
                </div>
              ) : (
                myWishers.map((w, idx) => (
                  <div key={w.id || idx} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{w.sender_nama}</p>
                      {w.created_at && (
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          {new Date(w.created_at).toLocaleTimeString('id-ID', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          WIB
                        </p>
                      )}
                    </div>
                    {w.sender_kelas && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-extrabold shrink-0">
                        {w.sender_kelas}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="p-3.5 bg-slate-50 border-t border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setWishersModalOpen(false)}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="w-full py-2.5 rounded-xl text-xs font-bold hover:opacity-90 cursor-pointer"
              >
                Tutup
              </button>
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
        allowVideo={cfg.wrappedVideo}
        trackAnalytics={true}
      />
    </>
  )
}
