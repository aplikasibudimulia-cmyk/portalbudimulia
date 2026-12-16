import React, { useState, useEffect, useMemo, useRef } from 'react'
import { useThemeMode } from './ThemeModeToggle'
import {
  getEkskulKriteriaKey,
  saveKriteriaEkskul,
  saveNilaiEkskulBatch,
  getBestEkskulMatch,
  DEFAULT_KRITERIA_PRAMUKA,
  DEFAULT_KRITERIA_UMUM
} from '../utils/ekskulService'

/**
 * EkskulWorkspacePanel
 * Ruang penilaian terfokus per Ekskul:
 * - Pembina Guru Sekolah hanya melihat ekskul yang ditugaskan kepadanya.
 * - Koordinator Ekskul Utama (mis. Gunnes G. Turnip) menangani semua ekskul pelatih luar (tanpa tag pembina guru).
 * - Admin / Kurikulum dapat memantau dan mengisi seluruh ekskul.
 * - Mendukung pemilihan Periode (Akhir Semester vs PSTS) + Sub-Tab khusus "Atur Kriteria Predikat [Nama Ekskul]".
 */
export default function EkskulWorkspacePanel({
  session,
  activeTa,
  selectedSemesterId,
  semesters = [],
  onChangeSemester,
  periode = 'sas', // 'sas' | 'pts'
  onChangePeriode,
  masterEkskul = [],
  allStudents = [],
  allNilaiMap = {},       // Nilai periode aktif ('sas' atau 'pts')
  ptsReferenceMap = {},   // Nilai + keanggotaan PSTS (untuk roster & referensi saat isi Akhir Semester)
  kriteriaPramuka = DEFAULT_KRITERIA_PRAMUKA,
  kriteriaUmum = DEFAULT_KRITERIA_UMUM,
  kriteriaByEkskul = {},
  onKriteriaUpdated,
  onNilaiUpdated,
  koordinatorSetting = { guru_id: '', nama: '' },
  isAdminOrKurikulum = false,
  isKoordinatorEkskul = false,
  initialEkskulId = '',
  isFullscreen = false,
  onToggleFullscreen,
  onUnsavedKriteriaChange,
  onAlert
}) {
  const { isDark } = useThemeMode()
  const [selectedEkskulId, setSelectedEkskulId] = useState(initialEkskulId || '')
  const [innerTab, setInnerTab] = useState('nilai') // 'nilai' | 'kriteria'
  const [searchQuery, setSearchQuery] = useState('')
  const [kelasFilter, setKelasFilter] = useState('ALL')
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [localDrafts, setLocalDrafts] = useState({}) // { [nisn]: { nilai, deskripsi, kelas, ekskulNama, ... } }
  const [autoSaveStatus, setAutoSaveStatus] = useState('') // '' | 'saving' | 'saved' | 'error'
  const [savingKriteria, setSavingKriteria] = useState(false)
  const [applyToFilled, setApplyToFilled] = useState(true)
  const [copyingPts, setCopyingPts] = useState(false)
  const [bulkSetting, setBulkSetting] = useState(false)
  const [showMobileFilters, setShowMobileFilters] = useState(false)
  const [editingDescNisn, setEditingDescNisn] = useState(null)
  const [editingDescValue, setEditingDescValue] = useState('')
  const saveTimerRef = useRef(null)

  const myId = String(session?.id || '')
  const myName = String(session?.nama_guru || '').trim().toLowerCase()

  const isEkskulTaggedToTeacher = (e) => {
    const hasId = Boolean(e.guru_id && String(e.guru_id).trim() !== '')
    const hasPembina = Boolean(e.pembina && String(e.pembina).trim() !== '' && String(e.pembina).trim() !== '-')
    return hasId || hasPembina
  }

  const isMyTaggedEkskul = (e) => {
    if (myId && e.guru_id && String(e.guru_id) === myId) return true
    if (myName && e.pembina && String(e.pembina).trim().toLowerCase() === myName) return true
    if (myName && e.guru_nama && String(e.guru_nama).trim().toLowerCase() === myName) return true
    return false
  }

  // Daftar ekskul yang berhak diakses user ini
  const accessibleEkskuls = useMemo(() => {
    const list = (masterEkskul || []).filter(e => e && e.nama)
    if (isAdminOrKurikulum) return list
    if (isKoordinatorEkskul) {
      // Koordinator utama: semua ekskul tanpa tag pembina guru sekolah (pelatih luar) + ekskul miliknya sendiri
      const ownAndExternal = list.filter(e => !isEkskulTaggedToTeacher(e) || isMyTaggedEkskul(e))
      return ownAndExternal.length > 0 ? ownAndExternal : list
    }
    // Guru Sekolah pembina ekskul: HANYA ekskul yang ditag kepadanya
    return list.filter(isMyTaggedEkskul)
  }, [masterEkskul, isAdminOrKurikulum, isKoordinatorEkskul, myId, myName])

  // Sync jika ada lompatan ekskul dari tab Progres Pengisian
  useEffect(() => {
    if (initialEkskulId) {
      setSelectedEkskulId(String(initialEkskulId))
      setInnerTab('nilai')
    }
  }, [initialEkskulId])

  // Auto-pilih ekskul pertama jika belum dipilih atau tidak lagi ada di daftar
  useEffect(() => {
    if (accessibleEkskuls.length === 0) {
      setSelectedEkskulId('')
      return
    }
    const stillValid = accessibleEkskuls.some(e => String(e.id) === String(selectedEkskulId))
    if (!stillValid) {
      setSelectedEkskulId(String(accessibleEkskuls[0].id))
    }
  }, [accessibleEkskuls, selectedEkskulId])

  const activeEkskul = useMemo(
    () => accessibleEkskuls.find(e => String(e.id) === String(selectedEkskulId)) || null,
    [accessibleEkskuls, selectedEkskulId]
  )

  const isPramukaEkskul = useMemo(() => {
    if (!activeEkskul) return false
    return activeEkskul.jenis === 'wajib' || String(activeEkskul.nama || '').toLowerCase().includes('pramuka')
  }, [activeEkskul])

  // Kriteria predikat khusus ekskul aktif (fallback ke pramuka/umum jika belum dikustomisasi)
  const activeKriteriaKey = activeEkskul ? getEkskulKriteriaKey(activeEkskul.id) : 'umum'
  const hasCustomKriteria = Boolean(activeEkskul && kriteriaByEkskul[activeKriteriaKey]?.length > 0)

  const resolvedKriteria = useMemo(() => {
    const fallbackBase = isPramukaEkskul ? kriteriaPramuka : kriteriaUmum
    const custom = activeEkskul ? kriteriaByEkskul[activeKriteriaKey] : null
    const src = custom && custom.length > 0 ? custom : fallbackBase
    return ['A', 'B', 'C', 'D'].map(p => {
      const found = (src || []).find(k => String(k.predikat || '').toUpperCase() === p)
      const def = (fallbackBase || []).find(k => String(k.predikat || '').toUpperCase() === p)
      return {
        predikat: p,
        kategori: activeKriteriaKey,
        keterangan: found?.keterangan || def?.keterangan || ''
      }
    })
  }, [activeEkskul, activeKriteriaKey, kriteriaByEkskul, isPramukaEkskul, kriteriaPramuka, kriteriaUmum])

  const [draftKriteria, setDraftKriteria] = useState(resolvedKriteria)
  useEffect(() => {
    setDraftKriteria(resolvedKriteria)
  }, [resolvedKriteria])

  // Deteksi perubahan kriteria yang belum disimpan
  const hasUnsavedKriteria = useMemo(() => {
    return draftKriteria.some((d, idx) => {
      const orig = resolvedKriteria[idx]
      return String(d?.keterangan ?? '') !== String(orig?.keterangan ?? '')
    })
  }, [draftKriteria, resolvedKriteria])

  useEffect(() => {
    onUnsavedKriteriaChange?.(hasUnsavedKriteria)
    return () => onUnsavedKriteriaChange?.(false)
  }, [hasUnsavedKriteria, onUnsavedKriteriaChange])

  // Peringatan browser saat menutup tab / refresh jika kriteria belum disimpan
  useEffect(() => {
    if (!hasUnsavedKriteria) return
    const handleBeforeUnload = (e) => {
      e.preventDefault()
      e.returnValue = 'Perubahan kriteria predikat belum disimpan. Yakin ingin keluar?'
      return e.returnValue
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [hasUnsavedKriteria])

  const confirmLeaveUnsavedKriteria = () => {
    if (!hasUnsavedKriteria) return true
    return window.confirm(
      `Perubahan Kriteria Predikat ${activeEkskul?.nama || 'Ekskul'} belum disimpan.\n\nApakah Anda yakin ingin keluar tanpa menyimpan?`
    )
  }

  const getDescForPredikat = (pred) => {
    if (!pred) return ''
    const found = resolvedKriteria.find(k => k.predikat === String(pred).toUpperCase())
    return found?.keterangan || ''
  }

  // Hitung daftar siswa untuk setiap ekskul (untuk badge progres di pill selector)
  const rosterByEkskulId = useMemo(() => {
    const map = {}
    accessibleEkskuls.forEach(e => { map[String(e.id)] = { total: 0, filled: 0, students: [] } })

    const masterNames = (masterEkskul || []).map(m => m.nama)
    const idByLowerName = {}
    accessibleEkskuls.forEach(e => { idByLowerName[String(e.nama || '').trim().toLowerCase()] = String(e.id) })

    allStudents.forEach(s => {
      const nisn = String(s.nisn)
      const curRec = allNilaiMap[nisn] || null
      const ptsRec = ptsReferenceMap[nisn] || null

      // 1. Pramuka (wajib untuk semua siswa)
      accessibleEkskuls.forEach(e => {
        const isPrm = e.jenis === 'wajib' || String(e.nama || '').toLowerCase().includes('pramuka')
        if (isPrm) {
          const entry = map[String(e.id)]
          entry.total++
          const filled = Boolean(curRec?.pramuka_nilai)
          if (filled) entry.filled++
          entry.students.push({
            ...s,
            nisn,
            curNilai: curRec?.pramuka_nilai || '',
            curDesk: curRec?.pramuka_keterangan || '',
            ptsNilai: ptsRec?.pramuka_nilai || '',
            existingRec: curRec,
            ptsRec
          })
        }
      })

      // 2. Ekskul Utama / Pilihan (warisi keanggotaan dari periode aktif ATAU dari PSTS 1)
      const rawEkskulName = curRec?.ekskul_utama_nama || ptsRec?.ekskul_utama_nama || ''
      if (!rawEkskulName) return
      const matchRes = getBestEkskulMatch(rawEkskulName, masterEkskul)
      const matchedName = (typeof matchRes === 'string' ? matchRes : matchRes?.target) || rawEkskulName
      const targetId = idByLowerName[String(matchedName).trim().toLowerCase()]
      if (!targetId || !map[targetId]) return

      const entry = map[targetId]
      entry.total++
      const filled = Boolean(curRec?.ekskul_utama_nilai)
      if (filled) entry.filled++
      entry.students.push({
        ...s,
        nisn,
        curNilai: curRec?.ekskul_utama_nilai || '',
        curDesk: curRec?.ekskul_utama_keterangan || '',
        ptsNilai: ptsRec?.ekskul_utama_nilai || '',
        existingRec: curRec,
        ptsRec
      })
    })

    return map
  }, [accessibleEkskuls, masterEkskul, allStudents, allNilaiMap, ptsReferenceMap])

  // Reset draft saat ganti ekskul / periode / semester
  useEffect(() => {
    setLocalDrafts({})
    setAutoSaveStatus('')
    setKelasFilter('ALL')
    setSearchQuery('')
    setEditingDescNisn(null)
    setEditingDescValue('')
  }, [selectedEkskulId, periode, selectedSemesterId])

  const activeRoster = useMemo(() => {
    if (!activeEkskul) return []
    const base = rosterByEkskulId[String(activeEkskul.id)]?.students || []
    return base.map(s => {
      const draft = localDrafts[s.nisn]
      return {
        ...s,
        nilai: draft !== undefined ? draft.nilai : s.curNilai,
        deskripsi: draft !== undefined ? draft.deskripsi : s.curDesk
      }
    })
  }, [activeEkskul, rosterByEkskulId, localDrafts])

  const availableClasses = useMemo(() => {
    return [...new Set(activeRoster.map(s => s.kelas).filter(Boolean))].sort((a, b) => {
      const na = parseInt(a.replace(/\D/g, '') || '0', 10)
      const nb = parseInt(b.replace(/\D/g, '') || '0', 10)
      if (na !== nb) return na - nb
      return a.localeCompare(b)
    })
  }, [activeRoster])

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return activeRoster.filter(s => {
      if (kelasFilter !== 'ALL' && s.kelas !== kelasFilter) return false
      if (onlyMissing && s.nilai) return false
      if (q && !String(s.nama_lengkap || '').toLowerCase().includes(q) && !String(s.nisn).includes(q)) return false
      return true
    })
  }, [activeRoster, kelasFilter, onlyMissing, searchQuery])

  const filledCount = useMemo(() => activeRoster.filter(s => Boolean(s.nilai)).length, [activeRoster])
  const progressPct = activeRoster.length > 0 ? Math.round((filledCount / activeRoster.length) * 100) : 0

  // Simpan perubahan ke Supabase (debounced auto-save)
  const flushSaveDrafts = async (draftsToSave) => {
    if (!activeEkskul || !selectedSemesterId) return
    const entries = Object.entries(draftsToSave)
    if (entries.length === 0) return

    setAutoSaveStatus('saving')
    try {
      const recordsByKelas = {}
      const updatedMapPatch = {}

      entries.forEach(([nisn, draft]) => {
        const studentObj = activeRoster.find(s => s.nisn === nisn)
        const baseRec = studentObj?.existingRec || {}
        const ptsRec = studentObj?.ptsRec || {}
        const kelas = studentObj?.kelas || baseRec.kelas || ptsRec.kelas || ''

        const rec = {
          siswa_nisn: nisn,
          kelas,
          tahun_ajaran_id: activeTa?.id || null,
          semester_id: selectedSemesterId,
          periode,
          pramuka_nilai: isPramukaEkskul ? (draft.nilai || null) : (baseRec.pramuka_nilai ?? null),
          pramuka_keterangan: isPramukaEkskul ? (draft.deskripsi || null) : (baseRec.pramuka_keterangan ?? null),
          ekskul_utama_nama: isPramukaEkskul
            ? (baseRec.ekskul_utama_nama || ptsRec.ekskul_utama_nama || null)
            : activeEkskul.nama,
          ekskul_utama_nilai: isPramukaEkskul ? (baseRec.ekskul_utama_nilai ?? null) : (draft.nilai || null),
          ekskul_utama_keterangan: isPramukaEkskul ? (baseRec.ekskul_utama_keterangan ?? null) : (draft.deskripsi || null),
          english_plus_nilai: baseRec.english_plus_nilai ?? null
        }

        if (!recordsByKelas[kelas]) recordsByKelas[kelas] = []
        recordsByKelas[kelas].push(rec)
        updatedMapPatch[nisn] = rec
      })

      await Promise.all(
        Object.entries(recordsByKelas).map(([kls, recs]) =>
          saveNilaiEkskulBatch(recs, kls, selectedSemesterId, activeTa?.id, periode)
        )
      )

      onNilaiUpdated?.(updatedMapPatch, periode)
      setAutoSaveStatus('saved')
    } catch (err) {
      console.error('[EkskulWorkspace] Auto-save error:', err)
      setAutoSaveStatus('error')
      onAlert?.({ type: 'error', message: 'Gagal menyimpan nilai ekskul: ' + (err?.message || 'Terjadi kesalahan') })
    }
  }

  const handleUpdateStudent = (nisn, nextNilai, nextDeskripsi) => {
    setLocalDrafts(prev => {
      const next = { ...prev, [nisn]: { nilai: nextNilai, deskripsi: nextDeskripsi } }
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      setAutoSaveStatus('saving')
      saveTimerRef.current = setTimeout(() => {
        flushSaveDrafts(next)
      }, 750)
      return next
    })
  }

  const isStudentManualDesc = (student) => {
    const desc = String(student?.deskripsi || '').trim()
    if (!desc) return false
    if (!student?.nilai) return true
    const autoDesc = String(getDescForPredikat(student.nilai) || '').trim()
    return desc !== autoDesc
  }

  const handleStartEditDesc = (student) => {
    setEditingDescNisn(student.nisn)
    setEditingDescValue(student.deskripsi || '')
  }

  const handleCancelEditDesc = () => {
    setEditingDescNisn(null)
    setEditingDescValue('')
  }

  const handleApplyEditDesc = (student) => {
    handleUpdateStudent(student.nisn, student.nilai, editingDescValue.trim())
    setEditingDescNisn(null)
    setEditingDescValue('')
  }

  const handleResetDescToAuto = (student) => {
    if (!student?.nilai) return
    const autoDesc = getDescForPredikat(student.nilai)
    handleUpdateStudent(student.nisn, student.nilai, autoDesc)
    if (editingDescNisn === student.nisn) {
      setEditingDescNisn(null)
      setEditingDescValue('')
    }
  }

  const handleSelectPredikat = (student, pred) => {
    const nextPred = student.nilai === pred ? '' : pred
    // Jika siswa sudah diedit manual, pertahankan teks manualnya; jika masih auto, ikuti kriteria otomatis
    const wasManual = isStudentManualDesc(student)
    const nextDesc = nextPred
      ? (wasManual ? student.deskripsi : getDescForPredikat(nextPred))
      : ''
    handleUpdateStudent(student.nisn, nextPred, nextDesc)
  }

  const handleCopyFromPts = async () => {
    if (!activeEkskul || periode !== 'sas' || copyingPts) return
    const candidates = activeRoster.filter(s => Boolean(s.ptsNilai))
    if (candidates.length === 0) {
      onAlert?.({ type: 'error', message: `Belum ada nilai PSTS untuk ${activeEkskul.nama} yang bisa disalin.` })
      return
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    setCopyingPts(true)
    try {
      const drafts = {}
      candidates.forEach(s => {
        const ptsDesc = s.ptsRec?.[isPramukaEkskul ? 'pramuka_keterangan' : 'ekskul_utama_keterangan'] || ''
        drafts[s.nisn] = {
          nilai: s.ptsNilai,
          deskripsi: getDescForPredikat(s.ptsNilai) || ptsDesc
        }
      })
      setLocalDrafts(prev => ({ ...prev, ...drafts }))
      await flushSaveDrafts(drafts)
      onAlert?.({ type: 'success', message: `${candidates.length} nilai PSTS berhasil disalin ke Akhir Semester (bisa langsung disesuaikan).` })
    } finally {
      setCopyingPts(false)
    }
  }

  const handleBulkSetPredikat = async (pred) => {
    if (!activeEkskul || bulkSetting || filteredRoster.length === 0) return
    const isClear = !pred
    const scopeLabel = kelasFilter !== 'ALL'
      ? `Kelas ${kelasFilter}`
      : onlyMissing
        ? 'siswa yang belum dinilai'
        : `seluruh siswa tampil (${filteredRoster.length} siswa)`

    const alreadyFilled = filteredRoster.filter(s => Boolean(s.nilai)).length
    if (isClear) {
      if (alreadyFilled === 0) return
      if (!window.confirm(`Kosongkan predikat ${alreadyFilled} siswa ${activeEkskul.nama} (${scopeLabel})?`)) return
    } else if (alreadyFilled > 0) {
      if (!window.confirm(`Set massal predikat "${pred}" untuk ${filteredRoster.length} siswa ${activeEkskul.nama} (${scopeLabel})?\n${alreadyFilled} siswa yang sudah bernilai akan ikut diperbarui.`)) return
    }

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    setBulkSetting(true)
    try {
      const autoDesc = isClear ? '' : getDescForPredikat(pred)
      const drafts = {}
      filteredRoster.forEach(s => {
        drafts[s.nisn] = {
          nilai: isClear ? '' : pred,
          deskripsi: isClear ? '' : (isStudentManualDesc(s) ? s.deskripsi : autoDesc)
        }
      })
      setLocalDrafts(prev => ({ ...prev, ...drafts }))
      await flushSaveDrafts(drafts)
      onAlert?.({
        type: 'success',
        message: isClear
          ? `Predikat ${filteredRoster.length} siswa berhasil dikosongkan.`
          : `Berhasil set massal predikat ${pred} untuk ${filteredRoster.length} siswa (${scopeLabel}).`
      })
    } finally {
      setBulkSetting(false)
    }
  }

  const handleSaveEkskulKriteria = async () => {
    if (!activeEkskul || savingKriteria) return
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    setSavingKriteria(true)
    try {
      await saveKriteriaEkskul(draftKriteria, activeKriteriaKey, activeTa?.id)
      onKriteriaUpdated?.(activeKriteriaKey, draftKriteria)

      // Jika centang aktif, perbarui siswa yang mengikuti deskripsi auto (deskripsi manual tetap aman)
      if (applyToFilled) {
        const descByPred = {}
        draftKriteria.forEach(k => { descByPred[k.predikat] = k.keterangan })
        const autoFilledStudents = activeRoster.filter(s => Boolean(s.nilai) && !isStudentManualDesc(s))
        if (autoFilledStudents.length > 0) {
          const drafts = {}
          autoFilledStudents.forEach(s => {
            drafts[s.nisn] = {
              nilai: s.nilai,
              deskripsi: descByPred[s.nilai] || s.deskripsi
            }
          })
          setLocalDrafts(prev => ({ ...prev, ...drafts }))
          await flushSaveDrafts(drafts)
        }
      }
      onAlert?.({ type: 'success', message: `Kriteria predikat khusus ${activeEkskul.nama} berhasil disimpan.` })
    } catch (err) {
      onAlert?.({ type: 'error', message: 'Gagal menyimpan kriteria: ' + (err?.message || 'Pastikan SQL upgrade sudah dijalankan.') })
    } finally {
      setSavingKriteria(false)
    }
  }

  const bgCard = isDark ? 'bg-[#1E293B] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
  const bgSubtle = isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-slate-50 border-slate-200'

  if (accessibleEkskuls.length === 0) {
    return (
      <div className={`rounded-2xl border p-8 text-center ${bgCard}`}>
        <div className="text-base font-extrabold">Belum Ada Ekskul yang Ditugaskan</div>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
          Akun Anda belum terhubung dengan kegiatan ekstrakurikuler di Master Ekskul. Hubungi Kurikulum / Koordinator Ekskul untuk menautkan nama Anda sebagai pembina.
        </p>
      </div>
    )
  }

  const activePembinaLabel = activeEkskul
    ? isEkskulTaggedToTeacher(activeEkskul)
      ? `Pembina (Guru Sekolah): ${activeEkskul.guru_nama || activeEkskul.pembina}`
      : `Pelatih Luar Sekolah • Diinput Koordinator: ${koordinatorSetting?.nama || 'Gunnes G. Turnip'}`
    : ''

  return (
    <div className={isFullscreen ? 'flex-1 min-h-0 flex flex-col' : 'space-y-4'}>
      {/* ─── BANNER KONTEKS EKSKUL AKTIF + DROPDOWN PILIH EKSKUL + LAYAR PENUH ─── */}
      {activeEkskul && (
        <div className={`${isFullscreen ? 'rounded-none sm:rounded-2xl border-x-0 sm:border-x flex-1 min-h-0 flex flex-col' : 'rounded-2xl'} border overflow-hidden ${bgCard}`}>
          <div className="px-3 py-2 sm:px-5 sm:py-3.5 bg-[#0F3460] text-white flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div className="min-w-0 flex-1 sm:flex-initial">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-teal-400 text-slate-950 text-[10px] font-black uppercase">
                  {isPramukaEkskul ? 'Ekskul Wajib' : 'Ruang Penilaian Ekskul'}
                </span>
                {/* Di HP jika punya >1 ekskul, dropdown langsung menggantikan judul agar hemat tinggi */}
                {accessibleEkskuls.length > 1 ? (
                  <>
                    <h2 className="hidden sm:block text-base sm:text-lg font-black tracking-tight truncate">
                      {activeEkskul.nama}
                    </h2>
                    <select
                      value={selectedEkskulId}
                      onChange={e => {
                        if (!confirmLeaveUnsavedKriteria()) return
                        setSelectedEkskulId(e.target.value)
                      }}
                      className="sm:hidden px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 text-xs font-black outline-none max-w-[190px]"
                    >
                      {accessibleEkskuls.map(e => {
                        const stats = rosterByEkskulId[String(e.id)] || { total: 0, filled: 0 }
                        return (
                          <option key={e.id} value={String(e.id)}>
                            {e.nama} ({stats.filled}/{stats.total})
                          </option>
                        )
                      })}
                    </select>
                  </>
                ) : (
                  <h2 className="text-sm sm:text-lg font-black tracking-tight truncate">
                    {activeEkskul.nama}
                  </h2>
                )}
                <span className={`px-1.5 sm:px-2 py-0.5 rounded text-[10px] font-black ${progressPct === 100 && activeRoster.length > 0 ? 'bg-emerald-400 text-slate-950' : 'bg-white/15 text-sky-100'}`}>
                  {filledCount}/{activeRoster.length} <span className="hidden sm:inline">Siswa Dinilai</span> ({progressPct}%)
                </span>
              </div>
              <p className="hidden sm:block text-xs text-sky-200 mt-0.5">{activePembinaLabel}</p>
            </div>

            {/* Kontrol Kanan: Semester, Periode, Dropdown Pilih Ekskul (desktop), Layar Penuh */}
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              {semesters.length > 0 && (
                <select
                  value={selectedSemesterId}
                  onChange={e => {
                    if (!confirmLeaveUnsavedKriteria()) return
                    onChangeSemester?.(e.target.value)
                  }}
                  className="px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg bg-white text-slate-900 text-[11px] sm:text-xs font-extrabold outline-none cursor-pointer"
                >
                  {semesters.map(s => (
                    <option key={s.id} value={s.id}>Sem {s.nomor}</option>
                  ))}
                </select>
              )}

              <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-900/50 border border-white/15 text-[11px] sm:text-xs font-extrabold">
                <button
                  type="button"
                  onClick={() => {
                    if (periode !== 'pts' && !confirmLeaveUnsavedKriteria()) return
                    onChangePeriode?.('pts')
                  }}
                  className={`px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md transition-colors cursor-pointer ${
                    periode === 'pts' ? 'bg-amber-400 text-slate-950' : 'text-sky-100 hover:bg-white/10'
                  }`}
                >
                  PSTS
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (periode !== 'sas' && !confirmLeaveUnsavedKriteria()) return
                    onChangePeriode?.('sas')
                  }}
                  className={`px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md transition-colors cursor-pointer ${
                    periode === 'sas' ? 'bg-emerald-400 text-slate-950' : 'text-sky-100 hover:bg-white/10'
                  }`}
                >
                  <span className="sm:hidden">Sem</span>
                  <span className="hidden sm:inline">Akhir Semester</span>
                </button>
              </div>

              {/* Dropdown Pilih Ekskul (Desktop: di sebelah tombol Layar Penuh) */}
              {accessibleEkskuls.length > 1 && (
                <select
                  value={selectedEkskulId}
                  onChange={e => {
                    if (!confirmLeaveUnsavedKriteria()) return
                    setSelectedEkskulId(e.target.value)
                  }}
                  className="hidden sm:block px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black outline-none cursor-pointer max-w-[230px]"
                  title="Pilih kegiatan ekstrakurikuler"
                >
                  {accessibleEkskuls.map(e => {
                    const stats = rosterByEkskulId[String(e.id)] || { total: 0, filled: 0 }
                    const extTag = isAdminOrKurikulum && !isEkskulTaggedToTeacher(e) ? ' • Luar' : ''
                    return (
                      <option key={e.id} value={String(e.id)}>
                        {e.nama} ({stats.filled}/{stats.total}){extTag}
                      </option>
                    )
                  })}
                </select>
              )}

              {onToggleFullscreen && !isFullscreen && (
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  className="px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] sm:text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Buka mode Layar Penuh 1 halaman"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                  </svg>
                  <span className="hidden sm:inline">Layar Penuh</span>
                </button>
              )}
            </div>
          </div>

          {/* Sub-Tabs Khusus Ekskul Aktif: Input Nilai vs Setting Kriteria */}
          <div className={`px-3 sm:px-4 py-1.5 sm:py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${bgSubtle}`}>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (innerTab === 'kriteria' && !confirmLeaveUnsavedKriteria()) return
                  setInnerTab('nilai')
                }}
                className={`px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-extrabold transition-colors cursor-pointer ${
                  innerTab === 'nilai'
                    ? 'bg-[#0F3460] text-white'
                    : isDark
                      ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                Nilai ({activeRoster.length})
              </button>
              <button
                type="button"
                onClick={() => setInnerTab('kriteria')}
                className={`px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  innerTab === 'kriteria'
                    ? 'bg-[#0F3460] text-white'
                    : isDark
                      ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span className="sm:hidden">Kriteria</span>
                <span className="hidden sm:inline">Atur Kriteria Predikat {activeEkskul.nama}</span>
                {hasCustomKriteria && (
                  <span className={`w-2 h-2 rounded-full ${innerTab === 'kriteria' ? 'bg-emerald-400' : 'bg-emerald-500'}`} title="Sudah dikustomisasi khusus ekskul ini" />
                )}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {innerTab === 'nilai' && (
                <>
                  {autoSaveStatus === 'saving' && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] sm:text-xs font-bold">Menyimpan...</span>
                  )}
                  {autoSaveStatus === 'saved' && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] sm:text-xs font-bold">✓ Tersimpan</span>
                  )}
                  {autoSaveStatus === 'error' && (
                    <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] sm:text-xs font-bold">Gagal</span>
                  )}
                  {/* Toggle Filter & Set Massal khusus Mobile agar tabel langsung terlihat maksimal */}
                  <button
                    type="button"
                    onClick={() => setShowMobileFilters(prev => !prev)}
                    className={`sm:hidden px-2.5 py-1 rounded-lg border text-[11px] font-extrabold cursor-pointer ${
                      showMobileFilters || searchQuery || kelasFilter !== 'ALL' || onlyMissing
                        ? 'bg-amber-400 border-amber-500 text-slate-950'
                        : isDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    {showMobileFilters ? 'Tutup Filter ▲' : 'Filter & Massal ▾'}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* ─── SUB-TAB 1: INPUT NILAI SISWA EKSKUL AKTIF ─── */}
          {innerTab === 'nilai' ? (
            <div
              key={`nilai_${selectedEkskulId}_${periode}`}
              style={{ animation: 'mobilePageEnter 0.25s cubic-bezier(0.22, 1, 0.36, 1) both' }}
              className={isFullscreen ? 'flex-1 min-h-0 flex flex-col' : ''}
            >
              {/* Filter Bar (Selalu tampil di Desktop, bisa buka-tutup di HP) */}
              <div className={`${showMobileFilters ? 'flex' : 'hidden sm:flex'} px-3 sm:px-4 py-2 sm:py-2.5 border-b flex-wrap items-center justify-between gap-2 ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder={`Cari siswa ${activeEkskul.nama}...`}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium w-48 sm:w-56 outline-none ${isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-800'}`}
                  />
                  <select
                    value={kelasFilter}
                    onChange={e => setKelasFilter(e.target.value)}
                    className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none ${isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-800'}`}
                  >
                    <option value="ALL">Semua Kelas ({availableClasses.length})</option>
                    {availableClasses.map(k => (
                      <option key={k} value={k}>Kelas {k}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setOnlyMissing(prev => !prev)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-extrabold cursor-pointer transition-colors ${
                      onlyMissing
                        ? 'bg-amber-500 border-amber-500 text-slate-950'
                        : isDark
                          ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    Belum Dinilai ({activeRoster.length - filledCount})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Set Massal Predikat (mengikuti filter aktif) */}
                  {filteredRoster.length > 0 && (
                    <div
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200'}`}
                      title={`Set massal untuk ${filteredRoster.length} siswa yang sedang ditampilkan`}
                    >
                      <span className="text-[10.5px] font-extrabold text-slate-500 dark:text-slate-400 mr-0.5">
                        Set Massal ({filteredRoster.length}):
                      </span>
                      {[
                        { v: 'A', cls: 'bg-emerald-600 hover:bg-emerald-700 text-white' },
                        { v: 'B', cls: 'bg-sky-600 hover:bg-sky-700 text-white' },
                        { v: 'C', cls: 'bg-amber-500 hover:bg-amber-600 text-slate-950' },
                        { v: 'D', cls: 'bg-rose-600 hover:bg-rose-700 text-white' }
                      ].map(opt => (
                        <button
                          key={opt.v}
                          type="button"
                          disabled={bulkSetting}
                          onClick={() => handleBulkSetPredikat(opt.v)}
                          className={`w-6 h-6 rounded-md text-[11px] font-black transition-all cursor-pointer disabled:opacity-50 active:scale-95 ${opt.cls}`}
                          title={`Set semua siswa tampil (${filteredRoster.length}) ke predikat ${opt.v}`}
                        >
                          {opt.v}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={bulkSetting}
                        onClick={() => handleBulkSetPredikat('')}
                        className={`px-1.5 h-6 rounded-md border text-[10px] font-extrabold transition-colors cursor-pointer disabled:opacity-50 ${isDark ? 'border-slate-600 text-slate-300 hover:bg-rose-950 hover:text-rose-300' : 'border-slate-300 text-slate-500 hover:bg-rose-50 hover:text-rose-600'}`}
                        title="Kosongkan predikat siswa yang tampil"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {periode === 'sas' && activeRoster.some(s => s.ptsNilai) && (
                    <button
                      type="button"
                      onClick={handleCopyFromPts}
                      disabled={copyingPts || bulkSetting}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer transition-colors"
                      title="Salin predikat PSTS ke Akhir Semester lalu sesuaikan jika ada perubahan"
                    >
                      {copyingPts ? 'Menyalin...' : '↓ Salin Nilai dari PSTS'}
                    </button>
                  )}
                </div>
              </div>

              {/* Tabel Siswa Ekskul (Desktop: Full Table, Mobile: Compact 0-Horizontal-Scroll Rows) */}
              <div className={`overflow-auto ${isFullscreen ? 'flex-1 min-h-0' : 'max-h-[65vh]'}`}>
                {/* ─── MOBILE COMPACT LIST (Tanpa scroll horizontal, A/B/C/D langsung di layar) ─── */}
                <div className={`sm:hidden divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-200'}`}>
                  {filteredRoster.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400 font-semibold px-4">
                      {activeRoster.length === 0
                        ? `Belum ada siswa yang terdaftar pada ekskul ${activeEkskul.nama}.`
                        : 'Tidak ada siswa yang cocok dengan filter.'}
                    </div>
                  ) : (
                    filteredRoster.map((s, idx) => (
                      <div
                        key={s.nisn}
                        className={`px-3 py-2 space-y-1.5 ${isDark ? (idx % 2 === 1 ? 'bg-slate-800/45' : 'bg-[#1E293B]') : (idx % 2 === 1 ? 'bg-slate-50' : 'bg-white')}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-bold text-slate-400 w-4 shrink-0">{idx + 1}.</span>
                              <span className="text-xs font-extrabold truncate">{s.nama_lengkap}</span>
                            </div>
                            <div className="flex items-center gap-1.5 pl-5 mt-0.5">
                              <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-black ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'}`}>
                                {s.kelas}
                              </span>
                              {periode === 'sas' && s.ptsNilai && (
                                <span className="text-[9.5px] font-bold text-slate-400">
                                  PSTS: <strong className="text-slate-600 dark:text-slate-200">{s.ptsNilai}</strong>
                                </span>
                              )}
                            </div>
                          </div>

                          <div className={`inline-flex items-center gap-1 p-0.5 rounded-lg border shrink-0 ${!s.nilai ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30' : isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
                            {[
                              { v: 'A', active: 'bg-emerald-600 text-white border-emerald-600' },
                              { v: 'B', active: 'bg-sky-600 text-white border-sky-600' },
                              { v: 'C', active: 'bg-amber-500 text-slate-950 border-amber-500' },
                              { v: 'D', active: 'bg-rose-600 text-white border-rose-600' }
                            ].map(opt => {
                              const selected = String(s.nilai || '').toUpperCase() === opt.v
                              return (
                                <button
                                  key={opt.v}
                                  type="button"
                                  onClick={() => handleSelectPredikat(s, opt.v)}
                                  className={`w-7 h-7 rounded-md border text-[11px] font-black transition-all cursor-pointer active:scale-95 ${
                                    selected
                                      ? opt.active
                                      : isDark
                                        ? 'bg-slate-800 text-slate-300 border-slate-600'
                                        : 'bg-white text-slate-600 border-slate-300'
                                  }`}
                                >
                                  {opt.v}
                                </button>
                              )
                            })}
                          </div>
                        </div>

                        {(s.nilai || editingDescNisn === s.nisn) && (
                          <div className="flex items-center gap-1.5">
                            {editingDescNisn === s.nisn ? (
                              <>
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingDescValue}
                                  placeholder="Ketik deskripsi manual khusus siswa ini..."
                                  onChange={e => setEditingDescValue(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') handleApplyEditDesc(s)
                                    else if (e.key === 'Escape') handleCancelEditDesc()
                                  }}
                                  className={`flex-1 min-w-0 px-2 py-1 rounded-md border-2 border-indigo-500 text-[11px] outline-none ${isDark ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'}`}
                                />
                                <button
                                  type="button"
                                  onClick={() => handleApplyEditDesc(s)}
                                  className="px-2 py-1 rounded-md bg-emerald-600 text-white text-[10px] font-extrabold shrink-0 cursor-pointer"
                                >
                                  Apply
                                </button>
                                <button
                                  type="button"
                                  onClick={handleCancelEditDesc}
                                  className={`px-1.5 py-1 rounded-md border text-[10px] font-bold shrink-0 cursor-pointer ${isDark ? 'border-slate-600 text-slate-300' : 'border-slate-300 text-slate-600'}`}
                                >
                                  ✕
                                </button>
                              </>
                            ) : (
                              <>
                                <input
                                  type="text"
                                  readOnly
                                  value={s.deskripsi || ''}
                                  placeholder="Deskripsi otomatis (terkunci)..."
                                  className={`flex-1 min-w-0 px-2 py-1 rounded-md border text-[11px] outline-none cursor-default ${
                                    isStudentManualDesc(s)
                                      ? (isDark ? 'bg-amber-950/30 border-amber-700/70 text-amber-100' : 'bg-amber-50/70 border-amber-300 text-slate-800')
                                      : (isDark ? 'bg-slate-900/50 border-slate-700/80 text-slate-300' : 'bg-slate-100/90 border-slate-200 text-slate-600')
                                  }`}
                                />
                                {isStudentManualDesc(s) && s.nilai && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetDescToAuto(s)}
                                    className={`px-1.5 py-1 rounded-md border text-[10px] font-bold shrink-0 cursor-pointer ${isDark ? 'border-slate-600 text-sky-300' : 'border-slate-300 text-sky-700 bg-white'}`}
                                    title="Kembalikan ke deskripsi otomatis kriteria"
                                  >
                                    ↺ Auto
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleStartEditDesc(s)}
                                  className={`px-2 py-1 rounded-md border text-[10px] font-extrabold shrink-0 cursor-pointer ${isDark ? 'bg-slate-800 border-slate-600 text-slate-200' : 'bg-white border-slate-300 text-slate-700'}`}
                                >
                                  ✎ Edit
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {/* ─── DESKTOP TABLE ─── */}
                <table className="hidden sm:table w-full text-xs border-collapse">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#0F3460] text-white text-[11px] uppercase tracking-wider font-extrabold">
                      <th className="px-2.5 py-2.5 text-center w-10">No</th>
                      <th className="px-3 py-2.5 text-left min-w-[180px]">Nama Siswa</th>
                      <th className="px-2.5 py-2.5 text-center w-16">Kelas</th>
                      {periode === 'sas' && (
                        <th className="px-2 py-2.5 text-center w-16" title="Referensi nilai PSTS 1">PSTS</th>
                      )}
                      <th className="px-3 py-2.5 text-center w-44">
                        Predikat ({periode === 'pts' ? 'PSTS' : 'Semester'})
                      </th>
                      <th className="px-3 py-2.5 text-left min-w-[300px]">
                        <div className="flex items-center gap-2">
                          <span>Deskripsi Capaian ({activeEkskul.nama})</span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-400 text-slate-950 text-[9.5px] font-black uppercase">
                            Auto / Edit Manual
                          </span>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                    {filteredRoster.length === 0 ? (
                      <tr>
                        <td colSpan={periode === 'sas' ? 6 : 5} className="py-12 text-center text-slate-400 font-semibold">
                          {activeRoster.length === 0
                            ? `Belum ada siswa yang terdaftar pada ekskul ${activeEkskul.nama}.`
                            : 'Tidak ada siswa yang cocok dengan filter.'}
                        </td>
                      </tr>
                    ) : (
                      filteredRoster.map((s, idx) => (
                        <tr
                          key={s.nisn}
                          className={isDark ? (idx % 2 === 1 ? 'bg-slate-800/45' : 'bg-[#1E293B]') : (idx % 2 === 1 ? 'bg-slate-50' : 'bg-white')}
                        >
                          <td className="px-2.5 py-2 text-center text-slate-400 font-semibold">{idx + 1}</td>
                          <td className="px-3 py-2">
                            <div className="font-extrabold">{s.nama_lengkap}</div>
                            <div className="text-[10px] font-mono text-slate-400">{s.nisn}</div>
                          </td>
                          <td className="px-2.5 py-2 text-center font-extrabold">{s.kelas}</td>
                          {periode === 'sas' && (
                            <td className="px-2 py-2 text-center">
                              {s.ptsNilai ? (
                                <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-black text-[11px]">
                                  {s.ptsNilai}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          )}
                          <td className="px-3 py-2 text-center">
                            <div className={`inline-flex items-center gap-1 p-0.5 rounded-xl border ${!s.nilai ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30' : isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
                              {[
                                { v: 'A', active: 'bg-emerald-600 text-white border-emerald-600' },
                                { v: 'B', active: 'bg-sky-600 text-white border-sky-600' },
                                { v: 'C', active: 'bg-amber-500 text-slate-950 border-amber-500' },
                                { v: 'D', active: 'bg-rose-600 text-white border-rose-600' }
                              ].map(opt => {
                                const selected = String(s.nilai || '').toUpperCase() === opt.v
                                return (
                                  <button
                                    key={opt.v}
                                    type="button"
                                    onClick={() => handleSelectPredikat(s, opt.v)}
                                    className={`w-8 h-8 rounded-lg border text-xs font-black transition-all cursor-pointer active:scale-95 ${
                                      selected
                                        ? opt.active
                                        : isDark
                                          ? 'bg-slate-800 text-slate-300 border-slate-600 hover:bg-slate-700'
                                          : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                                    }`}
                                  >
                                    {opt.v}
                                  </button>
                                )
                              })}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            {editingDescNisn === s.nisn ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingDescValue}
                                  placeholder="Ketik deskripsi manual khusus siswa ini..."
                                  onChange={e => setEditingDescValue(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') handleApplyEditDesc(s)
                                    else if (e.key === 'Escape') handleCancelEditDesc()
                                  }}
                                  className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border-2 border-indigo-500 text-xs outline-none ${isDark ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'}`}
                                />
                                <button
                                  type="button"
                                  onClick={() => handleApplyEditDesc(s)}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold shrink-0 cursor-pointer transition-colors"
                                >
                                  Apply
                                </button>
                                <button
                                  type="button"
                                  onClick={handleCancelEditDesc}
                                  className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer ${isDark ? 'border-slate-600 text-slate-300 hover:bg-slate-800' : 'border-slate-300 text-slate-600 hover:bg-slate-100'}`}
                                  title="Batal edit manual"
                                >
                                  Batal
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <div className="relative flex-1 min-w-0">
                                  <input
                                    type="text"
                                    readOnly
                                    value={s.deskripsi || ''}
                                    placeholder={s.nilai ? 'Deskripsi otomatis dari kriteria...' : 'Pilih predikat A/B/C/D...'}
                                    title={s.deskripsi || 'Terkunci otomatis — klik tombol Edit di samping untuk mengubah manual'}
                                    className={`w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none cursor-default ${
                                      isStudentManualDesc(s)
                                        ? (isDark ? 'bg-amber-950/30 border-amber-700/70 text-amber-100' : 'bg-amber-50/70 border-amber-300 text-slate-800')
                                        : (isDark ? 'bg-slate-900/50 border-slate-700/80 text-slate-300' : 'bg-slate-100/90 border-slate-200 text-slate-600')
                                    }`}
                                  />
                                </div>
                                {isStudentManualDesc(s) && s.nilai && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetDescToAuto(s)}
                                    className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold shrink-0 cursor-pointer transition-colors ${isDark ? 'bg-slate-800 border-slate-600 text-sky-300 hover:bg-slate-700' : 'bg-white border-slate-300 text-sky-700 hover:bg-sky-50'}`}
                                    title="Kembalikan ke deskripsi otomatis dari kriteria predikat"
                                  >
                                    ↺ Auto
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleStartEditDesc(s)}
                                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-extrabold shrink-0 cursor-pointer transition-colors ${isDark ? 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}`}
                                  title="Buka kunci dan ubah deskripsi siswa ini secara manual"
                                >
                                  ✎ Edit
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* ─── SUB-TAB 2: ATUR KRITERIA PREDIKAT KHUSUS EKSKUL AKTIF ─── */
            <div
              key={`kriteria_${selectedEkskulId}`}
              style={{ animation: 'mobilePageEnter 0.25s cubic-bezier(0.22, 1, 0.36, 1) both' }}
              className={`p-5 space-y-4 ${isFullscreen ? 'flex-1 overflow-y-auto' : ''}`}
            >
              <div className={`p-3.5 rounded-xl border ${isDark ? 'bg-indigo-950/40 border-indigo-800 text-indigo-200' : 'bg-indigo-50 border-indigo-200 text-indigo-900'}`}>
                <div className="text-xs font-extrabold">
                  Template Kriteria Predikat Khusus: {activeEkskul.nama}
                </div>
                <p className="text-[11px] mt-0.5 opacity-90">
                  Deskripsi di bawah ini <strong>hanya berlaku untuk {activeEkskul.nama}</strong> dan akan terisi otomatis (terkunci) saat Anda memilih predikat A / B / C / D. Jika ingin menulis deskripsi manual untuk siswa tertentu, cukup klik tombol <strong>✎ Edit → Apply</strong> di sebelah deskripsi siswa pada tab <strong>Nilai</strong>.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {draftKriteria.map((item, idx) => {
                  const badgeStyle =
                    item.predikat === 'A' ? 'bg-emerald-600 text-white'
                    : item.predikat === 'B' ? 'bg-sky-600 text-white'
                    : item.predikat === 'C' ? 'bg-amber-500 text-slate-950'
                    : 'bg-rose-600 text-white'
                  const labelText =
                    item.predikat === 'A' ? 'Sangat Baik'
                    : item.predikat === 'B' ? 'Baik'
                    : item.predikat === 'C' ? 'Cukup'
                    : 'Kurang'
                  return (
                    <div key={item.predikat} className={`p-3.5 rounded-xl border ${bgSubtle}`}>
                      <div className="flex items-center gap-2 mb-2">
                        <span className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black ${badgeStyle}`}>
                          {item.predikat}
                        </span>
                        <span className="text-xs font-extrabold">Predikat {item.predikat} ({labelText})</span>
                      </div>
                      <textarea
                        rows={3}
                        value={item.keterangan}
                        onChange={e => {
                          const val = e.target.value
                          setDraftKriteria(prev => prev.map((k, i) => i === idx ? { ...k, keterangan: val } : k))
                        }}
                        placeholder={`Tulis deskripsi capaian predikat ${item.predikat} khusus ${activeEkskul.nama}...`}
                        className={`w-full px-3 py-2 rounded-lg border text-xs outline-none focus:ring-2 focus:ring-indigo-500 ${isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-800'}`}
                      />
                    </div>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-700">
                <label className="flex items-center gap-2 text-xs font-bold cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applyToFilled}
                    onChange={e => setApplyToFilled(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#0F3460]"
                  />
                  <span>Sekaligus perbarui siswa {activeEkskul.nama} yang memakai deskripsi otomatis (deskripsi manual tetap aman)</span>
                </label>

                <div className="flex items-center gap-2.5">
                  {hasUnsavedKriteria && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-extrabold">
                      ● Perubahan belum disimpan
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveEkskulKriteria}
                    disabled={savingKriteria}
                    className={`px-4 py-2 rounded-xl text-white text-xs font-extrabold cursor-pointer transition-colors disabled:opacity-50 ${
                      hasUnsavedKriteria
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-[#0F3460] hover:bg-[#16457A]'
                    }`}
                  >
                    {savingKriteria ? 'Menyimpan...' : `Simpan Kriteria ${activeEkskul.nama}`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
