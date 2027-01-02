import { useState, useEffect, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { getTodayWIB } from '../utils/dateUtils'
import { logActivity } from '../utils/logger'
import {
  MOOD_OPTIONS,
  MOOD_BY_ID,
  computePresensiStreak,
  computeStudentBadges,
} from '../utils/zonaSeruUtils'
import EbudimuliaWrappedModal from './EbudimuliaWrappedModal'
import AdminTantanganHarianSection from './quests/AdminTantanganHarianSection'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

const DEFAULT_CONFIG = {
  enabled: true,
  wrapped: true,
  wrappedVideo: true,
  birthday: true,
  mood: true,
  streak: true,
  wrappedScheduleEnabled: false,
  wrappedStart: '',
  wrappedEnd: '',
  wrappedMessage: '',
  wrappedSigner: 'SMP Budi Mulia Jakarta',
}

export default function AdminBudiMuliaSpaceSection({
  activeTa,
  students = [],
  initialTab = 'kontrol',
  onNavigateMenu = null,
}) {
  const [activeTab, setActiveTab] = useState(initialTab) // 'kontrol' | 'tantangan' | 'progres' | 'school_wrapped' | 'preview'

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab)
  }, [initialTab])
  const [config, setConfig] = useState(DEFAULT_CONFIG)
  const [loadingConfig, setLoadingConfig] = useState(true)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)

  // Tes Push Ultah
  const [testNisn, setTestNisn] = useState('1231231231')
  const [testingPush, setTestingPush] = useState(false)
  const [testPushResult, setTestPushResult] = useState(null)

  // School Wrapped stats
  const [schoolStatsLoading, setSchoolStatsLoading] = useState(false)
  const [schoolStatsProgress, setSchoolStatsProgress] = useState(0)
  const [schoolStats, setSchoolStats] = useState(null)

  // Deduplikasi siswa per NISN dengan prioritas Tahun Ajaran aktif (agar kelas selalu sesuai TA aktif, bukan TA lama)
  const dedupedStudents = useMemo(() => {
    const taId = activeTa?.id || null
    const bestByNisn = new Map()
    ;(students || []).forEach(s => {
      const nisn = String(s?.nisn || '').trim()
      if (!nisn) return
      const score =
        (taId && s.tahun_ajaran_id === taId ? 4 : 0) +
        (s.is_aktif ? 2 : 0) +
        (s.kelas && s.kelas !== '-' ? 1 : 0)
      const prev = bestByNisn.get(nisn)
      if (!prev || score > prev.score) {
        bestByNisn.set(nisn, { score, student: s })
      }
    })
    return Array.from(bestByNisn.values())
      .map(v => v.student)
      .sort((a, b) => String(a.nama_lengkap || a.nama || '').localeCompare(String(b.nama_lengkap || b.nama || '')))
  }, [students, activeTa?.id])

  // Preview Siswa Wrapped
  const [previewSearch, setPreviewSearch] = useState('')
  const [previewKelasFilter, setPreviewKelasFilter] = useState('ALL')
  const [previewLoadingNisn, setPreviewLoadingNisn] = useState(null)
  const [previewModalState, setPreviewModalState] = useState(null) // { studentData, wrappedData }

  // Progres Pengguna Budi Mulia Space & Wrapped (super hemat egress: 1 baris per siswa + data mood/ultah/privasi)
  const [progressLoading, setProgressLoading] = useState(false)
  const [progressRows, setProgressRows] = useState([])
  const [progressMoodRows, setProgressMoodRows] = useState([])
  const [progressWishRows, setProgressWishRows] = useState([])
  const [progressPrefRows, setProgressPrefRows] = useState([])
  const [progressLoaded, setProgressLoaded] = useState(false)
  const [progressTableMissing, setProgressTableMissing] = useState(false)
  const [progressSearch, setProgressSearch] = useState('')
  const [progressKelasFilter, setProgressKelasFilter] = useState('ALL')
  const [progressStatusFilter, setProgressStatusFilter] = useState('ALL')
  const [moodDateFilter, setMoodDateFilter] = useState(() => getTodayWIB())
  const [moodTypeFilter, setMoodTypeFilter] = useState('ALL')
  const [detailStudentNisn, setDetailStudentNisn] = useState(null)

  // Daftar siswa aktif pada TA berjalan (untuk basis persentase progres)
  const activeTaStudents = useMemo(() => {
    const taId = activeTa?.id || null
    if (!taId) return dedupedStudents.filter(s => s.kelas && s.kelas !== '-')
    const exact = dedupedStudents.filter(s => s.tahun_ajaran_id === taId)
    return exact.length > 0 ? exact : dedupedStudents.filter(s => s.kelas && s.kelas !== '-')
  }, [dedupedStudents, activeTa?.id])

  const todayWib = getTodayWIB()

  const showToast = (type, text) => {
    setFeedback({ type, text })
    setTimeout(() => setFeedback(prev => (prev?.text === text ? null : prev)), 4500)
  }

  const fetchConfig = useCallback(async () => {
    setLoadingConfig(true)
    try {
      const keys = [
        'bm_space_enabled',
        'show_feature_wrapped',
        'bm_space_wrapped_video',
        'bm_space_birthday',
        'bm_space_mood',
        'bm_space_streak',
        'bm_space_wrapped_schedule_enabled',
        'bm_space_wrapped_start',
        'bm_space_wrapped_end',
        'bm_space_wrapped_message',
        'bm_space_wrapped_signer',
      ]
      const { data, error } = await supabase
        .from('pengaturan_sekolah')
        .select('setting_key, setting_value')
        .in('setting_key', keys)

      if (error) throw error
      const next = { ...DEFAULT_CONFIG }
      ;(data || []).forEach(row => {
        const k = row.setting_key
        const v = row.setting_value
        if (k === 'bm_space_enabled') next.enabled = v !== 'false'
        if (k === 'show_feature_wrapped') next.wrapped = v !== 'false'
        if (k === 'bm_space_wrapped_video') next.wrappedVideo = v !== 'false'
        if (k === 'bm_space_birthday') next.birthday = v !== 'false'
        if (k === 'bm_space_mood') next.mood = v !== 'false'
        if (k === 'bm_space_streak') next.streak = v !== 'false'
        if (k === 'bm_space_wrapped_schedule_enabled') next.wrappedScheduleEnabled = v === 'true'
        if (k === 'bm_space_wrapped_start') next.wrappedStart = v || ''
        if (k === 'bm_space_wrapped_end') next.wrappedEnd = v || ''
        if (k === 'bm_space_wrapped_message') next.wrappedMessage = v || ''
        if (k === 'bm_space_wrapped_signer') next.wrappedSigner = v || 'SMP Budi Mulia Jakarta'
      })
      setConfig(next)
    } catch (err) {
      showToast('error', err?.message || 'Gagal memuat pengaturan Budi Mulia Space.')
    } finally {
      setLoadingConfig(false)
    }
  }, [])

  useEffect(() => {
    fetchConfig()
  }, [fetchConfig])

  const handleSaveConfig = async () => {
    if (config.wrappedScheduleEnabled && config.wrappedStart && config.wrappedEnd && config.wrappedStart > config.wrappedEnd) {
      showToast('error', 'Tanggal mulai jadwal Wrapped tidak boleh lebih besar dari tanggal selesai.')
      return
    }

    setSaving(true)
    try {
      const pairs = [
        { setting_key: 'bm_space_enabled', setting_value: String(config.enabled) },
        { setting_key: 'show_feature_wrapped', setting_value: String(config.wrapped) },
        { setting_key: 'bm_space_wrapped_video', setting_value: String(config.wrappedVideo) },
        { setting_key: 'bm_space_birthday', setting_value: String(config.birthday) },
        { setting_key: 'bm_space_mood', setting_value: String(config.mood) },
        { setting_key: 'bm_space_streak', setting_value: String(config.streak) },
        { setting_key: 'bm_space_wrapped_schedule_enabled', setting_value: String(config.wrappedScheduleEnabled) },
        { setting_key: 'bm_space_wrapped_start', setting_value: config.wrappedStart || '' },
        { setting_key: 'bm_space_wrapped_end', setting_value: config.wrappedEnd || '' },
        { setting_key: 'bm_space_wrapped_message', setting_value: config.wrappedMessage.trim() },
        { setting_key: 'bm_space_wrapped_signer', setting_value: config.wrappedSigner.trim() || 'SMP Budi Mulia Jakarta' },
      ]

      for (const item of pairs) {
        await supabase.from('pengaturan_sekolah').delete().eq('setting_key', item.setting_key)
        const { error } = await supabase.from('pengaturan_sekolah').insert([item])
        if (error) throw error
      }

      logActivity({
        userRole: 'Administrator',
        action: 'Update Budi Mulia Space',
        details: `Master: ${config.enabled ? 'ON' : 'OFF'}, Wrapped: ${config.wrapped ? 'ON' : 'OFF'}, Video: ${config.wrappedVideo ? 'ON' : 'OFF'}, Ultah: ${config.birthday ? 'ON' : 'OFF'}, Mood: ${config.mood ? 'ON' : 'OFF'}, Streak: ${config.streak ? 'ON' : 'OFF'}.`,
      })
      showToast('success', 'Pengaturan Budi Mulia Space berhasil disimpan & langsung berlaku di aplikasi siswa!')
    } catch (err) {
      showToast('error', err?.message || 'Gagal menyimpan pengaturan.')
    } finally {
      setSaving(false)
    }
  }

  // Evaluasi status live Wrapped berdasarkan saklar & jadwal
  const wrappedLiveStatus = useMemo(() => {
    if (!config.enabled) return { label: 'NONAKTIF (Master Space Mati)', color: '#E94560', fg: '#F9F7F7' }
    if (!config.wrapped) return { label: 'NONAKTIF', color: '#E94560', fg: '#F9F7F7' }
    if (!config.wrappedScheduleEnabled) return { label: 'AKTIF SEKARANG', color: '#7AE582', fg: '#0F172A' }
    if (config.wrappedStart && todayWib < config.wrappedStart) {
      return { label: `TERJADWAL (Mulai ${config.wrappedStart})`, color: '#7CD4FD', fg: '#0F172A' }
    }
    if (config.wrappedEnd && todayWib > config.wrappedEnd) {
      return { label: `PERIODE BERAKHIR (${config.wrappedEnd})`, color: '#FF9248', fg: '#0F172A' }
    }
    return { label: 'AKTIF SESUAI JADWAL', color: '#7AE582', fg: '#0F172A' }
  }, [config, todayWib])

  // Tes kirim push ultah langsung dari panel Admin (pakai Admin Supabase JWT)
  const handleTestBirthdayPush = async () => {
    const cleanNisn = testNisn.trim()
    if (!cleanNisn) return
    setTestingPush(true)
    setTestPushResult(null)
    try {
      const { data: sessData } = await supabase.auth.getSession()
      const accessToken = sessData?.session?.access_token
      if (!accessToken) throw new Error('Sesi Admin tidak ditemukan. Coba login ulang.')

      const res = await fetch(`${SUPABASE_URL}/functions/v1/birthday-push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
          apikey: SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({ test_nisn: cleanNisn, force: true }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || json.success === false) {
        throw new Error(json.error || json.message || `HTTP ${res.status}`)
      }
      const first = json.results?.[0]
      setTestPushResult({
        ok: true,
        text: first
          ? `Terkirim ke ${first.nama} (${first.nisn}) — ${first.devices || 0} perangkat aktif + lonceng in-app.`
          : json.message || 'Selesai dijalankan.',
      })
    } catch (err) {
      setTestPushResult({ ok: false, text: err?.message || 'Gagal menjalankan tes push ulang tahun.' })
    } finally {
      setTestingPush(false)
    }
  }

  // Hitung Rekap "School Wrapped" 1 Sekolah (seluruh hari dalam TA aktif, tanpa batas 15.000 baris)
  const fetchSchoolWrapped = useCallback(async () => {
    setSchoolStatsLoading(true)
    setSchoolStatsProgress(0)
    try {
      const taId = activeTa?.id || null

      // Bangun lookup nama/kelas siswa dari daftar yang sudah diprioritaskan untuk TA aktif
      const studentMap = new Map()
      dedupedStudents.forEach(s => {
        const nisn = String(s?.nisn || '').trim()
        if (nisn) studentMap.set(nisn, { nama: s.nama_lengkap || s.nama || nisn, kelas: s.kelas || '-' })
      })

      // 1. Hitung total baris presensi MASUK pada TA aktif agar bisa dimuat penuh secara paralel
      let countQuery = supabase
        .from('presensi_harian')
        .select('id', { count: 'exact', head: true })
        .or('tipe.eq.masuk,tipe.is.null')
      if (taId) countQuery = countQuery.eq('tahun_ajaran_id', taId)
      const { count: totalRowsCount } = await countQuery

      // 2. Muat seluruh halaman presensi MASUK secara paralel (6 batch bersamaan, urutan deterministik tanggal+id)
      const pageSize = 1000
      const totalPages = totalRowsCount ? Math.ceil(totalRowsCount / pageSize) : 0
      const allPresensi = []

      if (totalPages > 0) {
        const concurrency = 6
        let completedPages = 0
        for (let startPage = 0; startPage < totalPages; startPage += concurrency) {
          const endPage = Math.min(totalPages, startPage + concurrency)
          const batchPromises = []
          for (let page = startPage; page < endPage; page++) {
            const from = page * pageSize
            let q = supabase
              .from('presensi_harian')
              .select('siswa_nisn, tanggal, status, waktu, kelas')
              .or('tipe.eq.masuk,tipe.is.null')
              .order('tanggal', { ascending: true })
              .order('id', { ascending: true })
              .range(from, from + pageSize - 1)
            if (taId) q = q.eq('tahun_ajaran_id', taId)
            batchPromises.push(q)
          }
          const results = await Promise.all(batchPromises)
          results.forEach(({ data }) => {
            if (Array.isArray(data) && data.length > 0) {
              for (let i = 0; i < data.length; i++) allPresensi.push(data[i])
            }
          })
          completedPages = endPage
          setSchoolStatsProgress(Math.round((completedPages / totalPages) * 90))
        }
      } else {
        // Fallback jika count header tidak tersedia: muat bertahap sampai habis
        let offset = 0
        while (true) {
          let q = supabase
            .from('presensi_harian')
            .select('siswa_nisn, tanggal, status, waktu, kelas')
            .or('tipe.eq.masuk,tipe.is.null')
            .order('tanggal', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1)
          if (taId) q = q.eq('tahun_ajaran_id', taId)
          const { data, error } = await q
          if (error || !data || data.length === 0) break
          for (let i = 0; i < data.length; i++) allPresensi.push(data[i])
          if (data.length < pageSize) break
          offset += pageSize
        }
      }

      const [moodRes, nilai100Res, bdayRes] = await Promise.all([
        supabase
          .from('siswa_mood_harian')
          .select('mood')
          .limit(5000)
          .then(r => r)
          .catch(() => ({ data: [] })),
        supabase
          .from('nilai_siswa')
          .select('id', { count: 'exact', head: true })
          .gte('nilai', 100)
          .then(r => r)
          .catch(() => ({ count: 0 })),
        supabase
          .rpc('fn_get_today_birthdays', { p_today: todayWib })
          .then(r => r)
          .catch(() => ({ data: [] })),
      ])

      // Kelompokkan presensi per siswa (deduplikasi tanggal dikerjakan oleh computePresensiStreak)
      const perStudent = new Map()
      const earliestSchool = []

      allPresensi.forEach(row => {
        const sNisn = String(row.siswa_nisn || '').trim()
        if (!sNisn) return
        if (!perStudent.has(sNisn)) perStudent.set(sNisn, [])
        perStudent.get(sNisn).push(row)
      })

      let totalMasuk = 0
      let totalTepatWaktu = 0
      const leaderboardStreak = []

      perStudent.forEach((rows, sNisn) => {
        const stats = computePresensiStreak(rows)
        totalMasuk += stats.totalHadir
        totalTepatWaktu += stats.totalTepatWaktu

        const fallbackKelas = rows[rows.length - 1]?.kelas || '-'
        const info = studentMap.get(sNisn) || { nama: sNisn, kelas: fallbackKelas }
        leaderboardStreak.push({
          nisn: sNisn,
          nama: info.nama,
          kelas: info.kelas !== '-' ? info.kelas : fallbackKelas,
          longestStreak: stats.longestStreak,
          currentStreak: stats.currentStreak,
          totalHadir: stats.totalHadir,
          earlyBirdCount: stats.earlyBirdCount,
        })
        if (stats.earliestCheckin) {
          earliestSchool.push({
            nisn: sNisn,
            nama: info.nama,
            kelas: info.kelas !== '-' ? info.kelas : fallbackKelas,
            waktu: stats.earliestCheckin.waktu,
            tanggal: stats.earliestCheckin.tanggal,
          })
        }
      })

      leaderboardStreak.sort(
        (a, b) =>
          b.longestStreak - a.longestStreak ||
          b.totalHadir - a.totalHadir ||
          b.earlyBirdCount - a.earlyBirdCount ||
          a.nama.localeCompare(b.nama)
      )
      earliestSchool.sort((a, b) => a.waktu.localeCompare(b.waktu) || a.tanggal.localeCompare(b.tanggal))

      const moodCounts = { semangat: 0, santai: 0, capek: 0, butuh_cerita: 0 }
      const moodRows = moodRes?.data || []
      moodRows.forEach(m => {
        if (moodCounts[m.mood] !== undefined) moodCounts[m.mood] += 1
      })

      setSchoolStatsProgress(100)
      setSchoolStats({
        totalMasuk,
        onTimePct: totalMasuk > 0 ? Math.round((totalTepatWaktu / totalMasuk) * 100) : 0,
        totalNilai100: nilai100Res?.count || 0,
        totalMoodCheckins: moodRows.length,
        moodCounts,
        topStreaks: leaderboardStreak.slice(0, 10),
        topEarlyBirds: earliestSchool.slice(0, 5),
        todayBirthdays: Array.isArray(bdayRes?.data) ? bdayRes.data : [],
      })
    } finally {
      setSchoolStatsLoading(false)
    }
  }, [activeTa?.id, dedupedStudents, todayWib])

  useEffect(() => {
    if (activeTab === 'school_wrapped' && !schoolStats) {
      fetchSchoolWrapped()
    }
  }, [activeTab, schoolStats, fetchSchoolWrapped])

  // Muat Progres Siswa Budi Mulia Space & Wrapped (4 query ringan paralel: progres, mood, ucapan ultah, privasi)
  const fetchUserProgress = useCallback(async () => {
    setProgressLoading(true)
    setProgressTableMissing(false)
    try {
      const taKey = String(activeTa?.id || 'default').trim() || 'default'
      const [progRes, moodRes, wishRes, prefRes] = await Promise.all([
        supabase
          .from('bm_space_user_progress')
          .select(
            'nisn, ta_key, opened_space_at, space_open_count, opened_wrapped_at, wrapped_open_count, max_slide_reached, completed_wrapped_at, poster_download_count, last_poster_download_at, video_render_count, video_download_count, last_video_download_at, last_platform, last_active_at'
          )
          .in('ta_key', taKey === 'default' ? ['default'] : [taKey, 'default'])
          .order('last_active_at', { ascending: false })
          .limit(3000),
        supabase
          .from('siswa_mood_harian')
          .select('nisn, nama_siswa, kelas, tanggal, mood, created_at, updated_at')
          .order('tanggal', { ascending: false })
          .order('updated_at', { ascending: false })
          .limit(5000)
          .then(r => r)
          .catch(() => ({ data: [] })),
        supabase
          .from('siswa_ucapan_ultah')
          .select('target_nisn, sender_nisn, sender_nama, sender_kelas, tahun, created_at')
          .order('created_at', { ascending: false })
          .limit(5000)
          .then(r => r)
          .catch(() => ({ data: [] })),
        supabase
          .from('siswa_zona_preferensi')
          .select('nisn, hide_birthday, updated_at')
          .limit(2000)
          .then(r => r)
          .catch(() => ({ data: [] })),
      ])

      if (progRes.error) {
        const msg = String(progRes.error.message || '').toLowerCase()
        if (progRes.error.code === '42P01' || msg.includes('does not exist') || msg.includes('relation')) {
          setProgressTableMissing(true)
          setProgressRows([])
        } else {
          showToast('error', progRes.error.message || 'Gagal memuat progres siswa.')
        }
      } else {
        setProgressRows(progRes.data || [])
      }

      setProgressMoodRows(moodRes?.data || [])
      setProgressWishRows(wishRes?.data || [])
      setProgressPrefRows(prefRes?.data || [])
      setProgressLoaded(true)
    } finally {
      setProgressLoading(false)
    }
  }, [activeTa?.id])

  useEffect(() => {
    if (activeTab === 'progres' && !progressLoaded && !progressLoading) {
      fetchUserProgress()
    }
  }, [activeTab, progressLoaded, progressLoading, fetchUserProgress])

  // Gabungkan daftar siswa TA aktif + seluruh data aktivitas (Wrapped, Mood, Ucapan Ultah, Privasi)
  const mergedProgressData = useMemo(() => {
    const progMap = new Map()
    ;(progressRows || []).forEach(r => {
      const key = String(r.nisn || '').trim()
      if (!key) return
      const existing = progMap.get(key)
      if (!existing || (activeTa?.id && r.ta_key === String(activeTa.id))) {
        progMap.set(key, r)
      }
    })

    const studentInfoMap = new Map()
    dedupedStudents.forEach(s => {
      const nisn = String(s?.nisn || '').trim()
      if (nisn) studentInfoMap.set(nisn, { nama: s.nama_lengkap || s.nama || nisn, kelas: s.kelas || '-' })
    })

    // Agregasi Mood per siswa
    const moodByNisn = new Map()
    ;(progressMoodRows || []).forEach(m => {
      const nisn = String(m.nisn || '').trim()
      if (!nisn) return
      if (!moodByNisn.has(nisn)) {
        moodByNisn.set(nisn, {
          count: 0,
          counts: { semangat: 0, santai: 0, capek: 0, butuh_cerita: 0 },
          history: [],
          latestAt: null,
        })
      }
      const entry = moodByNisn.get(nisn)
      entry.count += 1
      if (entry.counts[m.mood] !== undefined) entry.counts[m.mood] += 1
      const ts = m.updated_at || m.created_at || null
      entry.history.push({ tanggal: m.tanggal, mood: m.mood, ts })
      if (ts && (!entry.latestAt || ts > entry.latestAt)) entry.latestAt = ts
    })

    // Agregasi Ucapan Ultah (dikirim & diterima) per siswa
    const wishSentByNisn = new Map()
    const wishRecvByNisn = new Map()
    ;(progressWishRows || []).forEach(w => {
      const sNisn = String(w.sender_nisn || '').trim()
      const tNisn = String(w.target_nisn || '').trim()
      const tInfo = studentInfoMap.get(tNisn) || { nama: tNisn, kelas: '-' }
      const sInfo = studentInfoMap.get(sNisn) || { nama: w.sender_nama || sNisn, kelas: w.sender_kelas || '-' }
      if (sNisn) {
        if (!wishSentByNisn.has(sNisn)) wishSentByNisn.set(sNisn, [])
        wishSentByNisn.get(sNisn).push({
          targetNisn: tNisn,
          targetNama: tInfo.nama,
          targetKelas: tInfo.kelas,
          tahun: w.tahun,
          createdAt: w.created_at,
        })
      }
      if (tNisn) {
        if (!wishRecvByNisn.has(tNisn)) wishRecvByNisn.set(tNisn, [])
        wishRecvByNisn.get(tNisn).push({
          senderNisn: sNisn,
          senderNama: sInfo.nama,
          senderKelas: sInfo.kelas,
          tahun: w.tahun,
          createdAt: w.created_at,
        })
      }
    })

    // Preferensi privasi ulang tahun per siswa
    const prefByNisn = new Map()
    ;(progressPrefRows || []).forEach(pr => {
      const nisn = String(pr.nisn || '').trim()
      if (nisn) prefByNisn.set(nisn, pr)
    })

    const buildRecord = (nisn, nama, kelas) => {
      const p = progMap.get(nisn) || null
      const mInfo = moodByNisn.get(nisn) || null
      const sentList = wishSentByNisn.get(nisn) || []
      const recvList = wishRecvByNisn.get(nisn) || []
      const pref = prefByNisn.get(nisn) || null

      const moodCount = mInfo?.count || 0
      const wishesSentCount = sentList.length
      const wishesReceivedCount = recvList.length
      const hideBirthday = Boolean(pref?.hide_birthday)
      const inferredSpaceOpen = moodCount > 0 || wishesSentCount > 0 || Boolean(pref)
      const openedSpace = Boolean(p?.opened_space_at) || inferredSpaceOpen
      const spaceOpenCount = Math.max(
        Number(p?.space_open_count || 0),
        inferredSpaceOpen ? Math.max(1, moodCount + wishesSentCount) : 0
      )

      // Hitung aktivitas terakhir lintas semua fitur Budi Mulia Space
      const candidateDates = [
        p?.last_active_at || null,
        mInfo?.latestAt || null,
        sentList[0]?.createdAt || null,
        pref?.updated_at || null,
      ].filter(Boolean)
      candidateDates.sort((a, b) => String(b).localeCompare(String(a)))
      const lastActiveAt = candidateDates[0] || null

      return {
        nisn,
        nama,
        kelas,
        openedSpace,
        spaceOpenCount,
        openedWrapped: Boolean(p?.opened_wrapped_at),
        wrappedOpenCount: Number(p?.wrapped_open_count || 0),
        maxSlide: Number(p?.max_slide_reached || 0),
        completedWrapped: Boolean(p?.completed_wrapped_at) || Number(p?.max_slide_reached || 0) >= 6,
        posterDownloads: Number(p?.poster_download_count || 0),
        lastPosterDownloadAt: p?.last_poster_download_at || null,
        videoRenders: Number(p?.video_render_count || 0),
        videoDownloads: Number(p?.video_download_count || 0),
        lastVideoDownloadAt: p?.last_video_download_at || null,
        platform: p?.last_platform || null,
        moodCount,
        moodCounts: mInfo?.counts || { semangat: 0, santai: 0, capek: 0, butuh_cerita: 0 },
        moodHistory: mInfo?.history || [],
        latestMood: mInfo?.history?.[0] || null,
        wishesSentCount,
        wishesSentList: sentList,
        wishesReceivedCount,
        wishesReceivedList: recvList,
        hideBirthday,
        lastActiveAt,
      }
    }

    const combined = activeTaStudents.map(st => {
      const nisn = String(st.nisn || '').trim()
      return buildRecord(nisn, st.nama_lengkap || st.nama || nisn, st.kelas || '-')
    })

    // Sertakan siswa tambahan yang terekam di progres/mood/ucapan/privasi tetapi belum masuk activeTaStudents
    const seen = new Set(combined.map(x => x.nisn))
    const extraNisns = new Set([
      ...Array.from(progMap.keys()),
      ...Array.from(moodByNisn.keys()),
      ...Array.from(wishSentByNisn.keys()),
      ...Array.from(prefByNisn.keys()),
    ])
    extraNisns.forEach(nisn => {
      if (seen.has(nisn)) return
      const info = studentInfoMap.get(nisn) || { nama: nisn, kelas: '-' }
      combined.push(buildRecord(nisn, info.nama, info.kelas))
    })

    const total = combined.length
    const openedSpaceCount = combined.filter(r => r.openedSpace).length
    const openedWrappedCount = combined.filter(r => r.openedWrapped).length
    const completedWrappedCount = combined.filter(r => r.completedWrapped).length
    const posterCount = combined.filter(r => r.posterDownloads > 0).length
    const videoRenderCount = combined.filter(r => r.videoRenders > 0).length
    const videoDownloadCount = combined.filter(r => r.videoDownloads > 0).length
    const totalMoodCheckins = (progressMoodRows || []).length
    const uniqueMoodStudents = combined.filter(r => r.moodCount > 0).length
    const totalWishesSent = (progressWishRows || []).length
    const uniqueWishSenders = combined.filter(r => r.wishesSentCount > 0).length
    const hiddenBirthdayStudents = combined.filter(r => r.hideBirthday)

    const topWishSenders = combined
      .filter(r => r.wishesSentCount > 0)
      .sort((a, b) => b.wishesSentCount - a.wishesSentCount || a.nama.localeCompare(b.nama))
      .slice(0, 6)

    const kelasMap = new Map()
    combined.forEach(r => {
      const k = r.kelas || '-'
      if (!kelasMap.has(k)) kelasMap.set(k, { kelas: k, total: 0, openedSpace: 0, openedWrapped: 0, downloaded: 0 })
      const entry = kelasMap.get(k)
      entry.total += 1
      if (r.openedSpace) entry.openedSpace += 1
      if (r.openedWrapped) entry.openedWrapped += 1
      if (r.posterDownloads > 0 || r.videoDownloads > 0) entry.downloaded += 1
    })
    const kelasList = Array.from(kelasMap.values()).sort((a, b) => a.kelas.localeCompare(b.kelas))

    // Daftar tanggal unik yang memiliki data check-in mood (untuk pilihan cepat)
    const moodDateCounts = new Map()
    ;(progressMoodRows || []).forEach(m => {
      if (!m?.tanggal) return
      moodDateCounts.set(m.tanggal, (moodDateCounts.get(m.tanggal) || 0) + 1)
    })
    const availableMoodDates = Array.from(moodDateCounts.entries())
      .map(([tanggal, count]) => ({ tanggal, count }))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal))

    return {
      rows: combined,
      kelasList,
      topWishSenders,
      hiddenBirthdayStudents,
      availableMoodDates,
      summary: {
        total,
        openedSpaceCount,
        openedWrappedCount,
        completedWrappedCount,
        posterCount,
        videoRenderCount,
        videoDownloadCount,
        totalMoodCheckins,
        uniqueMoodStudents,
        totalWishesSent,
        uniqueWishSenders,
        hiddenBirthdayCount: hiddenBirthdayStudents.length,
      },
    }
  }, [activeTaStudents, dedupedStudents, progressRows, progressMoodRows, progressWishRows, progressPrefRows, activeTa?.id])

  // Analitik Mood Harian (berdasarkan tanggal terpilih atau semua tanggal)
  const dailyMoodStats = useMemo(() => {
    const studentInfoMap = new Map()
    dedupedStudents.forEach(s => {
      const nisn = String(s?.nisn || '').trim()
      if (nisn) studentInfoMap.set(nisn, { nama: s.nama_lengkap || s.nama || nisn, kelas: s.kelas || '-' })
    })

    const rowsForDate = (progressMoodRows || [])
      .filter(m => moodDateFilter === 'ALL' || m.tanggal === moodDateFilter)
      .map(m => {
        const nisn = String(m.nisn || '').trim()
        const info = studentInfoMap.get(nisn)
        return {
          nisn,
          nama: info?.nama || m.nama_siswa || nisn,
          kelas: info?.kelas && info.kelas !== '-' ? info.kelas : (m.kelas || '-'),
          tanggal: m.tanggal,
          mood: m.mood,
          updatedAt: m.updated_at || m.created_at || null,
        }
      })

    const counts = { semangat: 0, santai: 0, capek: 0, butuh_cerita: 0 }
    rowsForDate.forEach(r => {
      if (counts[r.mood] !== undefined) counts[r.mood] += 1
    })

    let dominantMood = null
    MOOD_OPTIONS.forEach(opt => {
      const c = counts[opt.id] || 0
      if (c > 0 && (!dominantMood || c > dominantMood.count)) {
        dominantMood = { ...opt, count: c, pct: rowsForDate.length > 0 ? Math.round((c / rowsForDate.length) * 100) : 0 }
      }
    })

    const filteredStudents = rowsForDate.filter(r => moodTypeFilter === 'ALL' || r.mood === moodTypeFilter)

    return {
      total: rowsForDate.length,
      counts,
      dominantMood,
      students: filteredStudents,
    }
  }, [progressMoodRows, dedupedStudents, moodDateFilter, moodTypeFilter])

  const filteredProgressRows = useMemo(() => {
    const q = progressSearch.trim().toLowerCase()
    return mergedProgressData.rows
      .filter(r => {
        if (progressKelasFilter !== 'ALL' && r.kelas !== progressKelasFilter) return false
        if (progressStatusFilter === 'OPENED_SPACE' && !r.openedSpace) return false
        if (progressStatusFilter === 'OPENED_WRAPPED' && !r.openedWrapped) return false
        if (progressStatusFilter === 'COMPLETED' && !r.completedWrapped) return false
        if (progressStatusFilter === 'DOWNLOADED' && r.posterDownloads === 0 && r.videoDownloads === 0) return false
        if (progressStatusFilter === 'HAS_MOOD' && r.moodCount === 0) return false
        if (progressStatusFilter === 'HAS_WISH' && r.wishesSentCount === 0) return false
        if (progressStatusFilter === 'HIDE_BDAY' && !r.hideBirthday) return false
        if (progressStatusFilter === 'NOT_OPENED' && r.openedSpace) return false
        if (q) {
          const hit =
            r.nama.toLowerCase().includes(q) ||
            r.kelas.toLowerCase().includes(q) ||
            r.nisn.toLowerCase().includes(q)
          if (!hit) return false
        }
        return true
      })
      .sort((a, b) => {
        if (a.lastActiveAt && b.lastActiveAt) return b.lastActiveAt.localeCompare(a.lastActiveAt)
        if (a.lastActiveAt) return -1
        if (b.lastActiveAt) return 1
        return a.kelas.localeCompare(b.kelas) || a.nama.localeCompare(b.nama)
      })
  }, [mergedProgressData.rows, progressKelasFilter, progressStatusFilter, progressSearch])

  const formatProgressTime = (isoStr) => {
    if (!isoStr) return '—'
    try {
      return new Date(isoStr).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    } catch {
      return isoStr
    }
  }

  // Buka Preview Wrapped Siswa Tertentu
  const handleOpenStudentPreview = async (student) => {
    if (!student?.nisn) return
    const sNisn = String(student.nisn)
    const taId = activeTa?.id || null
    setPreviewLoadingNisn(sNisn)

    try {
      const [presensiRes, poinRes, nilaiRes, motivasiRes, moodRes] = await Promise.all([
        (taId
          ? supabase
              .from('presensi_harian')
              .select('tanggal, status, waktu, tipe, selfie_url')
              .eq('siswa_nisn', sNisn)
              .eq('tahun_ajaran_id', taId)
              .or('tipe.eq.masuk,tipe.is.null')
              .order('tanggal', { ascending: true })
          : supabase
              .from('presensi_harian')
              .select('tanggal, status, waktu, tipe, selfie_url')
              .eq('siswa_nisn', sNisn)
              .or('tipe.eq.masuk,tipe.is.null')
              .order('tanggal', { ascending: true })
        ).then(r => r).catch(() => ({ data: [] })),

        (taId
          ? supabase
              .from('point_records')
              .select('poin_diberikan')
              .eq('nisn', sNisn)
              .eq('tahun_ajaran_id', taId)
          : supabase
              .from('point_records')
              .select('poin_diberikan')
              .eq('nisn', sNisn)
        ).then(r => r).catch(() => ({ data: [] })),

        supabase
          .from('nilai_siswa')
          .select('nilai, nilai_komponen(is_nilai_visible, mata_pelajaran(nama))')
          .eq('siswa_nisn', sNisn)
          .limit(300)
          .then(r => r)
          .catch(() => ({ data: [] })),

        supabase
          .from('motivasi_harian')
          .select('id, status, likes_count')
          .eq('nisn', sNisn)
          .eq('status', 'approved')
          .then(r => r)
          .catch(() => ({ data: [] })),

        supabase
          .from('siswa_mood_harian')
          .select('tanggal, mood')
          .eq('nisn', sNisn)
          .order('tanggal', { ascending: false })
          .limit(60)
          .then(r => r)
          .catch(() => ({ data: [] })),
      ])

      const streakStats = computePresensiStreak(presensiRes?.data || [])
      const totalPositifPoin = (poinRes?.data || []).reduce(
        (acc, row) => acc + (Number(row.poin_diberikan) > 0 ? Number(row.poin_diberikan) : 0),
        0
      )
      const visibleNilai = (nilaiRes?.data || []).filter(
        n => n.nilai !== null && n.nilai !== undefined && n.nilai_komponen?.is_nilai_visible !== false
      )
      const nilai100Count = visibleNilai.filter(n => Number(n.nilai) >= 100).length
      const mapelTotals = {}
      visibleNilai.forEach(n => {
        const mNama = n.nilai_komponen?.mata_pelajaran?.nama
        if (!mNama) return
        if (!mapelTotals[mNama]) mapelTotals[mNama] = { sum: 0, count: 0 }
        mapelTotals[mNama].sum += Number(n.nilai) || 0
        mapelTotals[mNama].count += 1
      })
      let topMapel = null
      Object.entries(mapelTotals).forEach(([mNama, st]) => {
        const avg = Math.round((st.sum / st.count) * 10) / 10
        if (!topMapel || avg > topMapel.avg) topMapel = { nama: mNama, avg, count: st.count }
      })

      const motList = motivasiRes?.data || []
      const approvedMotivasiCount = motList.length
      const totalMotivasiLikes = motList.reduce((acc, m) => acc + (Number(m.likes_count) || 0), 0)

      const mList = moodRes?.data || []
      const freq = {}
      mList.forEach(m => { freq[m.mood] = (freq[m.mood] || 0) + 1 })
      let topMoodId = null
      let bestC = 0
      Object.entries(freq).forEach(([id, c]) => {
        if (c > bestC) { topMoodId = id; bestC = c }
      })

      const badges = computeStudentBadges({
        streakStats,
        totalPositifPoin,
        nilai100Count,
        approvedMotivasiCount,
      })

      setPreviewModalState({
        studentData: {
          nisn: sNisn,
          nama_lengkap: student.nama_lengkap || student.nama || sNisn,
          kelas: student.kelas || '-',
          tahun_ajaran: activeTa?.nama || '',
        },
        wrappedData: {
          streakStats,
          totalPositifPoin,
          nilai100Count,
          topMapel,
          unlockedBadges: badges.filter(b => b.unlocked),
          topMoodId,
          moodCount: mList.length,
          approvedMotivasiCount,
          totalMotivasiLikes,
          schoolMessage: config.wrappedMessage,
          schoolSigner: config.wrappedSigner,
        },
      })
    } finally {
      setPreviewLoadingNisn(null)
    }
  }

  const previewKelasOptions = useMemo(() => {
    const set = new Set()
    activeTaStudents.forEach(s => {
      if (s?.kelas && s.kelas !== '-') set.add(String(s.kelas).trim())
    })
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }))
  }, [activeTaStudents])

  const filteredStudents = useMemo(() => {
    const q = previewSearch.trim().toLowerCase()
    let base = activeTaStudents
    if (previewKelasFilter !== 'ALL') {
      base = base.filter(s => String(s.kelas || '').trim() === previewKelasFilter)
    }
    if (!q) {
      return previewKelasFilter !== 'ALL' ? base : base.slice(0, 50)
    }
    return base
      .filter(
        s =>
          String(s.nama_lengkap || s.nama || '').toLowerCase().includes(q) ||
          String(s.kelas || '').toLowerCase().includes(q) ||
          String(s.nisn || '').toLowerCase().includes(q)
      )
      .slice(0, 60)
  }, [activeTaStudents, previewSearch, previewKelasFilter])

  const renderToggle = (checked, onChange, disabled = false) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      style={{ backgroundColor: checked ? '#7AE582' : '#CBD5E1' }}
      className="relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-40"
    >
      <span
        className={`block w-4 h-4 rounded-full bg-[#1A1A2E] transition-transform ${
          checked ? 'translate-x-[22px]' : 'translate-x-[4px]'
        }`}
      />
    </button>
  )

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
              Budi Mulia Space &amp; Wrapped
            </h1>
            <span
              style={{ backgroundColor: wrappedLiveStatus.color, color: wrappedLiveStatus.fg }}
              className="px-2.5 py-0.5 rounded-lg text-[10px] font-extrabold uppercase tracking-wider"
            >
              Wrapped: {wrappedLiveStatus.label}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Kontrol penuh ON/OFF setiap modul Budi Mulia Space, jadwal &amp; pesan Wrapped, rekap 1 sekolah, serta pratinjau siswa
          </p>
        </div>

        {/* Sub-Nav Tabs */}
        <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl self-start sm:self-auto">
          {[
            { id: 'kontrol', label: 'Kontrol & Jadwal' },
            { id: 'tantangan', label: '🎯 Tantangan Harian' },
            { id: 'progres', label: 'Progres Siswa' },
            { id: 'school_wrapped', label: 'School Wrapped' },
            { id: 'preview', label: 'Pratinjau Siswa' },
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              style={activeTab === t.id ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === t.id ? '' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`bg-white border border-slate-200 border-l-4 rounded-xl px-4 py-3 text-xs font-bold ${
            feedback.type === 'error' ? 'border-l-[#E94560] text-red-700' : 'border-l-[#7AE582] text-slate-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* ═══════════════ TAB TANTANGAN HARIAN (TERINTEGRASI BUDI MULIA SPACE) ═══════════════ */}
      {activeTab === 'tantangan' && (
        <AdminTantanganHarianSection
          activeTa={activeTa}
          students={students}
          onNavigateMenu={onNavigateMenu}
        />
      )}

      {/* ═══════════════ TAB 1: KONTROL & JADWAL ═══════════════ */}
      {activeTab === 'kontrol' && (
        loadingConfig ? (
          <div className="py-16 flex justify-center">
            <div className="w-7 h-7 border-3 border-slate-200 border-t-slate-900 rounded-full animate-spin" />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Kolom Kiri (7 col): Master Switch + Kontrol Detail Modul */}
            <div className="lg:col-span-7 space-y-4">
              {/* Master Switch */}
              <div
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="p-5 rounded-2xl border border-slate-800 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#7AE582] block">
                    Saklar Utama
                  </span>
                  <h3 className="text-base font-extrabold text-white mt-0.5">
                    Aktifkan Budi Mulia Space di Aplikasi Siswa
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                    Jika dimatikan, tombol tarik mengambang &amp; seluruh modul Budi Mulia Space langsung disembunyikan dari seluruh siswa.
                  </p>
                </div>
                {renderToggle(config.enabled, () => setConfig(prev => ({ ...prev, enabled: !prev.enabled })))}
              </div>

              {/* Saklar Detail Per Modul */}
              <div className={`bg-white border border-slate-200 rounded-2xl overflow-hidden ${!config.enabled ? 'opacity-55' : ''}`}>
                <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
                  <h3 className="text-sm font-extrabold text-slate-900">Kontrol Detail Per Modul</h3>
                  <p className="text-[11px] text-slate-500">Nyalakan atau matikan masing-masing fitur secara independen</p>
                </div>

                <div className="divide-y divide-slate-100">
                  {[
                    {
                      key: 'wrapped',
                      icon: '✨',
                      title: 'eBudiMulia Wrapped',
                      desc: 'Rekap interaktif 5 slide (kehadiran, rekor streak, prestasi, mood, & poster Story PNG).',
                    },
                    {
                      key: 'wrappedVideo',
                      icon: '🎬',
                      title: 'Video Timelapse Selfie Presensi',
                      desc: 'Izinkan siswa membuat & mendownload video timelapse dari foto selfie presensi di dalam Wrapped.',
                      disabled: !config.wrapped,
                    },
                    {
                      key: 'birthday',
                      icon: '🎂',
                      title: 'Radar Ulang Tahun + Ucapan 1-Tap',
                      desc: 'Menampilkan teman yang ulang tahun hari ini beserta tombol kirim/batal ucapan (tetap menghormati privasi siswa).',
                    },
                    {
                      key: 'mood',
                      icon: '😊',
                      title: 'Check-in Mood Pagi',
                      desc: 'Siswa memilih mood pagi hari (terhubung otomatis ke Radar Mood di Konsultasi BK).',
                    },
                    {
                      key: 'streak',
                      icon: '🔥',
                      title: 'Streak Presensi & 6 Lencana Otomatis',
                      desc: 'Menghitung streak tepat waktu beruntun, jam datang terpagi, dan koleksi lencana otomatis.',
                    },
                  ].map(mod => (
                    <div key={mod.key} className="px-5 py-4 flex items-center justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-base shrink-0">
                          {mod.icon}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-bold text-slate-900">{mod.title}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{mod.desc}</p>
                        </div>
                      </div>
                      {renderToggle(
                        Boolean(config[mod.key]),
                        () => setConfig(prev => ({ ...prev, [mod.key]: !prev[mod.key] })),
                        !config.enabled || Boolean(mod.disabled)
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Kolom Kanan (5 col): Jadwal Wrapped + Pesan Penutup + Tes Push Ultah */}
            <div className="lg:col-span-5 space-y-4">
              {/* Jadwal Otomatis Wrapped */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900">Jadwal Otomatis Wrapped</h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Batasi Wrapped hanya tampil di tanggal tertentu (mis. pekan bagi rapor)
                    </p>
                  </div>
                  {renderToggle(
                    config.wrappedScheduleEnabled,
                    () => setConfig(prev => ({ ...prev, wrappedScheduleEnabled: !prev.wrappedScheduleEnabled })),
                    !config.enabled || !config.wrapped
                  )}
                </div>

                {config.wrappedScheduleEnabled && (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">Tanggal Buka</label>
                      <input
                        type="date"
                        value={config.wrappedStart}
                        onChange={e => setConfig(prev => ({ ...prev, wrappedStart: e.target.value }))}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 focus:border-slate-900 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">Tanggal Tutup</label>
                      <input
                        type="date"
                        value={config.wrappedEnd}
                        onChange={e => setConfig(prev => ({ ...prev, wrappedEnd: e.target.value }))}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 focus:border-slate-900 rounded-xl text-xs font-semibold text-slate-800 outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Pesan Khusus Sekolah untuk Wrapped */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Pesan Sekolah di Wrapped</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Opsional — tampil sebagai pesan penutup di slide &amp; poster Wrapped seluruh siswa
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Kalimat Sambutan / Apresiasi</label>
                  <textarea
                    rows={2}
                    maxLength={140}
                    value={config.wrappedMessage}
                    onChange={e => setConfig(prev => ({ ...prev, wrappedMessage: e.target.value }))}
                    placeholder="Contoh: Bangga dengan perjuanganmu semester ini! Terus melangkah lebih hebat!"
                    className="w-full px-3 py-2 bg-slate-50 focus:bg-white border border-slate-200 focus:border-slate-900 rounded-xl text-xs text-slate-800 outline-none resize-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">Nama Pengirim / Penandatangan</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={config.wrappedSigner}
                    onChange={e => setConfig(prev => ({ ...prev, wrappedSigner: e.target.value }))}
                    placeholder="SMP Budi Mulia Jakarta"
                    className="w-full px-3 py-2 bg-slate-50 focus:bg-white border border-slate-200 focus:border-slate-900 rounded-xl text-xs text-slate-800 outline-none"
                  />
                </div>
              </div>

              {/* Tombol Simpan Utama */}
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveConfig}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="w-full py-3 px-4 rounded-xl text-xs sm:text-sm font-extrabold hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Menyimpan Pengaturan...' : 'Simpan Semua Pengaturan Budi Mulia Space'}
              </button>

              {/* Tes Push Ucapan Ultah 06.00 WIB */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">🎂 Tes Push Ucapan Ulang Tahun</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Uji kirim notifikasi layar usap ulang tahun (otomatis jalan tiap 06.00 WIB via cron) ke 1 NISN percobaan
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={testNisn}
                    onChange={e => setTestNisn(e.target.value)}
                    placeholder="NISN siswa percobaan..."
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 focus:border-slate-900 rounded-xl text-xs font-mono text-slate-800 outline-none"
                  />
                  <button
                    type="button"
                    disabled={testingPush || !testNisn.trim()}
                    onClick={handleTestBirthdayPush}
                    style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                    className="px-3.5 py-2 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {testingPush ? 'Mengirim...' : 'Tes Kirim'}
                  </button>
                </div>
                {testPushResult && (
                  <p className={`text-[11px] font-semibold ${testPushResult.ok ? 'text-emerald-700' : 'text-red-600'}`}>
                    {testPushResult.text}
                  </p>
                )}
              </div>
            </div>
          </div>
        )
      )}

      {/* ═══════════════ TAB 2: SCHOOL WRAPPED (REKAP 1 SEKOLAH) ═══════════════ */}
      {activeTab === 'school_wrapped' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs font-semibold text-slate-500">
              Rekap agregat satu sekolah untuk {activeTa?.nama || 'Tahun Ajaran Aktif'}
            </p>
            <button
              type="button"
              disabled={schoolStatsLoading}
              onClick={fetchSchoolWrapped}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              {schoolStatsLoading ? `Menghitung (${schoolStatsProgress}%)...` : 'Refresh Statistik'}
            </button>
          </div>

          {schoolStatsLoading || !schoolStats ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3">
              <div className="w-7 h-7 border-3 border-slate-200 border-t-slate-900 rounded-full animate-spin" />
              <p className="text-xs font-bold text-slate-500">
                Menghitung seluruh data presensi tahun ajaran ({schoolStatsProgress}%)...
              </p>
            </div>
          ) : (
            <>
              {/* 4 KPI Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="p-4 rounded-2xl">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Presensi Tercatat</p>
                  <p className="text-2xl sm:text-3xl font-black text-[#7AE582] tabular-nums mt-1">
                    {schoolStats.totalMasuk.toLocaleString('id-ID')}
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5">{schoolStats.onTimePct}% tepat waktu</p>
                </div>
                <div className="p-4 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Nilai 100</p>
                  <p className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums mt-1">
                    {schoolStats.totalNilai100.toLocaleString('id-ID')}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Nilai sempurna asesmen</p>
                </div>
                <div className="p-4 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Check-in Mood</p>
                  <p className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums mt-1">
                    {schoolStats.totalMoodCheckins.toLocaleString('id-ID')}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Total laporan mood siswa</p>
                </div>
                <div className="p-4 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Ultah Hari Ini</p>
                  <p className="text-2xl sm:text-3xl font-black text-[#E94560] tabular-nums mt-1">
                    {schoolStats.todayBirthdays.length}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{todayWib}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Top 10 Streak */}
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
                    <h3 className="text-sm font-extrabold text-slate-900">🔥 Top 10 Streak Presensi Terpanjang</h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {schoolStats.topStreaks.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-400">Belum ada data presensi.</p>
                    ) : (
                      schoolStats.topStreaks.map((st, idx) => (
                        <div key={st.nisn} className="px-5 py-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              style={idx < 3 ? { backgroundColor: '#1A1A2E', color: '#7AE582' } : undefined}
                              className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                                idx < 3 ? '' : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">{st.nama}</p>
                              <p className="text-[11px] text-slate-500">
                                Kelas {st.kelas} • {st.totalHadir} hari hadir
                              </p>
                            </div>
                          </div>
                          <span
                            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                            className="px-2.5 py-1 rounded-lg text-xs font-extrabold tabular-nums shrink-0"
                          >
                            🔥 {st.longestStreak} Hari
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Kolom Kanan: Pejuang Pagi + Distribusi Mood */}
                <div className="lg:col-span-5 space-y-4">
                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200">
                      <h3 className="text-sm font-extrabold text-slate-900">🌅 Top 5 Datang Terpagi</h3>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {schoolStats.topEarlyBirds.length === 0 ? (
                        <p className="p-5 text-center text-xs text-slate-400">Belum ada data jam hadir.</p>
                      ) : (
                        schoolStats.topEarlyBirds.map((st, idx) => (
                          <div key={`${st.nisn}-${idx}`} className="px-5 py-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">{st.nama}</p>
                              <p className="text-[10px] text-slate-500">Kelas {st.kelas} • {st.tanggal}</p>
                            </div>
                            <span
                              style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }}
                              className="px-2.5 py-1 rounded-lg text-xs font-extrabold tabular-nums shrink-0"
                            >
                              {st.waktu} WIB
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Distribusi Mood 1 Sekolah */}
                  <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                    <h3 className="text-sm font-extrabold text-slate-900">😊 Distribusi Mood Siswa</h3>
                    <div className="space-y-2.5">
                      {MOOD_OPTIONS.map(m => {
                        const c = schoolStats.moodCounts[m.id] || 0
                        const pct = schoolStats.totalMoodCheckins > 0
                          ? Math.round((c / schoolStats.totalMoodCheckins) * 100)
                          : 0
                        return (
                          <div key={m.id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-800">{m.emoji} {m.label}</span>
                              <span className="font-bold text-slate-600 tabular-nums">{c} ({pct}%)</span>
                            </div>
                            <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                style={{ width: `${pct}%`, backgroundColor: m.bg }}
                                className="h-full rounded-full transition-all"
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ═══════════════ TAB 2B: PROGRES SISWA (ANALITIK LENGKAP & HEMAT EGRESS) ═══════════════ */}
      {activeTab === 'progres' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs font-semibold text-slate-500">
              Pantau aktivitas lengkap siswa di Budi Mulia Space: Wrapped, Poster/Video, Check-in Mood harian, Ucapan Ulang Tahun, hingga privasi ({activeTa?.nama || 'TA Aktif'})
            </p>
            <button
              type="button"
              disabled={progressLoading}
              onClick={fetchUserProgress}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              {progressLoading ? 'Memuat...' : 'Refresh Progres'}
            </button>
          </div>

          {progressTableMissing && (
            <div className="bg-white border border-slate-200 border-l-4 border-l-[#FF9248] rounded-2xl p-4 space-y-1">
              <p className="text-xs font-extrabold text-slate-900">Tabel Pelacakan Wrapped Belum Diaktifkan</p>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Data Mood &amp; Ucapan Ultah tetap tampil di bawah. Jalankan <code className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[10px]">supabase/migrations/20261230_bm_space_analytics.sql</code> di Supabase SQL Editor untuk mulai mencatat progres Wrapped, Poster PNG, &amp; Video Reel.
              </p>
            </div>
          )}

          {progressLoading && !progressLoaded ? (
            <div className="py-16 flex justify-center">
              <div className="w-7 h-7 border-3 border-slate-200 border-t-slate-900 rounded-full animate-spin" />
            </div>
          ) : (
            <>
              {/* 8 KPI Ringkas */}
              {(() => {
                const s = mergedProgressData.summary
                const pct = (n) => (s.total > 0 ? Math.round((n / s.total) * 100) : 0)
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                    <div style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="p-3.5 rounded-2xl">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Siswa Aktif</p>
                      <p className="text-2xl font-black text-white tabular-nums mt-1">{s.total}</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">Target TA</p>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Buka Space</p>
                      <p className="text-2xl font-black text-slate-900 tabular-nums mt-1">{s.openedSpaceCount}</p>
                      <p className="text-[10px] font-bold text-slate-500 mt-0.5">{pct(s.openedSpaceCount)}% siswa</p>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Buka Wrapped</p>
                      <p className="text-2xl font-black text-slate-900 tabular-nums mt-1">{s.openedWrappedCount}</p>
                      <p className="text-[10px] font-bold text-emerald-700 mt-0.5">{pct(s.openedWrappedCount)}% siswa</p>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Tonton 6/6</p>
                      <p className="text-2xl font-black text-slate-900 tabular-nums mt-1">{s.completedWrappedCount}</p>
                      <p className="text-[10px] font-bold text-slate-500 mt-0.5">{pct(s.completedWrappedCount)}% selesai</p>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Simpan Poster</p>
                      <p className="text-2xl font-black text-slate-900 tabular-nums mt-1">{s.posterCount}</p>
                      <p className="text-[10px] font-bold text-sky-700 mt-0.5">{pct(s.posterCount)}% PNG</p>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Unduh Video</p>
                      <p className="text-2xl font-black text-slate-900 tabular-nums mt-1">{s.videoDownloadCount}</p>
                      <p className="text-[10px] font-bold text-amber-700 mt-0.5">{s.videoRenderCount} render</p>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Check-in Mood</p>
                      <p className="text-2xl font-black text-slate-900 tabular-nums mt-1">{s.totalMoodCheckins}</p>
                      <p className="text-[10px] font-bold text-slate-500 mt-0.5">{s.uniqueMoodStudents} siswa</p>
                    </div>
                    <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Ucapan Ultah</p>
                      <p className="text-2xl font-black text-slate-900 tabular-nums mt-1">{s.totalWishesSent}</p>
                      <p className="text-[10px] font-bold text-slate-500 mt-0.5">{s.uniqueWishSenders} pengirim</p>
                    </div>
                  </div>
                )
              })()}

              {/* ── PANEL DETAIL MOOD HARIAN + UCAPAN ULTAH & PRIVASI ── */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Kiri (8 col): Analitik Mood Harian + Siapa Saja yang Memilih */}
                <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col">
                  <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900">😊 Analitik Mood Pagi Harian</h3>
                      <p className="text-[11px] text-slate-500">
                        Pilih tanggal untuk melihat mood paling banyak dipilih hari itu beserta daftar lengkap siswanya
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => { setMoodDateFilter(todayWib); setMoodTypeFilter('ALL') }}
                        style={moodDateFilter === todayWib ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                          moodDateFilter === todayWib ? '' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        Hari Ini
                      </button>
                      <button
                        type="button"
                        onClick={() => { setMoodDateFilter('ALL'); setMoodTypeFilter('ALL') }}
                        style={moodDateFilter === 'ALL' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                          moodDateFilter === 'ALL' ? '' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        Semua Hari
                      </button>
                      <input
                        type="date"
                        value={moodDateFilter === 'ALL' ? '' : moodDateFilter}
                        onChange={e => {
                          setMoodDateFilter(e.target.value || 'ALL')
                          setMoodTypeFilter('ALL')
                        }}
                        className="px-2.5 py-1 bg-white border border-slate-200 focus:border-slate-900 rounded-lg text-[11px] font-bold text-slate-800 outline-none"
                      />
                    </div>
                  </div>

                  <div className="p-4 space-y-3.5">
                    {/* Quick pills tanggal terakhir yang ada data mood */}
                    {mergedProgressData.availableMoodDates.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Tanggal aktif:</span>
                        {mergedProgressData.availableMoodDates.slice(0, 6).map(d => (
                          <button
                            key={d.tanggal}
                            type="button"
                            onClick={() => { setMoodDateFilter(d.tanggal); setMoodTypeFilter('ALL') }}
                            style={moodDateFilter === d.tanggal ? { backgroundColor: '#1A1A2E', color: '#7AE582' } : undefined}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer ${
                              moodDateFilter === d.tanggal ? '' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            }`}
                          >
                            {d.tanggal} ({d.count})
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Banner Mood Terbanyak Hari Itu */}
                    {dailyMoodStats.dominantMood ? (
                      <div
                        style={{ backgroundColor: dailyMoodStats.dominantMood.bg, color: dailyMoodStats.dominantMood.fg }}
                        className="px-4 py-3 rounded-xl flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="text-2xl leading-none">{dailyMoodStats.dominantMood.emoji}</span>
                          <div>
                            <p className="text-[10px] font-black uppercase tracking-wider opacity-80">
                              Mood Paling Banyak Dipilih {moodDateFilter === 'ALL' ? '(Keseluruhan)' : `(${moodDateFilter})`}
                            </p>
                            <p className="text-sm sm:text-base font-black leading-tight">
                              {dailyMoodStats.dominantMood.label} — {dailyMoodStats.dominantMood.count} pilihan ({dailyMoodStats.dominantMood.pct}%)
                            </p>
                          </div>
                        </div>
                        <span
                          style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-black tabular-nums shrink-0"
                        >
                          Total {dailyMoodStats.total} check-in
                        </span>
                      </div>
                    ) : (
                      <div className="px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-500">
                        Belum ada siswa yang check-in mood pada tanggal {moodDateFilter === 'ALL' ? 'mana pun' : moodDateFilter}.
                      </div>
                    )}

                    {/* 4 Kartu Mood (klik untuk filter daftar siswa) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {MOOD_OPTIONS.map(m => {
                        const c = dailyMoodStats.counts[m.id] || 0
                        const p = dailyMoodStats.total > 0 ? Math.round((c / dailyMoodStats.total) * 100) : 0
                        const isSel = moodTypeFilter === m.id
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setMoodTypeFilter(isSel ? 'ALL' : m.id)}
                            style={isSel ? { backgroundColor: m.bg, color: m.fg, borderColor: '#1A1A2E' } : undefined}
                            className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                              isSel ? 'border-2' : 'bg-white border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-lg leading-none">{m.emoji}</span>
                              <span className="text-[11px] font-black tabular-nums">{p}%</span>
                            </div>
                            <p className="text-xs font-extrabold mt-1.5 leading-tight">{m.label}</p>
                            <p className={`text-[11px] font-bold mt-0.5 tabular-nums ${isSel ? 'opacity-85' : 'text-slate-500'}`}>
                              {c} siswa
                            </p>
                          </button>
                        )
                      })}
                    </div>

                    {/* Daftar Siapa Saja yang Memilih Mood Tersebut */}
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-slate-700">
                          Daftar Siswa ({dailyMoodStats.students.length})
                          {moodTypeFilter !== 'ALL' && MOOD_BY_ID[moodTypeFilter]
                            ? ` — ${MOOD_BY_ID[moodTypeFilter].emoji} ${MOOD_BY_ID[moodTypeFilter].label}`
                            : ''}
                        </span>
                        {moodTypeFilter !== 'ALL' && (
                          <button
                            type="button"
                            onClick={() => setMoodTypeFilter('ALL')}
                            className="text-[10px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
                          >
                            Tampilkan Semua Mood
                          </button>
                        )}
                      </div>
                      <div className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                        {dailyMoodStats.students.length === 0 ? (
                          <p className="py-6 text-center text-xs text-slate-400">Tidak ada data siswa pada filter mood ini.</p>
                        ) : (
                          dailyMoodStats.students.slice(0, 100).map((item, idx) => {
                            const mObj = MOOD_BY_ID[item.mood]
                            return (
                              <button
                                key={`${item.nisn}-${item.tanggal}-${idx}`}
                                type="button"
                                onClick={() => setDetailStudentNisn(item.nisn)}
                                className="w-full px-3.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 text-left cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-slate-900 truncate">{item.nama}</p>
                                  <p className="text-[10px] text-slate-500">
                                    Kelas {item.kelas} • {item.tanggal}
                                  </p>
                                </div>
                                {mObj && (
                                  <span
                                    style={{ backgroundColor: mObj.bg, color: mObj.fg }}
                                    className="px-2 py-0.5 rounded-md text-[10px] font-black shrink-0"
                                  >
                                    {mObj.emoji} {mObj.label}
                                  </span>
                                )}
                              </button>
                            )
                          })
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Kanan (4 col): Top Pengucap Ultah + Privasi Hide Ultah */}
                <div className="lg:col-span-4 space-y-4">
                  {/* Top Pengucap Ultah */}
                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                        🎉 Top Pengirim Ucapan Ultah
                      </h3>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {mergedProgressData.topWishSenders.length === 0 ? (
                        <p className="p-5 text-center text-xs text-slate-400">Belum ada ucapan ulang tahun dikirim.</p>
                      ) : (
                        mergedProgressData.topWishSenders.map((st, idx) => (
                          <button
                            key={st.nisn}
                            type="button"
                            onClick={() => setDetailStudentNisn(st.nisn)}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                style={idx < 3 ? { backgroundColor: '#1A1A2E', color: '#7AE582' } : undefined}
                                className={`w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-black shrink-0 ${
                                  idx < 3 ? '' : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {idx + 1}
                              </span>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 truncate">{st.nama}</p>
                                <p className="text-[10px] text-slate-500">Kelas {st.kelas}</p>
                              </div>
                            </div>
                            <span
                              style={{ backgroundColor: '#FFD84D', color: '#0F172A' }}
                              className="px-2 py-0.5 rounded-md text-[10px] font-black tabular-nums shrink-0"
                            >
                              {st.wishesSentCount}× ucap
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Siswa yang Menyembunyikan Ulang Tahun */}
                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                        🔒 Privasi Ultah Disembunyikan
                      </h3>
                      <span
                        style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                        className="px-2 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                      >
                        {mergedProgressData.hiddenBirthdayStudents.length}
                      </span>
                    </div>
                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                      {mergedProgressData.hiddenBirthdayStudents.length === 0 ? (
                        <p className="p-5 text-center text-xs text-slate-400">Belum ada siswa yang menyembunyikan ultah.</p>
                      ) : (
                        mergedProgressData.hiddenBirthdayStudents.map(st => (
                          <button
                            key={st.nisn}
                            type="button"
                            onClick={() => setDetailStudentNisn(st.nisn)}
                            className="w-full px-4 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 text-left cursor-pointer"
                          >
                            <span className="text-xs font-bold text-slate-900 truncate">{st.nama}</span>
                            <span className="text-[10px] font-bold text-slate-500 shrink-0">Kelas {st.kelas}</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Strip Adopsi Per Kelas (klik untuk filter langsung) */}
              {mergedProgressData.kelasList.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-4">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                      Adopsi Wrapped Per Kelas (Klik untuk Filter)
                    </h3>
                    {progressKelasFilter !== 'ALL' && (
                      <button
                        type="button"
                        onClick={() => setProgressKelasFilter('ALL')}
                        className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
                      >
                        Tampilkan Semua Kelas
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {mergedProgressData.kelasList.map(k => {
                      const active = progressKelasFilter === k.kelas
                      const p = k.total > 0 ? Math.round((k.openedWrapped / k.total) * 100) : 0
                      return (
                        <button
                          key={k.kelas}
                          type="button"
                          onClick={() => setProgressKelasFilter(active ? 'ALL' : k.kelas)}
                          style={active ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                            active
                              ? 'border-[#1A1A2E]'
                              : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                          }`}
                        >
                          <span>{k.kelas}</span>
                          <span
                            style={
                              active
                                ? { backgroundColor: '#7AE582', color: '#0F172A' }
                                : { backgroundColor: k.openedWrapped > 0 ? '#7AE582' : '#E2E8F0', color: '#0F172A' }
                            }
                            className="px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                          >
                            {k.openedWrapped}/{k.total} ({p}%)
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Filter & Tabel Detail Per Siswa */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { id: 'ALL', label: `Semua (${mergedProgressData.rows.length})` },
                      { id: 'OPENED_SPACE', label: 'Buka Space' },
                      { id: 'OPENED_WRAPPED', label: 'Buka Wrapped' },
                      { id: 'DOWNLOADED', label: 'Download Poster/Video' },
                      { id: 'HAS_MOOD', label: 'Check-in Mood' },
                      { id: 'HAS_WISH', label: 'Kirim Ucapan' },
                      { id: 'HIDE_BDAY', label: 'Hide Ultah' },
                      { id: 'NOT_OPENED', label: 'Belum Buka' },
                    ].map(f => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setProgressStatusFilter(f.id)}
                        style={progressStatusFilter === f.id ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                          progressStatusFilter === f.id
                            ? ''
                            : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={progressSearch}
                    onChange={e => setProgressSearch(e.target.value)}
                    placeholder="Cari nama, kelas, atau NISN..."
                    className="w-full lg:w-56 px-3 py-1.5 bg-white border border-slate-200 focus:border-slate-900 rounded-xl text-xs text-slate-800 outline-none"
                  />
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                        <th className="py-2.5 px-4">Siswa</th>
                        <th className="py-2.5 px-2.5 text-center">Space</th>
                        <th className="py-2.5 px-2.5 text-center">Wrapped</th>
                        <th className="py-2.5 px-2.5 text-center">Poster / Video</th>
                        <th className="py-2.5 px-2.5 text-center">Mood</th>
                        <th className="py-2.5 px-2.5 text-center">Ucapan Ultah</th>
                        <th className="py-2.5 px-3 text-right">Aktif Terakhir</th>
                        <th className="py-2.5 px-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredProgressRows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-slate-400">
                            Tidak ada siswa yang sesuai dengan filter ini.
                          </td>
                        </tr>
                      ) : (
                        filteredProgressRows.slice(0, 200).map(r => {
                          const latestMoodObj = r.latestMood ? MOOD_BY_ID[r.latestMood.mood] : null
                          return (
                            <tr
                              key={r.nisn}
                              onClick={() => setDetailStudentNisn(r.nisn)}
                              className="hover:bg-slate-50 cursor-pointer"
                            >
                              <td className="py-2.5 px-4">
                                <p className="font-bold text-slate-900 leading-tight">{r.nama}</p>
                                <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                  <span className="text-[11px] text-slate-500">Kelas {r.kelas}</span>
                                  {r.platform && (
                                    <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 text-[9px] font-extrabold uppercase">
                                      {r.platform}
                                    </span>
                                  )}
                                  {r.hideBirthday && (
                                    <span
                                      style={{ backgroundColor: '#1A1A2E', color: '#FFD84D' }}
                                      className="px-1.5 py-0.2 rounded text-[9px] font-extrabold"
                                    >
                                      🔒 Hide Ultah
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-2.5 text-center">
                                {r.openedSpace ? (
                                  <span
                                    style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                                    className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                                  >
                                    ✓ {Math.max(1, r.spaceOpenCount)}×
                                  </span>
                                ) : (
                                  <span className="text-slate-300 font-bold">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-center">
                                {r.openedWrapped ? (
                                  <span
                                    style={
                                      r.completedWrapped
                                        ? { backgroundColor: '#1A1A2E', color: '#7AE582' }
                                        : { backgroundColor: '#FFD84D', color: '#0F172A' }
                                    }
                                    className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                                  >
                                    {r.completedWrapped ? '✓ 6/6' : `Slide ${Math.max(1, r.maxSlide)}/6`}
                                    {r.wrappedOpenCount > 1 ? ` (${r.wrappedOpenCount}×)` : ''}
                                  </span>
                                ) : (
                                  <span className="text-slate-300 font-bold">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-center">
                                {r.posterDownloads > 0 || r.videoDownloads > 0 || r.videoRenders > 0 ? (
                                  <div className="flex items-center justify-center gap-1 flex-wrap">
                                    {r.posterDownloads > 0 && (
                                      <span
                                        style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }}
                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                                      >
                                        PNG {r.posterDownloads}×
                                      </span>
                                    )}
                                    {r.videoDownloads > 0 ? (
                                      <span
                                        style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                                      >
                                        VID {r.videoDownloads}×
                                      </span>
                                    ) : r.videoRenders > 0 ? (
                                      <span
                                        style={{ backgroundColor: '#FF9248', color: '#0F172A' }}
                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                                      >
                                        Render {r.videoRenders}×
                                      </span>
                                    ) : null}
                                  </div>
                                ) : (
                                  <span className="text-slate-300 font-bold">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-center">
                                {r.moodCount > 0 ? (
                                  <span
                                    style={{
                                      backgroundColor: latestMoodObj?.bg || '#E2E8F0',
                                      color: latestMoodObj?.fg || '#0F172A',
                                    }}
                                    className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                                  >
                                    {latestMoodObj?.emoji || '😊'} {r.moodCount}×
                                  </span>
                                ) : (
                                  <span className="text-slate-300 font-bold">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-center">
                                {r.wishesSentCount > 0 || r.wishesReceivedCount > 0 ? (
                                  <div className="flex items-center justify-center gap-1 flex-wrap">
                                    {r.wishesSentCount > 0 && (
                                      <span
                                        style={{ backgroundColor: '#FFD84D', color: '#0F172A' }}
                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                                      >
                                        Kirim {r.wishesSentCount}×
                                      </span>
                                    )}
                                    {r.wishesReceivedCount > 0 && (
                                      <span
                                        style={{ backgroundColor: '#B79CFF', color: '#0F172A' }}
                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                                      >
                                        Terima {r.wishesReceivedCount}×
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-300 font-bold">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                                {formatProgressTime(r.lastActiveAt)}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setDetailStudentNisn(r.nisn)
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-extrabold cursor-pointer"
                                >
                                  Detail
                                </button>
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                {filteredProgressRows.length > 200 && (
                  <p className="px-4 py-2.5 text-[11px] text-slate-500 bg-slate-50 border-t border-slate-200 text-center">
                    Menampilkan 200 dari {filteredProgressRows.length} siswa. Gunakan filter kelas atau pencarian untuk mempersempit daftar.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ═══════════════ TAB 3: PRATINJAU WRAPPED SISWA ═══════════════ */}
      {activeTab === 'preview' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-extrabold text-slate-900">Pratinjau &amp; Download Wrapped Per Siswa</h3>
                  <span
                    style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                    className="px-2 py-0.5 rounded-md text-[10px] font-black"
                  >
                    TA {activeTa?.nama || 'Aktif'} • {activeTaStudents.length} Siswa
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Hanya menampilkan siswa aktif pada tahun ajaran berjalan. Cari siswa atau filter kelas lalu klik Buka Wrapped.
                </p>
              </div>
              <input
                type="text"
                value={previewSearch}
                onChange={e => setPreviewSearch(e.target.value)}
                placeholder="Cari nama, kelas, atau NISN..."
                className="w-full sm:w-64 px-3.5 py-2 bg-white border border-slate-200 focus:border-slate-900 rounded-xl text-xs text-slate-800 outline-none"
              />
            </div>

            {previewKelasOptions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPreviewKelasFilter('ALL')}
                  style={previewKelasFilter === 'ALL' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    previewKelasFilter === 'ALL'
                      ? 'border-[#1A1A2E]'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Semua ({activeTaStudents.length})
                </button>
                {previewKelasOptions.map(kls => {
                  const isSel = previewKelasFilter === kls
                  return (
                    <button
                      key={kls}
                      type="button"
                      onClick={() => setPreviewKelasFilter(kls)}
                      style={isSel ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        isSel
                          ? 'border-[#1A1A2E]'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {kls}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {filteredStudents.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">Siswa tidak ditemukan pada TA aktif.</div>
            ) : (
              <>
                {filteredStudents.map(st => (
                  <div key={st.nisn} className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50">
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                        {st.nama_lengkap || st.nama}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        Kelas {st.kelas || '-'} • NISN {st.nisn}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={previewLoadingNisn === String(st.nisn)}
                      onClick={() => handleOpenStudentPreview(st)}
                      style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                      className="px-3.5 py-1.5 rounded-xl text-xs font-bold hover:opacity-90 cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {previewLoadingNisn === String(st.nisn) ? 'Memuat...' : '✨ Buka Wrapped'}
                    </button>
                  </div>
                ))}
                {!previewSearch.trim() && previewKelasFilter === 'ALL' && activeTaStudents.length > filteredStudents.length && (
                  <div className="px-5 py-3 text-center text-[11px] font-semibold text-slate-500 bg-slate-50">
                    Menampilkan {filteredStudents.length} dari {activeTaStudents.length} siswa aktif TA {activeTa?.nama || ''} — pilih kelas atau ketik nama untuk melihat siswa lainnya.
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal Detail Aktivitas Lengkap 1 Siswa */}
      {detailStudentNisn && (() => {
        const rec = mergedProgressData.rows.find(x => x.nisn === detailStudentNisn)
        if (!rec) return null
        return createPortal(
          <div
            className="fixed inset-0 z-[9990] bg-slate-950/65 flex items-center justify-center p-4"
            onClick={() => setDetailStudentNisn(null)}
          >
            <div
              className="w-full max-w-2xl max-h-[88vh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
              onClick={e => e.stopPropagation()}
            >
              {/* Header Solid eBudiMulia */}
              <div style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="px-5 py-4 flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-extrabold text-white truncate">{rec.nama}</h3>
                    <span
                      style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                      className="px-2 py-0.5 rounded-md text-[10px] font-black"
                    >
                      Kelas {rec.kelas}
                    </span>
                    {rec.platform && (
                      <span className="px-2 py-0.5 rounded-md bg-white/15 text-white text-[10px] font-extrabold uppercase">
                        {rec.platform}
                      </span>
                    )}
                    {rec.hideBirthday && (
                      <span
                        style={{ backgroundColor: '#FFD84D', color: '#0F172A' }}
                        className="px-2 py-0.5 rounded-md text-[10px] font-black"
                      >
                        🔒 Ultah Disembunyikan
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5 font-mono">
                    NISN {rec.nisn} • Aktif terakhir: {formatProgressTime(rec.lastActiveAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailStudentNisn(null)}
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white font-black text-sm cursor-pointer shrink-0"
                >
                  ✕
                </button>
              </div>

              {/* Body Scrollable */}
              <div className="p-5 overflow-y-auto space-y-5">
                {/* 6 Ringkasan Aktivitas */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-extrabold uppercase text-slate-500">Buka Space</p>
                    <p className="text-lg font-black text-slate-900 mt-0.5">
                      {rec.openedSpace ? `${Math.max(1, rec.spaceOpenCount)}×` : 'Belum'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-extrabold uppercase text-slate-500">Buka Wrapped</p>
                    <p className="text-lg font-black text-slate-900 mt-0.5">
                      {rec.openedWrapped
                        ? `${Math.max(1, rec.wrappedOpenCount)}× (Slide ${Math.max(1, rec.maxSlide)}/6)`
                        : 'Belum'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-extrabold uppercase text-slate-500">Poster PNG</p>
                    <p className="text-lg font-black text-slate-900 mt-0.5">
                      {rec.posterDownloads > 0 ? `Unduh ${rec.posterDownloads}×` : 'Belum'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-extrabold uppercase text-slate-500">Video Reel</p>
                    <p className="text-lg font-black text-slate-900 mt-0.5">
                      {rec.videoDownloads > 0
                        ? `Unduh ${rec.videoDownloads}×`
                        : rec.videoRenders > 0
                          ? `Render ${rec.videoRenders}×`
                          : 'Belum'}
                    </p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-extrabold uppercase text-slate-500">Check-in Mood</p>
                    <p className="text-lg font-black text-slate-900 mt-0.5">{rec.moodCount}×</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-extrabold uppercase text-slate-500">Ucapan Ultah</p>
                    <p className="text-lg font-black text-slate-900 mt-0.5">
                      Kirim {rec.wishesSentCount}× • Terima {rec.wishesReceivedCount}×
                    </p>
                  </div>
                </div>

                {/* Distribusi & Riwayat Mood Pagi */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                    😊 Riwayat Check-in Mood ({rec.moodCount}×)
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {MOOD_OPTIONS.map(m => (
                      <span
                        key={m.id}
                        style={{
                          backgroundColor: (rec.moodCounts[m.id] || 0) > 0 ? m.bg : '#F1F5F9',
                          color: (rec.moodCounts[m.id] || 0) > 0 ? m.fg : '#64748B',
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-black tabular-nums"
                      >
                        {m.emoji} {m.label}: {rec.moodCounts[m.id] || 0}×
                      </span>
                    ))}
                  </div>
                  {rec.moodHistory.length > 0 && (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-36 overflow-y-auto">
                      {rec.moodHistory.slice(0, 30).map((mh, i) => {
                        const mo = MOOD_BY_ID[mh.mood]
                        return (
                          <div key={`${mh.tanggal}-${i}`} className="px-3.5 py-2 flex items-center justify-between text-xs">
                            <span className="font-mono text-slate-600">{mh.tanggal}</span>
                            {mo && (
                              <span
                                style={{ backgroundColor: mo.bg, color: mo.fg }}
                                className="px-2 py-0.5 rounded-md text-[10px] font-black"
                              >
                                {mo.emoji} {mo.label}
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Riwayat Ucapan Ulang Tahun (Dikirim & Diterima) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold text-slate-800">
                      🎉 Mengucapkan Ultah Ke ({rec.wishesSentCount})
                    </div>
                    <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                      {rec.wishesSentList.length === 0 ? (
                        <p className="p-4 text-center text-[11px] text-slate-400">Belum pernah mengirim ucapan.</p>
                      ) : (
                        rec.wishesSentList.map((w, i) => (
                          <div key={`${w.targetNisn}-${i}`} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 truncate">{w.targetNama}</p>
                              <p className="text-[10px] text-slate-500">Kelas {w.targetKelas}</p>
                            </div>
                            <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                              {formatProgressTime(w.createdAt)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold text-slate-800">
                      🎂 Menerima Ucapan Dari ({rec.wishesReceivedCount})
                    </div>
                    <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                      {rec.wishesReceivedList.length === 0 ? (
                        <p className="p-4 text-center text-[11px] text-slate-400">Belum ada ucapan diterima.</p>
                      ) : (
                        rec.wishesReceivedList.map((w, i) => (
                          <div key={`${w.senderNisn}-${i}`} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900 truncate">{w.senderNama}</p>
                              <p className="text-[10px] text-slate-500">Kelas {w.senderKelas}</p>
                            </div>
                            <span className="text-[10px] font-semibold text-slate-400 shrink-0">
                              {formatProgressTime(w.createdAt)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer Modal */}
              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  disabled={previewLoadingNisn === rec.nisn}
                  onClick={() => {
                    setDetailStudentNisn(null)
                    handleOpenStudentPreview({ nisn: rec.nisn, nama_lengkap: rec.nama, kelas: rec.kelas })
                  }}
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-4 py-2 rounded-xl text-xs font-black hover:opacity-90 cursor-pointer disabled:opacity-50"
                >
                  ✨ Pratinjau Wrapped Siswa Ini
                </button>
                <button
                  type="button"
                  onClick={() => setDetailStudentNisn(null)}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="px-4 py-2 rounded-xl text-xs font-bold hover:opacity-90 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      })()}

      {/* Modal Preview Wrapped Siswa untuk Admin */}
      {previewModalState && (
        <EbudimuliaWrappedModal
          open={true}
          onClose={() => setPreviewModalState(null)}
          studentData={previewModalState.studentData}
          activeTa={activeTa}
          wrappedData={previewModalState.wrappedData}
          allowVideo={config.wrappedVideo}
          trackAnalytics={false}
        />
      )}
    </div>
  )
}
