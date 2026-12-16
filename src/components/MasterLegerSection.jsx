import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { getSemesterAktif } from '../utils/semesterUtils'
import { useThemeMode } from './ThemeModeToggle'
import {
  loadMasterLegerDataset,
  exportMasterLegerExcel,
  exportLegerPerMapelExcel,
  exportRemedialExcel,
  exportMasterLegerPdf,
  exportTopXExcel
} from '../utils/masterLegerEngine'
import { exportOfficialSchoolLegerExcel } from '../utils/officialLegerExcel'
import { exportApresiasiPptx, isDefaultExcludedMapel } from '../utils/apresiasiPptExport'
import LiveStageStudioModal from './LiveStageStudioModal'
import { buildDeskripsiPreview, normalizeTpForErapor } from '../utils/eraporSmpHelper'

const KONF_STATUS_RANK = { tersinkron: 5, disetujui_admin: 4, dikonfirmasi_guru: 3, draft: 2, ditolak: 1 }

const extractStudentDescriptions = (rows = [], student) => {
  if (!student || !Array.isArray(rows) || rows.length === 0) return {}
  const targetNisn = String(student.nisn || '').trim()
  const targetNoZero = targetNisn.replace(/^0+/, '')
  const targetNama = String(student.nama || '').trim().toLowerCase()
  const targetKelas = String(student.kelas || '').trim().toUpperCase()

  const bestByMapel = {}
  rows.forEach(row => {
    const snap = Array.isArray(row?.ceklist_snapshot) ? row.ceklist_snapshot : []
    if (snap.length === 0) return

    const stuEntry = snap.find(item => {
      const sn = String(item?.nisn || '').trim()
      if (sn && targetNisn) {
        if (sn === targetNisn) return true
        if (targetNoZero && sn.replace(/^0+/, '') === targetNoZero) return true
      }
      const iname = String(item?.nama || '').trim().toLowerCase()
      const ikelas = String(item?.kelas || '').trim().toUpperCase()
      return Boolean(targetNama && iname === targetNama && (!targetKelas || !ikelas || ikelas === targetKelas))
    })
    if (!stuEntry) return

    const mapelKey = String(row.mapel_id || '')
    if (!mapelKey) return
    const prev = bestByMapel[mapelKey]
    const curRank = KONF_STATUS_RANK[row.status] || 0
    const prevRank = prev ? (KONF_STATUS_RANK[prev.row.status] || 0) : -1
    const curUpdated = row.updated_at ? new Date(row.updated_at).getTime() : 0
    const prevUpdated = prev?.row?.updated_at ? new Date(prev.row.updated_at).getTime() : 0

    if (!prev || curRank > prevRank || (curRank === prevRank && curUpdated > prevUpdated)) {
      bestByMapel[mapelKey] = { row, stuEntry }
    }
  })

  const result = {}
  Object.entries(bestByMapel).forEach(([mapelId, { row, stuEntry }]) => {
    const selected = Array.isArray(row.tp_selected) ? [...row.tp_selected] : []
    selected.sort((a, b) => Number(a.urutan || 0) - Number(b.urutan || 0))
    const tpCols = selected
      .map(tp => ({
        colIndex: String(tp.komponen_id),
        text: normalizeTpForErapor(tp.deskripsi_erapor || tp.deskripsi || '')
      }))
      .filter(tp => tp.colIndex && tp.text)

    const trMap = stuEntry.tr || {}
    let countT = 0
    let countR = 0
    tpCols.forEach(tp => {
      const v = trMap[tp.colIndex]
      if (v === 'T') countT++
      else if (v === 'R') countR++
    })

    const { tertinggi, terendah } = buildDeskripsiPreview(trMap, tpCols)
    result[mapelId] = {
      tertinggi,
      terendah,
      status: row.status,
      countT,
      countR,
      guruNama: row.guru_nama || ''
    }
  })

  return result
}

const buildThumbUrl = (url) => {
  if (!url) return ''
  if (url.includes('/upload/') && !url.includes('w_160')) {
    return url.replace('/upload/', '/upload/w_160,h_160,c_fill,g_face,q_auto,f_auto/')
  }
  return url
}

const fmtNum = (v, decimals = 2) => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? '—' : Number(v).toFixed(decimals)

const EP_SORT_ORDER = { 'A': 8, 'A-': 7, 'B+': 6, 'B': 5, 'B-': 4, 'C+': 3, 'C': 2, 'D': 1 }

const getEpBadgeClass = (val, isDark) => {
  const norm = String(val || '').trim().toUpperCase().replace(/\s+/g, '')
  if (!norm) return ''
  if (norm.startsWith('A')) return 'bg-emerald-600 text-white border-emerald-600'
  if (norm.startsWith('B')) return 'bg-sky-600 text-white border-sky-600'
  if (norm.startsWith('C')) return 'bg-amber-500 text-slate-950 border-amber-500'
  if (norm === 'D') return 'bg-rose-600 text-white border-rose-600'
  return isDark ? 'bg-slate-700 text-slate-100 border-slate-600' : 'bg-slate-200 text-slate-800 border-slate-300'
}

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
  const [rankViewMode, setRankViewMode] = useState('umum') // 'umum' | 'mapel'
  const [selectedRankMapelId, setSelectedRankMapelId] = useState('ALL')
  const [rankTopLimit, setRankTopLimit] = useState(10) // 3 | 5 | 10 | 20 | 999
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

  // Modal Export X Besar (Per Kelas / Per Tingkat)
  const [topXModalOpen, setTopXModalOpen] = useState(false)
  const [topXMode, setTopXMode] = useState('per_kelas') // 'per_kelas' | 'per_tingkat'
  const [topXN, setTopXN] = useState(10)
  const [topXTingkat, setTopXTingkat] = useState('ALL')
  const [topXKelas, setTopXKelas] = useState('ALL')
  const [topXMapelIds, setTopXMapelIds] = useState([])

  // Modal Export PPT Apresiasi Murid Berprestasi (Siap Import ke Canva)
  const [pptModalOpen, setPptModalOpen] = useState(false)
  const [pptSchoolName, setPptSchoolName] = useState('SMP BUDI MULIA JAKARTA')
  const [pptSemesterLabel, setPptSemesterLabel] = useState('Semester Ganjil 2026/2027')
  const [pptMapelIds, setPptMapelIds] = useState([])
  const [pptIncludeTop10Recap, setPptIncludeTop10Recap] = useState(true)
  const [pptBackgroundMode, setPptBackgroundMode] = useState('gold') // 'gold' | 'greenscreen'
  const [liveStageOpen, setLiveStageOpen] = useState(false)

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

  // Student Detail Drawer (dengan animasi slide-in & slide-out halus + on-demand foto siswa & deskripsi rapor)
  const [selectedStudent, setSelectedStudent] = useState(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [studentPhotoUrl, setStudentPhotoUrl] = useState('')
  const [photoLoading, setPhotoLoading] = useState(false)
  const [studentKonfirmasiMap, setStudentKonfirmasiMap] = useState({})
  const [konfirmasiLoading, setKonfirmasiLoading] = useState(false)
  const [showRaporDesc, setShowRaporDesc] = useState(true)
  const konfirmasiCacheRef = useRef({})
  const selectedStudentRef = useRef(null)

  useEffect(() => {
    selectedStudentRef.current = selectedStudent
  }, [selectedStudent])

  useEffect(() => {
    konfirmasiCacheRef.current = {}
    setStudentKonfirmasiMap({})
  }, [selectedSemesterId])

  const loadStudentKonfirmasi = useCallback(async (student, forceRefresh = false) => {
    if (!student || !selectedSemesterId) {
      setStudentKonfirmasiMap({})
      return
    }
    const tingkatNum = Number(String(student.tingkat || student.kelas || '').replace(/\D/g, ''))
    if (!tingkatNum) {
      setStudentKonfirmasiMap({})
      return
    }
    const cacheKey = `${selectedSemesterId}_${tingkatNum}`
    if (!forceRefresh && konfirmasiCacheRef.current[cacheKey]) {
      setStudentKonfirmasiMap(extractStudentDescriptions(konfirmasiCacheRef.current[cacheKey], student))
      return
    }
    setKonfirmasiLoading(true)
    try {
      const { data, error } = await supabase
        .from('erapor_konfirmasi')
        .select('id, mapel_id, guru_nama, status, tp_selected, ceklist_snapshot, updated_at')
        .eq('semester_id', selectedSemesterId)
        .eq('tingkat', tingkatNum)
      if (!error && Array.isArray(data)) {
        konfirmasiCacheRef.current[cacheKey] = data
        if (selectedStudentRef.current?.nisn === student.nisn) {
          setStudentKonfirmasiMap(extractStudentDescriptions(data, student))
        }
      }
    } catch {
      if (selectedStudentRef.current?.nisn === student.nisn) {
        setStudentKonfirmasiMap({})
      }
    } finally {
      setKonfirmasiLoading(false)
    }
  }, [selectedSemesterId])

  const openStudentDrawer = useCallback((student) => {
    setSelectedStudent(student)
    selectedStudentRef.current = student
    setStudentPhotoUrl('')
    setStudentKonfirmasiMap({})
    setPhotoLoading(true)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => setDrawerOpen(true))
    })
    loadStudentKonfirmasi(student)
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
  }, [activeTa?.id, loadStudentKonfirmasi])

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
  const [realtimeConnected, setRealtimeConnected] = useState(false)
  const [liveToast, setLiveToast] = useState('')
  const liveRefreshTimerRef = useRef(null)
  const lastFetchAtRef = useRef(0)
  const isFetchingSilentRef = useRef(false)
  const pendingFetchSilentRef = useRef(false)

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
  const fetchDataset = useCallback(async (isSilent = false) => {
    if (!selectedSemesterId) return
    if (!isSilent) {
      setLoading(true)
      setErrorMsg('')
      setLoadPct(8)
      setLoadText('Menghubungkan ke server...')
    }
    try {
      const ds = await loadMasterLegerDataset({
        semesterId: selectedSemesterId,
        activeTa,
        kkm,
        onProgress: isSilent
          ? undefined
          : (txt, pct) => {
              setLoadText(txt)
              if (pct !== undefined) setLoadPct(pct)
            }
      })
      lastFetchAtRef.current = Date.now()
      setDataset(ds)
    } catch (err) {
      console.error('[MasterLeger] Load error:', err)
      if (!isSilent) {
        setErrorMsg(err?.message || 'Gagal memuat Master Leger.')
      }
    } finally {
      if (!isSilent) setLoading(false)
    }
  }, [selectedSemesterId, activeTa, kkm])

  useEffect(() => {
    if (selectedSemesterId) fetchDataset(false)
  }, [selectedSemesterId, fetchDataset, loadStudentKonfirmasi])

  // Realtime auto-sync nilai guru, komponen, ekskul, & pengaturan ke Master Leger
  useEffect(() => {
    if (!selectedSemesterId) return

    const scheduleLiveRefresh = (msg = '') => {
      if (document.visibilityState === 'hidden') return
      if (liveRefreshTimerRef.current) clearTimeout(liveRefreshTimerRef.current)
      liveRefreshTimerRef.current = setTimeout(async () => {
        if (isFetchingSilentRef.current) {
          pendingFetchSilentRef.current = true
          return
        }
        isFetchingSilentRef.current = true
        try {
          await fetchDataset(true)
          if (msg) {
            setLiveToast(msg)
            setTimeout(() => setLiveToast(''), 3500)
          }
        } finally {
          isFetchingSilentRef.current = false
          if (pendingFetchSilentRef.current) {
            pendingFetchSilentRef.current = false
            scheduleLiveRefresh('')
          }
        }
      }, 2500)
    }

    const channel = supabase
      .channel(`master-leger-live-${selectedSemesterId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nilai_siswa' }, () => {
        scheduleLiveRefresh('Nilai terbaru dari guru tersinkron otomatis!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nilai_komponen' }, () => {
        scheduleLiveRefresh('Perubahan komponen nilai tersinkron otomatis!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nilai_akhir_config' }, () => {
        scheduleLiveRefresh('Konfigurasi nilai akhir diperbarui!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pengaturan_sekolah' }, () => {
        scheduleLiveRefresh('Pengaturan penilaian sekolah diperbarui!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nilai_ekskul_siswa' }, () => {
        scheduleLiveRefresh('Nilai Ekskul / English Plus tersinkron otomatis!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'erapor_konfirmasi' }, () => {
        konfirmasiCacheRef.current = {}
        if (selectedStudentRef.current) {
          loadStudentKonfirmasi(selectedStudentRef.current, true)
        }
        scheduleLiveRefresh('Deskripsi rapor e-Rapor diperbarui!')
      })
      .subscribe(status => {
        setRealtimeConnected(status === 'SUBSCRIBED')
      })

    const onWindowUpdate = () => scheduleLiveRefresh('Nilai terbaru dari guru tersinkron otomatis!')
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return
      if (Date.now() - lastFetchAtRef.current < 5000) return
      scheduleLiveRefresh()
    }

    window.addEventListener('ebudimulia:nilai_updated', onWindowUpdate)
    window.addEventListener('focus', onFocusOrVisible)
    document.addEventListener('visibilitychange', onFocusOrVisible)

    return () => {
      window.removeEventListener('ebudimulia:nilai_updated', onWindowUpdate)
      window.removeEventListener('focus', onFocusOrVisible)
      document.removeEventListener('visibilitychange', onFocusOrVisible)
      supabase.removeChannel(channel)
      if (liveRefreshTimerRef.current) clearTimeout(liveRefreshTimerRef.current)
    }
  }, [selectedSemesterId, fetchDataset, loadStudentKonfirmasi])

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

    // Peringkat paralel per Mata Pelajaran (lintas rombel per tingkat)
    const mapelRanksByGrade = {}
    const studentMapelRankMap = {}
    activeMapels.forEach(m => {
      mapelRanksByGrade[m.id] = {}
      dataset.grades.forEach(g => {
        const candidates = recomputedRows
          .filter(r => {
            if (r.tingkat !== g) return false
            const sc = r.mapelScores[m.id]
            return sc !== null && sc !== undefined && !isNaN(sc)
          })
          .sort((a, b) => {
            const scDiff = Number(b.mapelScores[m.id]) - Number(a.mapelScores[m.id])
            if (scDiff !== 0) return scDiff
            return compareStudentsForRank(a, b, rankConfig)
          })

        const totalInGrade = candidates.length
        const rankedList = []
        const tieRankMap = new Map()

        candidates.forEach((student, idx) => {
          const score = Number(student.mapelScores[m.id])
          let rank
          if (rankConfig.noTies) {
            rank = idx + 1
          } else {
            const tieKey = `${score.toFixed(decimalPlaces)}|${buildRankTieKey(student, decimalPlaces, rankConfig)}`
            if (!tieRankMap.has(tieKey)) tieRankMap.set(tieKey, idx + 1)
            rank = tieRankMap.get(tieKey)
          }
          rankedList.push({ student, score, rank, totalInGrade })
          if (!studentMapelRankMap[student.nisn]) studentMapelRankMap[student.nisn] = {}
          studentMapelRankMap[student.nisn][m.id] = { rank, total: totalInGrade }
        })

        mapelRanksByGrade[m.id][g] = rankedList
      })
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
      mapelRanksByGrade,
      studentMapelRankMap,
      subjectAnalysis: dataset.subjectAnalysis.filter(sa => !hiddenSet.has(sa.id))
    }
  }, [dataset, hiddenMapelIds, kkm, decimalPlaces, rankConfig])

  // Sinkronkan drawer detail siswa jika terbuka saat data refresh realtime
  useEffect(() => {
    if (!selectedStudent || !effectiveDataset?.studentRows) return
    const updated = effectiveDataset.studentRows.find(
      r => r.nisn === selectedStudent.nisn && r.kelas === selectedStudent.kelas
    )
    if (updated) {
      setSelectedStudent({
        ...updated,
        displayRank: selectedKelas !== 'ALL' ? updated.rankKelas : updated.rankAngkatan
      })
    }
  }, [effectiveDataset, selectedKelas])

  useEffect(() => {
    if (selectedRankMapelId !== 'ALL' && hiddenMapelIds.includes(selectedRankMapelId)) {
      setSelectedRankMapelId('ALL')
    }
  }, [selectedRankMapelId, hiddenMapelIds])

  const visibleGrades = useMemo(() => {
    if (!effectiveDataset) return []
    if (selectedTingkat === 'ALL') return effectiveDataset.grades
    return effectiveDataset.grades.filter(g => g === selectedTingkat)
  }, [effectiveDataset, selectedTingkat])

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
      if (selectedKelas === 'ALL' && selectedTingkat === 'ALL') {
        rows = effectiveDataset.grades.flatMap(g => effectiveDataset.topByGrade[g] || [])
      } else {
        rows = [...rows]
          .filter(r => r.avgScore !== null)
          .sort((a, b) => compareStudentsForRank(a, b, rankConfig))
          .slice(0, 10)
      }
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

    // Ranking selalu per jenjang/tingkat paralel (Kelas 7 sendiri, 8 sendiri, 9 sendiri) saat Semua Rombel,
    // atau per kelas spesifik (rankKelas) saat filter 1 kelas aktif.
    rows = rows.map(r => ({
      ...r,
      displayRank: selectedKelas !== 'ALL' ? r.rankKelas : r.rankAngkatan
    }))

    // Sorting
    if (sortBy.key !== 'default') {
      const dir = sortBy.dir === 'asc' ? 1 : -1
      rows = [...rows].sort((a, b) => {
        if (sortBy.key === 'nama') return a.nama.localeCompare(b.nama) * dir
        if (sortBy.key === 'kelas') return a.kelas.localeCompare(b.kelas) * dir
        if (sortBy.key === 'avg') return (((a.avgScore ?? -1) - (b.avgScore ?? -1)) * dir) || (((a.totalScore ?? -1) - (b.totalScore ?? -1)) * dir) || compareStudentsForRank(a, b, rankConfig)
        if (sortBy.key === 'total') return (((a.totalScore ?? -1) - (b.totalScore ?? -1)) * dir) || (((a.avgScore ?? -1) - (b.avgScore ?? -1)) * dir) || compareStudentsForRank(a, b, rankConfig)
        if (sortBy.key === 'rank') return (((a.displayRank ?? 9999) - (b.displayRank ?? 9999)) * dir) || ((Number(a.tingkat) || 99) - (Number(b.tingkat) || 99)) || compareStudentsForRank(a, b, rankConfig)
        if (sortBy.key === 'remedial') return (a.belowKkmCount - b.belowKkmCount) * dir
        if (sortBy.key === 'ep') {
          const sa = EP_SORT_ORDER[String(a.ekskulDetail?.englishPlus || '').trim().toUpperCase().replace(/\s+/g, '')] || 0
          const sb = EP_SORT_ORDER[String(b.ekskulDetail?.englishPlus || '').trim().toUpperCase().replace(/\s+/g, '')] || 0
          return (sa - sb) * dir
        }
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

  const openTopXModal = () => {
    setExportMenuOpen(false)
    if (!dataset) return
    const hiddenSet = new Set(hiddenMapelIds || [])
    const defaultIds = dataset.mapels.filter(m => !hiddenSet.has(m.id)).map(m => m.id)
    setTopXMapelIds(defaultIds.length > 0 ? defaultIds : dataset.mapels.map(m => m.id))
    setTopXTingkat(selectedTingkat || 'ALL')
    setTopXKelas(selectedKelas || 'ALL')
    setTopXModalOpen(true)
  }

  const openPptModal = () => {
    setExportMenuOpen(false)
    if (!dataset) return
    const includedIds = (dataset.mapels || [])
      .filter(m => !isDefaultExcludedMapel(m))
      .map(m => m.id)
    setPptMapelIds(includedIds.length > 0 ? includedIds : (dataset.mapels || []).map(m => m.id))
    const curSem = semesters.find(s => s.id === selectedSemesterId)
    const semWord = Number(curSem?.nomor) === 2 ? 'Genap' : 'Ganjil'
    const taName = activeTa?.nama || dataset?.tahunAjaran || '2026/2027'
    setPptSemesterLabel(`Semester ${semWord} ${taName}`)
    setPptModalOpen(true)
  }

  const handleConfirmPptExport = async () => {
    if (!dataset || exporting) return
    if (!pptMapelIds || pptMapelIds.length === 0) {
      alert('Pilih minimal 1 mata pelajaran untuk dihitung dalam peringkat apresiasi.')
      return
    }
    setPptModalOpen(false)
    setExporting(true)
    setExportProgress('Menyiapkan PPT Apresiasi...')
    try {
      const res = await exportApresiasiPptx({
        dataset,
        activeTa,
        selectedMapelIds: pptMapelIds,
        schoolName: pptSchoolName.trim() || 'SMP BUDI MULIA JAKARTA',
        semesterLabel: pptSemesterLabel.trim() || 'Semester Ganjil 2026/2027',
        includeTop10Recap: pptIncludeTop10Recap,
        backgroundMode: pptBackgroundMode,
        decimalPlaces,
        rankConfig,
        onProgress: (txt) => setExportProgress(txt)
      })
      const bgInfo = pptBackgroundMode === 'greenscreen'
        ? '\n\nMode Greenscreen (#00FF00): Semua slide menggunakan latar hijau chroma-key bersih, siap di-overlay di atas video background (OBS / CapCut / Premiere / Canva).'
        : '\n\nTips Canva: Buka Canva → klik "Unggah / Upload" → pilih file .pptx ini, maka seluruh slide beserta foto murid langsung jadi desain Canva yang bisa diedit.'
      alert(
        `Berhasil membuat ${res.totalSlides} slide presentasi (${res.totalStudents} murid, ${res.photosLoaded} foto asli tertanam)!\n\nFile: ${res.fileName}${bgInfo}`
      )
    } catch (err) {
      alert('Gagal mengekspor PPT Apresiasi: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setExporting(false)
      setExportProgress('')
    }
  }

  const handleConfirmTopXExport = async () => {
    if (!dataset || exporting) return
    if (!topXMapelIds || topXMapelIds.length === 0) {
      alert('Pilih minimal 1 mata pelajaran untuk dicantumkan.')
      return
    }
    const parsedN = Math.max(1, Math.min(500, parseInt(topXN, 10) || 10))
    setTopXModalOpen(false)
    setExporting(true)
    setExportProgress('Menyiapkan Excel X Besar...')
    try {
      await exportTopXExcel({
        dataset,
        mode: topXMode,
        topN: parsedN,
        selectedMapelIds: topXMapelIds,
        selectedTingkat: topXTingkat,
        selectedKelas: topXMode === 'per_kelas' ? topXKelas : 'ALL',
        decimalPlaces,
        rankConfig,
        onProgress: (txt) => setExportProgress(txt)
      })
    } catch (err) {
      alert('Gagal mengekspor Peringkat X Besar: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setExporting(false)
      setExportProgress('')
    }
  }

  const handleExport = async (scope) => {
    if (!effectiveDataset || exporting) return
    setExportMenuOpen(false)
    setExporting(true)
    setExportProgress('Menyiapkan Excel...')
    try {
      if (scope === 'official') {
        await exportOfficialSchoolLegerExcel({
          dataset,
          activeTa,
          decimalPlaces,
          onProgress: (txt) => setExportProgress(txt)
        })
      } else if (scope === 'per_mapel') {
        await exportLegerPerMapelExcel({
          dataset: effectiveDataset,
          selectedTingkat,
          selectedKelas,
          decimalPlaces,
          onProgress: (txt) => setExportProgress(txt)
        })
      } else if (scope === 'remedial') {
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
      {liveToast && (
        <div className="fixed bottom-5 right-5 z-[10005] px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold shadow-lg flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
          <span>{liveToast}</span>
        </div>
      )}

      {/* ─── TOP FULL-SCREEN HEADER ──────────────────────────────────────── */}
      <header className={`shrink-0 px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 ${bgHeader}`}>
        <div className="flex items-center gap-3 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-[#16213E] hover:bg-[#1E293B] border border-slate-600 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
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
              <span
                className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-black uppercase ${realtimeConnected ? 'bg-emerald-700 text-white border border-emerald-500' : 'bg-[#16213E] text-slate-300 border border-slate-600'}`}
                title={realtimeConnected ? 'Terhubung realtime ke database' : 'Menghubungkan realtime...'}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${realtimeConnected ? 'bg-emerald-300 animate-pulse' : 'bg-slate-400'}`} />
                Live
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
          <div className="flex items-center gap-1 bg-[#16213E] border border-slate-600 px-2.5 py-1 rounded-lg text-xs text-white font-bold">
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
            className="flex items-center gap-1 bg-[#16213E] border border-slate-600 px-2.5 py-1 rounded-lg text-xs text-white font-bold"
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
            onClick={() => fetchDataset(false)}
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
                  onClick={() => handleExport('official')}
                  className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-emerald-500/20 bg-emerald-500/10 transition-colors flex flex-col border-b border-slate-200/40 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-extrabold">
                    <span>Leger Resmi Sekolah (Format Rapor)</span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500 text-white text-[9px] font-black uppercase">Resmi</span>
                  </span>
                  <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                    Sama persis format sekolah (7A-1..9C-1, 7-1..9-1, Chart, Rekap Rapor, Sem 1–2) • Mandarin gabung mapel
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportMenuOpen(false)
                    setLiveStageOpen(true)
                  }}
                  className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-amber-500/20 bg-amber-500/10 transition-colors flex flex-col border-b border-slate-200/40 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 font-extrabold">
                    <span>🎬 Live Stage Presenter</span>
                    <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-black uppercase">Studio Mode</span>
                  </span>
                  <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                    Presentasi langsung ala OBS (Preview/Program, Transisi, Confetti, Video MP4 &amp; Layar Proyektor)
                  </span>
                </button>
                <button
                  type="button"
                  onClick={openPptModal}
                  className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-indigo-500/20 bg-indigo-500/10 transition-colors flex flex-col border-b border-slate-200/40 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 text-indigo-700 dark:text-indigo-300 font-extrabold">
                    <span>Export PPT Apresiasi Murid</span>
                    <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[9px] font-black uppercase">Canva PPTX</span>
                  </span>
                  <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                    Full slide 20→11, Rekap, 10→1 (Kelas 7–9) + Juara 1 &amp; foto murid asli • Siap import ke Canva
                  </span>
                </button>
                <button
                  type="button"
                  onClick={openTopXModal}
                  className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-amber-500/20 bg-amber-500/10 transition-colors flex flex-col border-b border-slate-200/40 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 font-extrabold">
                    <span>Export Peringkat X Besar (Formal)</span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 text-[9px] font-black uppercase">Top X</span>
                  </span>
                  <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                    X Besar per Kelas / per Tingkat • Pilih mapel, No. Ujian, JML, Rata-rata, Predikat &amp; Rank
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('per_mapel')}
                  className="w-full text-left px-3.5 py-2.5 text-xs font-bold hover:bg-sky-500/20 bg-sky-500/10 transition-colors flex flex-col border-b border-slate-200/40 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 text-sky-700 dark:text-sky-300 font-extrabold">
                    <span>Leger Per Mata Pelajaran (Excel)</span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[9px] font-black uppercase">Per Mapel</span>
                  </span>
                  <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                    Rekap Per Mapel + 1 Sheet per Mapel (BAB, PSTS, PSAS, Akhir, Rank) + Sheet English Plus
                  </span>
                </button>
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
                    title={selectedKelas !== 'ALL' ? `Peringkat di Kelas ${selectedKelas}` : selectedTingkat !== 'ALL' ? `Peringkat Paralel Tingkat Kelas ${selectedTingkat}` : 'Peringkat Paralel per Tingkat (Kelas 7, 8, & 9 masing-masing #1..N)'}
                  >
                    {selectedKelas !== 'ALL' ? 'Rank' : selectedTingkat !== 'ALL' ? `Rank K${selectedTingkat}` : 'Rank Tkt'} {sortBy.key === 'rank' ? (sortBy.dir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th
                    onClick={() => toggleSort('ep')}
                    className="px-2 py-2.5 border-r border-sky-700 bg-sky-900 text-center cursor-pointer hover:bg-sky-800"
                    style={{ minWidth: 56 }}
                    title="English Plus (Program Khusus Non-Ekskul — tidak dihitung ke Jml/Rerata)"
                  >
                    EP {sortBy.key === 'ep' ? (sortBy.dir === 'asc' ? '▲' : '▼') : ''}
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
                    <td colSpan={13 + effectiveDataset.mapels.length} className="py-14 text-center text-slate-400 font-semibold">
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
                        <td
                          className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center`}
                          title={s.ekskulDetail?.englishPlus ? `English Plus: ${s.ekskulDetail.englishPlus}` : 'English Plus belum dinilai'}
                        >
                          {s.ekskulDetail?.englishPlus ? (
                            <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-black ${getEpBadgeClass(s.ekskulDetail.englishPlus, isDark)}`}>
                              {s.ekskulDetail.englishPlus}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center font-mono text-[11px]`}>
                          {s.sakit}/{s.izin}/{s.alpha}
                        </td>
                        {showExtraCols && (
                          <>
                            <td className={`px-2 py-2 border-r ${isDark ? 'border-slate-800' : 'border-slate-200'} text-center text-[11px] font-semibold truncate max-w-[220px]`} title={s.ekskulSummary}>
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
                    <td colSpan={5 + (showExtraCols ? 2 : 0) + (effectiveDataset.hasPrevSemTrend ? 1 : 0)} className="px-2 py-2 text-center text-[11px]">
                      {kpi.tuntasPct}% Tuntas
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : activeTab === 'peringkat' ? (
          /* ─── TAB 2: PERINGKAT PARALEL (UMUM & PER MATA PELAJARAN) ──────── */
          <div className="flex-1 overflow-auto p-4 sm:p-6">
            <div className="max-w-[1600px] mx-auto space-y-5">
              {/* Control Bar Mode Peringkat */}
              <div className={`p-3.5 rounded-2xl border flex flex-col gap-3 ${bgCard}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className={`inline-flex p-1 rounded-xl ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                    <button
                      type="button"
                      onClick={() => setRankViewMode('umum')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                        rankViewMode === 'umum'
                          ? 'bg-[#0F3460] text-white shadow-xs'
                          : isDark
                          ? 'text-slate-300 hover:text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Peringkat Umum (Semua Mapel)
                    </button>
                    <button
                      type="button"
                      onClick={() => setRankViewMode('mapel')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                        rankViewMode === 'mapel'
                          ? 'bg-[#0F3460] text-white shadow-xs'
                          : isDark
                          ? 'text-slate-300 hover:text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Peringkat Paralel per Mapel
                    </button>
                  </div>

                  {rankViewMode === 'mapel' && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold text-slate-400">Tampilkan:</span>
                      <select
                        value={rankTopLimit}
                        onChange={(e) => setRankTopLimit(Number(e.target.value) || 10)}
                        className={`px-2.5 py-1.5 rounded-lg border text-xs font-extrabold outline-none cursor-pointer ${
                          isDark ? 'bg-slate-800 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-800'
                        }`}
                      >
                        <option value={3}>Top 3 per Tingkat</option>
                        <option value={5}>Top 5 per Tingkat</option>
                        <option value={10}>Top 10 per Tingkat</option>
                        <option value={20}>Top 20 per Tingkat</option>
                        <option value={999}>Semua Siswa</option>
                      </select>
                    </div>
                  )}
                </div>

                {rankViewMode === 'mapel' && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                    <button
                      type="button"
                      onClick={() => setSelectedRankMapelId('ALL')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                        selectedRankMapelId === 'ALL'
                          ? 'bg-emerald-600 text-white'
                          : isDark
                          ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      Semua Mapel ({effectiveDataset.mapels.length})
                    </button>
                    {effectiveDataset.mapels.map(m => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedRankMapelId(m.id)}
                        title={m.nama}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                          selectedRankMapelId === m.id
                            ? 'bg-indigo-600 text-white'
                            : isDark
                            ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {m.singkatan || m.nama}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {rankViewMode === 'umum' ? (
                <div className={`grid grid-cols-1 gap-5 ${visibleGrades.length === 1 ? 'max-w-xl mx-auto' : 'lg:grid-cols-3'}`}>
                  {visibleGrades.map(g => {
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
              ) : (
                <div className="space-y-6">
                  {(selectedRankMapelId === 'ALL'
                    ? effectiveDataset.mapels
                    : effectiveDataset.mapels.filter(m => m.id === selectedRankMapelId)
                  ).map(m => (
                    <section key={m.id} className={`rounded-2xl border overflow-hidden ${bgCard}`}>
                      <div className="px-4 py-3 bg-[#0F3460] text-white flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="text-sm font-extrabold">{m.nama}</span>
                          <span className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-extrabold uppercase">
                            {m.singkatan || m.nama}
                          </span>
                        </div>
                        <span className="text-[11px] font-bold text-sky-200">
                          Peringkat Paralel Lintas Rombel • {rankTopLimit >= 999 ? 'Semua Siswa' : `Top ${rankTopLimit}`}
                        </span>
                      </div>

                      <div className={`p-4 grid grid-cols-1 gap-4 ${visibleGrades.length === 1 ? 'max-w-2xl' : 'lg:grid-cols-3'}`}>
                        {visibleGrades.map(g => {
                          const allRanked = effectiveDataset.mapelRanksByGrade?.[m.id]?.[g] || []
                          const sliceList = allRanked.slice(0, rankTopLimit)
                          return (
                            <div
                              key={g}
                              className={`rounded-xl border overflow-hidden ${isDark ? 'border-slate-700 bg-slate-900/40' : 'border-slate-200 bg-slate-50/50'}`}
                            >
                              <div className={`px-3.5 py-2 border-b flex items-center justify-between ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-100 border-slate-200'}`}>
                                <span className="text-xs font-black">Kelas {g}</span>
                                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                                  {allRanked.length} siswa dinilai
                                </span>
                              </div>
                              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                                {sliceList.length === 0 ? (
                                  <div className="p-5 text-center text-xs text-slate-400">Belum ada nilai pada mapel ini.</div>
                                ) : (
                                  sliceList.map((item, idx) => {
                                    const st = item.student
                                    return (
                                      <div
                                        key={`${m.id}_${g}_${st.nisn}`}
                                        onClick={() => openStudentDrawer(st)}
                                        className="px-3.5 py-2 flex items-center justify-between gap-2.5 hover:bg-sky-500/10 cursor-pointer transition-colors"
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <span className={`w-6 h-6 rounded-md flex items-center justify-center text-[11px] font-black shrink-0 ${
                                            item.rank === 1 ? 'bg-amber-400 text-slate-950'
                                            : item.rank === 2 ? 'bg-slate-300 text-slate-900'
                                            : item.rank === 3 ? 'bg-amber-700 text-white'
                                            : isDark ? 'bg-slate-800 text-slate-300' : 'bg-white border border-slate-200 text-slate-700'
                                          }`}>
                                            #{item.rank}
                                          </span>
                                          <div className="min-w-0">
                                            <div className="text-xs font-extrabold truncate">{st.nama}</div>
                                            <div className="text-[10px] text-slate-400 font-semibold">
                                              Kelas {st.kelas} • NISN {st.nisn}
                                            </div>
                                          </div>
                                        </div>
                                        <div className="text-right shrink-0">
                                          <div className={`text-sm font-black ${
                                            item.score < kkm
                                              ? 'text-rose-600 dark:text-rose-400'
                                              : item.score >= 90
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : 'text-indigo-600 dark:text-indigo-400'
                                          }`}>
                                            {fmt2(item.score)}
                                          </div>
                                          <div className="text-[10px] text-slate-400 font-semibold">
                                            Rerata {fmt2(st.avgScore)}
                                          </div>
                                        </div>
                                      </div>
                                    )
                                  })
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}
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

      {/* ─── SLIDE-OVER STUDENT DETAIL DRAWER (SOLID PEKAT EBUDIMULIA) ───── */}
      {selectedStudent && effectiveDataset && (() => {
        const drawerStudent = effectiveDataset.studentRows.find(r => r.nisn === selectedStudent.nisn) || selectedStudent
        const det = drawerStudent.ekskulDetail || {}
        const ekskulItems = []
        if (det.pramuka && det.pramuka !== '-') {
          ekskulItems.push({ nama: 'Pramuka', predikat: det.pramuka, keterangan: det.pramukaKeterangan })
        }
        if (det.utamaNilai && det.utamaNilai !== '-') {
          ekskulItems.push({ nama: det.utamaNama || 'Ekstrakurikuler Utama', predikat: det.utamaNilai, keterangan: det.utamaKeterangan })
        }
        if (det.pilihanNilai && det.pilihanNilai !== '-') {
          ekskulItems.push({ nama: det.pilihanNama || 'Ekstrakurikuler Pilihan', predikat: det.pilihanNilai, keterangan: det.pilihanKeterangan })
        }

        return (
        <div
          className={`fixed inset-0 z-[100] flex justify-end transition-opacity duration-300 ease-out ${
            drawerOpen ? 'bg-slate-950/60 opacity-100' : 'bg-slate-950/0 opacity-0 pointer-events-none'
          }`}
          onClick={closeStudentDrawer}
        >
          <div
            className={`w-full max-w-2xl h-full flex flex-col border-l transform transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              drawerOpen ? 'translate-x-0' : 'translate-x-full'
            } ${isDark ? 'bg-[#0F172A] border-slate-700 text-slate-100' : 'bg-[#F8FAFC] border-slate-300 text-slate-900'}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0F3460] text-white border-b border-[#0A2540] flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3.5 min-w-0">
                {/* Foto Siswa (on-demand thumbnail, nol beban tabel utama) */}
                <div className="w-14 h-14 rounded-2xl overflow-hidden border-2 border-slate-500 bg-[#16213E] shrink-0 flex items-center justify-center">
                  {photoLoading ? (
                    <div className="w-5 h-5 border-2 border-slate-400 border-t-white rounded-full animate-spin" />
                  ) : studentPhotoUrl ? (
                    <img src={studentPhotoUrl} alt={drawerStudent.nama} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-lg font-black text-sky-200">
                      {String(drawerStudent.nama || '?').charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base font-extrabold truncate">{drawerStudent.nama}</h3>
                    {drawerStudent.needsAttention && (
                      <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black uppercase">
                        Perhatian Khusus
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-sky-200 mt-0.5">
                    Kelas {drawerStudent.kelas} ({drawerStudent.jk}) • NISN {drawerStudent.nisn} • NIPD {drawerStudent.nipd}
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
                className="px-3 py-1.5 rounded-lg bg-[#16213E] hover:bg-[#1E293B] border border-slate-600 text-white text-xs font-bold cursor-pointer transition-colors shrink-0"
              >
                Tutup
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Student KPI Cards */}
              <div className="grid grid-cols-4 gap-2">
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Rerata</div>
                  <div className="text-lg font-black text-indigo-600 dark:text-indigo-400">{fmt2(drawerStudent.avgScore)}</div>
                  {drawerStudent.trendDelta !== null ? (
                    <div className={`text-[10px] font-extrabold ${drawerStudent.trendDelta >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {drawerStudent.trendDelta >= 0 ? `▲ +${fmt2(drawerStudent.trendDelta)}` : `▼ ${fmt2(drawerStudent.trendDelta)}`} vs S{effectiveDataset.compareSemNomor || 1}
                    </div>
                  ) : effectiveDataset.compareSemNomor ? (
                    <div className="text-[9.5px] font-semibold text-slate-400">
                      S{effectiveDataset.compareSemNomor}: belum dinilai
                    </div>
                  ) : null}
                </div>
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Rank Kelas</div>
                  <div className="text-lg font-black">#{drawerStudent.rankKelas ?? '—'}</div>
                </div>
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Rank Tk.{drawerStudent.tingkat}</div>
                  <div className="text-lg font-black">#{drawerStudent.rankAngkatan ?? '—'}</div>
                </div>
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold text-slate-400 uppercase">S / I / A</div>
                  <div className="text-sm font-black mt-1">{drawerStudent.sakit}/{drawerStudent.izin}/{drawerStudent.alpha}</div>
                </div>
              </div>

              {/* Strip English Plus & Poin Kedisiplinan */}
              <div className="grid grid-cols-2 gap-2">
                <div className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between ${bgCard}`}>
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase">English Plus</div>
                    <div className="text-[11px] text-slate-400">Program Khusus</div>
                  </div>
                  <div>
                    {det.englishPlus ? (
                      <span className={`inline-block px-2.5 py-0.5 rounded border text-xs font-black ${getEpBadgeClass(det.englishPlus, isDark)}`}>
                        {det.englishPlus}
                      </span>
                    ) : (
                      <span className="text-sm font-black text-slate-400">—</span>
                    )}
                  </div>
                </div>
                <div className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between ${bgCard}`}>
                  <div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase">Poin Kedisiplinan</div>
                    <div className="text-[11px] text-slate-400">Akumulasi Semester</div>
                  </div>
                  <div className={`text-base font-black ${drawerStudent.totalPoin !== null && drawerStudent.totalPoin < 50 ? 'text-rose-600' : 'text-emerald-600'}`}>
                    {drawerStudent.totalPoin ?? '—'}
                  </div>
                </div>
              </div>

              {/* Ekstrakurikuler Full Display */}
              <div className={`p-3.5 rounded-xl border ${bgCard}`}>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    Ekstrakurikuler
                  </div>
                  <span className="text-[10px] font-semibold text-slate-400">
                    {ekskulItems.length > 0 ? `${ekskulItems.length} kegiatan` : 'Belum ada data'}
                  </span>
                </div>
                {ekskulItems.length > 0 ? (
                  <div className="space-y-2">
                    {ekskulItems.map((eks, idx) => (
                      <div
                        key={`${eks.nama}-${idx}`}
                        className={`px-3 py-2.5 rounded-lg border ${
                          isDark ? 'bg-[#0F172A] border-slate-700' : 'bg-[#F8FAFC] border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold">{eks.nama}</span>
                          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-black shrink-0 ${getEpBadgeClass(eks.predikat, isDark)}`}>
                            Predikat {eks.predikat}
                          </span>
                        </div>
                        {eks.keterangan && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                            {eks.keterangan}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">Belum ada nilai ekstrakurikuler yang diisi.</div>
                )}
              </div>

              {/* Remedial Alert */}
              {drawerStudent.belowKkmMapels.length > 0 && (
                <div className={`p-3.5 rounded-xl border ${isDark ? 'bg-rose-950 border-rose-800' : 'bg-rose-50 border-rose-300'}`}>
                  <div className="text-xs font-extrabold text-rose-700 dark:text-rose-300 mb-1.5">
                    Perlu Tindak Lanjut / Remedial ({drawerStudent.belowKkmMapels.length} Mapel &lt; KKM {kkm}):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {drawerStudent.belowKkmMapels.map(m => (
                      <span key={m.mapelId} className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold">
                        {m.singkatan}: {fmt2(m.score)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Mapel Breakdown vs Rata-rata Kelas + Deskripsi Rapor */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                    Rincian Nilai per Mata Pelajaran (vs Rata-rata Kelas)
                  </h4>
                  <button
                    type="button"
                    onClick={() => setShowRaporDesc(prev => !prev)}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                      showRaporDesc
                        ? 'bg-[#0F3460] border-[#0F3460] text-white'
                        : isDark
                        ? 'bg-[#1E293B] border-slate-600 text-slate-200'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    {konfirmasiLoading ? 'Memuat Deskripsi...' : showRaporDesc ? 'Deskripsi Rapor: Aktif' : 'Deskripsi Rapor: Nonaktif'}
                  </button>
                </div>
                <div className={`rounded-xl border overflow-hidden ${bgCard}`}>
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-[#0F3460] text-white">
                        <th className="px-3 py-2 text-left font-bold">Mapel</th>
                        <th className="px-2 py-2 text-center font-bold">Nilai</th>
                        <th className="px-2 py-2 text-center font-bold">Rank Tk.{drawerStudent.tingkat}</th>
                        <th className="px-2 py-2 text-center font-bold">Rerata Kls</th>
                        <th className="px-2 py-2 text-center font-bold">Selisih</th>
                      </tr>
                    </thead>
                    <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                      {effectiveDataset.mapels.map(m => {
                        const val = drawerStudent.mapelScores[m.id]
                        const cAvg = selectedStudentClassSummary?.mapelAvgs?.[m.id] ?? null
                        const diff = (val !== null && cAvg !== null) ? +(val - cAvg).toFixed(2) : null
                        const detMapel = drawerStudent.mapelDetails?.[m.id]
                        const rankInfo = effectiveDataset.studentMapelRankMap?.[drawerStudent.nisn]?.[m.id] || null
                        const descInfo = studentKonfirmasiMap[String(m.id)] || null
                        return (
                          <React.Fragment key={m.id}>
                            <tr>
                              <td className="px-3 py-2">
                                <div className="font-bold">{m.nama}</div>
                                {detMapel && (
                                  <div className="text-[10px] text-slate-400">
                                    Bab: {detMapel.nilaiAkhirBab ?? '-'} • PSTS: {detMapel.psts ?? '-'} • PSAS: {detMapel.psas ?? '-'}
                                  </div>
                                )}
                              </td>
                              <td
                                className={`px-2 py-2 text-center font-black ${val !== null && val < kkm ? 'text-rose-600' : val !== null && val >= 90 ? 'text-emerald-600' : ''}`}
                                title={detMapel?.akhirRaw !== null && detMapel?.akhirRaw !== undefined ? `Nilai asli: ${Number(Number(detMapel.akhirRaw).toFixed(10))} → Dibulatkan: ${val} (berantai)` : undefined}
                              >
                                {fmt2(val)}
                              </td>
                              <td
                                className="px-2 py-2 text-center font-extrabold"
                                title={rankInfo ? `Peringkat paralel #${rankInfo.rank} dari ${rankInfo.total} siswa Kelas ${drawerStudent.tingkat} pada ${m.nama}` : ''}
                              >
                                {rankInfo ? (
                                  <span className={rankInfo.rank <= 3
                                    ? (isDark ? 'px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-700 font-black' : 'px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 font-black')
                                    : 'text-indigo-600 dark:text-indigo-400'}
                                  >
                                    #{rankInfo.rank}
                                  </span>
                                ) : '—'}
                              </td>
                              <td className="px-2 py-2 text-center font-semibold text-slate-500">
                                {fmt2(cAvg)}
                              </td>
                              <td className={`px-2 py-2 text-center font-bold ${diff === null ? 'text-slate-400' : diff >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                {diff === null ? '—' : `${diff >= 0 ? '+' : ''}${fmt2(diff)}`}
                              </td>
                            </tr>
                            {showRaporDesc && (
                              <tr className={isDark ? 'bg-[#0F172A]' : 'bg-[#F8FAFC]'}>
                                <td colSpan={5} className="px-3 py-2">
                                  {descInfo ? (
                                    <div className="space-y-1.5">
                                      {descInfo.tertinggi && (
                                        <div className={`text-[11px] leading-relaxed pl-2.5 border-l-2 border-emerald-600 ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                                          {descInfo.tertinggi}
                                        </div>
                                      )}
                                      {descInfo.terendah && (
                                        <div className={`text-[11px] leading-relaxed pl-2.5 border-l-2 border-amber-500 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                                          {descInfo.terendah}
                                        </div>
                                      )}
                                      {!descInfo.tertinggi && !descInfo.terendah && (
                                        <div className="text-[10.5px] italic text-slate-400">
                                          Ceklist T/R belum terisi untuk mapel ini.
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="text-[10.5px] italic text-slate-400">
                                      {konfirmasiLoading ? 'Memuat deskripsi rapor...' : 'Belum ada ceklist deskripsi e-Rapor untuk mapel ini.'}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
        )
      })()}

      {/* ─── MODAL EXPORT PERINGKAT X BESAR (EXCEL FORMAL) ─────────────────── */}
      {topXModalOpen && dataset && (() => {
        const availableClassesForTopX = (dataset.classes || []).filter(c =>
          topXTingkat === 'ALL' ? true : c.replace(/\D/g, '') === topXTingkat
        )
        const selectedMapelSet = new Set(topXMapelIds)
        const toggleTopXMapel = (id) => {
          setTopXMapelIds(prev =>
            prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
          )
        }
        const selectAllMapels = () => setTopXMapelIds(dataset.mapels.map(m => m.id))
        const clearAllMapels = () => setTopXMapelIds([])
        const matchTableFilter = () => {
          const hiddenSet = new Set(hiddenMapelIds || [])
          setTopXMapelIds(dataset.mapels.filter(m => !hiddenSet.has(m.id)).map(m => m.id))
        }

        return (
          <div
            className="fixed inset-0 z-[10010] bg-black/60 flex items-center justify-center p-4"
            onClick={() => setTopXModalOpen(false)}
          >
            <div
              className={`w-full max-w-2xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${isDark ? 'bg-[#1E293B] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`}
              onClick={e => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="px-5 py-3.5 bg-[#0F294A] text-white flex items-center justify-between gap-3 shrink-0">
                <div>
                  <h3 className="text-sm font-black tracking-tight">Export Peringkat X Besar (Excel Formal)</h3>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Pilih jenis peringkat, jumlah X besar, dan mata pelajaran yang dicantumkan
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTopXModalOpen(false)}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {/* Modal Body */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {/* 1. Mode X Besar */}
                <div>
                  <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    1. Pilih Jenis Peringkat X Besar
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setTopXMode('per_kelas')}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        topXMode === 'per_kelas'
                          ? 'border-amber-500 bg-amber-500/15 ring-1 ring-amber-500'
                          : isDark
                          ? 'border-slate-700 bg-slate-800/60 hover:bg-slate-800'
                          : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold">X Besar Per Kelas</span>
                        <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${topXMode === 'per_kelas' ? 'border-amber-500 bg-amber-500' : 'border-slate-400'}`}>
                          {topXMode === 'per_kelas' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </span>
                      </div>
                      <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1">
                        Peringkat terbaik di masing-masing rombel (7A, 7B, ..., 9D) lengkap dengan Wali Kelas.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTopXMode('per_tingkat')}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        topXMode === 'per_tingkat'
                          ? 'border-amber-500 bg-amber-500/15 ring-1 ring-amber-500'
                          : isDark
                          ? 'border-slate-700 bg-slate-800/60 hover:bg-slate-800'
                          : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold">X Besar Per Tingkat</span>
                        <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${topXMode === 'per_tingkat' ? 'border-amber-500 bg-amber-500' : 'border-slate-400'}`}>
                          {topXMode === 'per_tingkat' && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                        </span>
                      </div>
                      <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1">
                        Peringkat paralel terbaik per jenjang (Kelas VII, Kelas VIII, Kelas IX).
                      </p>
                    </button>
                  </div>
                </div>

                {/* 2. Jumlah X & Cakupan Filter */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                      2. Jumlah X Besar
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="500"
                      value={topXN}
                      onChange={e => setTopXN(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-extrabold outline-none ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                      placeholder="Contoh: 10"
                    />
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {[3, 5, 10, 15, 20].map(n => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setTopXN(n)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                            Number(topXN) === n
                              ? 'bg-[#0F294A] text-white'
                              : isDark
                              ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          Top {n}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                      Filter Tingkat
                    </label>
                    <select
                      value={topXTingkat}
                      onChange={e => {
                        const v = e.target.value
                        setTopXTingkat(v)
                        if (v !== 'ALL' && topXKelas !== 'ALL' && topXKelas.replace(/\D/g, '') !== v) {
                          setTopXKelas('ALL')
                        }
                      }}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-bold outline-none cursor-pointer ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                    >
                      <option value="ALL">Semua Tingkat</option>
                      {(dataset.grades || []).map(g => (
                        <option key={g} value={g}>Kelas {g}</option>
                      ))}
                    </select>
                  </div>

                  {topXMode === 'per_kelas' && (
                    <div>
                      <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                        Filter Rombel
                      </label>
                      <select
                        value={topXKelas}
                        onChange={e => setTopXKelas(e.target.value)}
                        className={`w-full px-3 py-2 rounded-lg border text-xs font-bold outline-none cursor-pointer ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                      >
                        <option value="ALL">Semua Rombel ({availableClassesForTopX.length})</option>
                        {availableClassesForTopX.map(c => (
                          <option key={c} value={c}>Kelas {c}</option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {/* 3. Pilih Mapel */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      3. Pilih Mata Pelajaran ({topXMapelIds.length}/{dataset.mapels.length})
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={selectAllMapels}
                        className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer"
                      >
                        Pilih Semua
                      </button>
                      <button
                        type="button"
                        onClick={matchTableFilter}
                        className="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-700 text-white text-[10px] font-bold cursor-pointer"
                      >
                        Ikuti Tabel
                      </button>
                      <button
                        type="button"
                        onClick={clearAllMapels}
                        className="px-2 py-0.5 rounded bg-slate-500 hover:bg-slate-600 text-white text-[10px] font-bold cursor-pointer"
                      >
                        Kosongkan
                      </button>
                    </div>
                  </div>
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mb-2">
                    JML, Rata-rata, Predikat, dan Rank dihitung ulang otomatis hanya dari mata pelajaran yang dicentang.
                  </p>
                  <div className={`grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto p-2.5 rounded-xl border ${isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                    {dataset.mapels.map(m => {
                      const checked = selectedMapelSet.has(m.id)
                      return (
                        <label
                          key={m.id}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            checked
                              ? isDark
                                ? 'bg-emerald-950/50 border-emerald-700 text-emerald-200'
                                : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                              : isDark
                              ? 'bg-slate-800/40 border-slate-700/70 text-slate-400'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleTopXMapel(m.id)}
                            className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                          />
                          <span className="font-extrabold shrink-0">{m.singkatan || m.nama}</span>
                          <span className="text-[10.5px] truncate opacity-80">{m.nama}</span>
                        </label>
                      )
                    })}
                  </div>
                </div>

                {/* Preview Kolom Output */}
                <div className={`p-3 rounded-xl border text-[11px] ${isDark ? 'bg-slate-800/70 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                  <div className="font-extrabold text-[10.5px] uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Kolom Excel Formal yang Dihasilkan:
                  </div>
                  <div className="font-mono text-[10.5px] leading-relaxed">
                    NO • NISN • NO. UJIAN • NAMA SISWA • KELAS • [{topXMapelIds.length} Mapel Terpilih] • JML • RATA-RATA • PREDIKAT • RANK
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className={`px-5 py-3 border-t flex items-center justify-end gap-2 shrink-0 ${isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                <button
                  type="button"
                  onClick={() => setTopXModalOpen(false)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${isDark ? 'bg-slate-700 hover:bg-slate-600 text-slate-200' : 'bg-slate-200 hover:bg-slate-300 text-slate-800'}`}
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmTopXExport}
                  disabled={topXMapelIds.length === 0 || exporting}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  Download Excel Formal (.xlsx)
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ─── MODAL EXPORT PPT APRESIASI SISWA BERPRESTASI (SIAP CANVA) ─────── */}
      {pptModalOpen && dataset && (() => {
        const selectedSet = new Set(pptMapelIds)
        const togglePptMapel = (id) => {
          setPptMapelIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
        }
        const resetDefaultMapels = () => {
          setPptMapelIds((dataset.mapels || []).filter(m => !isDefaultExcludedMapel(m)).map(m => m.id))
        }
        const selectAllPptMapels = () => setPptMapelIds((dataset.mapels || []).map(m => m.id))

        return (
          <div
            className="fixed inset-0 z-[10010] bg-black/60 flex items-center justify-center p-4"
            onClick={() => setPptModalOpen(false)}
          >
            <div
              className={`w-full max-w-2xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${isDark ? 'bg-[#1E293B] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'}`}
              onClick={e => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 bg-[#0B1E75] text-white flex items-center justify-between gap-3 shrink-0 border-b-2 border-[#F5C518]">
                <div>
                  <h3 className="text-sm font-black tracking-tight flex items-center gap-2">
                    <span>Export PPT Apresiasi Murid Berprestasi</span>
                    <span className="px-1.5 py-0.5 rounded bg-[#F5C518] text-[#0B1E75] text-[9px] font-black uppercase">Siap Canva</span>
                  </h3>
                  <p className="text-[11px] text-indigo-200 mt-0.5">
                    Otomatis menarik nilai Master Leger + foto asli murid dari eBudimulia untuk Kelas 7, 8, &amp; 9
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPptModalOpen(false)}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold mb-1 text-slate-500 dark:text-slate-300">
                      Nama Sekolah
                    </label>
                    <input
                      type="text"
                      value={pptSchoolName}
                      onChange={e => setPptSchoolName(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold mb-1 text-slate-500 dark:text-slate-300">
                      Semester &amp; Tahun Ajaran
                    </label>
                    <input
                      type="text"
                      value={pptSemesterLabel}
                      onChange={e => setPptSemesterLabel(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="text-[11px] font-bold text-slate-500 dark:text-slate-300">
                      Mata Pelajaran yang Dihitung ({pptMapelIds.length}/{dataset.mapels.length})
                    </label>
                    <div className="flex items-center gap-2 text-[10.5px]">
                      <button
                        type="button"
                        onClick={resetDefaultMapels}
                        className="text-indigo-500 hover:underline font-bold cursor-pointer"
                      >
                        Default (Tanpa Mandarin, BK, PSBM, English Plus)
                      </button>
                      <span className="text-slate-400">•</span>
                      <button
                        type="button"
                        onClick={selectAllPptMapels}
                        className="text-emerald-500 hover:underline font-bold cursor-pointer"
                      >
                        Semua
                      </button>
                    </div>
                  </div>
                  <div className={`grid grid-cols-2 gap-1.5 p-3 rounded-xl border max-h-44 overflow-y-auto ${isDark ? 'bg-slate-800/70 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                    {(dataset.mapels || []).map(m => {
                      const checked = selectedSet.has(m.id)
                      return (
                        <label
                          key={m.id}
                          className={`flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer text-[11px] font-semibold transition-colors ${checked ? (isDark ? 'bg-indigo-500/20 text-indigo-200' : 'bg-indigo-50 text-indigo-900') : (isDark ? 'text-slate-400 hover:bg-slate-700/50' : 'text-slate-500 hover:bg-slate-100')}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePptMapel(m.id)}
                            className="rounded accent-indigo-600"
                          />
                          <span className="truncate">{m.nama}</span>
                        </label>
                      )
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold mb-1.5 text-slate-500 dark:text-slate-300">
                    Background Slide
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setPptBackgroundMode('gold')}
                      className={`text-left p-2.5 rounded-xl border-2 transition-all cursor-pointer flex items-start gap-2.5 ${
                        pptBackgroundMode === 'gold'
                          ? (isDark ? 'border-amber-400 bg-amber-500/15' : 'border-amber-500 bg-amber-50')
                          : (isDark ? 'border-slate-700 bg-slate-800/60 hover:border-slate-600' : 'border-slate-200 bg-white hover:border-slate-300')
                      }`}
                    >
                      <span
                        className="w-7 h-7 rounded-lg shrink-0 border border-amber-400/70 mt-0.5"
                        style={{ background: 'linear-gradient(180deg, #5C3D0A 0%, #140E04 55%, #050402 100%)' }}
                      />
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-extrabold leading-tight">
                          Hujan Cahaya Emas
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          Latar gala hitam-emas HD siap langsung ditayangkan
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPptBackgroundMode('greenscreen')}
                      className={`text-left p-2.5 rounded-xl border-2 transition-all cursor-pointer flex items-start gap-2.5 ${
                        pptBackgroundMode === 'greenscreen'
                          ? (isDark ? 'border-emerald-400 bg-emerald-500/15' : 'border-emerald-500 bg-emerald-50')
                          : (isDark ? 'border-slate-700 bg-slate-800/60 hover:border-slate-600' : 'border-slate-200 bg-white hover:border-slate-300')
                      }`}
                    >
                      <span
                        className="w-7 h-7 rounded-lg shrink-0 border border-emerald-700/40 mt-0.5"
                        style={{ backgroundColor: '#00FF00' }}
                      />
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-extrabold leading-tight flex items-center gap-1.5">
                          <span>Greenscreen</span>
                          <span className="px-1 py-0.5 rounded bg-emerald-600 text-white text-[8.5px] font-black uppercase">Chroma Key</span>
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          Latar hijau #00FF00 di semua slide, siap overlay video
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-[11.5px] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pptIncludeTop10Recap}
                    onChange={e => setPptIncludeTop10Recap(e.target.checked)}
                    className="rounded accent-indigo-600"
                  />
                  <span>Sertakan juga Slide Rekap 10 Besar (Peringkat 1–10) setelah Peringkat 1 tiap tingkat</span>
                </label>

                <div className={`p-3 rounded-xl border text-[11px] space-y-1 ${isDark ? 'bg-slate-800/70 border-slate-700 text-slate-300' : 'bg-indigo-50/70 border-indigo-200 text-slate-700'}`}>
                  <div className="font-extrabold text-[10.5px] uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
                    Susunan Slide Otomatis (1 File PPTX • Tema Gala Hitam-Emas{pptBackgroundMode === 'greenscreen' ? ' + Greenscreen' : ''}):
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                    <li>Slide Cover + Logo SMP Budi Mulia Jakarta</li>
                    <li><strong>Kelas 7, 8, &amp; 9:</strong> Slide individu satu per satu <strong>Peringkat 20 → 11</strong> (foto melingkar, nama, kelas, total nilai, rata-rata) → <strong>Rekap 11–20</strong> → Slide individu satu per satu <strong>Peringkat 10 → 1</strong>{pptIncludeTop10Recap ? ' → Rekap 1–10' : ''}</li>
                    <li><strong>Slide Grand Finale:</strong> Juara Terbaik 1 dari masing-masing tingkat (Kelas 7, 8, &amp; 9) beserta foto &amp; nilai + Slide Penutup</li>
                    <li><strong>{pptBackgroundMode === 'greenscreen' ? 'Mode Greenscreen:' : 'Import ke Canva:'}</strong> {pptBackgroundMode === 'greenscreen' ? 'Semua slide menggunakan background hijau murni #00FF00 tanpa halo agar mudah di-chroma key di atas video hujan emas.' : <>Upload file <code>.pptx</code> hasil download ke Canva agar semua slide &amp; foto tetap 100% bisa diedit</>}</li>
                  </ul>
                </div>
              </div>

              <div className={`px-5 py-3 border-t flex items-center justify-end gap-2 shrink-0 ${isDark ? 'bg-slate-900/60 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                <button
                  type="button"
                  onClick={() => setPptModalOpen(false)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${isDark ? 'bg-slate-700 hover:bg-slate-600 text-slate-200' : 'bg-slate-200 hover:bg-slate-300 text-slate-800'}`}
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPptExport}
                  disabled={pptMapelIds.length === 0 || exporting}
                  className="px-4 py-2 rounded-lg bg-[#0B1E75] hover:bg-[#13298C] text-[#F5C518] border border-[#F5C518]/60 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  Generate &amp; Download PPT (.pptx)
                </button>
              </div>
            </div>
          </div>
        )
      })()}
      <LiveStageStudioModal
        open={liveStageOpen}
        onClose={() => setLiveStageOpen(false)}
        dataset={dataset}
        activeTa={activeTa}
        decimalPlaces={decimalPlaces}
        rankConfig={rankConfig}
        initialSchoolName={pptSchoolName}
        initialSemesterLabel={pptSemesterLabel}
      />
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content
}
