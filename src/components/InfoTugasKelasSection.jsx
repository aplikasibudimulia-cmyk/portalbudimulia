import { useState, useEffect, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { getTodayWIB } from '../utils/dateUtils'
import {
  AGENDA_JENIS_OPTIONS,
  AGENDA_JENIS_BY_ID,
  getDaysDiffFromTodayWIB,
  getOffsetDateWIB,
  formatAgendaFullDate,
  buildAgendaHeadline,
  getCountdownMeta,
} from '../utils/agendaKelasUtils'

export default function InfoTugasKelasSection({
  kelas,
  activeTa = null,
  studentData = null,
  isOrangTua = false,
  isGuruOrAdmin = false,
  guruSession = null,
  mapelOptions = [],
  onUpcomingCountChange = null,
}) {
  const nisn = studentData?.nisn ? String(studentData.nisn).trim() : ''
  const taId = activeTa?.id || studentData?.tahun_ajaran_id || null

  const [agendas, setAgendas] = useState([])
  const [doneIds, setDoneIds] = useState(() => new Set())
  const [sekretarisList, setSekretarisList] = useState([]) // [{ id, siswa_nisn, nama, kelas }]
  const [allMapels, setAllMapels] = useState([])
  const [loading, setLoading] = useState(true)
  const [tableMissing, setTableMissing] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [togglingId, setTogglingId] = useState(null)

  // Filter daftar
  const [timeFilter, setTimeFilter] = useState('upcoming') // 'upcoming' | 'past'
  const [jenisFilter, setJenisFilter] = useState('ALL')

  // Modal Tambah / Edit Agenda
  const [formOpen, setFormOpen] = useState(false)
  const [editingItem, setEditingItem] = useState(null)
  const [formJenis, setFormJenis] = useState('tugas')
  const [formMapel, setFormMapel] = useState('')
  const [formCustomMapel, setFormCustomMapel] = useState('')
  const [formTanggal, setFormTanggal] = useState(() => getOffsetDateWIB(1))
  const [formJudul, setFormJudul] = useState('')
  const [formCatatan, setFormCatatan] = useState('')
  const [formSaving, setFormSaving] = useState(false)
  const [deletingId, setDeletingId] = useState(null)

  // Modal Atur Sekretaris Kelas (khusus Wali Kelas / Guru / Admin)
  const [sekModalOpen, setSekModalOpen] = useState(false)
  const [classStudents, setClassStudents] = useState([])
  const [classStudentsLoading, setClassStudentsLoading] = useState(false)
  const [sekSearch, setSekSearch] = useState('')
  const [sekBusyNisn, setSekBusyNisn] = useState(null)

  const showToast = (type, text) => {
    setFeedback({ type, text })
    window.setTimeout(() => {
      setFeedback(prev => (prev?.text === text ? null : prev))
    }, 4200)
  }

  const fetchAll = useCallback(async () => {
    if (!kelas) {
      setLoading(false)
      return
    }
    setLoading(true)
    setTableMissing(false)
    try {
      const [agendaRes, sekRes, doneRes, mapelRes] = await Promise.all([
        supabase
          .from('agenda_kelas')
          .select('*')
          .ilike('kelas', String(kelas).trim())
          .order('tanggal', { ascending: true })
          .order('created_at', { ascending: false })
          .limit(300),
        (taId
          ? supabase
              .from('sekretaris_kelas')
              .select('id, siswa_nisn, kelas, tahun_ajaran_id')
              .ilike('kelas', String(kelas).trim())
              .or(`tahun_ajaran_id.eq.${taId},tahun_ajaran_id.is.null`)
          : supabase
              .from('sekretaris_kelas')
              .select('id, siswa_nisn, kelas, tahun_ajaran_id')
              .ilike('kelas', String(kelas).trim())
        ).then(r => r).catch(() => ({ data: [] })),
        nisn
          ? supabase
              .from('agenda_kelas_selesai')
              .select('agenda_id')
              .eq('siswa_nisn', nisn)
              .then(r => r)
              .catch(() => ({ data: [] }))
          : Promise.resolve({ data: [] }),
        supabase
          .from('mata_pelajaran')
          .select('nama')
          .order('nama', { ascending: true })
          .then(r => r)
          .catch(() => ({ data: [] })),
      ])

      if (agendaRes.error) {
        const msg = String(agendaRes.error.message || '').toLowerCase()
        if (agendaRes.error.code === '42P01' || msg.includes('does not exist') || msg.includes('relation')) {
          setTableMissing(true)
          setAgendas([])
          return
        }
        throw agendaRes.error
      }

      const agendaList = agendaRes.data || []
      setAgendas(agendaList)

      const nextDone = new Set((doneRes?.data || []).map(d => d.agenda_id))
      setDoneIds(nextDone)

      // Hitung jumlah agenda mendatang (belum lewat) untuk badge tab
      if (typeof onUpcomingCountChange === 'function') {
        const todayStr = getTodayWIB()
        const upcomingCount = agendaList.filter(a => {
          const diff = getDaysDiffFromTodayWIB(a.tanggal, todayStr)
          if (diff < 0) return false
          return !nextDone.has(a.id)
        }).length
        onUpcomingCountChange(upcomingCount)
      }

      // Resolve nama Sekretaris Kelas
      const sekRows = sekRes?.data || []
      if (sekRows.length > 0) {
        const sekNisns = Array.from(new Set(sekRows.map(s => String(s.siswa_nisn).trim()).filter(Boolean)))
        const { data: spRows } = await supabase
          .from('siswa_permanent')
          .select('nisn, nama_lengkap')
          .in('nisn', sekNisns)
        const nameMap = new Map((spRows || []).map(p => [String(p.nisn).trim(), p.nama_lengkap]))
        setSekretarisList(
          sekRows.map(s => ({
            ...s,
            siswa_nisn: String(s.siswa_nisn).trim(),
            nama: nameMap.get(String(s.siswa_nisn).trim()) || s.siswa_nisn,
          }))
        )
      } else {
        setSekretarisList([])
      }

      // Gabungkan opsi mapel dari jadwal kelas + tabel mata_pelajaran
      const mergedMapelSet = new Set()
      ;(mapelOptions || []).forEach(m => {
        if (m && String(m).trim()) mergedMapelSet.add(String(m).trim())
      })
      ;(mapelRes?.data || []).forEach(m => {
        if (m?.nama && String(m.nama).trim()) mergedMapelSet.add(String(m.nama).trim())
      })
      setAllMapels(Array.from(mergedMapelSet).sort((a, b) => a.localeCompare(b)))
    } catch (err) {
      showToast('error', err?.message || 'Gagal memuat Info Tugas & Ulangan.')
    } finally {
      setLoading(false)
    }
  }, [kelas, taId, nisn, mapelOptions, onUpcomingCountChange])

  useEffect(() => {
    fetchAll()
  }, [fetchAll])

  // Apakah user saat ini Sekretaris Kelas resmi atau Guru/Admin?
  const isCurrentUserSekretaris = useMemo(() => {
    if (!nisn || isOrangTua) return false
    return sekretarisList.some(s => s.siswa_nisn === nisn)
  }, [sekretarisList, nisn, isOrangTua])

  const canManageItems = isGuruOrAdmin || isCurrentUserSekretaris
  const canManageSekretaris = isGuruOrAdmin

  // Bagi daftar menjadi Akan Datang & Riwayat
  const { upcomingList, pastList } = useMemo(() => {
    const todayStr = getTodayWIB()
    const up = []
    const past = []
    agendas.forEach(item => {
      const diff = getDaysDiffFromTodayWIB(item.tanggal, todayStr)
      if (diff >= 0) up.push(item)
      else past.push(item)
    })
    past.sort((a, b) => String(b.tanggal).localeCompare(String(a.tanggal)))
    return { upcomingList: up, pastList: past }
  }, [agendas])

  const displayedList = useMemo(() => {
    const base = timeFilter === 'upcoming' ? upcomingList : pastList
    if (jenisFilter === 'ALL') return base
    return base.filter(x => x.jenis === jenisFilter)
  }, [timeFilter, upcomingList, pastList, jenisFilter])

  // Toggle "Sudah Selesai ✓" pribadi siswa
  const handleToggleDone = async (item) => {
    if (!nisn || isOrangTua || isGuruOrAdmin || togglingId) return
    const currentlyDone = doneIds.has(item.id)
    setTogglingId(item.id)

    // Optimistic update
    const nextSet = new Set(doneIds)
    if (currentlyDone) nextSet.delete(item.id)
    else nextSet.add(item.id)
    setDoneIds(nextSet)

    try {
      if (currentlyDone) {
        const { error } = await supabase
          .from('agenda_kelas_selesai')
          .delete()
          .eq('agenda_id', item.id)
          .eq('siswa_nisn', nisn)
        if (error) throw error
      } else {
        const { error } = await supabase
          .from('agenda_kelas_selesai')
          .upsert(
            {
              agenda_id: item.id,
              siswa_nisn: nisn,
              completed_at: new Date().toISOString(),
            },
            { onConflict: 'agenda_id,siswa_nisn' }
          )
        if (error) throw error
      }

      if (typeof onUpcomingCountChange === 'function') {
        const todayStr = getTodayWIB()
        const rem = agendas.filter(a => getDaysDiffFromTodayWIB(a.tanggal, todayStr) >= 0 && !nextSet.has(a.id)).length
        onUpcomingCountChange(rem)
      }
    } catch (err) {
      setDoneIds(doneIds) // rollback
      showToast('error', err?.message || 'Gagal memperbarui status selesai.')
    } finally {
      setTogglingId(null)
    }
  }

  // Buka Form Tambah / Edit
  const openAddForm = () => {
    setEditingItem(null)
    setFormJenis('tugas')
    setFormMapel(allMapels[0] || 'Umum / Kelas')
    setFormCustomMapel('')
    setFormTanggal(getOffsetDateWIB(1))
    setFormJudul('')
    setFormCatatan('')
    setFormOpen(true)
  }

  const openEditForm = (item) => {
    setEditingItem(item)
    setFormJenis(item.jenis || 'tugas')
    const inList = allMapels.includes(item.mapel) || item.mapel === 'Umum / Kelas'
    setFormMapel(inList ? item.mapel : '__CUSTOM__')
    setFormCustomMapel(inList ? '' : (item.mapel || ''))
    setFormTanggal(item.tanggal || getOffsetDateWIB(1))
    setFormJudul(item.judul || '')
    setFormCatatan(item.catatan || '')
    setFormOpen(true)
  }

  const handleSaveForm = async (e) => {
    e.preventDefault()
    if (!canManageItems || formSaving) return
    const resolvedMapel =
      formMapel === '__CUSTOM__'
        ? formCustomMapel.trim()
        : (formMapel || (formJenis === 'info' ? 'Umum / Kelas' : '')).trim()

    if (!resolvedMapel) {
      showToast('error', 'Pilih atau ketik nama mata pelajaran terlebih dahulu.')
      return
    }
    if (!formTanggal) {
      showToast('error', 'Tanggal pelaksanaan / deadline wajib diisi.')
      return
    }

    setFormSaving(true)
    try {
      const creatorRole = isGuruOrAdmin
        ? (guruSession ? 'wali_kelas' : 'admin')
        : 'sekretaris'
      const creatorName = isGuruOrAdmin
        ? (guruSession?.nama_guru || 'Admin Sekolah')
        : (studentData?.nama_lengkap || studentData?.nama || 'Sekretaris Kelas')

      const payload = {
        kelas: String(kelas).trim(),
        tahun_ajaran_id: taId || null,
        jenis: formJenis,
        mapel: resolvedMapel,
        tanggal: formTanggal,
        judul: formJudul.trim() || null,
        catatan: formCatatan.trim() || null,
        updated_at: new Date().toISOString(),
      }

      if (editingItem?.id) {
        const { error } = await supabase
          .from('agenda_kelas')
          .update(payload)
          .eq('id', editingItem.id)
        if (error) throw error
        showToast('success', 'Info tugas/ulangan berhasil diperbarui!')
      } else {
        const { error } = await supabase
          .from('agenda_kelas')
          .insert({
            ...payload,
            created_by_nisn: isGuruOrAdmin ? null : (nisn || null),
            created_by_nama: creatorName,
            created_by_role: creatorRole,
          })
        if (error) throw error
        showToast('success', 'Info baru berhasil ditambahkan untuk seluruh kelas!')
      }

      setFormOpen(false)
      setEditingItem(null)
      await fetchAll()
    } catch (err) {
      showToast('error', err?.message || 'Gagal menyimpan info tugas.')
    } finally {
      setFormSaving(false)
    }
  }

  const handleDeleteAgenda = async (item) => {
    if (!canManageItems || deletingId) return
    if (!window.confirm(`Hapus "${buildAgendaHeadline(item)}"?`)) return
    setDeletingId(item.id)
    try {
      const { error } = await supabase.from('agenda_kelas').delete().eq('id', item.id)
      if (error) throw error
      showToast('success', 'Info tugas/ulangan dihapus.')
      await fetchAll()
    } catch (err) {
      showToast('error', err?.message || 'Gagal menghapus info.')
    } finally {
      setDeletingId(null)
    }
  }

  // Kelola Sekretaris Kelas (khusus Wali Kelas / Guru / Admin)
  const openSekretarisModal = async () => {
    setSekModalOpen(true)
    setSekSearch('')
    setClassStudentsLoading(true)
    try {
      let q = supabase
        .from('enrollment')
        .select('nisn, kelas, siswa_permanent(nama_lengkap)')
        .ilike('kelas', String(kelas).trim())
      if (taId) q = q.eq('tahun_ajaran_id', taId)
      const { data } = await q
      const mapped = (data || [])
        .map(row => ({
          nisn: String(row.nisn || '').trim(),
          nama: row.siswa_permanent?.nama_lengkap || String(row.nisn || ''),
          kelas: row.kelas,
        }))
        .filter(x => x.nisn)
        .sort((a, b) => a.nama.localeCompare(b.nama))
      setClassStudents(mapped)
    } finally {
      setClassStudentsLoading(false)
    }
  }

  const handleToggleSekretaris = async (student) => {
    if (!canManageSekretaris || sekBusyNisn) return
    const existing = sekretarisList.find(s => s.siswa_nisn === student.nisn)
    setSekBusyNisn(student.nisn)
    try {
      if (existing) {
        const { error } = await supabase.from('sekretaris_kelas').delete().eq('id', existing.id)
        if (error) throw error
        showToast('success', `${student.nama} dilepas dari Sekretaris Kelas ${kelas}.`)
      } else {
        const { error } = await supabase.from('sekretaris_kelas').insert({
          kelas: String(kelas).trim(),
          siswa_nisn: student.nisn,
          tahun_ajaran_id: taId || null,
          ditunjuk_oleh: guruSession?.nama_guru || 'Admin',
        })
        if (error) throw error
        showToast('success', `${student.nama} ditunjuk sebagai Sekretaris Kelas ${kelas}!`)
      }
      await fetchAll()
    } catch (err) {
      showToast('error', err?.message || 'Gagal memperbarui Sekretaris Kelas.')
    } finally {
      setSekBusyNisn(null)
    }
  }

  const activeJenisMeta = AGENDA_JENIS_BY_ID[formJenis] || AGENDA_JENIS_OPTIONS[0]
  const previewMapel = formMapel === '__CUSTOM__' ? (formCustomMapel.trim() || 'Mapel') : (formMapel || 'Mapel')
  const previewHeadline = buildAgendaHeadline({ jenis: formJenis, mapel: previewMapel, judul: formJudul })

  const filteredClassStudents = useMemo(() => {
    const q = sekSearch.trim().toLowerCase()
    if (!q) return classStudents
    return classStudents.filter(s => s.nama.toLowerCase().includes(q) || s.nisn.includes(q))
  }, [classStudents, sekSearch])

  return (
    <div className="space-y-3.5 animate-fade-in">
      {/* Header Banner Flat Solid eBudiMulia */}
      <div
        style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
        className="rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
              className="px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider"
            >
              KELAS {kelas || '-'}
            </span>
            {isCurrentUserSekretaris && (
              <span
                style={{ backgroundColor: '#FFD84D', color: '#0F172A' }}
                className="px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider"
              >
                ✍️ Anda Sekretaris Kelas
              </span>
            )}
            {isOrangTua && (
              <span
                style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }}
                className="px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider"
              >
                Pantauan Orang Tua
              </span>
            )}
          </div>
          <h3 className="text-base sm:text-lg font-extrabold text-white mt-1.5 leading-snug">
            Info Tugas, PR &amp; Ulangan Kelas
          </h3>
          <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5 leading-relaxed">
            {sekretarisList.length > 0
              ? `Dikelola Sekretaris Kelas: ${sekretarisList.map(s => s.nama).join(', ')} • Pengingat otomatis H-2 & H-1 pukul 18.00 WIB`
              : 'Pengingat otomatis H-2 & H-1 pukul 18.00 WIB untuk tugas yang belum dicentang selesai.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {canManageSekretaris && (
            <button
              type="button"
              onClick={openSekretarisModal}
              style={{ backgroundColor: '#F9F7F7', color: '#1A1A2E' }}
              className="px-3.5 py-2 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer"
            >
              👥 Sekretaris ({sekretarisList.length})
            </button>
          )}
          {canManageItems && (
            <button
              type="button"
              onClick={openAddForm}
              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
              className="px-4 py-2 rounded-xl text-xs font-black hover:opacity-90 cursor-pointer"
            >
              + Tambah Info
            </button>
          )}
        </div>
      </div>

      {/* Toast Feedback */}
      {feedback && (
        <div
          className={`bg-white border border-slate-200 border-l-4 rounded-xl px-4 py-2.5 text-xs font-bold ${
            feedback.type === 'error' ? 'border-l-[#E94560] text-red-700' : 'border-l-[#7AE582] text-slate-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {tableMissing ? (
        <div className="bg-white border border-slate-200 border-l-4 border-l-[#FF9248] rounded-2xl p-5 space-y-1.5">
          <p className="text-sm font-extrabold text-slate-900">Fitur Info Tugas Belum Diaktifkan di Database</p>
          <p className="text-xs text-slate-600 leading-relaxed">
            Admin perlu menjalankan file SQL <code className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[11px]">supabase/migrations/20261230_info_tugas_sekretaris.sql</code> di Supabase SQL Editor.
          </p>
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTimeFilter('upcoming')}
                style={timeFilter === 'upcoming' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  timeFilter === 'upcoming' ? 'border-[#1A1A2E]' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                Akan Datang ({upcomingList.length})
              </button>
              <button
                type="button"
                onClick={() => setTimeFilter('past')}
                style={timeFilter === 'past' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  timeFilter === 'past' ? 'border-[#1A1A2E]' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                Riwayat ({pastList.length})
              </button>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setJenisFilter('ALL')}
                style={jenisFilter === 'ALL' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                  jenisFilter === 'ALL' ? 'border-[#1A1A2E]' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                Semua
              </button>
              {AGENDA_JENIS_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setJenisFilter(opt.id)}
                  style={jenisFilter === opt.id ? { backgroundColor: opt.bg, color: opt.fg, borderColor: '#1A1A2E' } : undefined}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                    jenisFilter === opt.id ? '' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {opt.icon} {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>

          {/* Daftar Agenda */}
          {loading ? (
            <div className="py-12 flex justify-center">
              <div className="w-7 h-7 border-3 border-slate-200 border-t-slate-900 rounded-full animate-spin" />
            </div>
          ) : displayedList.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl py-12 px-5 text-center space-y-1.5">
              <p className="text-2xl">📚</p>
              <p className="text-sm font-extrabold text-slate-800">
                {timeFilter === 'upcoming'
                  ? 'Belum ada tugas, PR, atau ulangan terdekat'
                  : 'Belum ada riwayat tugas atau ulangan'}
              </p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                {canManageItems
                  ? 'Klik "+ Tambah Info" di atas untuk mencatat PR, ulangan, atau perlengkapan yang perlu dibawa kelas.'
                  : 'Jika Sekretaris Kelas atau Wali Kelas mencatat tugas/ulangan baru, infonya akan langsung muncul di sini.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {displayedList.map(item => {
                const jMeta = AGENDA_JENIS_BY_ID[item.jenis] || AGENDA_JENIS_OPTIONS[0]
                const isDone = doneIds.has(item.id)
                const cd = getCountdownMeta(item.tanggal, isDone)
                const headline = buildAgendaHeadline(item)

                return (
                  <div
                    key={item.id}
                    className={`bg-white border border-slate-200 border-l-4 rounded-2xl p-4 transition-opacity ${
                      isDone ? 'border-l-[#7AE582] opacity-80' : ''
                    }`}
                    style={!isDone ? { borderLeftColor: jMeta.bg } : undefined}
                  >
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        {/* Badges Baris Atas */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            style={{ backgroundColor: jMeta.bg, color: jMeta.fg }}
                            className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wide"
                          >
                            {jMeta.icon} {jMeta.shortLabel}
                          </span>
                          <span
                            style={{ backgroundColor: cd.bg, color: cd.fg }}
                            className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wide"
                          >
                            {cd.label}
                          </span>
                          {isOrangTua && !isDone && timeFilter === 'upcoming' && (
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold">
                              Belum dicentang selesai oleh anak
                            </span>
                          )}
                        </div>

                        {/* Judul Utama */}
                        <h4 className={`text-sm sm:text-base font-extrabold leading-snug ${isDone ? 'line-through text-slate-500' : 'text-slate-900'}`}>
                          {headline}
                        </h4>

                        {/* Tanggal */}
                        <p className="text-xs font-bold text-slate-600">
                          📅 {jMeta.datePrefix}: <span className="text-slate-900">{formatAgendaFullDate(item.tanggal)}</span>
                        </p>

                        {/* Tambahan Info / Catatan */}
                        {item.catatan && item.catatan.trim() && (
                          <div className="mt-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 leading-relaxed whitespace-pre-line">
                            {item.catatan.trim()}
                          </div>
                        )}

                        {/* Meta Penginput */}
                        <p className="text-[10px] font-semibold text-slate-400 pt-0.5">
                          Dicatat oleh {item.created_by_nama || 'Sekretaris Kelas'}
                          {item.created_by_role === 'wali_kelas'
                            ? ' (Wali Kelas)'
                            : item.created_by_role === 'admin'
                              ? ' (Admin)'
                              : ' (Sekretaris)'}
                        </p>
                      </div>

                      {/* Tombol Aksi Kanan */}
                      <div className="flex flex-col items-end gap-2 shrink-0">
                        {/* Ceklist Selesai Khusus Siswa */}
                        {!isOrangTua && !isGuruOrAdmin && nisn && (
                          <button
                            type="button"
                            disabled={togglingId === item.id}
                            onClick={() => handleToggleDone(item)}
                            style={
                              isDone
                                ? { backgroundColor: '#7AE582', color: '#0F172A' }
                                : { backgroundColor: '#1A1A2E', color: '#F9F7F7' }
                            }
                            className="px-3 py-1.5 rounded-xl text-xs font-extrabold hover:opacity-90 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                          >
                            {isDone ? '✓ Selesai (Batal)' : '○ Tandai Selesai'}
                          </button>
                        )}

                        {/* Edit / Hapus Khusus Sekretaris / Wali Kelas / Admin */}
                        {canManageItems && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditForm(item)}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === item.id}
                              onClick={() => handleDeleteAgenda(item)}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-red-600 hover:text-white text-red-600 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-40"
                            >
                              Hapus
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* ═══════════════ MODAL FORM TAMBAH / EDIT INFO TUGAS ═══════════════ */}
      {formOpen && createPortal(
        <div
          className="fixed inset-0 z-[9995] bg-slate-950/65 flex items-center justify-center p-4"
          onClick={() => !formSaving && setFormOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[90dvh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="px-5 py-4 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-extrabold text-white">
                  {editingItem ? 'Edit Info Tugas / Ulangan' : 'Tambah Info Tugas / Ulangan'}
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Kelas {kelas} • Tampil otomatis di akun Siswa &amp; Orang Tua
                </p>
              </div>
              <button
                type="button"
                disabled={formSaving}
                onClick={() => setFormOpen(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white font-black text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Jenis (Dropdown + Quick Chips) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-extrabold text-slate-800 mb-1">Jenis Info *</label>
                  <select
                    value={formJenis}
                    onChange={e => {
                      const next = e.target.value
                      setFormJenis(next)
                      if (next === 'info' && !formMapel) setFormMapel('Umum / Kelas')
                    }}
                    className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 focus:border-slate-900 rounded-xl text-xs font-bold text-slate-900 outline-none"
                  >
                    {AGENDA_JENIS_OPTIONS.map(opt => (
                      <option key={opt.id} value={opt.id}>
                        {opt.icon} {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-extrabold text-slate-800 mb-1">
                    {activeJenisMeta.datePrefix} *
                  </label>
                  <input
                    type="date"
                    required
                    value={formTanggal}
                    onChange={e => setFormTanggal(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 focus:border-slate-900 rounded-xl text-xs font-bold text-slate-900 outline-none"
                  />
                </div>
              </div>

              {/* Mata Pelajaran */}
              <div>
                <label className="block font-extrabold text-slate-800 mb-1">Mata Pelajaran *</label>
                <select
                  value={formMapel}
                  onChange={e => setFormMapel(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-300 focus:border-slate-900 rounded-xl text-xs font-bold text-slate-900 outline-none"
                >
                  {allMapels.map(m => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                  <option value="Umum / Kelas">Umum / Kelas</option>
                  <option value="__CUSTOM__">+ Ketik Mapel Lainnya...</option>
                </select>
                {formMapel === '__CUSTOM__' && (
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={formCustomMapel}
                    onChange={e => setFormCustomMapel(e.target.value)}
                    placeholder="Ketik nama mata pelajaran..."
                    className="w-full mt-2 px-3 py-2 bg-white border border-slate-300 focus:border-slate-900 rounded-xl text-xs font-semibold text-slate-900 outline-none"
                  />
                )}
              </div>

              {/* Judul / Topik Singkat (Opsional) */}
              <div>
                <label className="block font-extrabold text-slate-800 mb-1">
                  Topik / Judul Singkat <span className="font-normal text-slate-400">(opsional)</span>
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={formJudul}
                  onChange={e => setFormJudul(e.target.value)}
                  placeholder={formJenis === 'info' ? 'Mis. Seragam Olahraga / Kerja Bakti' : 'Mis. Bab 3 Persamaan Linear / PH 2'}
                  className="w-full px-3 py-2 bg-slate-50 focus:bg-white border border-slate-300 focus:border-slate-900 rounded-xl text-xs text-slate-900 outline-none"
                />
              </div>

              {/* Tambahan Info / Catatan */}
              <div>
                <label className="block font-extrabold text-slate-800 mb-1">
                  Tambahan Info / Perlengkapan <span className="font-normal text-slate-400">(opsional)</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={480}
                  value={formCatatan}
                  onChange={e => setFormCatatan(e.target.value)}
                  placeholder={activeJenisMeta.placeholderCatatan}
                  className="w-full px-3 py-2.5 bg-slate-50 focus:bg-white border border-slate-300 focus:border-slate-900 rounded-xl text-xs text-slate-900 outline-none resize-none"
                />
              </div>

              {/* Live Preview */}
              <div
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 border-l-4 space-y-1"
                style={{ borderLeftColor: activeJenisMeta.bg }}
              >
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                  Pratinjau Tampilan di Siswa &amp; Orang Tua
                </p>
                <p className="text-sm font-extrabold text-slate-900">{previewHeadline}</p>
                <p className="text-xs font-bold text-slate-600">
                  📅 {activeJenisMeta.datePrefix}: {formatAgendaFullDate(formTanggal)}
                </p>
                {formCatatan.trim() && (
                  <p className="text-xs text-slate-700 pt-0.5">{formCatatan.trim()}</p>
                )}
              </div>

              <div className="flex gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={formSaving}
                  onClick={() => setFormOpen(false)}
                  className="px-4 py-2.5 bg-white border border-slate-300 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="flex-1 py-2.5 font-extrabold rounded-xl hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {formSaving ? 'Menyimpan...' : (editingItem ? 'Simpan Perubahan' : 'Terbitkan ke Kelas')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ═══════════════ MODAL ATUR SEKRETARIS KELAS (WALI KELAS / ADMIN) ═══════════════ */}
      {sekModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[9995] bg-slate-950/65 flex items-center justify-center p-4"
          onClick={() => setSekModalOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[85dvh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="px-5 py-4 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-extrabold text-white">Atur Sekretaris Kelas {kelas}</h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Siswa terpilih dapat menambah, mengedit, &amp; menghapus Info Tugas kelas ini
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSekModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white font-black text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-3.5 bg-slate-50 border-b border-slate-200 shrink-0">
              <input
                type="text"
                value={sekSearch}
                onChange={e => setSekSearch(e.target.value)}
                placeholder="Cari nama atau NISN siswa di kelas ini..."
                className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-slate-900 rounded-xl text-xs text-slate-800 outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {classStudentsLoading ? (
                <div className="py-10 flex justify-center">
                  <div className="w-6 h-6 border-3 border-slate-200 border-t-slate-900 rounded-full animate-spin" />
                </div>
              ) : filteredClassStudents.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-400">Tidak ada siswa ditemukan di kelas ini.</p>
              ) : (
                filteredClassStudents.map(st => {
                  const isSek = sekretarisList.some(s => s.siswa_nisn === st.nisn)
                  return (
                    <div key={st.nisn} className="px-4 py-3 flex items-center justify-between gap-2 hover:bg-slate-50">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{st.nama}</p>
                        <p className="text-[10px] text-slate-500 font-mono">NISN {st.nisn}</p>
                      </div>
                      <button
                        type="button"
                        disabled={sekBusyNisn === st.nisn}
                        onClick={() => handleToggleSekretaris(st)}
                        style={
                          isSek
                            ? { backgroundColor: '#7AE582', color: '#0F172A' }
                            : { backgroundColor: '#1A1A2E', color: '#F9F7F7' }
                        }
                        className="px-3 py-1.5 rounded-lg text-[11px] font-extrabold hover:opacity-90 cursor-pointer shrink-0 disabled:opacity-50"
                      >
                        {sekBusyNisn === st.nisn ? '...' : (isSek ? '✓ Sekretaris' : '+ Jadikan')}
                      </button>
                    </div>
                  )
                })
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setSekModalOpen(false)}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="px-4 py-2 rounded-xl text-xs font-bold hover:opacity-90 cursor-pointer"
              >
                Selesai
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
