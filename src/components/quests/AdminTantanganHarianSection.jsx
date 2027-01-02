import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import * as XLSX from 'xlsx'
import { supabase } from '../../supabaseClient'
import { getTodayWIB } from '../../utils/dateUtils'
import { downloadWorkbook } from '../../utils/fileDownloader'
import { useConfirm } from '../../utils/useConfirm'

const TEMA_OPTIONS = [
  { id: 'umum', label: 'Pengetahuan Umum' },
  { id: 'logika', label: 'Logika & Hitung Cepat' },
  { id: 'bahasa', label: 'Bahasa Inggris & KBBI' },
  { id: 'budimulia', label: 'Etika & Budi Mulia' },
]

const TINGKAT_OPTIONS = [
  { id: 'ALL', label: 'Semua Tingkat (7-9)' },
  { id: '7', label: 'Kelas 7' },
  { id: '8', label: 'Kelas 8' },
  { id: '9', label: 'Kelas 9' },
]

const DEFAULT_SETTINGS = {
  is_enabled: true,
  streak_enabled: true,
  early_bird_enabled: true,
  quiz_enabled: true,
  class_challenge_enabled: true,
  parent_panel_enabled: true,
  morning_push_enabled: true,
  show_on_student_beranda: true,
  early_bird_cutoff: '06:40',
  quiz_close_time: '18:00',
  quiz_duration_sec: 30,
  weekly_point_cap: 10,
  monthly_point_cap: 30,
  claim_expiry_days: 14,
  freeze_every_n_streak: 15,
  freeze_max_stock: 2,
  allow_manual_sakit_izin_skip: true,
  allow_manual_hadir: false,
  saturday_is_effective: false,
  min_school_presensi_fallback: 10,
  streak_milestones: [
    { target: 5, poin: 2 },
    { target: 10, poin: 4 },
    { target: 20, poin: 8 },
    { target: 30, poin: 12 },
    { target: 45, poin: 15 },
    { target: 60, poin: 20 },
  ],
  early_bird_milestones: [
    { target: 3, poin: 1 },
    { target: 6, poin: 2 },
    { target: 10, poin: 4 },
    { target: 15, poin: 6 },
  ],
  quiz_daily_poin: 1,
  quiz_weekly_perfect_poin: 2,
}

function SolidSwitch({ checked, onChange, disabled = false }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      style={checked ? { backgroundColor: '#059669' } : { backgroundColor: '#CBD5E1' }}
      className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
      }`}
    >
      <span
        className={`w-5 h-5 rounded-full bg-white shadow-sm transform transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  )
}

function enumerateDateRange(startStr, endStr) {
  const out = []
  if (!startStr) return out
  const end = endStr && endStr >= startStr ? endStr : startStr
  const [sy, sm, sd] = startStr.split('-').map(Number)
  const [ey, em, ed] = end.split('-').map(Number)
  let cur = new Date(Date.UTC(sy, sm - 1, sd))
  const limit = new Date(Date.UTC(ey, em - 1, ed))
  let guard = 0
  while (cur <= limit && guard < 120) {
    const yy = cur.getUTCFullYear()
    const mm = String(cur.getUTCMonth() + 1).padStart(2, '0')
    const dd = String(cur.getUTCDate()).padStart(2, '0')
    out.push(`${yy}-${mm}-${dd}`)
    cur = new Date(Date.UTC(yy, cur.getUTCMonth(), cur.getUTCDate() + 1))
    guard += 1
  }
  return out
}

export default function AdminTantanganHarianSection({ activeTa, students = [], onNavigateMenu }) {
  const [activeTab, setActiveTab] = useState('pengaturan') // 'pengaturan' | 'hari_efektif' | 'bank_soal' | 'pemulihan' | 'riwayat'
  const [tableMissing, setTableMissing] = useState(false)
  const [toast, setToast] = useState(null)
  const { requestConfirm, ConfirmModalComponent } = useConfirm()

  // 1. Pengaturan state
  const [settings, setSettings] = useState(DEFAULT_SETTINGS)
  const [loadingSettings, setLoadingSettings] = useState(true)
  const [savingSettings, setSavingSettings] = useState(false)
  const [testPushNisn, setTestPushNisn] = useState('')
  const [sendingTestPush, setSendingTestPush] = useState(false)

  // 2. Hari Efektif & Libur state
  const [customHolidays, setCustomHolidays] = useState([])
  const [programHolidays, setProgramHolidays] = useState([])
  const [loadingHolidays, setLoadingHolidays] = useState(false)
  const [holStart, setHolStart] = useState(() => getTodayWIB())
  const [holEnd, setHolEnd] = useState(() => getTodayWIB())
  const [holDesc, setHolDesc] = useState('')
  const [savingHoliday, setSavingHoliday] = useState(false)

  // 3. Bank Soal & Laporan state
  const [questions, setQuestions] = useState([])
  const [reports, setReports] = useState([])
  const [loadingQuestions, setLoadingQuestions] = useState(false)
  const [qSearch, setQSearch] = useState('')
  const [qTemaFilter, setQTemaFilter] = useState('ALL')
  const [qTingkatFilter, setQTingkatFilter] = useState('ALL')
  const [qStatusFilter, setQStatusFilter] = useState('ALL')
  const [editingQuestion, setEditingQuestion] = useState(null) // null | question object
  const [savingQuestion, setSavingQuestion] = useState(false)
  const [importingExcel, setImportingExcel] = useState(false)
  const excelInputRef = useRef(null)

  // 4. Pemulihan Siswa Bermasalah state
  const [studentQuery, setStudentQuery] = useState('')
  const [selectedStudent, setSelectedStudent] = useState(null)
  const [studentSnapshot, setStudentSnapshot] = useState(null)
  const [studentStateRow, setStudentStateRow] = useState({
    freeze_stock: 0,
    streak_bonus_days: 0,
    early_bird_bonus_days: 0,
    exempt_early_bird: false,
    custom_early_bird_cutoff: '',
    admin_note: '',
  })
  const [excusedDays, setExcusedDays] = useState([])
  const [loadingStudentDiag, setLoadingStudentDiag] = useState(false)
  const [savingStudentState, setSavingStudentState] = useState(false)
  const [excDate, setExcDate] = useState(() => getTodayWIB())
  const [excMode, setExcMode] = useState('skip')
  const [excReason, setExcReason] = useState('Kendala teknis perangkat / GPS presensi')
  const [savingExcused, setSavingExcused] = useState(false)

  // 5. Riwayat Klaim & Kekompakan Kelas state
  const [claims, setClaims] = useState([])
  const [classStandings, setClassStandings] = useState([])
  const [loadingClaims, setLoadingClaims] = useState(false)
  const [claimSearch, setClaimSearch] = useState('')
  const [claimTypeFilter, setClaimTypeFilter] = useState('ALL')
  const [revokingId, setRevokingId] = useState('')

  const showToast = (type, text) => {
    setToast({ type, text })
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev))
    }, 4500)
  }

  // Daftar siswa aktif pada TA berjalan (deduplikasi per NISN)
  const activeStudents = useMemo(() => {
    const taId = activeTa?.id || null
    const map = new Map()
    ;(students || []).forEach((s) => {
      const nisn = String(s?.nisn || '').trim()
      if (!nisn) return
      const score = (taId && s.tahun_ajaran_id === taId ? 4 : 0) + (s.kelas && s.kelas !== '-' ? 1 : 0)
      const prev = map.get(nisn)
      if (!prev || score > prev.score) {
        map.set(nisn, { score, student: s })
      }
    })
    return Array.from(map.values())
      .map((x) => x.student)
      .filter((s) => !taId || !s.tahun_ajaran_id || s.tahun_ajaran_id === taId)
      .sort((a, b) =>
        String(a.nama_lengkap || a.nama || '').localeCompare(String(b.nama_lengkap || b.nama || ''))
      )
  }, [students, activeTa?.id])

  // ============================================================================
  // LOADERS
  // ============================================================================
  const fetchSettings = useCallback(async () => {
    setLoadingSettings(true)
    try {
      const { data, error } = await supabase
        .from('quest_settings')
        .select('*')
        .eq('id', 1)
        .maybeSingle()

      if (error) {
        if (error.code === '42P01' || String(error.message || '').includes('quest_settings')) {
          setTableMissing(true)
          return
        }
        throw error
      }
      setTableMissing(false)
      if (data) {
        setSettings({
          ...DEFAULT_SETTINGS,
          ...data,
          early_bird_cutoff: String(data.early_bird_cutoff || '06:40:00').slice(0, 5),
          quiz_close_time: String(data.quiz_close_time || '18:00:00').slice(0, 5),
          streak_milestones: Array.isArray(data.streak_milestones)
            ? data.streak_milestones
            : DEFAULT_SETTINGS.streak_milestones,
          early_bird_milestones: Array.isArray(data.early_bird_milestones)
            ? data.early_bird_milestones
            : DEFAULT_SETTINGS.early_bird_milestones,
        })
      }
    } catch (err) {
      showToast('error', err?.message || 'Gagal memuat pengaturan Tantangan Harian.')
    } finally {
      setLoadingSettings(false)
    }
  }, [])

  const fetchHolidays = useCallback(async () => {
    setLoadingHolidays(true)
    try {
      const [customRes, progRes] = await Promise.all([
        supabase
          .from('quest_hari_tidak_efektif')
          .select('*')
          .order('tanggal', { ascending: false })
          .limit(200),
        supabase
          .from('program_sekolah')
          .select('id, judul, tanggal_mulai, tanggal_selesai, hari_efektif, kategori')
          .eq('hari_efektif', false)
          .order('tanggal_mulai', { ascending: false })
          .limit(120),
      ])
      if (!customRes.error) setCustomHolidays(customRes.data || [])
      if (!progRes.error) setProgramHolidays(progRes.data || [])
    } catch {
      // ignore
    } finally {
      setLoadingHolidays(false)
    }
  }, [])

  const fetchQuestionsAndReports = useCallback(async () => {
    setLoadingQuestions(true)
    try {
      const [qRes, rRes] = await Promise.all([
        supabase
          .from('quest_quiz_questions')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(1000),
        supabase
          .from('quest_quiz_reports')
          .select('*, quest_quiz_questions(pertanyaan, tema, tingkat, jawaban_benar)')
          .order('created_at', { ascending: false })
          .limit(200),
      ])
      if (!qRes.error) setQuestions(qRes.data || [])
      if (!rRes.error) setReports(rRes.data || [])
    } catch (err) {
      showToast('error', err?.message || 'Gagal memuat Bank Soal.')
    } finally {
      setLoadingQuestions(false)
    }
  }, [])

  const fetchClaimsAndClassStandings = useCallback(async () => {
    setLoadingClaims(true)
    const todayStr = getTodayWIB()
    try {
      const [claimsRes, presensiRes] = await Promise.all([
        supabase
          .from('quest_claims')
          .select('*')
          .order('claimed_at', { ascending: false })
          .limit(300),
        supabase
          .from('presensi_harian')
          .select('siswa_nisn, status')
          .eq('tanggal', todayStr)
          .in('status', ['H', 'T']),
      ])
      if (!claimsRes.error) setClaims(claimsRes.data || [])

      const hadirSet = new Set(
        (presensiRes.data || []).map((p) => String(p.siswa_nisn || '').trim()).filter(Boolean)
      )
      const byKelas = new Map()
      activeStudents.forEach((s) => {
        const kls = String(s.kelas || '').trim()
        const nisn = String(s.nisn || '').trim()
        if (!kls || kls === '-' || !nisn) return
        if (!byKelas.has(kls)) byKelas.set(kls, { kelas: kls, total: 0, hadir: 0 })
        const entry = byKelas.get(kls)
        entry.total += 1
        if (hadirSet.has(nisn)) entry.hadir += 1
      })
      const rows = Array.from(byKelas.values())
        .map((r) => ({
          ...r,
          pct: r.total > 0 ? Math.round((r.hadir * 1000) / r.total) / 10 : 0,
        }))
        .sort((a, b) => b.pct - a.pct || b.hadir - a.hadir || a.kelas.localeCompare(b.kelas))
      setClassStandings(rows)
    } catch {
      // ignore
    } finally {
      setLoadingClaims(false)
    }
  }, [activeStudents])

  useEffect(() => {
    fetchSettings()
  }, [fetchSettings])

  useEffect(() => {
    if (tableMissing) return
    if (activeTab === 'hari_efektif') fetchHolidays()
    if (activeTab === 'bank_soal') fetchQuestionsAndReports()
    if (activeTab === 'riwayat') fetchClaimsAndClassStandings()
  }, [activeTab, tableMissing, fetchHolidays, fetchQuestionsAndReports, fetchClaimsAndClassStandings])

  // ============================================================================
  // TAB 1 ACTIONS: SIMPAN PENGATURAN & TES PUSH
  // ============================================================================
  const handleSaveSettings = async () => {
    if (savingSettings) return
    setSavingSettings(true)
    try {
      const cleanStreakM = (settings.streak_milestones || [])
        .map((m) => ({ target: Math.max(1, Number(m.target) || 1), poin: Math.max(1, Number(m.poin) || 1) }))
        .sort((a, b) => a.target - b.target)

      const cleanEbM = (settings.early_bird_milestones || [])
        .map((m) => ({ target: Math.max(1, Number(m.target) || 1), poin: Math.max(1, Number(m.poin) || 1) }))
        .sort((a, b) => a.target - b.target)

      const payload = {
        id: 1,
        is_enabled: Boolean(settings.is_enabled),
        streak_enabled: Boolean(settings.streak_enabled),
        early_bird_enabled: Boolean(settings.early_bird_enabled),
        quiz_enabled: Boolean(settings.quiz_enabled),
        class_challenge_enabled: Boolean(settings.class_challenge_enabled),
        parent_panel_enabled: Boolean(settings.parent_panel_enabled),
        morning_push_enabled: Boolean(settings.morning_push_enabled),
        show_on_student_beranda: Boolean(settings.show_on_student_beranda),
        early_bird_cutoff: `${String(settings.early_bird_cutoff || '06:40').slice(0, 5)}:00`,
        quiz_close_time: `${String(settings.quiz_close_time || '18:00').slice(0, 5)}:00`,
        quiz_duration_sec: Math.min(180, Math.max(10, Number(settings.quiz_duration_sec) || 30)),
        weekly_point_cap: Math.max(1, Number(settings.weekly_point_cap) || 10),
        monthly_point_cap: Math.max(1, Number(settings.monthly_point_cap) || 30),
        claim_expiry_days: Math.min(90, Math.max(1, Number(settings.claim_expiry_days) || 14)),
        freeze_every_n_streak: Math.max(3, Number(settings.freeze_every_n_streak) || 15),
        freeze_max_stock: Math.min(10, Math.max(0, Number(settings.freeze_max_stock) || 2)),
        allow_manual_sakit_izin_skip: Boolean(settings.allow_manual_sakit_izin_skip),
        allow_manual_hadir: Boolean(settings.allow_manual_hadir),
        saturday_is_effective: Boolean(settings.saturday_is_effective),
        min_school_presensi_fallback: Math.max(0, Number(settings.min_school_presensi_fallback) ?? 10),
        streak_milestones: cleanStreakM,
        early_bird_milestones: cleanEbM,
        quiz_daily_poin: Math.max(1, Number(settings.quiz_daily_poin) || 1),
        quiz_weekly_perfect_poin: Math.max(1, Number(settings.quiz_weekly_perfect_poin) || 2),
        updated_by: 'Administrator',
        updated_at: new Date().toISOString(),
      }

      const { error } = await supabase.from('quest_settings').upsert(payload, { onConflict: 'id' })
      if (error) throw error
      setSettings((prev) => ({
        ...prev,
        streak_milestones: cleanStreakM,
        early_bird_milestones: cleanEbM,
      }))
      showToast('success', 'Pengaturan Tantangan Harian berhasil disimpan.')
    } catch (err) {
      showToast('error', err?.message || 'Gagal menyimpan pengaturan.')
    } finally {
      setSavingSettings(false)
    }
  }

  const handleSendTestPush = async () => {
    const target = testPushNisn.trim()
    if (!target) {
      showToast('error', 'Masukkan NISN siswa tujuan tes terlebih dahulu.')
      return
    }
    setSendingTestPush(true)
    try {
      const { data, error } = await supabase.functions.invoke('quest-morning-push', {
        body: { test_nisn: target, force: true },
      })
      if (error) throw error
      showToast(
        'success',
        `Tes pengingat pagi terkirim ke NISN ${target} (${data?.sent_devices_students ?? 0} perangkat aktif + lonceng notifikasi).`
      )
    } catch (err) {
      showToast('error', 'Gagal memanggil Edge Function quest-morning-push: ' + (err?.message || err))
    } finally {
      setSendingTestPush(false)
    }
  }

  const updateMilestoneRow = (field, idx, key, val) => {
    setSettings((prev) => {
      const arr = [...(prev[field] || [])]
      arr[idx] = { ...arr[idx], [key]: val }
      return { ...prev, [field]: arr }
    })
  }

  const addMilestoneRow = (field) => {
    setSettings((prev) => {
      const arr = [...(prev[field] || [])]
      const last = arr[arr.length - 1] || { target: 5, poin: 2 }
      arr.push({ target: Number(last.target) + 5, poin: Number(last.poin) + 2 })
      return { ...prev, [field]: arr }
    })
  }

  const removeMilestoneRow = (field, idx) => {
    setSettings((prev) => {
      const arr = (prev[field] || []).filter((_, i) => i !== idx)
      return { ...prev, [field]: arr.length > 0 ? arr : [{ target: 5, poin: 2 }] }
    })
  }

  // ============================================================================
  // TAB 2 ACTIONS: HARI TIDAK EFEKTIF
  // ============================================================================
  const handleAddHolidayRange = async (e) => {
    e.preventDefault()
    if (!holStart || savingHoliday) return
    const dates = enumerateDateRange(holStart, holEnd)
    if (dates.length === 0) return
    setSavingHoliday(true)
    try {
      const rows = dates.map((d) => ({
        tanggal: d,
        keterangan: holDesc.trim() || 'Hari Tidak Efektif Sekolah',
        created_by: 'Administrator',
      }))
      const { error } = await supabase
        .from('quest_hari_tidak_efektif')
        .upsert(rows, { onConflict: 'tanggal' })
      if (error) throw error
      setHolDesc('')
      await fetchHolidays()
      showToast('success', `${rows.length} tanggal berhasil ditandai sebagai Hari Tidak Efektif.`)
    } catch (err) {
      showToast('error', err?.message || 'Gagal menambah Hari Tidak Efektif.')
    } finally {
      setSavingHoliday(false)
    }
  }

  const handleDeleteHoliday = async (tanggal) => {
    const { error } = await supabase
      .from('quest_hari_tidak_efektif')
      .delete()
      .eq('tanggal', tanggal)
    if (error) {
      showToast('error', error.message)
      return
    }
    setCustomHolidays((prev) => prev.filter((h) => h.tanggal !== tanggal))
    showToast('success', `Tanggal ${tanggal} dikembalikan menjadi hari efektif normal.`)
  }

  // Pratinjau 7 hari minggu berjalan
  const currentWeekPreview = useMemo(() => {
    const todayStr = getTodayWIB()
    const [y, m, d] = todayStr.split('-').map(Number)
    const dt = new Date(Date.UTC(y, m - 1, d))
    const isoDow = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay() // 1..7
    const mon = new Date(Date.UTC(y, m - 1, d - (isoDow - 1)))
    const labels = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']
    const customSet = new Set(customHolidays.map((h) => h.tanggal))

    return labels.map((lbl, idx) => {
      const cur = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate() + idx))
      const dateStr = `${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}-${String(
        cur.getUTCDate()
      ).padStart(2, '0')}`
      let reason = ''
      let effective = true
      if (idx === 6) {
        effective = false
        reason = 'Minggu'
      } else if (idx === 5 && !settings.saturday_is_effective) {
        effective = false
        reason = 'Sabtu'
      } else if (customSet.has(dateStr)) {
        effective = false
        reason = 'Non-Efektif Quest'
      } else {
        const hitProg = programHolidays.find(
          (p) => dateStr >= p.tanggal_mulai && dateStr <= (p.tanggal_selesai || p.tanggal_mulai)
        )
        if (hitProg) {
          effective = false
          reason = hitProg.judul || 'Kalender Akademik'
        }
      }
      return { label: lbl, tanggal: dateStr, effective, reason, isToday: dateStr === todayStr }
    })
  }, [customHolidays, programHolidays, settings.saturday_is_effective])

  // ============================================================================
  // TAB 3 ACTIONS: BANK SOAL CRUD, EXCEL IMPORT/EXPORT & LAPORAN SOAL
  // ============================================================================
  const filteredQuestions = useMemo(() => {
    const q = qSearch.trim().toLowerCase()
    return questions.filter((item) => {
      if (qTemaFilter !== 'ALL' && item.tema !== qTemaFilter) return false
      if (qTingkatFilter !== 'ALL' && item.tingkat !== qTingkatFilter) return false
      if (qStatusFilter === 'ACTIVE' && !item.is_active) return false
      if (qStatusFilter === 'INACTIVE' && item.is_active) return false
      if (q && !String(item.pertanyaan || '').toLowerCase().includes(q)) return false
      return true
    })
  }, [questions, qSearch, qTemaFilter, qTingkatFilter, qStatusFilter])

  const openReports = useMemo(() => reports.filter((r) => r.status === 'open'), [reports])

  const openNewQuestionModal = () => {
    setEditingQuestion({
      id: null,
      tema: 'umum',
      tingkat: 'ALL',
      pertanyaan: '',
      opsiA: '',
      opsiB: '',
      opsiC: '',
      opsiD: '',
      jawaban_benar: 'A',
      pembahasan: '',
      is_active: true,
    })
  }

  const openEditQuestionModal = (q) => {
    const opts = Array.isArray(q.opsi) ? q.opsi : []
    const getOpt = (letter) => opts.find((o) => String(o.id).toUpperCase() === letter)?.text || ''
    setEditingQuestion({
      id: q.id,
      tema: q.tema || 'umum',
      tingkat: q.tingkat || 'ALL',
      pertanyaan: q.pertanyaan || '',
      opsiA: getOpt('A'),
      opsiB: getOpt('B'),
      opsiC: getOpt('C'),
      opsiD: getOpt('D'),
      jawaban_benar: q.jawaban_benar || 'A',
      pembahasan: q.pembahasan || '',
      is_active: q.is_active !== false,
    })
  }

  const handleSaveQuestion = async (e) => {
    e.preventDefault()
    if (!editingQuestion || savingQuestion) return
    const { id, tema, tingkat, pertanyaan, opsiA, opsiB, opsiC, opsiD, jawaban_benar, pembahasan, is_active } =
      editingQuestion

    if (!pertanyaan.trim() || !opsiA.trim() || !opsiB.trim() || !opsiC.trim() || !opsiD.trim()) {
      showToast('error', 'Pertanyaan dan keempat pilihan A, B, C, D wajib diisi.')
      return
    }

    setSavingQuestion(true)
    try {
      const payload = {
        tema,
        tingkat,
        pertanyaan: pertanyaan.trim(),
        opsi: [
          { id: 'A', text: opsiA.trim() },
          { id: 'B', text: opsiB.trim() },
          { id: 'C', text: opsiC.trim() },
          { id: 'D', text: opsiD.trim() },
        ],
        jawaban_benar: String(jawaban_benar || 'A').toUpperCase(),
        pembahasan: pembahasan.trim() || null,
        is_active: Boolean(is_active),
        updated_at: new Date().toISOString(),
      }

      if (id) {
        const { error } = await supabase.from('quest_quiz_questions').update(payload).eq('id', id)
        if (error) throw error
      } else {
        const { error } = await supabase
          .from('quest_quiz_questions')
          .insert([{ ...payload, created_by: 'Administrator' }])
        if (error) throw error
      }

      setEditingQuestion(null)
      await fetchQuestionsAndReports()
      showToast('success', id ? 'Soal berhasil diperbarui.' : 'Soal baru berhasil ditambahkan.')
    } catch (err) {
      showToast('error', err?.message || 'Gagal menyimpan soal.')
    } finally {
      setSavingQuestion(false)
    }
  }

  const handleToggleQuestionActive = async (q) => {
    const next = !q.is_active
    const { error } = await supabase
      .from('quest_quiz_questions')
      .update({ is_active: next, updated_at: new Date().toISOString() })
      .eq('id', q.id)
    if (error) {
      showToast('error', error.message)
      return
    }
    setQuestions((prev) => prev.map((item) => (item.id === q.id ? { ...item, is_active: next } : item)))
  }

  const handleDeleteQuestion = async (q) => {
    const ok = await requestConfirm({
      title: 'Hapus Soal Kuis Kilat?',
      message: `Hapus permanen soal "${String(q.pertanyaan || '').slice(0, 80)}..." dari Bank Soal?`,
      confirmLabel: 'Ya, Hapus',
      confirmColor: 'red',
      icon: 'danger',
    })
    if (!ok) return
    const { error } = await supabase.from('quest_quiz_questions').delete().eq('id', q.id)
    if (error) {
      showToast('error', error.message)
      return
    }
    setQuestions((prev) => prev.filter((item) => item.id !== q.id))
    showToast('success', 'Soal berhasil dihapus.')
  }

  const handleExportQuestionsExcel = async () => {
    const rows = questions.map((q, idx) => {
      const opts = Array.isArray(q.opsi) ? q.opsi : []
      const getOpt = (letter) => opts.find((o) => String(o.id).toUpperCase() === letter)?.text || ''
      return {
        No: idx + 1,
        Tema: q.tema,
        Tingkat: q.tingkat,
        Pertanyaan: q.pertanyaan,
        Opsi_A: getOpt('A'),
        Opsi_B: getOpt('B'),
        Opsi_C: getOpt('C'),
        Opsi_D: getOpt('D'),
        Kunci: q.jawaban_benar,
        Pembahasan: q.pembahasan || '',
        Aktif: q.is_active ? 'YA' : 'TIDAK',
      }
    })
    const ws = XLSX.utils.json_to_sheet(
      rows.length > 0
        ? rows
        : [
            {
              No: 1,
              Tema: 'umum',
              Tingkat: 'ALL',
              Pertanyaan: 'Contoh pertanyaan kuis kilat...',
              Opsi_A: 'Pilihan A',
              Opsi_B: 'Pilihan B',
              Opsi_C: 'Pilihan C',
              Opsi_D: 'Pilihan D',
              Kunci: 'B',
              Pembahasan: 'Penjelasan singkat kunci jawaban',
              Aktif: 'YA',
            },
          ]
    )
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'BankSoalKuisKilat')
    await downloadWorkbook(wb, `Bank_Soal_Kuis_Kilat_eBudiMulia_${getTodayWIB()}.xlsx`)
  }

  const handleImportQuestionsExcel = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportingExcel(true)
    try {
      const buf = await file.arrayBuffer()
      const wb = XLSX.read(buf, { type: 'array' })
      const sheetName = wb.SheetNames[0]
      const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' })

      const validRows = []
      rawRows.forEach((r) => {
        const temaRaw = String(r.Tema || r.tema || 'umum').trim().toLowerCase()
        const tema = ['umum', 'logika', 'bahasa', 'budimulia'].includes(temaRaw) ? temaRaw : 'umum'
        const tingkatRaw = String(r.Tingkat || r.tingkat || 'ALL').trim().toUpperCase()
        const tingkat = ['ALL', '7', '8', '9'].includes(tingkatRaw) ? tingkatRaw : 'ALL'
        const pertanyaan = String(r.Pertanyaan || r.pertanyaan || '').trim()
        const a = String(r.Opsi_A || r.opsi_a || r.A || '').trim()
        const b = String(r.Opsi_B || r.opsi_b || r.B || '').trim()
        const c = String(r.Opsi_C || r.opsi_c || r.C || '').trim()
        const d = String(r.Opsi_D || r.opsi_d || r.D || '').trim()
        const kunci = String(r.Kunci || r.kunci || r.Jawaban || 'A').trim().toUpperCase()
        const pembahasan = String(r.Pembahasan || r.pembahasan || '').trim()
        const aktifRaw = String(r.Aktif || r.aktif || 'YA').trim().toUpperCase()

        if (pertanyaan.length >= 5 && a && b && c && d && ['A', 'B', 'C', 'D'].includes(kunci)) {
          validRows.push({
            tema,
            tingkat,
            pertanyaan,
            opsi: [
              { id: 'A', text: a },
              { id: 'B', text: b },
              { id: 'C', text: c },
              { id: 'D', text: d },
            ],
            jawaban_benar: kunci,
            pembahasan: pembahasan || null,
            is_active: aktifRaw !== 'TIDAK' && aktifRaw !== 'NO' && aktifRaw !== 'FALSE',
            created_by: 'Import Excel',
          })
        }
      })

      if (validRows.length === 0) {
        showToast('error', 'Tidak ditemukan baris soal valid. Pastikan kolom Pertanyaan, Opsi_A..D, dan Kunci terisi.')
        return
      }

      for (let i = 0; i < validRows.length; i += 100) {
        const { error } = await supabase.from('quest_quiz_questions').insert(validRows.slice(i, i + 100))
        if (error) throw error
      }

      await fetchQuestionsAndReports()
      showToast('success', `Berhasil mengimpor ${validRows.length} soal baru ke Bank Soal Kuis Kilat!`)
    } catch (err) {
      showToast('error', 'Gagal mengimpor file Excel: ' + (err?.message || err))
    } finally {
      setImportingExcel(false)
    }
  }

  const handleResolveReport = async (repId, nextStatus) => {
    const { error } = await supabase
      .from('quest_quiz_reports')
      .update({
        status: nextStatus,
        resolved_by: 'Administrator',
        resolved_at: new Date().toISOString(),
      })
      .eq('id', repId)
    if (error) {
      showToast('error', error.message)
      return
    }
    setReports((prev) => prev.map((r) => (r.id === repId ? { ...r, status: nextStatus } : r)))
    showToast('success', 'Status laporan soal diperbarui.')
  }

  // ============================================================================
  // TAB 4 ACTIONS: PEMULIHAN & PENGECUALIAN SISWA BERMASALAH
  // ============================================================================
  const matchedStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase()
    if (!q) return activeStudents.slice(0, 12)
    return activeStudents
      .filter(
        (s) =>
          String(s.nama_lengkap || s.nama || '').toLowerCase().includes(q) ||
          String(s.nisn || '').toLowerCase().includes(q) ||
          String(s.kelas || '').toLowerCase().includes(q)
      )
      .slice(0, 18)
  }, [activeStudents, studentQuery])

  const loadStudentDiagnostics = useCallback(async (student) => {
    if (!student?.nisn) return
    const nisn = String(student.nisn).trim()
    setSelectedStudent(student)
    setLoadingStudentDiag(true)
    try {
      const [snapRes, stateRes, excRes] = await Promise.all([
        supabase.rpc('fn_quest_get_student_dashboard', { p_nisn: nisn }),
        supabase.from('quest_student_state').select('*').eq('nisn', nisn).maybeSingle(),
        supabase
          .from('quest_student_excused_days')
          .select('*')
          .eq('nisn', nisn)
          .order('tanggal', { ascending: false })
          .limit(30),
      ])

      if (!snapRes.error) setStudentSnapshot(snapRes.data || null)
      const st = stateRes.data
      const monthNow = getTodayWIB().slice(0, 7)
      setStudentStateRow({
        freeze_stock: st?.freeze_stock ?? snapRes.data?.presensi?.freeze_stock ?? 0,
        streak_bonus_days: st?.streak_bonus_days ?? 0,
        early_bird_bonus_days: st?.early_bird_bonus_month === monthNow ? st?.early_bird_bonus_days ?? 0 : 0,
        exempt_early_bird: Boolean(st?.exempt_early_bird),
        custom_early_bird_cutoff: st?.custom_early_bird_cutoff ? String(st.custom_early_bird_cutoff).slice(0, 5) : '',
        admin_note: st?.admin_note || '',
      })
      setExcusedDays(excRes.data || [])
    } catch (err) {
      showToast('error', err?.message || 'Gagal memuat diagnostik siswa.')
    } finally {
      setLoadingStudentDiag(false)
    }
  }, [])

  const handleSaveStudentState = async (e) => {
    e.preventDefault()
    if (!selectedStudent?.nisn || savingStudentState) return
    setSavingStudentState(true)
    const nisn = String(selectedStudent.nisn).trim()
    const monthNow = getTodayWIB().slice(0, 7)
    try {
      const payload = {
        nisn,
        freeze_stock: Math.max(0, Number(studentStateRow.freeze_stock) || 0),
        streak_bonus_days: Math.max(0, Number(studentStateRow.streak_bonus_days) || 0),
        early_bird_bonus_month: monthNow,
        early_bird_bonus_days: Math.max(0, Number(studentStateRow.early_bird_bonus_days) || 0),
        exempt_early_bird: Boolean(studentStateRow.exempt_early_bird),
        custom_early_bird_cutoff: studentStateRow.custom_early_bird_cutoff
          ? `${studentStateRow.custom_early_bird_cutoff.slice(0, 5)}:00`
          : null,
        admin_note: studentStateRow.admin_note.trim() || null,
        updated_by: 'Administrator',
        updated_at: new Date().toISOString(),
      }
      const { error } = await supabase.from('quest_student_state').upsert(payload, { onConflict: 'nisn' })
      if (error) throw error
      await loadStudentDiagnostics(selectedStudent)
      showToast('success', `Pengaturan khusus & stok Freeze untuk ${selectedStudent.nama_lengkap || nisn} tersimpan.`)
    } catch (err) {
      showToast('error', err?.message || 'Gagal menyimpan pengaturan siswa.')
    } finally {
      setSavingStudentState(false)
    }
  }

  const handleAddExcusedDay = async (e) => {
    e.preventDefault()
    if (!selectedStudent?.nisn || !excDate || savingExcused) return
    setSavingExcused(true)
    const nisn = String(selectedStudent.nisn).trim()
    try {
      const { error } = await supabase.from('quest_student_excused_days').upsert(
        {
          nisn,
          nama_siswa: selectedStudent.nama_lengkap || selectedStudent.nama || 'Siswa',
          kelas: selectedStudent.kelas || '-',
          tanggal: excDate,
          mode: excMode,
          alasan: excReason.trim() || 'Pemulihan kendala teknis presensi',
          created_by: 'Administrator',
        },
        { onConflict: 'nisn,tanggal' }
      )
      if (error) throw error
      await loadStudentDiagnostics(selectedStudent)
      showToast('success', `Pemulihan presensi tanggal ${excDate} berhasil diterapkan.`)
    } catch (err) {
      showToast('error', err?.message || 'Gagal menyimpan pemulihan tanggal.')
    } finally {
      setSavingExcused(false)
    }
  }

  const handleDeleteExcusedDay = async (id) => {
    const { error } = await supabase.from('quest_student_excused_days').delete().eq('id', id)
    if (error) {
      showToast('error', error.message)
      return
    }
    if (selectedStudent) await loadStudentDiagnostics(selectedStudent)
    showToast('success', 'Data pemulihan tanggal dihapus.')
  }

  // ============================================================================
  // TAB 5 ACTIONS: CABUT KLAIM
  // ============================================================================
  const filteredClaims = useMemo(() => {
    const q = claimSearch.trim().toLowerCase()
    return claims.filter((c) => {
      if (claimTypeFilter !== 'ALL' && c.quest_type !== claimTypeFilter) return false
      if (
        q &&
        !String(c.nama_siswa || '').toLowerCase().includes(q) &&
        !String(c.nisn || '').toLowerCase().includes(q) &&
        !String(c.kelas || '').toLowerCase().includes(q) &&
        !String(c.title || '').toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [claims, claimSearch, claimTypeFilter])

  const handleRevokeClaim = async (claim) => {
    if (!claim?.id || revokingId) return
    const ok = await requestConfirm({
      title: 'Cabut Klaim Poin Tantangan?',
      message: `Cabut +${claim.poin} poin ("${claim.title}") milik ${claim.nama_siswa || claim.nisn}? Catatan poin di point_records akan dihapus otomatis dan total poin siswa disesuaikan kembali.`,
      confirmLabel: 'Ya, Cabut Poin',
      confirmColor: 'red',
      icon: 'danger',
    })
    if (!ok) return

    setRevokingId(claim.id)
    try {
      const { error } = await supabase.rpc('fn_quest_admin_revoke_claim', {
        p_claim_id: claim.id,
        p_reason: 'Dicabut oleh Administrator melalui Panel Tantangan Harian',
      })
      if (error) throw error
      await fetchClaimsAndClassStandings()
      showToast('success', `Klaim +${claim.poin} poin berhasil dicabut.`)
    } catch (err) {
      showToast('error', err?.message || 'Gagal mencabut klaim.')
    } finally {
      setRevokingId('')
    }
  }

  // ============================================================================
  // FALLBACK JIKA MIGRASI SQL BELUM DIJALANKAN
  // ============================================================================
  if (tableMissing) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-3">
        <div className="flex items-center gap-3">
          <span
            style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-lg font-black"
          >
            🎯
          </span>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Tantangan Harian (Daily Quest)</h2>
            <p className="text-xs text-slate-500">Skema database Tantangan Harian belum terpasang di Supabase.</p>
          </div>
        </div>
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1.5">
          <p className="font-extrabold">Langkah Aktivasi Database (Sekali Saja):</p>
          <p>
            Jalankan file migrasi <code>supabase/migrations/20270103_tantangan_harian.sql</code> di{' '}
            <strong>Supabase SQL Editor</strong>, lalu klik tombol Muat Ulang di bawah ini.
          </p>
        </div>
        <button
          type="button"
          onClick={fetchSettings}
          style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
          className="px-4 py-2.5 rounded-xl text-xs font-extrabold cursor-pointer"
        >
          ↻ Muat Ulang Setelah Jalankan SQL
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {ConfirmModalComponent}

      {/* Toast */}
      {toast && (
        <div
          style={
            toast.type === 'success'
              ? { backgroundColor: '#059669', color: '#FFFFFF' }
              : { backgroundColor: '#E11D48', color: '#FFFFFF' }
          }
          className="p-3.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-between gap-3 shadow-sm"
        >
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} className="font-black cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* Header Utama & Tab Navigasi */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
              className="w-11 h-11 rounded-xl flex items-center justify-center text-xl font-black shrink-0"
            >
              🎯
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl font-extrabold text-slate-900">
                  Pusat Kontrol Tantangan Harian
                </h2>
                <span
                  style={
                    settings.is_enabled
                      ? { backgroundColor: '#7AE582', color: '#0F172A' }
                      : { backgroundColor: '#E2E8F0', color: '#475569' }
                  }
                  className="px-2.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider"
                >
                  {settings.is_enabled ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Kelola aturan Streak Presensi, Pejuang Pagi &le; {settings.early_bird_cutoff}, Hari Efektif, Bank Soal Kuis Kilat 30d, dan Pemulihan Siswa.
              </p>
            </div>
          </div>
        </div>

        {/* 5 Tab Solid */}
        <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1.5 rounded-xl">
          {[
            { id: 'pengaturan', label: '1. Kontrol & Aturan Poin' },
            { id: 'hari_efektif', label: '2. Hari Efektif & Libur' },
            {
              id: 'bank_soal',
              label: `3. Bank Soal Kuis (${questions.length || '120+'})${
                openReports.length > 0 ? ` • ${openReports.length} Laporan` : ''
              }`,
            },
            { id: 'pemulihan', label: '4. Pemulihan Siswa Bermasalah' },
            { id: 'riwayat', label: '5. Riwayat Klaim & Kelas' },
          ].map((tab) => {
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={active ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                  active ? '' : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                }`}
              >
                {tab.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* ========================================================================
          TAB 1: KONTROL & ATURAN POIN
         ======================================================================== */}
      {activeTab === 'pengaturan' && (
        <div className="space-y-5">
          {loadingSettings ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs font-bold text-slate-400">
              Memuat pengaturan...
            </div>
          ) : (
            <>
              {/* Saklar ON/OFF Per Tantangan */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
                <div className="border-b border-slate-100 pb-3 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                      Saklar Aktif / Nonaktif Setiap Modul Tantangan
                    </h3>
                    <p className="text-xs text-slate-500">
                      Matikan atau nyalakan tantangan tertentu kapan saja tanpa menghapus progres siswa.
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs font-extrabold text-slate-700">Master Fitur</span>
                    <SolidSwitch
                      checked={settings.is_enabled}
                      onChange={(v) => setSettings((p) => ({ ...p, is_enabled: v }))}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {[
                    {
                      key: 'streak_enabled',
                      title: 'Bar 1: Streak Presensi Berturut-turut',
                      desc: 'Reward poin bertingkat + Streak Freeze otomatis tiap kelipatan streak.',
                    },
                    {
                      key: 'early_bird_enabled',
                      title: `Bar 2: Pejuang Pagi (Presensi ≤ ${settings.early_bird_cutoff} WIB)`,
                      desc: 'Dihitung kumulatif per bulan untuk melatih siswa presensi tepat waktu.',
                    },
                    {
                      key: 'quiz_enabled',
                      title: `Kuis Kilat ${settings.quiz_duration_sec} Detik (Soal Acak Per Siswa)`,
                      desc: `Buka di hari efektif s/d pukul ${settings.quiz_close_time} WIB (+${settings.quiz_daily_poin} harian, +${settings.quiz_weekly_perfect_poin} mingguan).`,
                    },
                    {
                      key: 'class_challenge_enabled',
                      title: 'Kekompakan Presensi Kelas Hari Ini (0 Poin)',
                      desc: 'Tampilkan kelas dengan % presensi paling lengkap hari ini (tanpa poin & tanpa peringkat individu).',
                    },
                    {
                      key: 'show_on_student_beranda',
                      title: 'Tampilkan Kartu Ringkas di Beranda Siswa',
                      desc: 'Memudahkan siswa melihat tantangan & klaim langsung dari halaman depan.',
                    },
                    {
                      key: 'parent_panel_enabled',
                      title: 'Panel Lihat / Tutup di Beranda Orang Tua',
                      desc: 'Orang tua dapat membuka/menutup kartu progres tantangan harian ananda.',
                    },
                    {
                      key: 'morning_push_enabled',
                      title: 'Pengingat Push Pagi Pukul 06:00 WIB',
                      desc: 'Kirim pengingat otomatis tiap hari efektif pukul 06:00 WIB via pg_cron.',
                    },
                    {
                      key: 'allow_manual_sakit_izin_skip',
                      title: 'Sakit (S) / Izin (I) Resmi Tidak Memutus Streak',
                      desc: 'Hari Sakit/Izin resmi dilewati (tidak menambah & tidak mereset streak siswa).',
                    },
                    {
                      key: 'allow_manual_hadir',
                      title: 'Hitung Klik Hadir Manual Tabel Back-Office',
                      desc: 'Biarkan OFF agar hanya presensi perangkat siswa & perangkat petugas piket yang dihitung.',
                    },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-3"
                    >
                      <div>
                        <p className="text-xs font-extrabold text-slate-900">{item.title}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{item.desc}</p>
                      </div>
                      <SolidSwitch
                        checked={Boolean(settings[item.key])}
                        onChange={(v) => setSettings((p) => ({ ...p, [item.key]: v }))}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Parameter Waktu, Freeze & Batas Poin Anti-Inflasi */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                    Parameter Jam, Streak Freeze &amp; Batas Poin (Anti-Inflasi)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Seluruh angka batas di bawah ini diverifikasi ketat di sisi server saat siswa menekan tombol Klaim.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Batas Jam Pejuang Pagi (WIB)
                    </label>
                    <input
                      type="time"
                      value={settings.early_bird_cutoff}
                      onChange={(e) => setSettings((p) => ({ ...p, early_bird_cutoff: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Jam Tutup Kuis Kilat Sore (WIB)
                    </label>
                    <input
                      type="time"
                      value={settings.quiz_close_time}
                      onChange={(e) => setSettings((p) => ({ ...p, quiz_close_time: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Durasi Timer Kuis (Detik)
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={180}
                      value={settings.quiz_duration_sec}
                      onChange={(e) => setSettings((p) => ({ ...p, quiz_duration_sec: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Masa Kedaluwarsa Klaim (Hari)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={settings.claim_expiry_days}
                      onChange={(e) => setSettings((p) => ({ ...p, claim_expiry_days: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Batas Klaim Mingguan (Poin)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={settings.weekly_point_cap}
                      onChange={(e) => setSettings((p) => ({ ...p, weekly_point_cap: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Batas Klaim Bulanan (Poin)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={settings.monthly_point_cap}
                      onChange={(e) => setSettings((p) => ({ ...p, monthly_point_cap: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      +1 Freeze Tiap Kelipatan Streak
                    </label>
                    <input
                      type="number"
                      min={3}
                      max={100}
                      value={settings.freeze_every_n_streak}
                      onChange={(e) => setSettings((p) => ({ ...p, freeze_every_n_streak: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Stok Maksimum Streak Freeze
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      value={settings.freeze_max_stock}
                      onChange={(e) => setSettings((p) => ({ ...p, freeze_max_stock: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Tabel Poin Milestone Streak, Pejuang Pagi & Kuis Kilat */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Milestone Streak Presensi */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-extrabold text-slate-900">
                        Tabel Poin Streak Presensi
                      </h4>
                      <p className="text-[11px] text-slate-500">Target hari berturut-turut &rarr; hadiah poin.</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => addMilestoneRow('streak_milestones')}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer"
                    >
                      + Tambah Tingkat
                    </button>
                  </div>

                  <div className="space-y-2">
                    {(settings.streak_milestones || []).map((m, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <div className="flex-1 flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
                          <span className="text-xs font-bold text-slate-500">Streak</span>
                          <input
                            type="number"
                            min={1}
                            value={m.target}
                            onChange={(e) => updateMilestoneRow('streak_milestones', idx, 'target', e.target.value)}
                            className="w-16 px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs font-extrabold text-slate-900"
                          />
                          <span className="text-xs font-bold text-slate-500">hari =</span>
                          <input
                            type="number"
                            min={1}
                            value={m.poin}
                            onChange={(e) => updateMilestoneRow('streak_milestones', idx, 'poin', e.target.value)}
                            className="w-14 px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs font-extrabold text-emerald-700"
                          />
                          <span className="text-xs font-bold text-slate-500">poin</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeMilestoneRow('streak_milestones', idx)}
                          className="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-extrabold cursor-pointer"
                          title="Hapus baris"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Milestone Pejuang Pagi + Poin Kuis Kilat */}
                <div className="space-y-5">
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-extrabold text-slate-900">
                          Tabel Poin Pejuang Pagi (Kumulatif Per Bulan)
                        </h4>
                        <p className="text-[11px] text-slate-500">
                          Jumlah presensi &le; {settings.early_bird_cutoff} WIB dalam sebulan.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => addMilestoneRow('early_bird_milestones')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer"
                      >
                        + Tambah Tingkat
                      </button>
                    </div>

                    <div className="space-y-2">
                      {(settings.early_bird_milestones || []).map((m, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <div className="flex-1 flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
                            <span className="text-xs font-bold text-slate-500">Capai</span>
                            <input
                              type="number"
                              min={1}
                              value={m.target}
                              onChange={(e) =>
                                updateMilestoneRow('early_bird_milestones', idx, 'target', e.target.value)
                              }
                              className="w-16 px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs font-extrabold text-slate-900"
                            />
                            <span className="text-xs font-bold text-slate-500">kali/bln =</span>
                            <input
                              type="number"
                              min={1}
                              value={m.poin}
                              onChange={(e) =>
                                updateMilestoneRow('early_bird_milestones', idx, 'poin', e.target.value)
                              }
                              className="w-14 px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs font-extrabold text-emerald-700"
                            />
                            <span className="text-xs font-bold text-slate-500">poin</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeMilestoneRow('early_bird_milestones', idx)}
                            className="px-2.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-extrabold cursor-pointer"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Poin Kuis Kilat */}
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
                    <h4 className="text-sm font-extrabold text-slate-900">Hadiah Poin Kuis Kilat</h4>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                          Benar Per Pertanyaan Harian
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={settings.quiz_daily_poin}
                          onChange={(e) => setSettings((p) => ({ ...p, quiz_daily_poin: e.target.value }))}
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                          Bonus Sapu Bersih Sepekan
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={settings.quiz_weekly_perfect_poin}
                          onChange={(e) =>
                            setSettings((p) => ({ ...p, quiz_weekly_perfect_poin: e.target.value }))
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Tombol Simpan & Uji Coba Push */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={testPushNisn}
                    onChange={(e) => setTestPushNisn(e.target.value)}
                    placeholder="NISN siswa untuk tes push 06:00..."
                    className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-800 w-56"
                  />
                  <button
                    type="button"
                    disabled={sendingTestPush}
                    onClick={handleSendTestPush}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer"
                  >
                    {sendingTestPush ? 'Mengirim...' : '🔔 Tes Push Pagi'}
                  </button>
                </div>

                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={handleSaveSettings}
                  style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                  className="px-6 py-3 rounded-xl text-xs sm:text-sm font-extrabold hover:opacity-90 cursor-pointer shrink-0"
                >
                  {savingSettings ? 'Menyimpan...' : '✓ Simpan Semua Pengaturan'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ========================================================================
          TAB 2: HARI EFEKTIF & LIBUR SEKOLAH
         ======================================================================== */}
      {activeTab === 'hari_efektif' && (
        <div className="space-y-5">
          {/* Penjelasan 2 Sumber Hari Efektif */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Pengaturan Hari Efektif &amp; Hari Libur Tantangan Harian
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pada tanggal non-efektif, siswa <strong>tidak wajib presensi</strong> (streak tidak putus) dan target Kuis Kilat mingguan otomatis menyesuaikan jumlah hari efektif yang tersisa.
                </p>
              </div>
              {onNavigateMenu && (
                <button
                  type="button"
                  onClick={() => onNavigateMenu('program_sekolah')}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer shrink-0"
                >
                  📅 Buka Program Sekolah (Kalender Akademik) &rarr;
                </button>
              )}
            </div>

            {/* Pratinjau Minggu Berjalan */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold text-slate-800">
                  Status Hari Efektif Minggu Ini ({currentWeekPreview.filter((d) => d.effective).length} Hari Efektif)
                </p>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-600">Sabtu Hari Efektif:</span>
                  <SolidSwitch
                    checked={Boolean(settings.saturday_is_effective)}
                    onChange={(v) => setSettings((p) => ({ ...p, saturday_is_effective: v }))}
                  />
                  <button
                    type="button"
                    onClick={handleSaveSettings}
                    style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer"
                  >
                    Simpan
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
                {currentWeekPreview.map((d) => (
                  <div
                    key={d.tanggal}
                    className={`p-2.5 rounded-xl border text-center ${
                      d.effective
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-slate-200 border-slate-300 text-slate-700'
                    }`}
                  >
                    <p className="text-xs font-extrabold">
                      {d.label} {d.isToday ? '•' : ''}
                    </p>
                    <p className="text-[10px] opacity-80">{d.tanggal.slice(5)}</p>
                    <p className="text-[10px] font-extrabold mt-1 truncate">
                      {d.effective ? 'Efektif ✓' : d.reason || 'Libur'}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Form Tambah Cepat Hari Tidak Efektif */}
            <form
              onSubmit={handleAddHolidayRange}
              className="p-4 rounded-xl bg-white border border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Tanggal Mulai</label>
                <input
                  type="date"
                  required
                  value={holStart}
                  onChange={(e) => {
                    setHolStart(e.target.value)
                    if (holEnd < e.target.value) setHolEnd(e.target.value)
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                  Tanggal Selesai (Opsional Rentang)
                </label>
                <input
                  type="date"
                  required
                  value={holEnd}
                  min={holStart}
                  onChange={(e) => setHolEnd(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Keterangan Libur</label>
                <input
                  type="text"
                  value={holDesc}
                  onChange={(e) => setHolDesc(e.target.value)}
                  placeholder="Contoh: Rapat Dinas Guru / Libur Khusus"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900"
                />
              </div>
              <button
                type="submit"
                disabled={savingHoliday}
                style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                className="px-4 py-2.5 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer"
              >
                {savingHoliday ? 'Menyimpan...' : '+ Set Tidak Efektif'}
              </button>
            </form>
          </div>

          {/* 2 Daftar Sumber Tanggal Tidak Efektif */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100">
                <h4 className="text-sm font-extrabold text-slate-900">
                  Hari Tidak Efektif Tambahan ({customHolidays.length})
                </h4>
                <p className="text-[11px] text-slate-500">Diatur langsung dari panel Tantangan Harian ini.</p>
              </div>
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {loadingHolidays ? (
                  <div className="p-6 text-center text-xs text-slate-400">Memuat...</div>
                ) : customHolidays.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada tanggal tambahan. Gunakan formulir di atas untuk menandai hari tidak efektif.
                  </div>
                ) : (
                  customHolidays.map((h) => (
                    <div key={h.tanggal} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-extrabold text-slate-900">{h.tanggal}</p>
                        <p className="text-[11px] text-slate-500">{h.keterangan}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteHoliday(h.tanggal)}
                        className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-extrabold cursor-pointer"
                      >
                        Hapus
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100">
                <h4 className="text-sm font-extrabold text-slate-900">
                  Tersinkron Otomatis dari Kalender Akademik ({programHolidays.length})
                </h4>
                <p className="text-[11px] text-slate-500">
                  Agenda di menu Program Sekolah yang ditandai <code>Hari Tidak Efektif</code> otomatis berlaku di sini.
                </p>
              </div>
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {programHolidays.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada agenda bertanda non-efektif di Program Sekolah.
                  </div>
                ) : (
                  programHolidays.map((p) => (
                    <div key={p.id} className="px-5 py-3">
                      <p className="text-xs font-extrabold text-slate-900">{p.judul}</p>
                      <p className="text-[11px] text-slate-500">
                        {p.tanggal_mulai}
                        {p.tanggal_selesai && p.tanggal_selesai !== p.tanggal_mulai
                          ? ` s/d ${p.tanggal_selesai}`
                          : ''}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================
          TAB 3: BANK SOAL KUIS KILAT & LAPORAN KOREKSI
         ======================================================================== */}
      {activeTab === 'bank_soal' && (
        <div className="space-y-5">
          {/* Antrean Laporan Soal dari Siswa (bila ada) */}
          {openReports.length > 0 && (
            <div className="bg-white rounded-2xl border border-amber-300 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200">
                <h3 className="text-sm font-extrabold text-amber-950">
                  ⚠️ Laporan Koreksi Soal dari Siswa ({openReports.length} Perlu Ditinjau)
                </h3>
              </div>
              <div className="divide-y divide-slate-100">
                {openReports.map((rep) => {
                  const linkedQ = questions.find((q) => q.id === rep.question_id)
                  return (
                    <div
                      key={rep.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <p className="text-xs font-extrabold text-slate-900">
                          Soal: {rep.quest_quiz_questions?.pertanyaan || '-'}
                        </p>
                        <p className="text-xs text-rose-700 font-bold">
                          Laporan {rep.nama_siswa} ({rep.kelas}): &ldquo;{rep.alasan}&rdquo;
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {linkedQ && (
                          <button
                            type="button"
                            onClick={() => openEditQuestionModal(linkedQ)}
                            style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                            className="px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer"
                          >
                            Edit Soal
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleResolveReport(rep.id, 'resolved')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-extrabold cursor-pointer"
                        >
                          Selesai
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolveReport(rep.id, 'dismissed')}
                          className="px-3 py-1.5 rounded-lg bg-slate-200 text-slate-700 text-xs font-extrabold cursor-pointer"
                        >
                          Abaikan
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Toolbar Bank Soal */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Bank Soal Kuis Kilat 30 Detik ({questions.length} Soal)
                </h3>
                <p className="text-xs text-slate-500">
                  Kunci jawaban tersimpan aman di server dan tidak dapat diakses langsung oleh klien sebelum submit.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleImportQuestionsExcel}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={handleExportQuestionsExcel}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer"
                >
                  ⬇ Export / Template Excel
                </button>
                <button
                  type="button"
                  disabled={importingExcel}
                  onClick={() => excelInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
                >
                  {importingExcel ? 'Mengimpor...' : '⬆ Import Excel'}
                </button>
                <button
                  type="button"
                  onClick={openNewQuestionModal}
                  style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer"
                >
                  + Tambah Soal
                </button>
              </div>
            </div>

            {/* Filter */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <input
                type="text"
                value={qSearch}
                onChange={(e) => setQSearch(e.target.value)}
                placeholder="Cari teks pertanyaan..."
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900"
              />
              <select
                value={qTemaFilter}
                onChange={(e) => setQTemaFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-800"
              >
                <option value="ALL">Semua Tema</option>
                {TEMA_OPTIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <select
                value={qTingkatFilter}
                onChange={(e) => setQTingkatFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-800"
              >
                <option value="ALL">Semua Tingkat</option>
                <option value="7">Khusus Kelas 7</option>
                <option value="8">Khusus Kelas 8</option>
                <option value="9">Khusus Kelas 9</option>
              </select>
              <select
                value={qStatusFilter}
                onChange={(e) => setQStatusFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-800"
              >
                <option value="ALL">Semua Status ({questions.length})</option>
                <option value="ACTIVE">Aktif Saja</option>
                <option value="INACTIVE">Nonaktif Saja</option>
              </select>
            </div>
          </div>

          {/* Daftar Soal */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            {loadingQuestions ? (
              <div className="p-8 text-center text-xs font-bold text-slate-400">Memuat Bank Soal...</div>
            ) : filteredQuestions.length === 0 ? (
              <div className="p-8 text-center text-xs font-bold text-slate-500">
                Tidak ada soal yang cocok dengan filter.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
                {filteredQuestions.slice(0, 150).map((q) => {
                  const opts = Array.isArray(q.opsi) ? q.opsi : []
                  return (
                    <div key={q.id} className="p-4 sm:px-5 space-y-2 hover:bg-slate-50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            style={{ backgroundColor: '#0F3460', color: '#FFFFFF' }}
                            className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase"
                          >
                            {TEMA_OPTIONS.find((t) => t.id === q.tema)?.label || q.tema}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-extrabold text-slate-700">
                            Tingkat: {q.tingkat}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                              q.is_active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {q.is_active ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleQuestionActive(q)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                          >
                            {q.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditQuestionModal(q)}
                            className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] font-extrabold cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteQuestion(q)}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-extrabold cursor-pointer"
                          >
                            Hapus
                          </button>
                        </div>
                      </div>

                      <p className="text-xs sm:text-sm font-bold text-slate-900">{q.pertanyaan}</p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {opts.map((o) => {
                          const isKey = String(o.id).toUpperCase() === String(q.jawaban_benar).toUpperCase()
                          return (
                            <div
                              key={o.id}
                              className={`px-2.5 py-1.5 rounded-lg text-xs border ${
                                isKey
                                  ? 'bg-emerald-50 border-emerald-300 font-extrabold text-emerald-900'
                                  : 'bg-white border-slate-200 text-slate-600'
                              }`}
                            >
                              <strong>{o.id}.</strong> {o.text} {isKey ? '✓' : ''}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================
          TAB 4: PEMULIHAN & PENGECUALIAN SISWA BERMASALAH
         ======================================================================== */}
      {activeTab === 'pemulihan' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Kolom Kiri: Cari & Pilih Siswa */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">Pilih Siswa Terkendala Presensi</h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Gunakan menu ini bila HP/GPS siswa bermasalah sehingga presensi perangkat tidak tercatat atau lewat pukul {settings.early_bird_cutoff}.
              </p>
            </div>
            <input
              type="text"
              value={studentQuery}
              onChange={(e) => setStudentQuery(e.target.value)}
              placeholder="Cari nama, NISN, atau kelas..."
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900"
            />
            <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto border border-slate-100 rounded-xl">
              {matchedStudents.map((s) => {
                const isSel = selectedStudent?.nisn === s.nisn
                return (
                  <button
                    key={s.nisn}
                    type="button"
                    onClick={() => loadStudentDiagnostics(s)}
                    style={isSel ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                    className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 cursor-pointer ${
                      isSel ? '' : 'hover:bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold truncate">{s.nama_lengkap || s.nama}</p>
                      <p className={`text-[10px] ${isSel ? 'text-slate-300' : 'text-slate-500'}`}>
                        NISN {s.nisn}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold shrink-0 ${
                        isSel ? 'bg-slate-800 text-[#7AE582]' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {s.kelas || '-'}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Kolom Kanan: Diagnostik & Tindakan Pemulihan */}
          <div className="lg:col-span-2 space-y-5">
            {!selectedStudent ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs font-bold text-slate-500">
                Pilih salah satu siswa di sebelah kiri untuk melihat status streak dan memberikan pemulihan/pengecualian.
              </div>
            ) : loadingStudentDiag ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs font-bold text-slate-400">
                Memuat diagnostik tantangan {selectedStudent.nama_lengkap}...
              </div>
            ) : (
              <>
                {/* Ringkasan Snapshot Siswa */}
                <div
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="p-5 rounded-2xl flex flex-wrap items-center justify-between gap-4"
                >
                  <div>
                    <p className="text-xs font-bold text-[#7AE582]">
                      Kelas {selectedStudent.kelas} &bull; NISN {selectedStudent.nisn}
                    </p>
                    <h4 className="text-base font-extrabold text-white mt-0.5">
                      {selectedStudent.nama_lengkap || selectedStudent.nama}
                    </h4>
                  </div>
                  <div className="flex items-center gap-4 text-center">
                    <div>
                      <p className="text-[10px] uppercase text-slate-400 font-bold">Streak Saat Ini</p>
                      <p className="text-lg font-black text-white">
                        {studentSnapshot?.presensi?.current_streak ?? 0} hari
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-slate-400 font-bold">Pejuang Pagi Bln Ini</p>
                      <p className="text-lg font-black text-[#7AE582]">
                        {studentSnapshot?.presensi?.early_bird_count ?? 0}×
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-slate-400 font-bold">Stok Freeze</p>
                      <p className="text-lg font-black text-white">
                        {studentSnapshot?.presensi?.freeze_stock ?? 0}
                      </p>
                    </div>
                  </div>
                </div>

                {/* 1. Pemulihan Per Tanggal Bermasalah */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
                  <div>
                    <h4 className="text-sm font-extrabold text-slate-900">
                      A. Pulihkan Tanggal Presensi yang Bermasalah
                    </h4>
                    <p className="text-xs text-slate-500">
                      Pilih tanggal ketika perangkat siswa mengalami kendala, lalu tentukan perlakuannya terhadap Streak &amp; Pejuang Pagi.
                    </p>
                  </div>

                  <form onSubmit={handleAddExcusedDay} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Tanggal</label>
                      <input
                        type="date"
                        required
                        value={excDate}
                        onChange={(e) => setExcDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                        Mode Pemulihan
                      </label>
                      <select
                        value={excMode}
                        onChange={(e) => setExcMode(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                      >
                        <option value="skip">
                          1. Lindungi Streak Saja (Anggap Izin Teknis — Streak Tidak Putus)
                        </option>
                        <option value="count_hadir">
                          2. Hitung Presensi Sah (+1 Hari Streak Presensi)
                        </option>
                        <option value="count_early_bird">
                          3. Hitung Presensi + Pejuang Pagi (+1 Streak &amp; +1 Pejuang Pagi)
                        </option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <input
                        type="text"
                        value={excReason}
                        onChange={(e) => setExcReason(e.target.value)}
                        placeholder="Catatan alasan (mis. HP mati / error kamera di gerbang)..."
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={savingExcused}
                      style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                      className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer"
                    >
                      {savingExcused ? 'Menyimpan...' : '+ Terapkan Pemulihan'}
                    </button>
                  </form>

                  {excusedDays.length > 0 && (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                      {excusedDays.map((ed) => (
                        <div key={ed.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-slate-50">
                          <div>
                            <p className="text-xs font-extrabold text-slate-900">
                              {ed.tanggal} &bull;{' '}
                              {ed.mode === 'count_early_bird'
                                ? 'Presensi + Pejuang Pagi'
                                : ed.mode === 'count_hadir'
                                ? 'Hitung Presensi Sah'
                                : 'Lindungi Streak (Skip)'}
                            </p>
                            <p className="text-[11px] text-slate-500">{ed.alasan}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteExcusedDay(ed.id)}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 text-[11px] font-extrabold cursor-pointer"
                          >
                            Hapus
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 2. Stok Freeze & Pengecualian Khusus Siswa */}
                <form
                  onSubmit={handleSaveStudentState}
                  className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4"
                >
                  <div>
                    <h4 className="text-sm font-extrabold text-slate-900">
                      B. Penyesuaian Stok Freeze &amp; Toleransi Khusus Siswa Ini
                    </h4>
                    <p className="text-xs text-slate-500">
                      Untuk siswa dengan kendala perangkat berulang atau kebijakan khusus sekolah.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                        Stok Streak Freeze Siswa
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={studentStateRow.freeze_stock}
                        onChange={(e) =>
                          setStudentStateRow((p) => ({ ...p, freeze_stock: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                        Bonus Tambahan Hari Streak
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={studentStateRow.streak_bonus_days}
                        onChange={(e) =>
                          setStudentStateRow((p) => ({ ...p, streak_bonus_days: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                        Bonus Pejuang Pagi Bulan Ini (Hari)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={31}
                        value={studentStateRow.early_bird_bonus_days}
                        onChange={(e) =>
                          setStudentStateRow((p) => ({ ...p, early_bird_bonus_days: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                        Batas Jam Pejuang Pagi Khusus (Kosongkan = Normal)
                      </label>
                      <input
                        type="time"
                        value={studentStateRow.custom_early_bird_cutoff}
                        onChange={(e) =>
                          setStudentStateRow((p) => ({ ...p, custom_early_bird_cutoff: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                      />
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-extrabold text-slate-900">
                        Hitung Semua Presensi Sah Siswa Ini sebagai Pejuang Pagi
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Aktifkan hanya jika siswa wajib mengantre presensi di perangkat piket karena tidak membawa HP.
                      </p>
                    </div>
                    <SolidSwitch
                      checked={studentStateRow.exempt_early_bird}
                      onChange={(v) => setStudentStateRow((p) => ({ ...p, exempt_early_bird: v }))}
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingStudentState}
                      style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                      className="px-5 py-2.5 rounded-xl text-xs font-extrabold cursor-pointer"
                    >
                      {savingStudentState ? 'Menyimpan...' : 'Simpan Pengaturan Siswa'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================
          TAB 5: RIWAYAT KLAIM POIN & KEKOMPAKAN KELAS HARI INI
         ======================================================================== */}
      {activeTab === 'riwayat' && (
        <div className="space-y-5">
          {/* Kelengkapan Presensi Kelas Hari Ini */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  🏆 Kelengkapan Presensi Per Kelas Hari Ini (0 Poin Tambahan)
                </h3>
                <p className="text-xs text-slate-500">
                  Kelas peringkat teratas ditampilkan sebagai apresiasi kekompakan kelas di halaman siswa.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchClaimsAndClassStandings}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer"
              >
                ↻ Segarkan
              </button>
            </div>

            {classStandings.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada data kelas aktif.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                {classStandings.map((c, idx) => (
                  <div
                    key={c.kelas}
                    style={idx === 0 && c.hadir > 0 ? { backgroundColor: '#0F3460', color: '#FFFFFF' } : undefined}
                    className={`p-3 rounded-xl border ${
                      idx === 0 && c.hadir > 0
                        ? 'border-slate-800'
                        : 'bg-slate-50 border-slate-200 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-extrabold">Kelas {c.kelas}</span>
                      <span className="text-xs font-black">{c.pct}%</span>
                    </div>
                    <p
                      className={`text-[11px] mt-1 ${
                        idx === 0 && c.hadir > 0 ? 'text-slate-200' : 'text-slate-500'
                      }`}
                    >
                      {c.hadir} / {c.total} presensi
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Audit Log Klaim Poin Tantangan */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Log Klaim Poin Tantangan Siswa ({claims.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Mencabut klaim akan otomatis menghapus catatan poin terkait di <code>point_records</code>.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={claimSearch}
                  onChange={(e) => setClaimSearch(e.target.value)}
                  placeholder="Cari nama, NISN, kelas..."
                  className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900"
                />
                <select
                  value={claimTypeFilter}
                  onChange={(e) => setClaimTypeFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-800"
                >
                  <option value="ALL">Semua Kategori</option>
                  <option value="streak">Streak Presensi</option>
                  <option value="early_bird">Pejuang Pagi</option>
                  <option value="quiz_daily">Kuis Kilat Harian</option>
                  <option value="quiz_weekly">Sapu Bersih Kuis Mingguan</option>
                </select>
              </div>
            </div>

            {loadingClaims ? (
              <div className="p-8 text-center text-xs font-bold text-slate-400">Memuat riwayat klaim...</div>
            ) : filteredClaims.length === 0 ? (
              <div className="p-8 text-center text-xs font-bold text-slate-500">
                Belum ada riwayat klaim poin tantangan.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
                {filteredClaims.map((c) => (
                  <div
                    key={c.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          style={
                            c.status === 'claimed'
                              ? { backgroundColor: '#7AE582', color: '#0F172A' }
                              : { backgroundColor: '#E2E8F0', color: '#64748B' }
                          }
                          className="px-2 py-0.5 rounded-md text-[11px] font-black"
                        >
                          {c.status === 'claimed' ? `+${c.poin} Poin` : `Dicabut (${c.poin})`}
                        </span>
                        <p className="text-xs sm:text-sm font-extrabold text-slate-900">
                          {c.nama_siswa || c.nisn}{' '}
                          <span className="text-slate-500 font-bold">({c.kelas || '-'})</span>
                        </p>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{c.title}</p>
                      <p className="text-[11px] text-slate-400">
                        NISN {c.nisn} &bull;{' '}
                        {c.claimed_at ? new Date(c.claimed_at).toLocaleString('id-ID') : '-'}
                      </p>
                    </div>

                    {c.status === 'claimed' && (
                      <button
                        type="button"
                        disabled={revokingId === c.id}
                        onClick={() => handleRevokeClaim(c)}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-extrabold cursor-pointer shrink-0"
                      >
                        {revokingId === c.id ? 'Mencabut...' : 'Cabut Klaim'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL TAMBAH / EDIT SOAL KUIS KILAT */}
      {editingQuestion &&
        createPortal(
          <div
            className="fixed inset-0 z-[9995] cbt-fullpage-backdrop flex items-center justify-center p-4 overflow-y-auto"
            onClick={(e) => e.target === e.currentTarget && setEditingQuestion(null)}
          >
            <form
              onSubmit={handleSaveQuestion}
              className="bg-white w-full max-w-xl rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto"
            >
              <div
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="px-5 py-4 flex items-center justify-between"
              >
                <h3 className="text-sm sm:text-base font-extrabold text-white">
                  {editingQuestion.id ? 'Edit Soal Kuis Kilat' : 'Tambah Soal Kuis Kilat Baru'}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingQuestion(null)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-200 text-sm font-bold cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="p-5 space-y-3.5 max-h-[78dvh] overflow-y-auto">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Tema Soal</label>
                    <select
                      value={editingQuestion.tema}
                      onChange={(e) => setEditingQuestion((p) => ({ ...p, tema: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    >
                      {TEMA_OPTIONS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      Target Tingkat Kelas
                    </label>
                    <select
                      value={editingQuestion.tingkat}
                      onChange={(e) => setEditingQuestion((p) => ({ ...p, tingkat: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-900"
                    >
                      {TINGKAT_OPTIONS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Pertanyaan</label>
                  <textarea
                    rows={3}
                    required
                    value={editingQuestion.pertanyaan}
                    onChange={(e) => setEditingQuestion((p) => ({ ...p, pertanyaan: e.target.value }))}
                    placeholder="Tulis pertanyaan singkat yang dapat dibaca & dijawab dalam 30 detik..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {['A', 'B', 'C', 'D'].map((letter) => (
                    <div key={letter}>
                      <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                        Pilihan {letter}
                      </label>
                      <input
                        type="text"
                        required
                        value={editingQuestion[`opsi${letter}`]}
                        onChange={(e) =>
                          setEditingQuestion((p) => ({ ...p, [`opsi${letter}`]: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3 items-center">
                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">Kunci Jawaban</label>
                    <select
                      value={editingQuestion.jawaban_benar}
                      onChange={(e) =>
                        setEditingQuestion((p) => ({ ...p, jawaban_benar: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-300 text-xs font-extrabold text-emerald-900"
                    >
                      <option value="A">Pilihan A</option>
                      <option value="B">Pilihan B</option>
                      <option value="C">Pilihan C</option>
                      <option value="D">Pilihan D</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between pt-4">
                    <span className="text-xs font-extrabold text-slate-700">Status Soal Aktif</span>
                    <SolidSwitch
                      checked={editingQuestion.is_active}
                      onChange={(v) => setEditingQuestion((p) => ({ ...p, is_active: v }))}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    Pembahasan Singkat (Ditampilkan Setelah Siswa Selesai)
                  </label>
                  <textarea
                    rows={2}
                    value={editingQuestion.pembahasan}
                    onChange={(e) => setEditingQuestion((p) => ({ ...p, pembahasan: e.target.value }))}
                    placeholder="Penjelasan singkat mengapa kunci jawaban tersebut benar..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs font-semibold text-slate-900"
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingQuestion(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingQuestion}
                  style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                  className="px-5 py-2 rounded-xl text-xs font-extrabold cursor-pointer"
                >
                  {savingQuestion ? 'Menyimpan...' : '✓ Simpan Soal'}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  )
}
