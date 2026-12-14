import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { getSemesterAktif } from '../utils/semesterUtils'
import { useThemeMode } from './ThemeModeToggle'
import {
  loadMasterLegerDataset,
  exportMasterLegerExcel,
  exportRemedialExcel,
  exportMasterLegerPdf
} from '../utils/masterLegerEngine'

const buildThumbUrl = (url) => {
  if (!url) return ''
  if (url.includes('/upload/') && !url.includes('w_160')) {
    return url.replace('/upload/', '/upload/w_160,h_160,c_fill,g_face,q_auto,f_auto/')
  }
  return url
}

const fmtNum = (v, decimals = 2) => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? '—' : Number(v).toFixed(decimals)

const DEFAULT_RANK_CONFIG = {
  order: ['poin', 'presensi', 'ekskul'],
  enabled: { poin: true, presensi: true, ekskul: true },
  noTies: true
}

const RANK_CRITERIA_META = {
  poin: { label: 'Poin Siswa', hint: 'Poin tertinggi lebih unggul' },
  presensi: { label: 'Presensi (S/I/A)', hint: 'Alpha → Izin → Sakit paling sedikit unggul' },
  ekskul: { label: 'Nilai Ekskul', hint: 'Predikat Pramuka + Ekskul Utama tertinggi unggul' }
}

const parseEkskulGradeVal = (raw) => {
  if (raw === null || raw === undefined) return 0
  const s = String(raw).trim().toUpperCase()
  if (!s || s === '-' || s === '—') return 0
  const num = Number(s)
  if (!Number.isNaN(num)) {
    if (num >= 90) return 4
    if (num >= 80) return 3
    if (num >= 70) return 2
    if (num >= 60) return 1
    return num > 0 ? 0.5 : 0
  }
  if (s === 'A' || s === 'SB' || s.includes('SANGAT BAIK')) return 4
  if (s === 'B' || s === 'BAIK') return 3
  if (s === 'C' || s.includes('CUKUP')) return 2
  if (s === 'D' || s.includes('KURANG')) return 1
  return 0
}

const getEkskulRankScore = (r) => {
  const det = r?.ekskulDetail || {}
  return parseEkskulGradeVal(det.pramuka) + parseEkskulGradeVal(det.utamaNilai)
}

const getPresensiPenalty = (r) => {
  return (Number(r?.alpha) || 0) * 10000 + (Number(r?.izin) || 0) * 100 + (Number(r?.sakit) || 0)
}

const compareStudentsForRank = (a, b, rankConfig = DEFAULT_RANK_CONFIG) => {
  const avgDiff = (b.avgScore ?? -1) - (a.avgScore ?? -1)
  if (avgDiff !== 0) return avgDiff
  const totalDiff = (b.totalScore ?? -1) - (a.totalScore ?? -1)
  if (totalDiff !== 0) return totalDiff

  const order = Array.isArray(rankConfig?.order) ? rankConfig.order : DEFAULT_RANK_CONFIG.order
  const enabled = rankConfig?.enabled || DEFAULT_RANK_CONFIG.enabled
  for (const key of order) {
    if (!enabled[key]) continue
    if (key === 'poin') {
      const diff = (b.totalPoin ?? -9999) - (a.totalPoin ?? -9999)
      if (diff !== 0) return diff
    } else if (key === 'presensi') {
      const diff = getPresensiPenalty(a) - getPresensiPenalty(b)
      if (diff !== 0) return diff
    } else if (key === 'ekskul') {
      const diff = getEkskulRankScore(b) - getEkskulRankScore(a)
      if (diff !== 0) return diff
    }
  }
  return String(a.nama || '').localeCompare(String(b.nama || ''), 'id')
}

const buildRankTieKey = (r, decimalPlaces, rankConfig = DEFAULT_RANK_CONFIG) => {
  const parts = [
    Number(r.avgScore).toFixed(decimalPlaces),
    Number(r.totalScore ?? 0).toFixed(decimalPlaces)
  ]
  const order = Array.isArray(rankConfig?.order) ? rankConfig.order : DEFAULT_RANK_CONFIG.order
  const enabled = rankConfig?.enabled || DEFAULT_RANK_CONFIG.enabled
  for (const key of order) {
    if (!enabled[key]) continue
    if (key === 'poin') parts.push(`p:${r.totalPoin ?? -9999}`)
    else if (key === 'presensi') parts.push(`a:${getPresensiPenalty(r)}`)
    else if (key === 'ekskul') parts.push(`e:${getEkskulRankScore(r)}`)
  }
  return parts.join('|')
}

export default function MasterLegerSection({ activeTa, onClose, initialSemesterId = null }) {
  const { isDark } = useThemeMode()

  const [semesters, setSemesters] = useState([])
  const [selectedSemesterId, setSelectedSemesterId] = useState(initialSemesterId || '')
  const [kkm, setKkm] = useState(75)

  const [dataset, setDataset] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadText, setLoadText] = useState('Memuat data Master Leger...')
  const [loadPct, setLoadPct] = useState(10)
  const [errorMsg, setErrorMsg] = useState('')

  // Tabs & Filters
  const [activeTab, setActiveTab] = useState('tabel') // 'tabel' | 'peringkat' | 'analisis'
  const [selectedTingkat, setSelectedTingkat] = useState('ALL')
  const [selectedKelas, setSelectedKelas] = useState('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [quickFilter, setQuickFilter] = useState('all') // 'all' | 'remedial' | 'attention' | 'top10'
  const [sortBy, setSortBy] = useState({ key: 'default', dir: 'asc' })
  const [showExtraCols, setShowExtraCols] = useState(false) // Toggle Ekskul & Poin Kedisiplinan

  // Mapel visibility checklist (persisted in localStorage)
  const [hiddenMapelIds, setHiddenMapelIds] = useState(() => {
    try {
      const raw = localStorage.getItem('ebm_master_leger_hidden_mapels')
      return raw ? JSON.parse(raw) : []
    } catch { return [] }
  })
  const [mapelPickerOpen, setMapelPickerOpen] = useState(false)

  // Presisi angka di belakang koma untuk penentuan ranking & tampilan rapat guru (0..4 desimal)
  const [decimalPlaces, setDecimalPlaces] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('ebm_master_leger_decimals'))
      return Number.isInteger(saved) && saved >= 0 && saved <= 4 ? saved : 2
    } catch { return 2 }
  })
  const handleChangeDecimals = (val) => {
    const n = Math.max(0, Math.min(4, Number(val) || 0))
    setDecimalPlaces(n)
    try { localStorage.setItem('ebm_master_leger_decimals', String(n)) } catch {}
  }
  const fmt2 = useCallback((v) => fmtNum(v, decimalPlaces), [decimalPlaces])

  // Aturan Tie-Breaker Ranking (Poin, Presensi, Ekskul & Anti-Kembar) — tersimpan otomatis
  const [rankConfig, setRankConfig] = useState(() => {
    try {
      const raw = localStorage.getItem('ebm_master_leger_rank_rules')
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && Array.isArray(parsed.order) && parsed.enabled) {
          return {
            order: parsed.order.filter(k => ['poin', 'presensi', 'ekskul'].includes(k)),
            enabled: { ...DEFAULT_RANK_CONFIG.enabled, ...parsed.enabled },
            noTies: parsed.noTies !== false
          }
        }
      }
    } catch {}
    return DEFAULT_RANK_CONFIG
  })
  const [rankRuleMenuOpen, setRankRuleMenuOpen] = useState(false)

  const updateRankConfig = (updater) => {
    setRankConfig(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      try { localStorage.setItem('ebm_master_leger_rank_rules', JSON.stringify(next)) } catch {}
      return next
    })
  }
  const toggleRankCriterion = (key) => {
    updateRankConfig(prev => ({
      ...prev,
      enabled: { ...prev.enabled, [key]: !prev.enabled[key] }
    }))
  }
  const moveRankCriterion = (key, dir) => {
    updateRankConfig(prev => {
      const idx = prev.order.indexOf(key)
      const target = idx + dir
      if (idx === -1 || target < 0 || target >= prev.order.length) return prev
      const nextOrder = [...prev.order]
      const [item] = nextOrder.splice(idx, 1)
      nextOrder.splice(target, 0, item)
      return { ...prev, order: nextOrder }
    })
  }

  const toggleMapelVisible = (mapelId) => {
    setHiddenMapelIds(prev => {
      const next = prev.includes(mapelId) ? prev.filter(id => id !== mapelId) : [...prev, mapelId]
      try { localStorage.setItem('ebm_master_leger_hidden_mapels', JSON.stringify(next)) } catch {}
      return next
    })
  }
  const setAllMapelsVisible = (showAll) => {
    const next = showAll ? [] : (dataset?.mapels || []).map(m => m.id)
    setHiddenMapelIds(next)
    try { localStorage.setItem('ebm_master_leger_hidden_mapels', JSON.stringify(next)) } catch {}
  }

  // Student Detail Drawer (dengan animasi slide-in & slide-out halus + on-demand foto siswa)
  const [selectedStudent, setSelectedStudent] = useState(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [studentPhotoUrl, setStudentPhotoUrl] = useState('')
  const [photoLoading, setPhotoLoading] = useState(false)

  const openStudentDrawer = useCallback((student) => {
    setSelectedStudent(student)
    setStudentPhotoUrl('')
    setPhotoLoading(true)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => setDrawerOpen(true))
    })
    // Fetch 1 foto siswa saja secara on-demand (tidak membebani tabel utama)
    if (student?.nisn) {
      supabase
        .from('foto')
        .select('cloudinary_url, tahun_ajaran_id')
        .eq('nisn', student.nisn)
        .then(({ data }) => {
          const rows = data || []
          const matchTa = activeTa?.id ? rows.find(r => r.tahun_ajaran_id === activeTa.id) : null
          const pick = matchTa || rows[0]
          setStudentPhotoUrl(pick?.cloudinary_url ? buildThumbUrl(pick.cloudinary_url) : '')
        })
        .catch(() => setStudentPhotoUrl(''))
        .finally(() => setPhotoLoading(false))
    } else {
      setPhotoLoading(false)
    }
  }, [activeTa?.id])

  const closeStudentDrawer = useCallback(() => {
    setDrawerOpen(false)
    setTimeout(() => {
      setSelectedStudent(null)
    }, 280)
  }, [])

  useEffect(() => {
    if (!selectedStudent) return
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeStudentDrawer()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedStudent, closeStudentDrawer])

  // Export State
  const [exporting, setExporting] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [exportProgress, setExportProgress] = useState('')

  // 1. Fetch Semesters
  useEffect(() => {
    let mounted = true
    const run = async () => {
      let q = supabase.from('semester').select('id, nomor, tahun_ajaran_id, tanggal_mulai, tanggal_selesai').order('nomor', { ascending: true })
      if (activeTa?.id) q = q.eq('tahun_ajaran_id', activeTa.id)
      const { data } = await q
      if (!mounted) return
      const list = data || []
      setSemesters(list)
      if (!selectedSemesterId && list.length > 0) {
        const aktif = getSemesterAktif(list)
        setSelectedSemesterId(aktif?.id || list[0].id)
      }
    }
    run()
    return () => { mounted = false }
  }, [activeTa?.id])

  // 2. Load Dataset
  const fetchDataset = useCallback(async () => {
    if (!selectedSemesterId) return
    setLoading(true)
    setErrorMsg('')
    setLoadPct(8)
    setLoadText('Menghubungkan ke server...')
    try {
      const ds = await loadMasterLegerDataset({
        semesterId: selectedSemesterId,
        activeTa,
        kkm,
        onProgress: (txt, pct) => {
          setLoadText(txt)
          if (pct !== undefined) setLoadPct(pct)
        }
      })
      setDataset(ds)
    } catch (err) {
      console.error('[MasterLeger] Load error:', err)
      setErrorMsg(err?.message || 'Gagal memuat Master Leger.')
    } finally {
      setLoading(false)
    }
  }, [selectedSemesterId, activeTa, kkm])

  useEffect(() => {
    if (selectedSemesterId) fetchDataset()
  }, [selectedSemesterId, fetchDataset])

  // Reset selectedKelas if tingkat changes and class doesn't match
  useEffect(() => {
    if (selectedTingkat !== 'ALL' && selectedKelas !== 'ALL') {
      if (selectedKelas.replace(/\D/g, '') !== selectedTingkat) {
        setSelectedKelas('ALL')
      }
    }
  }, [selectedTingkat, selectedKelas])

  // Effective dataset recalculated dynamically for checked mapels AND selected decimal precision
  const effectiveDataset = useMemo(() => {
    if (!dataset) return null

    const hiddenSet = new Set(hiddenMapelIds || [])
    const activeMapels = dataset.mapels.filter(m => !hiddenSet.has(m.id))

    const recomputedRows = dataset.studentRows.map(r => {
      let totalScore = 0
      let scoredCount = 0
      const belowKkmMapels = []
      for (const m of activeMapels) {
        const sc = r.mapelScores[m.id]
        if (sc !== null && sc !== undefined && !isNaN(sc)) {
          totalScore += sc
          scoredCount++
          if (sc < kkm) {
            belowKkmMapels.push({ mapelId: m.id, mapelNama: m.nama, singkatan: m.singkatan || m.nama, score: sc })
          }
        }
      }
      const avgScoreRaw = scoredCount > 0 ? (totalScore / scoredCount) : null
      const avgScore = avgScoreRaw !== null ? +avgScoreRaw.toFixed(decimalPlaces) : null
      const predikat = avgScore === null ? '-' : avgScore >= 90 ? 'A' : avgScore >= 80 ? 'B' : avgScore >= 70 ? 'C' : avgScore >= 60 ? 'D' : 'E'
      return {
        ...r,
        totalScore: scoredCount > 0 ? +totalScore.toFixed(decimalPlaces) : null,
        totalScoreRaw: scoredCount > 0 ? totalScore : null,
        avgScore,
        avgScoreRaw,
        scoredCount,
        predikat,
        belowKkmCount: belowKkmMapels.length,
        belowKkmMapels,
        rankKelas: null,
        rankAngkatan: null
      }
    })

    const assignRanks = (rows, field) => {
      const ranked = rows
        .filter(r => r.avgScore !== null)
        .sort((a, b) => compareStudentsForRank(a, b, rankConfig))
      if (rankConfig.noTies) {
        const rankByNisn = new Map()
        ranked.forEach((r, idx) => { rankByNisn.set(r.nisn, idx + 1) })
        rows.forEach(r => { r[field] = r.avgScore !== null ? rankByNisn.get(r.nisn) : null })
      } else {
        const rankMap = new Map()
        ranked.forEach((r, idx) => {
          const k = buildRankTieKey(r, decimalPlaces, rankConfig)
          if (!rankMap.has(k)) rankMap.set(k, idx + 1)
        })
        rows.forEach(r => { r[field] = r.avgScore !== null ? rankMap.get(buildRankTieKey(r, decimalPlaces, rankConfig)) : null })
      }
    }

    const rowsByClass = {}
    dataset.classes.forEach(c => {
      const list = recomputedRows.filter(r => r.kelas === c)
      assignRanks(list, 'rankKelas')
      rowsByClass[c] = list
    })

    const topByGrade = {}
    dataset.grades.forEach(g => {
      const list = recomputedRows.filter(r => r.tingkat === g)
      assignRanks(list, 'rankAngkatan')
      topByGrade[g] = [...list]
        .filter(r => r.avgScore !== null)
        .sort((a, b) => compareStudentsForRank(a, b, rankConfig))
        .slice(0, 10)
    })

    const classSummaries = dataset.classSummaries.map(cs => {
      const list = rowsByClass[cs.kelas] || []
      const avgs = list.map(r => r.avgScoreRaw ?? r.avgScore).filter(v => v !== null)
      const avgKelas = avgs.length > 0 ? +(avgs.reduce((a, b) => a + b, 0) / avgs.length).toFixed(decimalPlaces) : null
      const highest = avgs.length > 0 ? +Math.max(...avgs).toFixed(decimalPlaces) : null
      const lowest = avgs.length > 0 ? +Math.min(...avgs).toFixed(decimalPlaces) : null
      const tuntasCount = list.filter(r => r.avgScore !== null && r.avgScore >= kkm).length
      const tuntasPercent = avgs.length > 0 ? Math.round((tuntasCount / avgs.length) * 100) : 0
      const remedialStudentsCount = list.filter(r => r.belowKkmCount > 0).length
      const rank1 = list.find(r => r.rankKelas === 1)
      const mapelAvgs = {}
      activeMapels.forEach(m => {
        const mVals = list.map(r => r.mapelScores[m.id]).filter(v => v !== null && v !== undefined && !isNaN(v))
        mapelAvgs[m.id] = mVals.length > 0 ? +(mVals.reduce((a, b) => a + b, 0) / mVals.length).toFixed(decimalPlaces) : null
      })
      return {
        ...cs,
        avgKelas,
        highest,
        lowest,
        tuntasCount,
        tuntasPercent,
        remedialStudentsCount,
        rank1Nama: rank1?.nama || '-',
        rank1Score: rank1?.avgScore ?? null,
        mapelAvgs
      }
    })

    return {
      ...dataset,
      mapels: activeMapels,
      studentRows: recomputedRows,
      rowsByClass,
      classSummaries,
      topByGrade,
      subjectAnalysis: dataset.subjectAnalysis.filter(sa => !hiddenSet.has(sa.id))
    }
  }, [dataset, hiddenMapelIds, kkm, decimalPlaces, rankConfig])

  // Classes matching selectedTingkat
  const visibleClasses = useMemo(() => {
    if (!effectiveDataset) return []
    if (selectedTingkat === 'ALL') return effectiveDataset.classes
    return effectiveDataset.classes.filter(c => c.replace(/\D/g, '') === selectedTingkat)
  }, [effectiveDataset, selectedTingkat])

  // Filtered & Sorted Student Rows
  const filteredRows = useMemo(() => {
    if (!effectiveDataset) return []
    let rows = effectiveDataset.studentRows

    if (selectedTingkat !== 'ALL') {
      rows = rows.filter(r => r.tingkat === selectedTingkat)
    }
    if (selectedKelas !== 'ALL') {
      rows = rows.filter(r => r.kelas === selectedKelas)
    }
    if (quickFilter === 'remedial') {
      rows = rows.filter(r => r.belowKkmCount > 0)
    } else if (quickFilter === 'attention') {
      rows = rows.filter(r => r.needsAttention)
    } else if (quickFilter === 'top10') {
      rows = [...rows]
        .filter(r => r.avgScore !== null)
        .sort((a, b) => (b.avgScore - a.avgScore) || (b.totalScore - a.totalScore))
        .slice(0, 10)
    }

    const q = searchQuery.trim().toLowerCase()
    if (q) {
      rows = rows.filter(r =>
        r.nama.toLowerCase().includes(q) ||
        r.nisn.toLowerCase().includes(q) ||
        String(r.nipd || '').toLowerCase().includes(q) ||
        r.kelas.toLowerCase().includes(q)
      )
    }

    // Hitung rank dinamis sesuai cakupan data yang sedang ditampilkan:
    // - 1 kelas spesifik -> rankKelas
    // - 1 tingkat (Semua Rombel) -> rankAngkatan
    // - Semua Tingkat & Semua Rombel (Sekolah) -> rank lintas semua siswa tampil
    let scopeRows = effectiveDataset.studentRows
    if (selectedTingkat !== 'ALL') scopeRows = scopeRows.filter(r => r.tingkat === selectedTingkat)
    if (selectedKelas !== 'ALL') scopeRows = scopeRows.filter(r => r.kelas === selectedKelas)

    const scopeRanked = scopeRows
      .filter(r => r.avgScore !== null)
      .sort((a, b) => compareStudentsForRank(a, b, rankConfig))
    const scopeRankByNisn = new Map()
    const scopeRankByKey = new Map()
    scopeRanked.forEach((r, idx) => {
      scopeRankByNisn.set(r.nisn, idx + 1)
      const k = buildRankTieKey(r, decimalPlaces, rankConfig)
      if (!scopeRankByKey.has(k)) scopeRankByKey.set(k, idx + 1)
    })

    rows = rows.map(r => {
      let displayRank = r.rankKelas
      if (selectedKelas === 'ALL' && selectedTingkat !== 'ALL') {
        displayRank = r.rankAngkatan
      } else if (selectedKelas === 'ALL' && selectedTingkat === 'ALL') {
        displayRank = r.avgScore !== null
          ? (rankConfig.noTies ? scopeRankByNisn.get(r.nisn) : scopeRankByKey.get(buildRankTieKey(r, decimalPlaces, rankConfig)))
          : null
      }
      return { ...r, displayRank }
    })

    // Sorting
    if (sortBy.key !== 'default') {
      const dir = sortBy.dir === 'asc' ? 1 : -1
      rows = [...rows].sort((a, b) => {
        if (sortBy.key === 'nama') return a.nama.localeCompare(b.nama) * dir
        if (sortBy.key === 'kelas') return a.kelas.localeCompare(b.kelas) * dir
        if (sortBy.key === 'avg') return (((a.avgScore ?? -1) - (b.avgScore ?? -1)) * dir) || (((a.totalScore ?? -1) - (b.totalScore ?? -1)) * dir) || compareStudentsForRank(a, b, rankConfig)
        if (sortBy.key === 'total') return (((a.totalScore ?? -1) - (b.totalScore ?? -1)) * dir) || (((a.avgScore ?? -1) - (b.avgScore ?? -1)) * dir) || compareStudentsForRank(a, b, rankConfig)
        if (sortBy.key === 'rank') return (((a.displayRank ?? 9999) - (b.displayRank ?? 9999)) * dir) || compareStudentsForRank(a, b, rankConfig)
        if (sortBy.key === 'remedial') return (a.belowKkmCount - b.belowKkmCount) * dir
        if (sortBy.key.startsWith('mapel:')) {
          const mid = sortBy.key.slice(6)
          return ((a.mapelScores[mid] ?? -1) - (b.mapelScores[mid] ?? -1)) * dir
        }
        return 0
      })
    } else if (selectedKelas === 'ALL' && quickFilter !== 'top10') {
      // Default: urutkan per kelas lalu nama
      rows = [...rows].sort((a, b) => {
        const cDiff = (effectiveDataset.classes.indexOf(a.kelas) - effectiveDataset.classes.indexOf(b.kelas))
        if (cDiff !== 0) return cDiff
        return a.nama.localeCompare(b.nama)
      })
    }

    return rows
  }, [effectiveDataset, selectedTingkat, selectedKelas, quickFilter, searchQuery, sortBy, decimalPlaces, rankConfig])

  // KPI summary for current filtered view
  const kpi = useMemo(() => {
    const total = filteredRows.length
    const rated = filteredRows.filter(r => r.avgScore !== null)
    const avg = rated.length > 0
      ? +(rated.reduce((acc, r) => acc + (r.avgScoreRaw ?? r.avgScore), 0) / rated.length).toFixed(decimalPlaces)
      : null
    const tuntas = rated.filter(r => r.avgScore >= kkm).length
    const tuntasPct = rated.length > 0 ? Math.round((tuntas / rated.length) * 100) : 0
    const remedialCount = filteredRows.filter(r => r.belowKkmCount > 0).length
    const topStudent = [...rated].sort((a, b) => compareStudentsForRank(a, b, rankConfig))[0] || null
    return { total, ratedCount: rated.length, avg, tuntasPct, remedialCount, topStudent }
  }, [filteredRows, kkm, decimalPlaces, rankConfig])

  // Column averages for footer
  const colAvgs = useMemo(() => {
    if (!effectiveDataset) return {}
    const out = {}
    effectiveDataset.mapels.forEach(m => {
      const vals = filteredRows.map(r => r.mapelScores[m.id]).filter(v => v !== null)
      out[m.id] = vals.length > 0 ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(decimalPlaces) : '—'
    })
    return out
  }, [effectiveDataset, filteredRows, decimalPlaces])

  const toggleSort = (key) => {
    setSortBy(prev => {
      if (prev.key === key) {
        return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      }
      const defaultDesc = key === 'avg' || key === 'total' || key === 'remedial' || key.startsWith('mapel:')
      return { key, dir: defaultDesc ? 'desc' : 'asc' }
    })
  }

  const handleExport = async (scope) => {
    if (!effectiveDataset || exporting) return
    setExportMenuOpen(false)
    setExporting(true)
    setExportProgress('Menyiapkan Excel...')
    try {
      if (scope === 'remedial') {
        await exportRemedialExcel({ dataset: effectiveDataset, selectedTingkat, selectedKelas })
      } else if (scope === 'pdf') {
        await exportMasterLegerPdf({
          dataset: effectiveDataset,
          scope: selectedKelas !== 'ALL' ? 'kelas' : selectedTingkat !== 'ALL' ? 'grade' : 'all',
          selectedTingkat,
          selectedKelas,
          decimalPlaces
        })
      } else {
        await exportMasterLegerExcel({
          dataset: effectiveDataset,
          scope,
          selectedTingkat,
          selectedKelas,
          decimalPlaces,
          onProgress: (txt) => setExportProgress(txt)
        })
      }
    } catch (err) {
      alert('Gagal mengekspor Master Leger: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setExporting(false)
      setExportProgress('')
    }
  }

  // Theme tokens (Solid Pekat)
  const bgRoot = isDark ? 'bg-[#0F172A] text-slate-100' : 'bg-[#F8FAFC] text-slate-900'
  const bgCard = isDark ? 'bg-[#1E293B] border-slate-700' : 'bg-white border-slate-200'
  const bgHeader = isDark ? 'bg-[#0B1120] border-slate-800' : 'bg-[#0F3460] border-[#0A2540] text-white'

  const selectedStudentClassSummary = useMemo(() => {
    if (!selectedStudent || !effectiveDataset) return null
    return effectiveDataset.classSummaries.find(c => c.kelas === selectedStudent.kelas) || null
  }, [selectedStudent, effectiveDataset])

  const content = (
    <div className={`fixed inset-0 z-[9999] w-screen h-screen flex flex-col ${bgRoot} overflow-hidden`}>
      {/* ─── TOP FULL-SCREEN HEADER ──────────────────────────────────────── */}
      <header className={`shrink-0 px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 ${bgHeader}`}>
        <div className="flex items-center gap-3 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <span>←</span>
              <span>Kembali</span>
            </button>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-extrabold text-white truncate">
                Master Leger Nilai Sekolah
              </h1>
              <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-teal-500 text-slate-950 text-[10px] font-black uppercase">
                Full Screen
              </span>
            </div>
            <p className="text-[11px] text-sky-200 truncate">
              {activeTa?.nama || 'Tahun Ajaran Aktif'}
              {dataset?.metodeLabel ? ` • ${dataset.metodeLabel}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Semester Picker */}
          <select
            value={selectedSemesterId}
            onChange={(e) => setSelectedSemesterId(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-bold border border-slate-300 outline-none cursor-pointer"
          >
            {semesters.map(s => (
              <option key={s.id} value={s.id}>Semester {s.nomor}</option>
            ))}
          </select>

          {/* KKM Input */}
          <div className="flex items-center gap-1 bg-white/15 px-2.5 py-1 rounded-lg text-xs text-white font-bold">
            <span>KKM:</span>
            <input
              type="number"
              min="0"
              max="100"
              value={kkm}
              onChange={(e) => setKkm(Number(e.target.value) || 0)}
              className="w-11 px-1 py-0.5 rounded bg-white text-slate-900 text-center font-extrabold text-xs outline-none"
            />
          </div>

          <div
            className="flex items-center gap-1 bg-white/15 px-2.5 py-1 rounded-lg text-xs text-white font-bold"
            title="Atur jumlah angka di belakang koma untuk rerata & penentuan peringkat saat rapat guru"
          >
            <span>Desimal:</span>
            <select
              value={decimalPlaces}
              onChange={(e) => handleChangeDecimals(e.target.value)}
              className="px-1.5 py-0.5 rounded bg-white text-slate-900 font-extrabold text-xs outline-none cursor-pointer"
            >
              <option value={0}>0</option>
              <option value={1}>1</option>
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
            </select>
          </div>

          {/* Refresh */}
          <button
            type="button"
            onClick={fetchDataset}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
          >
            {loading ? 'Memuat...' : 'Muat Ulang'}
          </button>

          {/* Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportMenuOpen(prev => !prev)}
              disabled={loading || exporting || !dataset}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <span>{exporting ? (exportProgress || 'Mengekspor...') : 'Export Excel ▾'}</span>
            </button>

            {exportMenuOpen && (
              <div
                className={`absolute right-0 mt-1.5 w-64 rounded-xl border shadow-xl z-50 overflow-hidden ${isDark ? 'bg-[#1E293B] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-800'}`}
              >
                <div className="px-3 py-2 text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-slate-200/60">
                  Pilih Cakupan Export Excel
                </div>
                <button
                  type="button"
                  onClick={() => handleExport('all')}
                  className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-emerald-500/15 transition-colors flex flex-col cursor-pointer"
                >
                  <span>Seluruh Sekolah (Semua Kelas)</span>
                  <span className="text-[10px] font-normal text-slate-400">Ringkasan Sekolah + Analisis Mapel + Semua Sheet Kelas</span>
                </button>
                {selectedTingkat !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => handleExport('grade')}
                    className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-emerald-500/15 transition-colors flex flex-col border-t border-slate-200/40 cursor-pointer"
                  >
                    <span>Tingkat Kelas {selectedTingkat} Saja</span>
                    <span className="text-[10px] font-normal text-slate-400">Ringkasan + Semua rombel Kelas {selectedTingkat}</span>
                  </button>
                )}
                {selectedKelas !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => handleExport('kelas')}
                    className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-emerald-500/15 transition-colors flex flex-col border-t border-slate-200/40 cursor-pointer"
                  >
                    <span>Kelas {selectedKelas} Saja (Excel)</span>
                    <span className="text-[10px] font-normal text-slate-400">1 Sheet Leger siap cetak + tanda tangan</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleExport('pdf')}
                  className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-indigo-500/15 transition-colors flex flex-col border-t border-slate-200/40 cursor-pointer"
                >
                  <span>Cetak / Download PDF Resmi (A4 Landscape)</span>
                  <span className="text-[10px] font-normal text-slate-400">Siap tanda tangan Wali Kelas &amp; Kepala Sekolah</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('remedial')}
                  className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-rose-500/15 transition-colors flex flex-col border-t border-slate-200/40 cursor-pointer text-rose-600 dark:text-rose-400"
                >
                  <span>Export Daftar Remedial &amp; Perhatian Khusus</span>
                  <span className="text-[10px] font-normal text-slate-400">Rekap siswa &lt; KKM &amp; Alpha untuk rapat guru</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ─── NAVIGATION TABS + FILTERS ───────────────────────────────────── */}
      <div className={`shrink-0 px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2.5 ${bgCard}`}>
        {/* Tabs */}
        <div className="flex items-center gap-1.5">
          {[
            { id: 'tabel', label: 'Tabel Master Leger' },
            { id: 'peringkat', label: 'Peringkat Paralel (Top 10)' },
            { id: 'analisis', label: 'Analisis Mapel (Remedial)' }
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                activeTab === t.id
                  ? 'bg-[#0F3460] text-white'
                  : isDark
                  ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Filters + Mapel Checklist */}
        {effectiveDataset && (
          <div className="flex items-center gap-2 flex-wrap">
            {/* Aturan Penentu Ranking (Tie-Breaker Poin, Presensi, Ekskul) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => { setRankRuleMenuOpen(prev => !prev); setMapelPickerOpen(false) }}
                className={`px-3 py-1.5 rounded-lg border text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  Object.values(rankConfig.enabled || {}).some(Boolean) || rankConfig.noTies
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-900 dark:bg-emerald-950/60 dark:border-emerald-700 dark:text-emerald-200'
                    : isDark
                    ? 'bg-slate-800 border-slate-600 text-white hover:bg-slate-700'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                }`}
                title="Atur urutan pemecah nilai kembar (Poin Siswa, Presensi, Ekskul) agar ranking tidak kembar"
              >
                <span>
                  Aturan Ranking ({Object.values(rankConfig.enabled || {}).filter(Boolean).length}{rankConfig.noTies ? ' • Unik' : ''}) ▾
                </span>
              </button>

              {rankRuleMenuOpen && (
                <div
                  className={`absolute right-0 mt-1.5 w-80 rounded-xl border shadow-2xl z-50 overflow-hidden ${isDark ? 'bg-[#1E293B] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-800'}`}
                >
                  <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Urutan Penentu Ranking (Jika Nilai Sama)
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      1. Rerata &amp; Jumlah Nilai (Utama), lalu pembanding berikut:
                    </p>
                  </div>
                  <div className="p-2 space-y-1.5">
                    {rankConfig.order.map((key, idx) => {
                      const meta = RANK_CRITERIA_META[key]
                      if (!meta) return null
                      const isOn = Boolean(rankConfig.enabled[key])
                      return (
                        <div
                          key={key}
                          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border ${
                            isOn
                              ? (isDark ? 'bg-slate-800/90 border-slate-600' : 'bg-slate-50 border-slate-200')
                              : (isDark ? 'bg-slate-900/40 border-slate-800 opacity-60' : 'bg-white border-slate-100 opacity-60')
                          }`}
                        >
                          <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={isOn}
                              onChange={() => toggleRankCriterion(key)}
                              className="w-4 h-4 mt-0.5 rounded accent-[#0F3460] cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold flex items-center gap-1.5">
                                <span className="px-1.5 py-0.2 rounded bg-[#0F3460] text-white text-[9px]">#{idx + 2}</span>
                                <span>{meta.label}</span>
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">{meta.hint}</div>
                            </div>
                          </label>
                          <div className="flex flex-col gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveRankCriterion(key, -1)}
                              className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 text-[10px] font-bold hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                              title="Naikkan prioritas"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              disabled={idx === rankConfig.order.length - 1}
                              onClick={() => moveRankCriterion(key, 1)}
                              className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 text-[10px] font-bold hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                              title="Turunkan prioritas"
                            >
                              ▼
                            </button>
                          </div>
                        </div>
                      )
                    })}

                    <label className={`flex items-start gap-2 px-2.5 py-2 rounded-lg border cursor-pointer ${isDark ? 'bg-emerald-950/30 border-emerald-800' : 'bg-emerald-50 border-emerald-200'}`}>
                      <input
                        type="checkbox"
                        checked={Boolean(rankConfig.noTies)}
                        onChange={() => updateRankConfig(prev => ({ ...prev, noTies: !prev.noTies }))}
                        className="w-4 h-4 mt-0.5 rounded accent-emerald-600 cursor-pointer shrink-0"
                      />
                      <div>
                        <div className="text-xs font-extrabold text-emerald-900 dark:text-emerald-200">
                          Anti Ranking Kembar (Nomor Unik)
                        </div>
                        <div className="text-[10px] text-emerald-700 dark:text-emerald-300">
                          Jika semua kriteria masih identik, urutkan unik #1, #2, #3 tanpa angka kembar.
                        </div>
                      </div>
                    </label>
                  </div>
                  <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-800/70">
                    <button
                      type="button"
                      onClick={() => updateRankConfig(DEFAULT_RANK_CONFIG)}
                      className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                    >
                      Reset Default
                    </button>
                    <button
                      type="button"
                      onClick={() => setRankRuleMenuOpen(false)}
                      className="px-2.5 py-1 rounded bg-[#0F3460] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Selesai
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Checklist Mapel Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => { setMapelPickerOpen(prev => !prev); setRankRuleMenuOpen(false) }}
                className={`px-3 py-1.5 rounded-lg border text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  hiddenMapelIds.length > 0
                    ? 'bg-amber-100 border-amber-400 text-amber-900'
                    : isDark
                    ? 'bg-slate-800 border-slate-600 text-white hover:bg-slate-700'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                }`}
                title="Pilih mata pelajaran yang ingin ditampilkan & di-export"
              >
                <span>Mapel ({effectiveDataset.mapels.length}/{dataset.mapels.length}) ▾</span>
              </button>

              {mapelPickerOpen && (
                <div
                  className={`absolute right-0 mt-1.5 w-72 rounded-xl border shadow-2xl z-50 overflow-hidden ${isDark ? 'bg-[#1E293B] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-800'}`}
                >
                  <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Pilih Mapel Tampil</span>
                    <div className="flex items-center gap-2 text-[11px] font-bold">
                      <button type="button" onClick={() => setAllMapelsVisible(true)} className="text-indigo-600 hover:underline cursor-pointer">Semua</button>
                      <span className="text-slate-300">|</span>
                      <button type="button" onClick={() => setAllMapelsVisible(false)} className="text-rose-600 hover:underline cursor-pointer">Kosongkan</button>
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto p-1.5 space-y-0.5">
                    {dataset.mapels.map(m => {
                      const checked = !hiddenMapelIds.includes(m.id)
                      return (
                        <label
                          key={m.id}
                          className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg cursor-pointer text-xs font-semibold ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMapelVisible(m.id)}
                            className="w-4 h-4 rounded accent-[#0F3460] cursor-pointer"
                          />
                          <span className="truncate flex-1">{m.nama}</span>
                          {m.singkatan && (
                            <span className="text-[10px] font-bold text-slate-400 shrink-0">{m.singkatan}</span>
                          )}
                        </label>
                      )
                    })}
                  </div>
                  <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-800/70">
                    <span className="text-[10px] text-slate-500">Rerata, Rank &amp; Excel ikut otomatis</span>
                    <button
                      type="button"
                      onClick={() => setMapelPickerOpen(false)}
                      className="px-2.5 py-1 rounded bg-[#0F3460] text-white text-[11px] font-bold cursor-pointer"
                    >
                      Selesai
                    </button>
                  </div>
                </div>
              )}
            </div>

            {activeTab === 'tabel' && (
              <>
                <select
                  value={selectedTingkat}
                  onChange={(e) => setSelectedTingkat(e.target.value)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-800'}`}
                >
                  <option value="ALL">Semua Tingkat</option>
                  {effectiveDataset.grades.map(g => (
                    <option key={g} value={g}>Kelas {g}</option>
                  ))}
                </select>

                <select
                  value={selectedKelas}
                  onChange={(e) => setSelectedKelas(e.target.value)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-800'}`}
                >
                  <option value="ALL">Semua Rombel ({visibleClasses.length})</option>
                  {visibleClasses.map(c => (
                    <option key={c} value={c}>Kelas {c}</option>
                  ))}
                </select>

                <select
                  value={quickFilter}
                  onChange={(e) => setQuickFilter(e.target.value)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold outline-none ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-800'}`}
                >
                  <option value="all">Tampilkan: Semua Siswa</option>
                  <option value="remedial">Perlu Remedial (&lt; KKM)</option>
                  <option value="attention">Perhatian Khusus (Rapat)</option>
                  <option value="top10">Top 10 Nilai Tertinggi</option>
                </select>

                <button
                  type="button"
                  onClick={() => setShowExtraCols(prev => !prev)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                    showExtraCols
                      ? 'bg-teal-600 border-teal-600 text-white'
                      : isDark
                      ? 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                  title="Tampilkan / sembunyikan kolom Ekskul & Poin Kedisiplinan"
                >
                  {showExtraCols ? '✓ Ekskul & Poin' : '+ Ekskul & Poin'}
                </button>

                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama / NISN / NIPD..."
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium w-48 sm:w-56 outline-none ${isDark ? 'bg-slate-800 border-slate-600 text-white placeholder-slate-400' : 'bg-white border-slate-300 text-slate-800 placeholder-slate-400'}`}
                />
              </>
            )}
          </div>
        )}
      </div>

      {/* ─── KPI SUMMARY STRIP ───────────────────────────────────────────── */}
      {!loading && dataset && activeTab === 'tabel' && (
        <div className={`shrink-0 px-4 py-2 border-b grid grid-cols-2 sm:grid-cols-5 gap-2 ${isDark ? 'bg-[#162032] border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
          <div className={`px-3 py-1.5 rounded-lg border ${bgCard}`}>
            <div className="text-[10px] font-bold uppercase text-slate-400">Siswa Ditampilkan</div>
            <div className="text-sm font-black">{kpi.total} <span className="text-[11px] font-semibold text-slate-400">({kpi.ratedCount} dinilai)</span></div>
          </div>
          <div className={`px-3 py-1.5 rounded-lg border ${bgCard}`}>
            <div className="text-[10px] font-bold uppercase text-slate-400">Rata-rata</div>
            <div className="text-sm font-black text-indigo-600 dark:text-indigo-400">{fmt2(kpi.avg)}</div>
          </div>
          <div className={`px-3 py-1.5 rounded-lg border ${bgCard}`}>
            <div className="text-[10px] font-bold uppercase text-slate-400">Ketuntasan KKM ({kkm})</div>
            <div className="text-sm font-black text-emerald-600 dark:text-emerald-400">{kpi.tuntasPct}%</div>
          </div>
          <div className={`px-3 py-1.5 rounded-lg border ${bgCard}`}>
            <div className="text-[10px] font-bold uppercase text-slate-400">Siswa Ada Mapel &lt; KKM</div>
            <div className={`text-sm font-black ${kpi.remedialCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600'}`}>
              {kpi.remedialCount} siswa
            </div>
          </div>
          <div className={`px-3 py-1.5 rounded-lg border col-span-2 sm:col-span-1 ${bgCard}`}>
            <div className="text-[10px] font-bold uppercase text-slate-400">Peringkat 1 (Filter Aktif)</div>
            <div className="text-xs font-black truncate" title={kpi.topStudent?.nama || '-'}>
              {kpi.topStudent ? `${kpi.topStudent.nama} (${fmt2(kpi.topStudent.avgScore)})` : '-'}
            </div>
          </div>
        </div>
      )}

      {/* ─── MAIN CONTENT AREA ───────────────────────────────────────────── */}
      <main className="flex-1 min-h-0 overflow-hidden flex flex-col relative">
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 select-none">
            <div
              className={`w-[76px] h-[76px] rounded-full flex items-center justify-center border ${
                isDark ? 'bg-[#1E293B] border-slate-700' : 'bg-[#F9F7F7] border-slate-200'
              }`}
            >
              <img
                src="/logo.png?v=1784818000"
                alt="eBudiMulia"
                className="w-[54px] h-[54px] object-contain"
              />
            </div>

            <div className="mt-3 flex items-center gap-1.5">
              <span className="h-1 w-6 rounded-full" style={{ backgroundColor: '#E94560' }} />
              <span className="h-1 w-3.5 rounded-full" style={{ backgroundColor: isDark ? '#F9F7F7' : '#0F3460' }} />
              <span className="h-1 w-2.5 rounded-full" style={{ backgroundColor: isDark ? '#334155' : '#CBD5E1' }} />
            </div>

            <div className={`mt-4 w-28 h-[3.5px] rounded-full overflow-hidden relative ${isDark ? 'bg-white/15' : 'bg-slate-200'}`}>
              <div
                className="ebm-splash-bar h-full w-[40%] rounded-full absolute top-0"
                style={{ backgroundColor: '#E94560' }}
              />
            </div>
          </div>
        ) : errorMsg ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 gap-3 text-center">
            <div className="text-sm font-bold text-rose-600">{errorMsg}</div>
            <button type="button" onClick={fetchDataset} className="px-4 py-2 rounded-lg bg-[#0F3460] text-white text-xs font-bold cursor-pointer">
              Coba Lagi
            </button>
          </div>
        ) : !dataset ? null : activeTab === 'tabel' ? (
          /* ─── TAB 1: TABEL MASTER LEGER FULL-SCREEN ───────────────────── */
          <div className="flex-1 overflow-auto">
            <table className="w-full border-collapse text-xs whitespace-nowrap">
              <thead className="sticky top-0 z-30">
                <tr className="bg-[#0F3460] text-white text-[11px] uppercase tracking-wider font-extrabold">
                  <th
                    className="px-2 py-2.5 border-r border-slate-600 text-center sticky left-0 z-40 bg-[#0F3460]"
                    style={{ minWidth: 42, width: 42 }}
                  >
                    No
                  </th>
                  <th
                    className="px-2.5 py-2.5 border-r border-slate-600 text-center sticky z-40 bg-[#0F3460]"
                    style={{ left: 42, minWidth: 96, width: 96 }}
                  >
                    NISN
                  </th>
                  <th
                    className="px-2 py-2.5 border-r border-slate-600 text-center"
                    style={{ minWidth: 72 }}
                  >
                    NIPD
                  </th>
                  <th
                    onClick={() => toggleSort('nama')}
                    className="px-3 py-2.5 border-r border-slate-600 text-left sticky z-40 bg-[#0F3460] cursor-pointer hover:bg-[#16457A]"
                    style={{ left: 138, minWidth: 210, width: 210 }}
                  >
                    Nama Siswa {sortBy.key === 'nama' ? (sortBy.dir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th
                    onClick={() => toggleSort('kelas')}
                    className="px-2 py-2.5 border-r border-slate-600 text-center cursor-pointer hover:bg-[#16457A]"
                    style={{ minWidth: 58 }}
                  >
                    Kls {sortBy.key === 'kelas' ? (sortBy.dir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th className="px-2 py-2.5 border-r border-slate-600 text-center" style={{ minWidth: 40 }}>
                    L/P
                  </th>

                  {/* Mapel Headers */}
                  {effectiveDataset.mapels.map(m => (
                    <th
                      key={m.id}
                      onClick={() => toggleSort(`mapel:${m.id}`)}
                      title={`${m.nama} (Klik untuk urutkan)`}
                      className="px-2 py-2.5 border-r border-slate-600 text-center cursor-pointer hover:bg-[#16457A]"
                      style={{ minWidth: 68 }}
                    >
                      <div className="truncate max-w-[80px] mx-auto">
                        {m.singkatan || m.nama}
                        {sortBy.key === `mapel:${m.id}` ? (sortBy.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                      </div>
                    </th>
                  ))}

                  {/* Summary Columns */}
                  <th onClick={() => toggleSort('total')} className="px-2.5 py-2.5 border-r border-indigo-700 bg-indigo-900 text-center cursor-pointer hover:bg-indigo-800" style={{ minWidth: 70 }}>
                    Jml {sortBy.key === 'total' ? (sortBy.dir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th onClick={() => toggleSort('avg')} className="px-2.5 py-2.5 border-r border-indigo-700 bg-indigo-900 text-center cursor-pointer hover:bg-indigo-800" style={{ minWidth: 72 }}>
                    Rerata {sortBy.key === 'avg' ? (sortBy.dir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th className="px-2 py-2.5 border-r border-indigo-700 bg-indigo-900 text-center" style={{ minWidth: 46 }}>
                    Pred
                  </th>
                  <th
                    onClick={() => toggleSort('rank')}
                    className="px-2 py-2.5 border-r border-indigo-700 bg-indigo-900 text-center cursor-pointer hover:bg-indigo-800"
                    style={{ minWidth: 64 }}
                    title={selectedKelas !== 'ALL' ? `Peringkat di Kelas ${selectedKelas}` : selectedTingkat !== 'ALL' ? `Peringkat Paralel Tingkat Kelas ${selectedTingkat}` : 'Peringkat Seluruh Sekolah'}
                  >
                    {selectedKelas !== 'ALL' ? 'Rank' : selectedTingkat !== 'ALL' ? `Rank K${selectedTingkat}` : 'Rank Skl'} {sortBy.key === 'rank' ? (sortBy.dir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th className="px-2 py-2.5 border-r border-teal-700 bg-teal-900 text-center" style={{ minWidth: 68 }} title="Sakit / Izin / Alpha">
                    S / I / A
                  </th>
                  {showExtraCols && (
                    <>
                      <th className="px-2 py-2.5 border-r border-teal-700 bg-teal-900 text-center" style={{ minWidth: 96 }}>
                        Ekskul
                      </th>
                      <th className="px-2 py-2.5 border-r border-teal-700 bg-teal-900 text-center" style={{ minWidth: 56 }}>
                        Poin
                      </th>
                    </>
                  )}
                  {effectiveDataset.hasPrevSemTrend && (
                    <th
                      className="px-2 py-2.5 border-r border-teal-700 bg-teal-900 text-center"
                      style={{ minWidth: 74 }}
                      title={`Perbandingan rata-rata dengan Semester ${effectiveDataset.compareSemNomor || 1} (Sem 2 − Sem 1)`}
                    >
                      Tren vs S{effectiveDataset.compareSemNomor || 1}
                    </th>
                  )}
                  <th onClick={() => toggleSort('remedial')} className="px-2 py-2.5 bg-teal-900 text-center cursor-pointer hover:bg-teal-800" style={{ minWidth: 62 }} title="Jumlah mapel di bawah KKM">
                    &lt;KKM {sortBy.key === 'remedial' ? (sortBy.dir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                </tr>
              </thead>

              <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={12 + effectiveDataset.mapels.length} className="py-14 text-center text-slate-400 font-semibold">
                      Tidak ada siswa yang cocok dengan filter.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((s, idx) => {
                    const rowBg = isDark
                      ? (idx % 2 === 1 ? 'bg-[#172133]' : 'bg-[#0F172A]')
                      : (idx % 2 === 1 ? 'bg-slate-50' : 'bg-white')
                    return (
                      <tr
                        key={`${s.nisn}_${s.kelas}`}
                        onClick={() => openStudentDrawer(s)}
                        className={`${rowBg} hover:bg-sky-500/15 cursor-pointer transition-colors`}
                        title="Klik untuk melihat detail lengkap siswa"
                      >
                        <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-semibold text-slate-400 sticky left-0 z-10 ${rowBg}`}>
                          {idx + 1}
                        </td>
                        <td className={`px-2.5 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-mono text-[11px] text-slate-500 sticky z-10 ${rowBg}`} style={{ left: 42 }}>
                          {s.nisn}
                        </td>
                        <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-mono text-[11px] text-slate-500`}>
                          {s.nipd}
                        </td>
                        <td className={`px-3 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} font-bold truncate max-w-[210px] sticky z-10 ${rowBg}`} style={{ left: 138 }}>
                          {s.nama}
                        </td>
                        <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-extrabold`}>
                          {s.kelas}
                        </td>
                        <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-bold text-slate-500`}>
                          {s.jk}
                        </td>

                        {effectiveDataset.mapels.map(m => {
                          const val = s.mapelScores[m.id]
                          const isLow = val !== null && val < kkm
                          const isHigh = val !== null && val >= 90
                          return (
                            <td
                              key={m.id}
                              className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-bold ${
                                isLow
                                  ? (isDark ? 'bg-rose-950/60 text-rose-300' : 'bg-rose-50 text-rose-700')
                                  : isHigh
                                  ? (isDark ? 'bg-emerald-950/50 text-emerald-300' : 'bg-emerald-50 text-emerald-700')
                                  : val === null
                                  ? 'text-slate-400'
                                  : ''
                              }`}
                            >
                              {fmt2(val)}
                            </td>
                          )
                        })}

                        <td className={`px-2.5 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-bold`}>
                          {fmt2(s.totalScore)}
                        </td>
                        <td className={`px-2.5 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-black ${
                          s.avgScore !== null && s.avgScore < kkm ? 'text-rose-600' : 'text-indigo-600 dark:text-indigo-400'
                        }`}>
                          {fmt2(s.avgScore)}
                        </td>
                        <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-black`}>
                          {s.predikat}
                        </td>
                        <td
                          className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-extrabold`}
                          title={
                            s.displayRank
                              ? `Peringkat #${s.displayRank} • Rerata ${fmt2(s.avgScore)} | Poin: ${s.totalPoin ?? '—'} | S/I/A: ${s.sakit}/${s.izin}/${s.alpha} | Ekskul: ${s.ekskulSummary || '-'}`
                              : ''
                          }
                        >
                          {s.displayRank ? `#${s.displayRank}` : '—'}
                        </td>
                        <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-mono text-[11px]`}>
                          {s.sakit}/{s.izin}/{s.alpha}
                        </td>
                        {showExtraCols && (
                          <>
                            <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center text-[11px] font-semibold truncate max-w-[110px]`} title={s.ekskulSummary}>
                              {s.ekskulSummary || '—'}
                            </td>
                            <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-bold ${s.totalPoin !== null && s.totalPoin < 50 ? 'text-rose-600' : ''}`}>
                              {s.totalPoin ?? '—'}
                            </td>
                          </>
                        )}
                        {effectiveDataset.hasPrevSemTrend && (
                          <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-extrabold text-[11px] ${
                            s.trendDelta === null ? 'text-slate-400' : s.trendDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}>
                            {s.trendDelta === null ? '—' : `${s.trendDelta >= 0 ? '▲+' : '▼'}${fmt2(s.trendDelta)}`}
                          </td>
                        )}
                        <td className="px-2 py-2 text-center font-black">
                          {s.belowKkmCount > 0 ? (
                            <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px]">{s.belowKkmCount}</span>
                          ) : (
                            <span className="text-emerald-600 font-bold">0</span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>

              {filteredRows.length > 0 && (
                <tfoot className="sticky bottom-0 z-20">
                  <tr className={isDark ? 'bg-slate-800 text-white font-extrabold border-t-2 border-slate-600' : 'bg-slate-200 text-slate-900 font-extrabold border-t-2 border-slate-400'}>
                    <td colSpan={6} className="px-3 py-2 text-right uppercase text-[11px] border-r border-slate-300 dark:border-slate-600">
                      Rata-rata (Filter Aktif):
                    </td>
                    {effectiveDataset.mapels.map(m => (
                      <td key={m.id} className="px-2 py-2 text-center border-r border-slate-300 dark:border-slate-600">
                        {colAvgs[m.id]}
                      </td>
                    ))}
                    <td className="px-2 py-2 text-center border-r border-slate-300 dark:border-slate-600">—</td>
                    <td className="px-2 py-2 text-center border-r border-slate-300 dark:border-slate-600 text-indigo-700 dark:text-indigo-300">
                      {fmt2(kpi.avg)}
                    </td>
                    <td colSpan={4 + (showExtraCols ? 2 : 0) + (effectiveDataset.hasPrevSemTrend ? 1 : 0)} className="px-2 py-2 text-center text-[11px]">
                      {kpi.tuntasPct}% Tuntas
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : activeTab === 'peringkat' ? (
          /* ─── TAB 2: PERINGKAT PARALEL (TOP 10 PER TINGKAT) ────────────── */
          <div className="flex-1 overflow-auto p-4 sm:p-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 max-w-[1600px] mx-auto">
              {effectiveDataset.grades.map(g => {
                const topList = effectiveDataset.topByGrade[g] || []
                return (
                  <div key={g} className={`rounded-2xl border overflow-hidden ${bgCard}`}>
                    <div className="px-4 py-3 bg-[#0F3460] text-white flex items-center justify-between">
                      <div>
                        <div className="text-sm font-extrabold">Top 10 Paralel — Kelas {g}</div>
                        <div className="text-[11px] text-sky-200">Peringkat lintas rombel tingkat {g}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black">
                        ANGKATAN {g}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-200 dark:divide-slate-700">
                      {topList.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-400">Belum ada nilai yang dapat diperingkatkan.</div>
                      ) : (
                        topList.map((s, idx) => (
                          <div
                            key={s.nisn}
                            onClick={() => openStudentDrawer(s)}
                            className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-sky-500/10 cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black shrink-0 ${
                                idx === 0 ? 'bg-amber-400 text-slate-950'
                                : idx === 1 ? 'bg-slate-300 text-slate-900'
                                : idx === 2 ? 'bg-amber-700 text-white'
                                : isDark ? 'bg-slate-700 text-slate-200' : 'bg-slate-100 text-slate-700'
                              }`}>
                                #{s.rankAngkatan || idx + 1}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-extrabold truncate">{s.nama}</div>
                                <div className="text-[10px] text-slate-400 font-semibold">
                                  Kelas {s.kelas} • NISN {s.nisn}
                                </div>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-sm font-black text-indigo-600 dark:text-indigo-400">{fmt2(s.avgScore)}</div>
                              <div className="text-[10px] text-slate-400 font-bold">Total {fmt2(s.totalScore)}</div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ) : (
          /* ─── TAB 3: ANALISIS MAPEL (RADAR REMEDIAL) ──────────────────── */
          <div className="flex-1 overflow-auto p-4 sm:p-6">
            <div className={`max-w-5xl mx-auto rounded-2xl border overflow-hidden ${bgCard}`}>
              <div className="px-5 py-3.5 bg-[#0F3460] text-white flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-extrabold">Analisis Ketuntasan &amp; Radar Remedial per Mapel</h2>
                  <p className="text-[11px] text-sky-200">Diurutkan dari jumlah siswa belum tuntas (&lt; KKM {kkm}) terbanyak</p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className={isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-700'}>
                      <th className="px-4 py-2.5 text-left font-extrabold">Mata Pelajaran</th>
                      <th className="px-3 py-2.5 text-center font-extrabold">Dinilai</th>
                      <th className="px-3 py-2.5 text-center font-extrabold">Rata-rata</th>
                      <th className="px-3 py-2.5 text-center font-extrabold">Tertinggi</th>
                      <th className="px-3 py-2.5 text-center font-extrabold">Terendah</th>
                      <th className="px-3 py-2.5 text-center font-extrabold">Remedial (&lt;{kkm})</th>
                      <th className="px-4 py-2.5 text-left font-extrabold w-48">Ketuntasan</th>
                    </tr>
                  </thead>
                  <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                    {[...effectiveDataset.subjectAnalysis]
                      .sort((a, b) => b.remedialCount - a.remedialCount)
                      .map(sa => (
                        <tr key={sa.id} className={isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}>
                          <td className="px-4 py-2.5 font-bold">
                            <div>
                              {sa.nama} <span className="text-[10px] text-slate-400 font-semibold">({sa.singkatan})</span>
                            </div>
                            {sa.incompleteClasses && sa.incompleteClasses.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-1">
                                {sa.incompleteClasses.slice(0, 6).map(ic => (
                                  <span key={ic.kelas} className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9.5px] font-bold">
                                    {ic.kelas}: {ic.filled}/{ic.total}
                                  </span>
                                ))}
                                {sa.incompleteClasses.length > 6 && (
                                  <span className="text-[9.5px] text-amber-700 font-bold">+{sa.incompleteClasses.length - 6} kelas</span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center font-semibold">{sa.ratedCount}</td>
                          <td className="px-3 py-2.5 text-center font-black text-indigo-600 dark:text-indigo-400">{fmt2(sa.avg)}</td>
                          <td className="px-3 py-2.5 text-center font-bold text-emerald-600">{fmt2(sa.highest)}</td>
                          <td className="px-3 py-2.5 text-center font-bold text-rose-600">{fmt2(sa.lowest)}</td>
                          <td className="px-3 py-2.5 text-center">
                            {sa.remedialCount > 0 ? (
                              <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[11px]">{sa.remedialCount} siswa</span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-black text-[11px]">0</span>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                                <div
                                  className={`h-full ${sa.tuntasPercent >= 85 ? 'bg-emerald-500' : sa.tuntasPercent >= 65 ? 'bg-amber-500' : 'bg-rose-500'}`}
                                  style={{ width: `${sa.tuntasPercent}%` }}
                                />
                              </div>
                              <span className="font-extrabold w-10 text-right">{sa.tuntasPercent}%</span>
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ─── SLIDE-OVER STUDENT DETAIL DRAWER (SMOOTH ANIMATED) ─────────── */}
      {selectedStudent && effectiveDataset && (
        <div
          className={`fixed inset-0 z-[100] flex justify-end transition-opacity duration-300 ease-out ${
            drawerOpen ? 'bg-slate-950/60 opacity-100' : 'bg-slate-950/0 opacity-0 pointer-events-none'
          }`}
          onClick={closeStudentDrawer}
        >
          <div
            className={`w-full max-w-lg h-full flex flex-col border-l shadow-2xl transform transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              drawerOpen ? 'translate-x-0' : 'translate-x-full'
            } ${bgCard}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0F3460] text-white flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3.5 min-w-0">
                {/* Foto Siswa (on-demand thumbnail, nol beban tabel utama) */}
                <div className="w-14 h-14 rounded-2xl overflow-hidden border-2 border-white/25 bg-slate-800 shrink-0 flex items-center justify-center">
                  {photoLoading ? (
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : studentPhotoUrl ? (
                    <img src={studentPhotoUrl} alt={selectedStudent.nama} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-lg font-black text-sky-200">
                      {String(selectedStudent.nama || '?').charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-extrabold truncate">{selectedStudent.nama}</h3>
                    {selectedStudent.needsAttention && (
                      <span className="px-2 py-0.5 rounded bg-rose-500 text-white text-[10px] font-black uppercase">
                        Perhatian Khusus
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-sky-200 mt-0.5">
                    Kelas {selectedStudent.kelas} ({selectedStudent.jk}) • NISN {selectedStudent.nisn} • NIPD {selectedStudent.nipd}
                  </p>
                  {selectedStudentClassSummary?.waliKelas && (
                    <p className="text-[11px] text-sky-300 mt-0.5 truncate">
                      Wali Kelas: {selectedStudentClassSummary.waliKelas}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={closeStudentDrawer}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer transition-colors shrink-0"
              >
                Tutup
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Student KPI Cards */}
              <div className="grid grid-cols-4 gap-2">
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Rerata</div>
                  <div className="text-lg font-black text-indigo-600 dark:text-indigo-400">{fmt2(selectedStudent.avgScore)}</div>
                  {selectedStudent.trendDelta !== null ? (
                    <div className={`text-[10px] font-extrabold ${selectedStudent.trendDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {selectedStudent.trendDelta >= 0 ? `▲ +${fmt2(selectedStudent.trendDelta)}` : `▼ ${fmt2(selectedStudent.trendDelta)}`} vs S{effectiveDataset.compareSemNomor || 1}
                    </div>
                  ) : effectiveDataset.compareSemNomor ? (
                    <div className="text-[9.5px] font-semibold text-slate-400">
                      S{effectiveDataset.compareSemNomor}: belum dinilai
                    </div>
                  ) : null}
                </div>
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Rank Kelas</div>
                  <div className="text-lg font-black">#{selectedStudent.rankKelas ?? '—'}</div>
                </div>
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Rank Tk.{selectedStudent.tingkat}</div>
                  <div className="text-lg font-black">#{selectedStudent.rankAngkatan ?? '—'}</div>
                </div>
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">S / I / A</div>
                  <div className="text-sm font-black mt-1">{selectedStudent.sakit}/{selectedStudent.izin}/{selectedStudent.alpha}</div>
                </div>
              </div>

              {/* Strip Ekskul & Poin Kedisiplinan */}
              <div className="grid grid-cols-2 gap-2">
                <div className={`px-3 py-2 rounded-xl border flex items-center justify-between ${bgCard}`}>
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase">Ekstrakurikuler</div>
                    <div className="text-xs font-extrabold mt-0.5 truncate max-w-[180px]">{selectedStudent.ekskulSummary || '—'}</div>
                  </div>
                </div>
                <div className={`px-3 py-2 rounded-xl border flex items-center justify-between ${bgCard}`}>
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase">Poin Kedisiplinan</div>
                    <div className={`text-sm font-black mt-0.5 ${selectedStudent.totalPoin !== null && selectedStudent.totalPoin < 50 ? 'text-rose-600' : 'text-emerald-600'}`}>
                      {selectedStudent.totalPoin ?? '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Remedial Alert */}
              {selectedStudent.belowKkmMapels.length > 0 && (
                <div className="p-3.5 rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/50 dark:border-rose-800">
                  <div className="text-xs font-extrabold text-rose-700 dark:text-rose-300 mb-1.5">
                    Perlu Tindak Lanjut / Remedial ({selectedStudent.belowKkmMapels.length} Mapel &lt; KKM {kkm}):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedStudent.belowKkmMapels.map(m => (
                      <span key={m.mapelId} className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold">
                        {m.singkatan}: {fmt2(m.score)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Mapel Breakdown vs Rata-rata Kelas */}
              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-400 mb-2">
                  Rincian Nilai per Mata Pelajaran (vs Rata-rata Kelas)
                </h4>
                <div className={`rounded-xl border overflow-hidden ${bgCard}`}>
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className={isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}>
                        <th className="px-3 py-2 text-left font-bold">Mapel</th>
                        <th className="px-2 py-2 text-center font-bold">Nilai</th>
                        <th className="px-2 py-2 text-center font-bold">Rerata Kls</th>
                        <th className="px-2 py-2 text-center font-bold">Selisih</th>
                      </tr>
                    </thead>
                    <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                      {effectiveDataset.mapels.map(m => {
                        const val = selectedStudent.mapelScores[m.id]
                        const cAvg = selectedStudentClassSummary?.mapelAvgs?.[m.id] ?? null
                        const diff = (val !== null && cAvg !== null) ? +(val - cAvg).toFixed(2) : null
                        const det = selectedStudent.mapelDetails?.[m.id]
                        return (
                          <tr key={m.id}>
                            <td className="px-3 py-2">
                              <div className="font-bold">{m.nama}</div>
                              {det && (
                                <div className="text-[10px] text-slate-400">
                                  Bab: {det.nilaiAkhirBab ?? '-'} • PSTS: {det.psts ?? '-'} • PSAS: {det.psas ?? '-'}
                                </div>
                              )}
                            </td>
                            <td className={`px-2 py-2 text-center font-black ${val !== null && val < kkm ? 'text-rose-600' : val !== null && val >= 90 ? 'text-emerald-600' : ''}`}>
                              {fmt2(val)}
                            </td>
                            <td className="px-2 py-2 text-center font-semibold text-slate-500">
                              {fmt2(cAvg)}
                            </td>
                            <td className={`px-2 py-2 text-center font-bold ${diff === null ? 'text-slate-400' : diff >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                              {diff === null ? '—' : `${diff >= 0 ? '+' : ''}${fmt2(diff)}`}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content
}
