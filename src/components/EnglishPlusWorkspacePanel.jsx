import React, { useState, useEffect, useMemo, useRef } from 'react'
import { useThemeMode } from './ThemeModeToggle'
import { saveNilaiEkskulBatch } from '../utils/ekskulService'

const ENGLISH_PLUS_OPTIONS = [
  { v: 'A', label: 'Sangat Baik', active: 'bg-emerald-600 text-white border-emerald-600', bulk: 'bg-emerald-600 hover:bg-emerald-700 text-white', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { v: 'A-', label: 'Sangat Baik (-)', active: 'bg-emerald-500 text-white border-emerald-500', bulk: 'bg-emerald-500 hover:bg-emerald-600 text-white', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  { v: 'B+', label: 'Baik (+)', active: 'bg-sky-600 text-white border-sky-600', bulk: 'bg-sky-600 hover:bg-sky-700 text-white', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  { v: 'B', label: 'Baik', active: 'bg-sky-500 text-white border-sky-500', bulk: 'bg-sky-500 hover:bg-sky-600 text-white', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
  { v: 'B-', label: 'Baik (-)', active: 'bg-cyan-600 text-white border-cyan-600', bulk: 'bg-cyan-600 hover:bg-cyan-700 text-white', badge: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
  { v: 'C+', label: 'Cukup (+)', active: 'bg-amber-500 text-slate-950 border-amber-500', bulk: 'bg-amber-500 hover:bg-amber-600 text-slate-950', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  { v: 'C', label: 'Cukup', active: 'bg-amber-400 text-slate-950 border-amber-400', bulk: 'bg-amber-400 hover:bg-amber-500 text-slate-950', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  { v: 'D', label: 'Perlu Bimbingan', active: 'bg-rose-600 text-white border-rose-600', bulk: 'bg-rose-600 hover:bg-rose-700 text-white', badge: 'bg-rose-50 text-rose-700 border-rose-200' }
]

const getOptionMeta = (val) => {
  const norm = String(val || '').trim().toUpperCase().replace(/\s+/g, '')
  return ENGLISH_PLUS_OPTIONS.find(o => o.v === norm) || null
}

/**
 * EnglishPlusWorkspacePanel
 * Ruang penilaian terfokus untuk Program Khusus English Plus (Non-Ekskul).
 * Mengadopsi tata letak Ruang Ekskul (1-klik tombol predikat, filter kelas, set massal,
 * salin dari PSTS, mode layar penuh, dan auto-save ke nilai_ekskul_siswa.english_plus_nilai).
 */
export default function EnglishPlusWorkspacePanel({
  activeTa,
  selectedSemesterId,
  semesters = [],
  onChangeSemester,
  periode = 'sas', // 'sas' | 'pts'
  onChangePeriode,
  allStudents = [],
  allNilaiMap = {},
  ptsReferenceMap = {},
  onNilaiUpdated,
  isFullscreen = false,
  onToggleFullscreen,
  onAlert
}) {
  const { isDark } = useThemeMode()
  const [searchQuery, setSearchQuery] = useState('')
  const [kelasFilter, setKelasFilter] = useState('ALL')
  const [onlyMissing, setOnlyMissing] = useState(false)
  const [localDrafts, setLocalDrafts] = useState({}) // { [nisn]: predikatStr }
  const [autoSaveStatus, setAutoSaveStatus] = useState('') // '' | 'saving' | 'saved' | 'error'
  const [copyingPts, setCopyingPts] = useState(false)
  const [bulkSetting, setBulkSetting] = useState(false)
  const [showMobileFilters, setShowMobileFilters] = useState(false)
  const saveTimerRef = useRef(null)
  const pendingDraftsRef = useRef({})

  // Reset draft dan timer saat ganti periode / semester
  useEffect(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    pendingDraftsRef.current = {}
    setLocalDrafts({})
    setAutoSaveStatus('')
    setKelasFilter('ALL')
    setSearchQuery('')
  }, [periode, selectedSemesterId])

  // Cleanup timer saat unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
  }, [])

  const activeRoster = useMemo(() => {
    return (allStudents || []).map(s => {
      const nisn = String(s.nisn)
      const curRec = allNilaiMap[nisn] || null
      const ptsRec = ptsReferenceMap[nisn] || null
      const curNilai = curRec?.english_plus_nilai || ''
      const ptsNilai = ptsRec?.english_plus_nilai || ''
      return {
        ...s,
        nisn,
        curNilai,
        ptsNilai,
        existingRec: curRec,
        ptsRec,
        nilai: localDrafts[nisn] !== undefined ? localDrafts[nisn] : curNilai
      }
    })
  }, [allStudents, allNilaiMap, ptsReferenceMap, localDrafts])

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

  const flushSaveDrafts = async (draftsToSave) => {
    if (!selectedSemesterId) return
    const entries = Object.entries(draftsToSave)
    if (entries.length === 0) return

    setAutoSaveStatus('saving')
    try {
      const recordsByKelas = {}
      const updatedMapPatch = {}

      entries.forEach(([nisn, nextNilai]) => {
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
          pramuka_nilai: baseRec.pramuka_nilai ?? null,
          pramuka_keterangan: baseRec.pramuka_keterangan ?? null,
          ekskul_utama_nama: baseRec.ekskul_utama_nama ?? ptsRec.ekskul_utama_nama ?? null,
          ekskul_utama_nilai: baseRec.ekskul_utama_nilai ?? null,
          ekskul_utama_keterangan: baseRec.ekskul_utama_keterangan ?? null,
          ekskul_pilihan_nama: baseRec.ekskul_pilihan_nama ?? null,
          ekskul_pilihan_nilai: baseRec.ekskul_pilihan_nilai ?? null,
          ekskul_pilihan_keterangan: baseRec.ekskul_pilihan_keterangan ?? null,
          english_plus_nilai: nextNilai || null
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
      console.error('[EnglishPlusWorkspace] Auto-save error:', err)
      setAutoSaveStatus('error')
      onAlert?.({ type: 'error', message: 'Gagal menyimpan nilai English Plus: ' + (err?.message || 'Terjadi kesalahan') })
    }
  }

  const handleSelectPredikat = (student, pred) => {
    const nextPred = student.nilai === pred ? '' : pred
    setLocalDrafts(prev => ({ ...prev, [student.nisn]: nextPred }))
    pendingDraftsRef.current = { ...pendingDraftsRef.current, [student.nisn]: nextPred }

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    setAutoSaveStatus('saving')
    saveTimerRef.current = setTimeout(() => {
      const batch = { ...pendingDraftsRef.current }
      pendingDraftsRef.current = {}
      flushSaveDrafts(batch)
    }, 600)
  }

  const handleCopyFromPts = async () => {
    if (periode !== 'sas' || copyingPts) return
    const candidates = activeRoster.filter(s => Boolean(s.ptsNilai))
    if (candidates.length === 0) {
      onAlert?.({ type: 'error', message: 'Belum ada nilai English Plus pada periode PSTS yang bisa disalin.' })
      return
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    pendingDraftsRef.current = {}
    setCopyingPts(true)
    try {
      const drafts = {}
      candidates.forEach(s => {
        drafts[s.nisn] = s.ptsNilai
      })
      setLocalDrafts(prev => ({ ...prev, ...drafts }))
      await flushSaveDrafts(drafts)
      onAlert?.({ type: 'success', message: `${candidates.length} nilai English Plus dari PSTS berhasil disalin ke Akhir Semester.` })
    } finally {
      setCopyingPts(false)
    }
  }

  const handleBulkSetPredikat = async (pred) => {
    if (bulkSetting || filteredRoster.length === 0) return
    const isClear = !pred
    const scopeLabel = kelasFilter !== 'ALL'
      ? `Kelas ${kelasFilter}`
      : onlyMissing
        ? 'siswa yang belum dinilai'
        : `seluruh siswa tampil (${filteredRoster.length} siswa)`

    const alreadyFilled = filteredRoster.filter(s => Boolean(s.nilai)).length
    if (isClear) {
      if (alreadyFilled === 0) return
      if (!window.confirm(`Kosongkan predikat English Plus ${alreadyFilled} siswa (${scopeLabel})?`)) return
    } else if (alreadyFilled > 0) {
      if (!window.confirm(`Set massal predikat "${pred}" untuk ${filteredRoster.length} siswa (${scopeLabel})?\n${alreadyFilled} siswa yang sudah bernilai akan ikut diperbarui.`)) return
    }

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    pendingDraftsRef.current = {}
    setBulkSetting(true)
    try {
      const drafts = {}
      filteredRoster.forEach(s => {
        drafts[s.nisn] = isClear ? '' : pred
      })
      setLocalDrafts(prev => ({ ...prev, ...drafts }))
      await flushSaveDrafts(drafts)
      onAlert?.({
        type: 'success',
        message: isClear
          ? `Predikat English Plus ${filteredRoster.length} siswa berhasil dikosongkan.`
          : `Berhasil set massal predikat "${pred}" untuk ${filteredRoster.length} siswa (${scopeLabel}).`
      })
    } finally {
      setBulkSetting(false)
    }
  }

  const bgCard = isDark ? 'bg-[#1E293B] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
  const bgSubtle = isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-slate-50 border-slate-200'

  return (
    <div className={isFullscreen ? 'flex-1 min-h-0 flex flex-col' : 'space-y-4'}>
      <div className={`${isFullscreen ? 'rounded-none sm:rounded-2xl border-x-0 sm:border-x flex-1 min-h-0 flex flex-col' : 'rounded-2xl'} border overflow-hidden ${bgCard}`}>
        {/* ─── HEADER BANNER ─── */}
        <div className="px-3 py-2 sm:px-5 sm:py-3.5 bg-[#0F3460] text-white flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="min-w-0 flex-1 sm:flex-initial">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-sky-400 text-slate-950 text-[10px] font-black uppercase">
                Program Khusus • Non-Ekskul
              </span>
              <h2 className="text-sm sm:text-lg font-black tracking-tight truncate">
                English Plus
              </h2>
              <span className={`px-1.5 sm:px-2 py-0.5 rounded text-[10px] font-black ${progressPct === 100 && activeRoster.length > 0 ? 'bg-emerald-400 text-slate-950' : 'bg-white/15 text-sky-100'}`}>
                {filledCount}/{activeRoster.length} <span className="hidden sm:inline">Siswa Dinilai</span> ({progressPct}%)
              </span>
            </div>
            <p className="hidden sm:block text-xs text-sky-200 mt-0.5">
              Program khusus non-ekstrakurikuler • Tersambung otomatis ke kolom English Plus pada Leger Resmi Sekolah
            </p>
          </div>

          {/* Kontrol Kanan: Semester, Periode, Layar Penuh */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            {semesters.length > 0 && (
              <select
                value={selectedSemesterId}
                onChange={e => onChangeSemester?.(e.target.value)}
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
                onClick={() => onChangePeriode?.('pts')}
                className={`px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md transition-colors cursor-pointer ${
                  periode === 'pts' ? 'bg-amber-400 text-slate-950' : 'text-sky-100 hover:bg-white/10'
                }`}
              >
                PSTS
              </button>
              <button
                type="button"
                onClick={() => onChangePeriode?.('sas')}
                className={`px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md transition-colors cursor-pointer ${
                  periode === 'sas' ? 'bg-emerald-400 text-slate-950' : 'text-sky-100 hover:bg-white/10'
                }`}
              >
                <span className="sm:hidden">Sem</span>
                <span className="hidden sm:inline">Akhir Semester</span>
              </button>
            </div>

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

        {/* ─── SUB-BAR STATUS ─── */}
        <div className={`px-3 sm:px-4 py-1.5 sm:py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${bgSubtle}`}>
          <div className="inline-flex items-center gap-1.5">
            <span className="px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl text-[11px] sm:text-xs font-extrabold bg-[#0F3460] text-white">
              Nilai English Plus ({activeRoster.length})
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {autoSaveStatus === 'saving' && (
              <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] sm:text-xs font-bold">Menyimpan...</span>
            )}
            {autoSaveStatus === 'saved' && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] sm:text-xs font-bold">✓ Tersimpan</span>
            )}
            {autoSaveStatus === 'error' && (
              <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] sm:text-xs font-bold">Gagal</span>
            )}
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
          </div>
        </div>

        {/* ─── FILTER & SET MASSAL BAR ─── */}
        <div
          key={`ep_nilai_${periode}_${selectedSemesterId}`}
          style={{ animation: 'mobilePageEnter 0.25s cubic-bezier(0.22, 1, 0.36, 1) both' }}
          className={isFullscreen ? 'flex-1 min-h-0 flex flex-col' : ''}
        >
          <div className={`${showMobileFilters ? 'flex' : 'hidden sm:flex'} px-3 sm:px-4 py-2 sm:py-2.5 border-b flex-wrap items-center justify-between gap-2 ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Cari siswa English Plus..."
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
              {filteredRoster.length > 0 && (
                <div
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border flex-wrap ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200'}`}
                  title={`Set massal untuk ${filteredRoster.length} siswa yang sedang ditampilkan`}
                >
                  <span className="text-[10.5px] font-extrabold text-slate-500 dark:text-slate-400 mr-0.5">
                    Set Massal ({filteredRoster.length}):
                  </span>
                  {ENGLISH_PLUS_OPTIONS.map(opt => (
                    <button
                      key={opt.v}
                      type="button"
                      disabled={bulkSetting}
                      onClick={() => handleBulkSetPredikat(opt.v)}
                      className={`px-1.5 h-6 rounded-md text-[11px] font-black transition-all cursor-pointer disabled:opacity-50 active:scale-95 ${opt.bulk}`}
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

          {/* ─── TABEL SISWA ─── */}
          <div className={`overflow-auto ${isFullscreen ? 'flex-1 min-h-0' : 'max-h-[65vh]'}`}>
            {/* ─── MOBILE COMPACT LIST ─── */}
            <div className={`sm:hidden divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-200'}`}>
              {filteredRoster.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 font-semibold px-4">
                  {activeRoster.length === 0
                    ? 'Belum ada data siswa aktif.'
                    : 'Tidak ada siswa yang cocok dengan filter.'}
                </div>
              ) : (
                filteredRoster.map((s, idx) => (
                  <div
                    key={s.nisn}
                    className={`px-3 py-2.5 space-y-2 ${isDark ? (idx % 2 === 1 ? 'bg-slate-800/45' : 'bg-[#1E293B]') : (idx % 2 === 1 ? 'bg-slate-50' : 'bg-white')}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-bold text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                          <span className="text-xs font-extrabold truncate">{s.nama_lengkap}</span>
                        </div>
                        <div className="flex items-center gap-1.5 pl-6 mt-0.5">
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
                      {s.nilai && (
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-black shrink-0 ${getOptionMeta(s.nilai)?.badge || 'bg-slate-100 text-slate-700 border-slate-200'}`}>
                          {s.nilai} • {getOptionMeta(s.nilai)?.label || ''}
                        </span>
                      )}
                    </div>

                    <div className={`grid grid-cols-4 gap-1 p-1 rounded-xl border ${!s.nilai ? 'border-amber-400 bg-amber-50/70 dark:bg-amber-950/30' : isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
                      {ENGLISH_PLUS_OPTIONS.map(opt => {
                        const selected = String(s.nilai || '').trim().toUpperCase().replace(/\s+/g, '') === opt.v
                        return (
                          <button
                            key={opt.v}
                            type="button"
                            onClick={() => handleSelectPredikat(s, opt.v)}
                            className={`h-7 rounded-md border text-[11px] font-black transition-all cursor-pointer active:scale-95 ${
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
                ))
              )}
            </div>

            {/* ─── DESKTOP TABLE ─── */}
            <table className="hidden sm:table w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10">
                <tr className="bg-[#0F3460] text-white text-[11px] uppercase tracking-wider font-extrabold">
                  <th className="px-2.5 py-2.5 text-center w-10">No</th>
                  <th className="px-3 py-2.5 text-left min-w-[200px]">Nama Siswa</th>
                  <th className="px-2.5 py-2.5 text-center w-16">Kelas</th>
                  {periode === 'sas' && (
                    <th className="px-2 py-2.5 text-center w-16" title="Referensi nilai PSTS">PSTS</th>
                  )}
                  <th className="px-3 py-2.5 text-center min-w-[330px]">
                    Predikat English Plus ({periode === 'pts' ? 'PSTS' : 'Semester'})
                  </th>
                  <th className="px-3 py-2.5 text-left min-w-[160px]">Keterangan</th>
                </tr>
              </thead>
              <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                {filteredRoster.length === 0 ? (
                  <tr>
                    <td colSpan={periode === 'sas' ? 6 : 5} className="py-12 text-center text-slate-400 font-semibold">
                      {activeRoster.length === 0
                        ? 'Belum ada data siswa aktif.'
                        : 'Tidak ada siswa yang cocok dengan filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredRoster.map((s, idx) => {
                    const meta = getOptionMeta(s.nilai)
                    return (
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
                            {ENGLISH_PLUS_OPTIONS.map(opt => {
                              const selected = String(s.nilai || '').trim().toUpperCase().replace(/\s+/g, '') === opt.v
                              return (
                                <button
                                  key={opt.v}
                                  type="button"
                                  onClick={() => handleSelectPredikat(s, opt.v)}
                                  className={`min-w-[32px] px-1.5 h-8 rounded-lg border text-xs font-black transition-all cursor-pointer active:scale-95 ${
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
                          {meta ? (
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-extrabold ${
                              isDark ? 'bg-slate-800 border-slate-600 text-slate-200' : meta.badge
                            }`}>
                              <span>{meta.v}</span>
                              <span className="opacity-70">•</span>
                              <span>{meta.label}</span>
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold italic text-amber-600 dark:text-amber-400">
                              Belum dinilai
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
