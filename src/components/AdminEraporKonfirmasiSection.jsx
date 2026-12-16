import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { useThemeMode } from './ThemeModeToggle'
import { sortKelasList, fetchDemoKelasSet, isDemoKelas } from '../utils/kelasHelper'
import { computeAutoTR, validateEraporRow, normalizeTpForErapor } from '../utils/eraporSmpHelper'
import { syncKonfirmasiRowsWithLiveGrades } from '../utils/eraporKonfirmasiSync'

const isSumatifKomp = (babNama = '', nama = '') => {
  const b = String(babNama || '').toUpperCase().trim()
  const n = String(nama || '').toUpperCase().trim()
  return b.includes('PSTS') || b.includes('PSAS') || b.includes('PSAT') || n.includes('PSTS') || n.includes('PSAS') || n.includes('PSAT')
}

const isKarakterKomp = (nama = '', deskripsi = '') => {
  const n = String(nama || '').toUpperCase().trim()
  const d = String(deskripsi || '').toUpperCase().trim()
  return (
    n.includes('KARAKTER') ||
    n.includes('SIKAP') ||
    n === 'NK' ||
    n.startsWith('NK ') ||
    n.startsWith('NK-') ||
    n.startsWith('NK_') ||
    n.includes('N. KARAKTER') ||
    n.includes('N.KARAKTER') ||
    n === 'NIK' ||
    n.startsWith('NIK ') ||
    n.startsWith('NIK-') ||
    n.startsWith('NIK_') ||
    n.includes('N. INDIKATOR') ||
    n.includes('INDIKATOR KARAKTER') ||
    d.includes('INDIKATOR_KARAKTER')
  )
}

const matchesTingkatKomp = (k, tingkatNum) => {
  const tk = String(tingkatNum || '').trim()
  if (!tk) return true
  const arr = Array.isArray(k?.target_kelas) ? k.target_kelas.filter(Boolean) : []
  if (arr.length > 0) {
    return arr.some(c => String(c).replace(/\D/g, '') === tk)
  }
  if (k?.kelas) {
    const kNum = String(k.kelas).replace(/\D/g, '')
    if (kNum) return kNum === tk
  }
  return true
}

const STATUS_META = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600' },
  dikonfirmasi_guru: { label: 'Menunggu Review', cls: 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-700' },
  disetujui_admin: { label: 'Disetujui Admin', cls: 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-700' },
  ditolak: { label: 'Ditolak', cls: 'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950 dark:text-rose-200 dark:border-rose-700' },
  tersinkron: { label: 'Tersinkron e-Rapor', cls: 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950 dark:text-sky-200 dark:border-sky-700' }
}

function fmtDate(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  } catch {
    return iso
  }
}

export default function AdminEraporKonfirmasiSection({ session, activeTa }) {
  const { isDark } = useThemeMode()

  const [semesters, setSemesters] = useState([])
  const [selectedSemesterId, setSelectedSemesterId] = useState('')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [syncingLive, setSyncingLive] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [tingkatFilter, setTingkatFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')

  // Data penugasan guru_mapel untuk bar kelengkapan per mapel
  const [guruMapelList, setGuruMapelList] = useState([])
  const [mapelById, setMapelById] = useState({})
  const [guruById, setGuruById] = useState({})
  const [demoKelasSet, setDemoKelasSet] = useState(new Set())
  const [showMapelProgress, setShowMapelProgress] = useState(true)

  // Detail modal state
  const [detailRow, setDetailRow] = useState(null)
  const [detailKelasTab, setDetailKelasTab] = useState('ALL')
  const [detailSearch, setDetailSearch] = useState('')
  const [extraTpMap, setExtraTpMap] = useState({}) // { [komponen_id]: deskripsi }
  const [detailScoreMap, setDetailScoreMap] = useState({}) // { [komponen_id]: { [nisn]: nilai } }
  const [adminTpDrafts, setAdminTpDrafts] = useState([]) // [{ komponen_id, bab, nama, text, originalDeskripsi, include, urutan }]
  const [loadingAdminTps, setLoadingAdminTps] = useState(false)
  const [detailHasEdits, setDetailHasEdits] = useState(false)
  const [savingDetailEdits, setSavingDetailEdits] = useState(false)
  const [rejectModalRow, setRejectModalRow] = useState(null)
  const [rejectReason, setRejectReason] = useState('')
  const [waModalOpen, setWaModalOpen] = useState(false)
  const [waText, setWaText] = useState('')
  const [waIncludeEmpty, setWaIncludeEmpty] = useState(false)
  const [waCopied, setWaCopied] = useState(false)
  const [waQuickCopied, setWaQuickCopied] = useState(false)
  const [liveToast, setLiveToast] = useState('')
  const [lockedSyncNotice, setLockedSyncNotice] = useState(false)
  const [realtimeConnected, setRealtimeConnected] = useState(false)
  const [detailReloadTick, setDetailReloadTick] = useState(0)

  const detailHasEditsRef = useRef(false)
  detailHasEditsRef.current = detailHasEdits
  const detailRowIdRef = useRef('')
  detailRowIdRef.current = detailRow?.id || ''
  const prevDetailRowIdRef = useRef('')
  const lastSelfSyncAtRef = useRef(0)
  const liveRefreshTimerRef = useRef(null)
  const lastReloadAtRef = useRef(0)
  const isSyncingLiveRef = useRef(false)
  const pendingResyncRef = useRef(false)
  const loadRowsRef = useRef(null)

  const reviewerName = session?.nama || session?.nama_guru || session?.email || 'Administrator'

  // Lock body scroll & ESC close when modal open
  useEffect(() => {
    const anyModal = Boolean(detailRow || rejectModalRow || waModalOpen)
    if (!anyModal) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (waModalOpen) setWaModalOpen(false)
        else if (rejectModalRow) setRejectModalRow(null)
        else if (detailRow) setDetailRow(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [detailRow, rejectModalRow, waModalOpen])

  // Resolve any komponen_id in ceklist_snapshot that isn't in tp_selected so raw UUIDs never appear
  useEffect(() => {
    if (!detailRow) { setExtraTpMap({}); return }
    const tps = Array.isArray(detailRow.tp_selected) ? detailRow.tp_selected : []
    const known = new Set(tps.map(t => String(t.komponen_id)))
    const snap = Array.isArray(detailRow.ceklist_snapshot) ? detailRow.ceklist_snapshot : []
    const missing = new Set()
    snap.forEach(s => {
      Object.keys(s.tr || {}).forEach(kid => {
        if (kid && !known.has(String(kid))) missing.add(String(kid))
      })
    })
    if (missing.size === 0) { setExtraTpMap({}); return }
    let cancelled = false
    supabase
      .from('nilai_komponen')
      .select('id, deskripsi, nama, bab_nama')
      .in('id', Array.from(missing))
      .then(({ data }) => {
        if (cancelled || !data) return
        const map = {}
        data.forEach(k => { map[String(k.id)] = k.deskripsi || k.nama || k.bab_nama || 'TP Lainnya' })
        setExtraTpMap(map)
      })
    return () => { cancelled = true }
  }, [detailRow])

  // Ambil semua TP aktif guru dari `nilai_komponen` + nilai per TP siswa dari `nilai_siswa`
  // agar Admin bisa mengedit teks TP, mencentang/uncheck TP yang masuk e-Rapor, dan menghitung ulang ceklist T/R
  const detailRowId = detailRow?.id || ''
  useEffect(() => {
    const isSameRow = prevDetailRowIdRef.current === detailRowId
    prevDetailRowIdRef.current = detailRowId
    if (isSameRow && detailHasEditsRef.current) return
    if (!isSameRow) setDetailHasEdits(false)
    if (!detailRow) {
      setDetailScoreMap({})
      setAdminTpDrafts([])
      setLoadingAdminTps(false)
      return
    }
    const tps = Array.isArray(detailRow.tp_selected) ? detailRow.tp_selected : []
    const snap = Array.isArray(detailRow.ceklist_snapshot) ? detailRow.ceklist_snapshot : []
    const nisns = Array.from(new Set(snap.flatMap(s => {
      const raw = String(s.nisn || '').trim()
      if (!raw) return []
      const noZero = raw.replace(/^0+/, '')
      return [raw, noZero, noZero ? '0' + noZero : ''].filter(Boolean)
    })))

    let cancelled = false
    setLoadingAdminTps(true)
    ;(async () => {
      try {
        // 1. Muat seluruh TP aktif guru pada mapel/semester/tingkat ini dari nilai_komponen
        let kompQ = supabase
          .from('nilai_komponen')
          .select('id, bab_nama, nama, deskripsi, urutan, target_kelas, kelas, semester_id, guru_id, tahun_ajaran_id')
          .eq('mata_pelajaran_id', detailRow.mapel_id)
          .order('urutan', { ascending: true })

        if (detailRow.guru_id) {
          kompQ = kompQ.or(`guru_id.eq.${detailRow.guru_id},guru_id.is.null`)
        }
        if (activeTa?.id) {
          kompQ = kompQ.or(`tahun_ajaran_id.eq.${activeTa.id},tahun_ajaran_id.is.null`)
        }
        const { data: rawKomps } = await kompQ
        if (cancelled) return

        const teacherKomps = (rawKomps || []).filter(k => {
          if (isSumatifKomp(k.bab_nama, k.nama)) return false
          if (isKarakterKomp(k.nama, k.deskripsi)) return false
          if (detailRow.semester_id && k.semester_id && String(k.semester_id) !== String(detailRow.semester_id)) return false
          if (!matchesTingkatKomp(k, detailRow.tingkat)) return false
          return true
        })

        const kompById = {}
        teacherKomps.forEach(k => { kompById[String(k.id)] = k })

        // Pastikan TP yang sudah ada di tp_selected (meski beda guru_id/paralel) tetap ter-fetch deskripsi aslinya
        const missingSelectedIds = tps
          .map(t => String(t.komponen_id || ''))
          .filter(id => id && !kompById[id])
        if (missingSelectedIds.length > 0) {
          const { data: extraSelected } = await supabase
            .from('nilai_komponen')
            .select('id, bab_nama, nama, deskripsi, urutan')
            .in('id', missingSelectedIds)
          if (cancelled) return
          ;(extraSelected || []).forEach(k => { kompById[String(k.id)] = k })
        }

        // Bangun daftar TP gabungan: TP terpilih guru di atas (tercentang), diikuti TP aktif lain yang tidak dicentang guru
        const mergedDrafts = []
        const seenIds = new Set()
        tps.forEach((tp, idx) => {
          const kid = String(tp.komponen_id || '')
          if (!kid || seenIds.has(kid)) return
          seenIds.add(kid)
          const dbK = kompById[kid]
          const rawOrig = dbK?.deskripsi ?? tp.deskripsi ?? tp.deskripsi_erapor ?? ''
          const displayText = tp.deskripsi_erapor || dbK?.deskripsi || tp.deskripsi || ''
          mergedDrafts.push({
            komponen_id: kid,
            bab: dbK?.bab_nama || tp.bab || '',
            nama: dbK?.nama || `TP ${idx + 1}`,
            text: displayText,
            originalDeskripsi: rawOrig,
            include: true,
            urutan: dbK?.urutan ?? tp.urutan ?? idx + 1
          })
        })

        teacherKomps.forEach((k, idx) => {
          const kid = String(k.id)
          if (seenIds.has(kid)) return
          seenIds.add(kid)
          const rawOrig = k.deskripsi || ''
          mergedDrafts.push({
            komponen_id: kid,
            bab: k.bab_nama || '',
            nama: k.nama || `TP`,
            text: rawOrig ? normalizeTpForErapor(rawOrig) : '',
            originalDeskripsi: rawOrig,
            include: false,
            urutan: k.urutan ?? (1000 + idx)
          })
        })

        if (!cancelled) setAdminTpDrafts(mergedDrafts)

        // 2. Muat nilai siswa untuk SEMUA komponen_id pada daftar TP gabungan
        const allKompIds = Array.from(seenIds)
        if (allKompIds.length === 0 || nisns.length === 0) {
          if (!cancelled) setDetailScoreMap({})
          return
        }
        const sMap = {}
        const chunkSize = 200
        for (let i = 0; i < nisns.length; i += chunkSize) {
          const chunk = nisns.slice(i, i + chunkSize)
          const { data } = await supabase
            .from('nilai_siswa')
            .select('komponen_id, siswa_nisn, nilai')
            .in('komponen_id', allKompIds)
            .in('siswa_nisn', chunk)
          if (cancelled) return
          ;(data || []).forEach(n => {
            const kId = String(n.komponen_id)
            if (!sMap[kId]) sMap[kId] = {}
            const sn = String(n.siswa_nisn || '').trim()
            sMap[kId][sn] = n.nilai
            const noZero = sn.replace(/^0+/, '')
            if (noZero) sMap[kId][noZero] = n.nilai
          })
        }
        if (!cancelled) setDetailScoreMap(sMap)
      } finally {
        if (!cancelled) setLoadingAdminTps(false)
      }
    })()
    return () => { cancelled = true }
  }, [detailRowId, detailReloadTick])

  // Load semesters
  useEffect(() => {
    let cancelled = false
    const loadSem = async () => {
      let q = supabase.from('semester').select('*').order('nomor', { ascending: true })
      if (activeTa?.id) q = q.eq('tahun_ajaran_id', activeTa.id)
      const { data, error } = await q
      if (cancelled) return
      if (error) {
        console.error('[eRapor] Gagal load semester:', error)
        return
      }
      const list = data || []
      setSemesters(list)
      const today = new Date().toISOString().slice(0, 10)
      const act =
        list.find(s => s.tanggal_mulai && s.tanggal_selesai && today >= s.tanggal_mulai && today <= s.tanggal_selesai) ||
        list[0]
      if (act) setSelectedSemesterId(act.id)
    }
    loadSem()
    return () => { cancelled = true }
  }, [activeTa?.id])

  const loadRows = useCallback(async ({ silent = false, syncLive = true } = {}) => {
    if (!selectedSemesterId) return
    if (!silent) setLoading(true)
    try {
      let gmQuery = supabase.from('guru_mapel').select('guru_id, kelas, mata_pelajaran_id')
      if (activeTa?.id) gmQuery = gmQuery.eq('tahun_ajaran_id', activeTa.id)

      const [konfRes, gmRes, mapelRes, guruRes, demoSet] = await Promise.all([
        supabase
          .from('erapor_konfirmasi')
          .select('*')
          .eq('semester_id', selectedSemesterId)
          .order('updated_at', { ascending: false }),
        gmQuery,
        supabase.from('mata_pelajaran').select('id, nama, singkatan').order('nama'),
        supabase.from('guru').select('id, nama'),
        fetchDemoKelasSet()
      ])
      if (konfRes.error) throw konfRes.error
      const initialRows = konfRes.data || []

      // 1. Tampilkan daftar konfirmasi SEGERA (<0.5 detik) tanpa menunggu live-sync berat selesai
      lastReloadAtRef.current = Date.now()
      setRows(initialRows)

      if (detailRowIdRef.current && !detailHasEditsRef.current) {
        const refreshedDetail = initialRows.find(r => String(r.id) === String(detailRowIdRef.current))
        if (refreshedDetail) setDetailRow(refreshedDetail)
      }

      let gmData = gmRes.data || []
      if (gmData.length === 0 && activeTa?.id) {
        const { data: fbGm } = await supabase.from('guru_mapel').select('guru_id, kelas, mata_pelajaran_id')
        gmData = fbGm || []
      }
      setGuruMapelList(gmData)

      const mMap = {}
      ;(mapelRes.data || []).forEach(m => { mMap[String(m.id)] = m })
      setMapelById(mMap)

      const gMap = {}
      ;(guruRes.data || []).forEach(g => { gMap[String(g.id)] = g.nama || '' })
      setGuruById(gMap)

      setDemoKelasSet(demoSet || new Set())
      if (!silent) setLoading(false)

      // 2. Jalankan live-sync nilai di background (non-blocking) agar tabel tidak pernah macet di "Memuat..."
      if (syncLive && initialRows.length > 0) {
        if (isSyncingLiveRef.current) {
          pendingResyncRef.current = true
        } else {
          isSyncingLiveRef.current = true
          setSyncingLive(true)
          lastSelfSyncAtRef.current = Date.now()
          syncKonfirmasiRowsWithLiveGrades(initialRows, {
            activeTaId: activeTa?.id || null,
            persist: true
          })
            .then((syncRes) => {
              if (!syncRes) return
              if (Array.isArray(syncRes.rows)) {
                setRows(syncRes.rows)
                if (detailRowIdRef.current && !detailHasEditsRef.current) {
                  const refreshed = syncRes.rows.find(r => String(r.id) === String(detailRowIdRef.current))
                  if (refreshed) setDetailRow(refreshed)
                }
              }
              if (syncRes.lockedByTrigger) setLockedSyncNotice(true)
              else if (syncRes.updatedRowCount > 0) setLockedSyncNotice(false)
            })
            .catch((syncErr) => {
              console.warn('[eRaporKonfirmasi] Background live-sync skipped:', syncErr?.message)
            })
            .finally(() => {
              isSyncingLiveRef.current = false
              setSyncingLive(false)
              if (pendingResyncRef.current) {
                pendingResyncRef.current = false
                loadRowsRef.current?.({ silent: true, syncLive: true })
              }
            })
        }
      }
    } catch (err) {
      if (!silent) {
        alert('Gagal memuat data konfirmasi e-Rapor: ' + (err?.message || 'Terjadi kesalahan'))
      } else {
        console.warn('[eRaporKonfirmasi] Silent refresh failed:', err?.message)
      }
    } finally {
      if (!silent) setLoading(false)
    }
  }, [selectedSemesterId, activeTa?.id])

  loadRowsRef.current = loadRows

  useEffect(() => {
    loadRows({ silent: false, syncLive: true })
  }, [loadRows])

  // Realtime sync: nilai_siswa, nilai_komponen, konfigurasi & erapor_konfirmasi
  useEffect(() => {
    if (!selectedSemesterId) return

    const scheduleLiveSync = (toastMsg = '') => {
      if (document.visibilityState === 'hidden') return
      if (liveRefreshTimerRef.current) clearTimeout(liveRefreshTimerRef.current)
      liveRefreshTimerRef.current = setTimeout(async () => {
        if (isSyncingLiveRef.current) {
          pendingResyncRef.current = true
          return
        }
        await loadRows({ silent: true, syncLive: true })
        if (detailRowIdRef.current && !detailHasEditsRef.current) {
          setDetailReloadTick(t => t + 1)
        }
        if (toastMsg) {
          setLiveToast(toastMsg)
          setTimeout(() => setLiveToast(''), 3500)
        }
      }, 2500)
    }

    const channel = supabase
      .channel(`erapor-konfirmasi-live-${selectedSemesterId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'erapor_konfirmasi' }, () => {
        if (Date.now() - lastSelfSyncAtRef.current < 2500) return
        scheduleLiveSync('Status / data konfirmasi guru diperbarui realtime!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nilai_siswa' }, () => {
        scheduleLiveSync('Pembaruan nilai guru otomatis disinkronkan ke Konfirmasi e-Rapor!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nilai_komponen' }, () => {
        scheduleLiveSync('Pembaruan TP/komponen nilai otomatis disinkronkan!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'nilai_akhir_config' }, () => {
        scheduleLiveSync('Konfigurasi nilai akhir diperbarui!')
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pengaturan_sekolah' }, () => {
        scheduleLiveSync('Pengaturan penilaian sekolah diperbarui!')
      })
      .subscribe(status => {
        setRealtimeConnected(status === 'SUBSCRIBED')
      })

    const onWindowUpdate = () => scheduleLiveSync('Pembaruan nilai guru otomatis disinkronkan ke Konfirmasi e-Rapor!')
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return
      if (Date.now() - lastReloadAtRef.current < 3000) return
      scheduleLiveSync()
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
  }, [selectedSemesterId, loadRows])

  // Peta target kelas per (guru_id, mapel_id, tingkat) untuk mendeteksi kelas yang belum dikonfirmasi guru
  const expectedClassesByRowKey = useMemo(() => {
    const map = {}
    ;(guruMapelList || []).forEach(gm => {
      const k = String(gm.kelas || '').trim()
      if (!k || isDemoKelas(k, demoKelasSet)) return
      const m = k.match(/(\d+)/)
      if (!m) return
      const tk = Number(m[1])
      const key = `${gm.guru_id}_${gm.mata_pelajaran_id}_${tk}`
      if (!map[key]) map[key] = new Set()
      map[key].add(k)
    })
    const out = {}
    Object.entries(map).forEach(([k, set]) => { out[k] = sortKelasList(Array.from(set)) })
    return out
  }, [guruMapelList, demoKelasSet])

  // Progres kelengkapan per Mata Pelajaran (mengikuti filter tingkat aktif)
  const mapelProgress = useMemo(() => {
    const statusPriority = { tersinkron: 4, disetujui_admin: 3, dikonfirmasi_guru: 2, ditolak: 1, draft: 0 }
    const confirmedByMapelKelas = {}
    ;(rows || []).forEach(r => {
      const mId = String(r.mapel_id || '')
      if (!mId) return
      if (!confirmedByMapelKelas[mId]) confirmedByMapelKelas[mId] = {}
      const kMap = r?.nilai_summary?.kelas || {}
      Object.keys(kMap).forEach(k => {
        const cleanK = String(k || '').trim()
        if (!cleanK) return
        const cur = confirmedByMapelKelas[mId][cleanK]
        const nextP = statusPriority[r.status] ?? 0
        if (!cur || nextP > (statusPriority[cur.status] ?? -1)) {
          confirmedByMapelKelas[mId][cleanK] = {
            status: r.status || 'draft',
            guruNama: r.guru_nama || guruById[String(r.guru_id)] || ''
          }
        }
      })
    })

    const mapelMap = {}
    const ensureMapel = (mId, fallbackNama = '') => {
      if (!mapelMap[mId]) {
        const ref = mapelById[mId]
        mapelMap[mId] = {
          mapelId: mId,
          nama: ref?.nama || fallbackNama || mId,
          singkatan: ref?.singkatan || '',
          kelasGuru: {}
        }
      }
      return mapelMap[mId]
    }

    ;(guruMapelList || []).forEach(gm => {
      const mId = String(gm.mata_pelajaran_id || '')
      const k = String(gm.kelas || '').trim()
      if (!mId || !k || isDemoKelas(k, demoKelasSet)) return
      const m = k.match(/(\d+)/)
      const tk = m ? String(Number(m[1])) : ''
      if (tingkatFilter !== 'all' && tk !== String(tingkatFilter)) return
      const entry = ensureMapel(mId)
      if (!entry.kelasGuru[k]) entry.kelasGuru[k] = new Set()
      const gNama = guruById[String(gm.guru_id)]
      if (gNama) entry.kelasGuru[k].add(gNama)
    })

    ;(rows || []).forEach(r => {
      const mId = String(r.mapel_id || '')
      if (!mId) return
      if (tingkatFilter !== 'all' && String(r.tingkat) !== String(tingkatFilter)) return
      const entry = ensureMapel(mId, r.mapel_nama)
      Object.keys(r?.nilai_summary?.kelas || {}).forEach(k => {
        const cleanK = String(k || '').trim()
        if (!cleanK || isDemoKelas(cleanK, demoKelasSet)) return
        if (!entry.kelasGuru[cleanK]) entry.kelasGuru[cleanK] = new Set()
        if (r.guru_nama) entry.kelasGuru[cleanK].add(r.guru_nama)
      })
    })

    let overallTotal = 0, overallSynced = 0, overallApproved = 0, overallPending = 0
    const items = Object.values(mapelMap)
      .map(entry => {
        const kelasList = sortKelasList(Object.keys(entry.kelasGuru))
        let synced = 0, approved = 0, pending = 0, rejected = 0, belum = 0
        const kelasDetails = kelasList.map(k => {
          const stObj = confirmedByMapelKelas[entry.mapelId]?.[k]
          const st = stObj?.status || 'belum'
          if (st === 'tersinkron') synced++
          else if (st === 'disetujui_admin') approved++
          else if (st === 'dikonfirmasi_guru') pending++
          else if (st === 'ditolak') rejected++
          else belum++
          const guruList = Array.from(entry.kelasGuru[k] || [])
          const guruLabel = stObj?.guruNama || guruList.join(', ') || 'Belum ada guru'
          return { kelas: k, status: st, guruLabel }
        })
        const total = kelasList.length
        const done = synced + approved + pending
        const pct = total > 0 ? Math.round((done / total) * 100) : 0
        overallTotal += total
        overallSynced += synced
        overallApproved += approved
        overallPending += pending
        return {
          ...entry,
          total,
          done,
          synced,
          approved,
          pending,
          rejected,
          belum,
          pct,
          kelasDetails
        }
      })
      .filter(it => it.total > 0)
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))

    const overallDone = overallSynced + overallApproved + overallPending
    const overallPct = overallTotal > 0 ? Math.round((overallDone / overallTotal) * 100) : 0
    const completedMapels = items.filter(it => it.done === it.total && it.total > 0).length

    return {
      items,
      overallTotal,
      overallDone,
      overallSynced,
      overallApproved,
      overallPending,
      overallPct,
      completedMapels
    }
  }, [guruMapelList, mapelById, guruById, rows, demoKelasSet, tingkatFilter])

  const stats = useMemo(() => {
    const out = { all: rows.length, dikonfirmasi_guru: 0, disetujui_admin: 0, tersinkron: 0, ditolak: 0, draft: 0 }
    rows.forEach(r => { if (out[r.status] !== undefined) out[r.status]++ })
    return out
  }, [rows])

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return rows.filter(r => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false
      if (tingkatFilter !== 'all' && String(r.tingkat) !== String(tingkatFilter)) return false
      if (q) {
        const hay = `${r.guru_nama || ''} ${r.mapel_nama || ''} kelas ${r.tingkat}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [rows, statusFilter, tingkatFilter, searchQuery])

  const getRowSummaryTotals = (row) => {
    const kelasMap = row?.nilai_summary?.kelas || {}
    const kelasList = Object.keys(kelasMap).sort()
    let siswa = 0, terisi = 0, kosong = 0, valid = 0, invalid = 0
    kelasList.forEach(k => {
      const s = kelasMap[k] || {}
      siswa += Number(s.siswa || 0)
      terisi += Number(s.terisi || 0)
      kosong += Number(s.kosong || 0)
      valid += Number(s.valid || 0)
      invalid += Number(s.invalid || 0)
    })
    const tpList = Array.isArray(row?.tp_selected) ? row.tp_selected : []
    const overLimit = tpList.filter(tp => String(tp.deskripsi_erapor || tp.deskripsi || '').length > 100).length
    return { kelasList, kelasMap, siswa, terisi, kosong, valid, invalid, tpCount: tpList.length, overLimit }
  }

  const rebuildSummaryFromSnap = (snapList = []) => {
    const kelasObj = {}
    snapList.forEach(s => {
      const k = String(s.kelas || '')
      if (!k) return
      if (!kelasObj[k]) {
        kelasObj[k] = { siswa: 0, terisi: 0, kosong: 0, valid: 0, invalid: 0, updated_at: new Date().toISOString() }
      }
      kelasObj[k].siswa += 1
      const hasNilai = s.nilai !== null && s.nilai !== undefined && s.nilai !== ''
      if (hasNilai) kelasObj[k].terisi += 1
      else kelasObj[k].kosong += 1
      if (s.valid) kelasObj[k].valid += 1
      else kelasObj[k].invalid += 1
    })
    return { kelas: kelasObj }
  }

  const getStudentTpScore = (kid, nisn) => {
    const raw = String(nisn || '').trim()
    if (!raw) return null
    const noZero = raw.replace(/^0+/, '')
    const map = detailScoreMap[String(kid)] || {}
    const v = map[raw] !== undefined ? map[raw] : map[noZero]
    return v !== undefined && v !== null && v !== '' ? v : null
  }

  const closeDetailModal = () => {
    if (detailHasEdits && !window.confirm('Ada perubahan ceklist T/R siswa yang belum disimpan. Tutup tanpa menyimpan?')) {
      return
    }
    setDetailHasEdits(false)
    setDetailRow(null)
  }

  const handleToggleAdminCellTR = (studentItem, tpId, targetMark) => {
    if (!detailRow) return
    if (['disetujui_admin', 'tersinkron'].includes(detailRow.status)) {
      alert('Data sedang terkunci. Klik "Buka Kunci (ke Draft)" terlebih dahulu untuk mengedit ceklist.')
      return
    }
    const tps = Array.isArray(detailRow.tp_selected) ? detailRow.tp_selected : []
    const tpCols = tps.map(t => ({ colIndex: String(t.komponen_id) }))
    const keyKid = String(tpId)

    let blocked = false
    setDetailRow(prev => {
      if (!prev) return prev
      const prevSnap = Array.isArray(prev.ceklist_snapshot) ? prev.ceklist_snapshot : []
      const nextSnap = prevSnap.map(item => {
        if (String(item.kelas) !== String(studentItem.kelas) || String(item.nisn) !== String(studentItem.nisn)) {
          return item
        }
        const nextTr = { ...(item.tr || {}) }
        const curVal = nextTr[keyKid] || ''

        if (curVal && curVal !== targetMark) {
          blocked = true
          return item
        }

        const nextVal = curVal === targetMark ? '' : targetMark
        if (nextVal === 'T') {
          const cntT = Object.entries(nextTr).filter(([k, v]) => k !== keyKid && v === 'T').length
          if (cntT >= 2) {
            alert('Maksimal 2 TP Tercapai Optimal (T) per siswa.')
            blocked = true
            return item
          }
        }
        if (nextVal === 'R') {
          if (Number(item.nilai) === 100) {
            alert('Nilai 100 tidak boleh memiliki TP Perlu Peningkatan (R).')
            blocked = true
            return item
          }
          const cntR = Object.entries(nextTr).filter(([k, v]) => k !== keyKid && v === 'R').length
          if (cntR >= 2) {
            alert('Maksimal 2 TP Perlu Peningkatan (R) per siswa.')
            blocked = true
            return item
          }
        }

        if (nextVal) nextTr[keyKid] = nextVal
        else delete nextTr[keyKid]

        const vCheck = validateEraporRow(item.nilai, nextTr, tpCols, 2, 2)
        return {
          ...item,
          tr: nextTr,
          valid: vCheck.valid,
          alasan: vCheck.valid ? '' : vCheck.reason
        }
      })
      if (blocked) return prev
      const nextSummary = rebuildSummaryFromSnap(nextSnap)
      return { ...prev, ceklist_snapshot: nextSnap, nilai_summary: nextSummary }
    })
    if (!blocked) setDetailHasEdits(true)
  }

  const handleRecalcAdminAdaptive = () => {
    if (!detailRow) return
    if (['disetujui_admin', 'tersinkron'].includes(detailRow.status)) {
      alert('Data sedang terkunci. Klik "Buka Kunci (ke Draft)" terlebih dahulu untuk menghitung ulang ceklist.')
      return
    }
    const tps = Array.isArray(detailRow.tp_selected) ? detailRow.tp_selected : []
    if (tps.length === 0) {
      alert('Daftar TP kosong.')
      return
    }
    const scopeLabel = detailKelasTab === 'ALL' ? 'SEMUA kelas pada pengajuan ini' : `Kelas ${detailKelasTab}`
    if (!window.confirm(
      `Hitung ulang otomatis ceklist T/R untuk ${scopeLabel} sesuai aturan terbaru?\n\n` +
      `• Nilai 90–100 → 2 T (kiri), 0 R (semua ke kiri)\n` +
      `• Nilai 83–89  → 2 T (kiri), 1 R (kanan)\n` +
      `• Nilai 0–82   → 1 T (kiri), 2 R (kanan)\n\n` +
      `Hasil dapat disesuaikan manual lagi sebelum disimpan.`
    )) return

    const tpCols = tps.map(t => ({ colIndex: String(t.komponen_id) }))
    setDetailRow(prev => {
      if (!prev) return prev
      const prevSnap = Array.isArray(prev.ceklist_snapshot) ? prev.ceklist_snapshot : []
      const nextSnap = prevSnap.map(item => {
        if (detailKelasTab !== 'ALL' && String(item.kelas) !== String(detailKelasTab)) return item
        const scoresByCol = {}
        tpCols.forEach(tc => {
          scoresByCol[tc.colIndex] = getStudentTpScore(tc.colIndex, item.nisn)
        })
        const nextTr = computeAutoTR({
          nilaiBulat: item.nilai,
          tpCols,
          tpScoresByCol: scoresByCol,
          maxT: 2,
          maxR: 2,
          mode: 'adaptive'
        })
        const vCheck = validateEraporRow(item.nilai, nextTr, tpCols, 2, 2)
        return {
          ...item,
          tr: nextTr,
          valid: vCheck.valid,
          alasan: vCheck.valid ? '' : vCheck.reason
        }
      })
      const nextSummary = rebuildSummaryFromSnap(nextSnap)
      return { ...prev, ceklist_snapshot: nextSnap, nilai_summary: nextSummary }
    })
    setDetailHasEdits(true)
  }

  // Helper: bangun ulang tp_selected & (opsional) bersihkan ceklist siswa untuk TP yang di-uncheck
  const syncAdminTpDraftsToDetail = (nextDrafts, cleanUncheckedFromSnap = false) => {
    setAdminTpDrafts(nextDrafts)
    const selectedItems = nextDrafts.filter(t => t.include && t.text.trim() !== '')
    const nextTpSelected = selectedItems.map((t, i) => ({
      komponen_id: t.komponen_id,
      urutan: i + 1,
      bab: t.bab || '',
      deskripsi: t.text.trim(),
      deskripsi_erapor: t.text.trim()
    }))
    const allowedIds = new Set(nextTpSelected.map(t => String(t.komponen_id)))
    const tpCols = nextTpSelected.map(t => ({ colIndex: String(t.komponen_id) }))

    setDetailRow(prev => {
      if (!prev) return prev
      if (!cleanUncheckedFromSnap) {
        return { ...prev, tp_selected: nextTpSelected }
      }
      const prevSnap = Array.isArray(prev.ceklist_snapshot) ? prev.ceklist_snapshot : []
      const nextSnap = prevSnap.map(item => {
        const prevTr = item.tr || {}
        const nextTr = {}
        Object.entries(prevTr).forEach(([kid, v]) => {
          if (allowedIds.has(String(kid)) && (v === 'T' || v === 'R')) {
            nextTr[kid] = v
          }
        })
        const vCheck = validateEraporRow(item.nilai, nextTr, tpCols, 2, 2)
        return {
          ...item,
          tr: nextTr,
          valid: vCheck.valid,
          alasan: vCheck.valid ? '' : vCheck.reason
        }
      })
      const nextSummary = rebuildSummaryFromSnap(nextSnap)
      return { ...prev, tp_selected: nextTpSelected, ceklist_snapshot: nextSnap, nilai_summary: nextSummary }
    })
    setDetailHasEdits(true)
  }

  const handleToggleAdminTpInclude = (kompId, checked) => {
    if (!detailRow || ['disetujui_admin', 'tersinkron'].includes(detailRow.status)) return
    const nextDrafts = adminTpDrafts.map(t =>
      String(t.komponen_id) === String(kompId) ? { ...t, include: checked } : t
    )
    syncAdminTpDraftsToDetail(nextDrafts, !checked)
  }

  const handleChangeAdminTpText = (kompId, val) => {
    if (!detailRow || ['disetujui_admin', 'tersinkron'].includes(detailRow.status)) return
    const nextDrafts = adminTpDrafts.map(t =>
      String(t.komponen_id) === String(kompId)
        ? { ...t, text: val, include: val.trim() === '' ? false : t.include }
        : t
    )
    syncAdminTpDraftsToDetail(nextDrafts, false)
  }

  const handleBlurAdminTpText = (kompId) => {
    if (!detailRow || ['disetujui_admin', 'tersinkron'].includes(detailRow.status)) return
    const target = adminTpDrafts.find(t => String(t.komponen_id) === String(kompId))
    if (!target) return
    const cleaned = normalizeTpForErapor(target.text)
    if (cleaned === target.text) return
    const nextDrafts = adminTpDrafts.map(t =>
      String(t.komponen_id) === String(kompId) ? { ...t, text: cleaned } : t
    )
    syncAdminTpDraftsToDetail(nextDrafts, false)
  }

  const handleNormalizeAllAdminTps = () => {
    if (!detailRow || ['disetujui_admin', 'tersinkron'].includes(detailRow.status)) return
    const nextDrafts = adminTpDrafts.map(t => ({ ...t, text: normalizeTpForErapor(t.text) }))
    syncAdminTpDraftsToDetail(nextDrafts, false)
  }

  // Sinkronkan teks TP yang diedit Admin langsung ke `nilai_komponen` milik Guru + kembalikan payload bersih
  const prepareAndSyncAdminTpChanges = async () => {
    const normalizedDrafts = adminTpDrafts.map(t => ({
      ...t,
      cleanedText: normalizeTpForErapor(t.text)
    }))
    const selectedItems = normalizedDrafts.filter(t => t.include && t.cleanedText !== '')
    if (selectedItems.length === 0) {
      throw new Error('Minimal harus ada 1 TP yang dicentang untuk masuk e-Rapor.')
    }
    const overLimit = selectedItems.filter(t => t.cleanedText.length > 100)
    if (overLimit.length > 0) {
      throw new Error(`Masih ada ${overLimit.length} TP terpilih yang melebihi 100 karakter. Mohon pendekkan terlebih dahulu.`)
    }

    // Update teks TP yang berubah langsung ke tabel `nilai_komponen` agar otomatis tersinkron ke halaman Input Nilai Guru
    const toSyncDb = normalizedDrafts.filter(
      t => t.komponen_id && t.cleanedText !== '' && t.cleanedText !== String(t.originalDeskripsi || '').trim()
    )
    let syncedDbCount = 0
    if (toSyncDb.length > 0) {
      const results = await Promise.all(
        toSyncDb.map(t =>
          supabase
            .from('nilai_komponen')
            .update({ deskripsi: t.cleanedText })
            .eq('id', t.komponen_id)
        )
      )
      const firstErr = results.find(r => r.error)?.error
      if (firstErr) {
        throw new Error('Gagal menyinkronkan editan TP ke data Guru: ' + firstErr.message)
      }
      syncedDbCount = toSyncDb.length
      window.dispatchEvent(new CustomEvent('ebudimulia:nilai_updated'))
    }

    const nextTpSelected = selectedItems.map((t, i) => ({
      komponen_id: t.komponen_id,
      urutan: i + 1,
      bab: t.bab || '',
      deskripsi: t.cleanedText,
      deskripsi_erapor: t.cleanedText
    }))

    const allowedIds = new Set(nextTpSelected.map(t => String(t.komponen_id)))
    const tpCols = nextTpSelected.map(t => ({ colIndex: String(t.komponen_id) }))
    const prevSnap = Array.isArray(detailRow?.ceklist_snapshot) ? detailRow.ceklist_snapshot : []
    const cleanedSnap = prevSnap.map(item => {
      const prevTr = item.tr || {}
      const nextTr = {}
      Object.entries(prevTr).forEach(([kid, v]) => {
        if (allowedIds.has(String(kid)) && (v === 'T' || v === 'R')) {
          nextTr[kid] = v
        }
      })
      const vCheck = validateEraporRow(item.nilai, nextTr, tpCols, 2, 2)
      return {
        ...item,
        tr: nextTr,
        valid: vCheck.valid,
        alasan: vCheck.valid ? '' : vCheck.reason
      }
    })
    const nextSummary = rebuildSummaryFromSnap(cleanedSnap)

    // Perbarui state draft lokal agar originalDeskripsi mencerminkan data DB terbaru
    setAdminTpDrafts(normalizedDrafts.map(t => ({
      komponen_id: t.komponen_id,
      bab: t.bab,
      nama: t.nama,
      text: t.cleanedText,
      originalDeskripsi: t.cleanedText || t.originalDeskripsi,
      include: t.include && t.cleanedText !== '',
      urutan: t.urutan
    })))

    return { nextTpSelected, cleanedSnap, nextSummary, syncedDbCount }
  }

  const updateKonfirmasiRow = async (targetRow, payload) => {
    try {
      const { data: authData } = await supabase.auth.getSession()
      if (!authData?.session) {
        await supabase.auth.refreshSession().catch(() => {})
      }
    } catch {}

    const { data: byIdData, error: byIdErr } = await supabase
      .from('erapor_konfirmasi')
      .update(payload)
      .eq('id', targetRow.id)
      .select()
      .maybeSingle()
    if (byIdErr) throw byIdErr
    if (byIdData) return byIdData

    // Fallback dengan kunci komposit unik (jika UUID berubah atau baris diperbarui ulang)
    if (targetRow.semester_id && targetRow.guru_id && targetRow.mapel_id && targetRow.tingkat) {
      const { data: byKeyData, error: byKeyErr } = await supabase
        .from('erapor_konfirmasi')
        .update(payload)
        .eq('semester_id', targetRow.semester_id)
        .eq('guru_id', String(targetRow.guru_id))
        .eq('mapel_id', String(targetRow.mapel_id))
        .eq('tingkat', targetRow.tingkat)
        .select()
        .maybeSingle()
      if (byKeyErr) throw byKeyErr
      if (byKeyData) return byKeyData
    }

    await loadRows()
    throw new Error('Data konfirmasi tidak ditemukan atau sesi Admin perlu diperbarui. Daftar telah dimuat ulang, silakan coba lagi (atau refresh/login ulang Admin).')
  }

  const handleSaveDetailEdits = async () => {
    if (!detailRow || !detailHasEdits) return
    setSavingDetailEdits(true)
    try {
      const { nextTpSelected, cleanedSnap, nextSummary, syncedDbCount } = await prepareAndSyncAdminTpChanges()
      const data = await updateKonfirmasiRow(detailRow, {
        tp_selected: nextTpSelected,
        ceklist_snapshot: cleanedSnap,
        nilai_summary: nextSummary
      })
      setRows(prev => prev.map(r => r.id === data.id ? data : r))
      setDetailRow(data)
      setDetailHasEdits(false)
      alert(
        syncedDbCount > 0
          ? `✓ Perubahan TP & ceklist T/R berhasil disimpan.\n${syncedDbCount} teks TP juga otomatis diperbarui di data Input Nilai Guru.`
          : '✓ Perubahan TP & ceklist T/R berhasil disimpan.'
      )
    } catch (err) {
      alert('Gagal menyimpan perubahan: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setSavingDetailEdits(false)
    }
  }

  const handleApprove = async (row) => {
    const t = getRowSummaryTotals(row)
    if (t.tpCount === 0) {
      alert('Tidak bisa menyetujui: belum ada TP yang dipilih.')
      return
    }
    if (t.overLimit > 0) {
      alert(`Ada ${t.overLimit} TP melebihi 100 karakter. Pendekkan langsung di editor TP atau tolak agar guru memendekkannya.`)
      return
    }
    const warnMsg = (t.kosong > 0 || t.invalid > 0)
      ? `\n\nPerhatian: ${t.kosong} nilai kosong, ${t.invalid} ceklist belum valid.`
      : ''
    if (!window.confirm(`Setujui konfirmasi e-Rapor?\n\nGuru: ${row.guru_nama}\nMapel: ${row.mapel_nama} (Tingkat ${row.tingkat})\nTP: ${t.tpCount} TP${warnMsg}\n\nSetelah disetujui, Bot Admin Portal dapat menyinkronkan data ini ke e-Rapor.`)) {
      return
    }
    setBusyId(row.id)
    try {
      const updatePayload = {
        status: 'disetujui_admin',
        reviewed_by: reviewerName,
        catatan_admin: null
      }
      if (detailRow?.id === row.id && detailHasEdits) {
        const { nextTpSelected, cleanedSnap, nextSummary } = await prepareAndSyncAdminTpChanges()
        updatePayload.tp_selected = nextTpSelected
        updatePayload.ceklist_snapshot = cleanedSnap
        updatePayload.nilai_summary = nextSummary
      }
      const data = await updateKonfirmasiRow(row, updatePayload)
      setRows(prev => prev.map(r => r.id === row.id || r.id === data.id ? data : r))
      if (detailRow?.id === row.id) {
        setDetailRow(data)
        setDetailHasEdits(false)
      }
    } catch (err) {
      alert('Gagal menyetujui: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setBusyId('')
    }
  }

  const handleBatchApproveValid = async () => {
    const candidates = rows.filter(r => {
      if (r.status !== 'dikonfirmasi_guru') return false
      const t = getRowSummaryTotals(r)
      return t.tpCount > 0 && t.overLimit === 0 && t.kosong === 0 && t.invalid === 0
    })
    if (candidates.length === 0) {
      alert('Tidak ada pengajuan berstatus "Menunggu Review" yang 100% valid (0 nilai kosong, 0 ceklist invalid, 0 TP > 100 karakter).')
      return
    }
    if (!window.confirm(`Setujui sekaligus ${candidates.length} pengajuan yang sudah 100% valid?`)) return
    setBusyId('__batch__')
    try {
      const ids = candidates.map(c => c.id)
      const { error } = await supabase
        .from('erapor_konfirmasi')
        .update({ status: 'disetujui_admin', reviewed_by: reviewerName, catatan_admin: null })
        .in('id', ids)
      if (error) throw error
      await loadRows()
      alert(`✓ ${candidates.length} pengajuan berhasil disetujui.`)
    } catch (err) {
      alert('Gagal batch approve: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setBusyId('')
    }
  }

  const handleConfirmReject = async () => {
    if (!rejectModalRow) return
    const reason = rejectReason.trim()
    if (!reason) {
      alert('Mohon isi catatan penolakan agar guru tahu bagian mana yang perlu diperbaiki.')
      return
    }
    setBusyId(rejectModalRow.id)
    try {
      const data = await updateKonfirmasiRow(rejectModalRow, {
        status: 'ditolak',
        reviewed_by: reviewerName,
        catatan_admin: reason
      })
      setRows(prev => prev.map(r => r.id === rejectModalRow.id || r.id === data.id ? data : r))
      if (detailRow?.id === rejectModalRow.id) setDetailRow(data)
      setRejectModalRow(null)
      setRejectReason('')
    } catch (err) {
      alert('Gagal menolak: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setBusyId('')
    }
  }

  const handleUnlockToDraft = async (row) => {
    if (!window.confirm(`Buka kunci & kembalikan ke Draft untuk ${row.guru_nama} — ${row.mapel_nama} Tingkat ${row.tingkat}?\n\nGuru dapat mengubah TP/ceklist dan mengirim konfirmasi ulang.`)) return
    setBusyId(row.id)
    try {
      const data = await updateKonfirmasiRow(row, { status: 'draft', reviewed_by: reviewerName })
      setRows(prev => prev.map(r => r.id === row.id || r.id === data.id ? data : r))
      if (detailRow?.id === row.id) setDetailRow(data)
    } catch (err) {
      alert('Gagal membuka kunci: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setBusyId('')
    }
  }

  const copyTextToClipboard = async (text) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text)
        return true
      }
    } catch {}
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
      return true
    } catch {
      return false
    }
  }

  const buildWaProgressText = (includeEmpty = false) => {
    const hour = new Date().getHours()
    const greeting = hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam'
    const scopeSuffix = tingkatFilter !== 'all' ? ` (Kelas ${tingkatFilter})` : ''
    const header = `${greeting} Bapak/Ibu guru mata pelajaran, berikut progress konfirmasi nilai dan TP${scopeSuffix} yang sudah dikirimkan ke admin. Nantinya nilai dan TP yang sudah dikonfirmasi ini akan digunakan untuk bahan rapat, lalu jika sudah oke baru akan disinkronkan ke e-Rapor.`

    const confirmedStatuses = new Set(['dikonfirmasi_guru', 'disetujui_admin', 'tersinkron'])
    const blocks = []

    ;(mapelProgress.items || []).forEach(it => {
      const confirmedClasses = (it.kelasDetails || [])
        .filter(kd => confirmedStatuses.has(kd.status))
        .map(kd => kd.kelas)

      if (confirmedClasses.length === 0) {
        if (includeEmpty) {
          blocks.push(`*${it.nama}*\nBelum ada kelas yang konfirmasi.`)
        }
        return
      }

      if (it.total > 0 && confirmedClasses.length >= it.total) {
        blocks.push(`*${it.nama}*\nSemua kelas sudah. ✅`)
      } else {
        blocks.push(`*${it.nama}*\n${confirmedClasses.join(', ')}`)
      }
    })

    if (blocks.length === 0) {
      return `${header}\n\nSaat ini belum ada mata pelajaran yang mengirimkan konfirmasi nilai & TP.\n\nTerima kasih atas kerja samanya. 🙏`
    }

    return `${header}\n\n${blocks.join('\n\n')}\n\nTerima kasih atas kerja samanya. 🙏`
  }

  const handleOpenWaModal = () => {
    const txt = buildWaProgressText(waIncludeEmpty)
    setWaText(txt)
    setWaCopied(false)
    setWaModalOpen(true)
  }

  const handleToggleWaIncludeEmpty = (checked) => {
    setWaIncludeEmpty(checked)
    setWaText(buildWaProgressText(checked))
    setWaCopied(false)
  }

  const handleQuickCopyWa = async () => {
    const txt = buildWaProgressText(false)
    const ok = await copyTextToClipboard(txt)
    if (ok) {
      setWaQuickCopied(true)
      setTimeout(() => setWaQuickCopied(false), 2500)
    } else {
      setWaText(txt)
      setWaModalOpen(true)
    }
  }

  const handleCopyWaText = async () => {
    const ok = await copyTextToClipboard(waText)
    if (ok) {
      setWaCopied(true)
      setTimeout(() => setWaCopied(false), 2500)
    } else {
      alert('Gagal menyalin otomatis. Silakan blok teks di atas lalu tekan Ctrl+C / Cmd+C.')
    }
  }

  const handleOpenWhatsApp = () => {
    const url = `https://wa.me/?text=${encodeURIComponent(waText)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  const renderWaModal = () => {
    if (!waModalOpen) return null
    return createPortal(
      <div
        className="fixed inset-0 z-[10000] bg-slate-950/75 flex items-center justify-center p-4"
        onClick={() => setWaModalOpen(false)}
      >
        <div
          className={`w-full max-w-2xl rounded-2xl border shadow-xl overflow-hidden flex flex-col max-h-[90vh] ${cardBg}`}
          onClick={e => e.stopPropagation()}
        >
          <div className="px-5 py-4 bg-[#0F3460] text-white flex items-center justify-between gap-3 shrink-0">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold">Bagikan Progres Konfirmasi ke WhatsApp</h3>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Otomatis merangkum mapel &amp; kelas yang sudah dikonfirmasi ke Admin. Teks bisa diedit dulu sebelum dikirim.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWaModalOpen(false)}
              className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0"
              aria-label="Tutup"
            >
              ✕
            </button>
          </div>
          <div className="p-5 space-y-3 overflow-y-auto flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={waIncludeEmpty}
                  onChange={e => handleToggleWaIncludeEmpty(e.target.checked)}
                  className="w-4 h-4 accent-[#0F3460]"
                />
                <span>Sertakan juga mapel yang belum konfirmasi sama sekali</span>
              </label>
              <button
                type="button"
                onClick={() => { setWaText(buildWaProgressText(waIncludeEmpty)); setWaCopied(false) }}
                className="text-[11px] font-bold text-[#0F3460] dark:text-sky-400 hover:underline cursor-pointer"
              >
                ↻ Reset ke Teks Otomatis
              </button>
            </div>
            <textarea
              rows={13}
              value={waText}
              onChange={e => { setWaText(e.target.value); setWaCopied(false) }}
              className={`w-full px-3.5 py-3 rounded-xl border text-xs leading-relaxed font-mono focus:outline-none ${inputBg}`}
            />
            {waCopied && (
              <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-800 dark:bg-emerald-950 dark:border-emerald-700 dark:text-emerald-200 text-xs font-bold">
                ✓ Teks progres berhasil disalin! Silakan paste langsung ke Grup WhatsApp Guru.
              </div>
            )}
          </div>
          <div className={`px-5 py-3.5 border-t flex flex-wrap items-center justify-end gap-2 shrink-0 ${subBg}`}>
            <button
              type="button"
              onClick={() => setWaModalOpen(false)}
              className={`px-4 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${isDark ? 'border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={handleCopyWaText}
              className="px-4 py-2 rounded-xl bg-[#0F3460] hover:bg-[#164278] text-white text-xs font-extrabold transition-colors cursor-pointer"
            >
              {waCopied ? '✓ Tersalin!' : '📋 Salin Teks'}
            </button>
            <button
              type="button"
              onClick={handleOpenWhatsApp}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold transition-colors cursor-pointer"
            >
              💬 Kirim ke WhatsApp
            </button>
          </div>
        </div>
      </div>,
      document.body
    )
  }

  const cardBg = isDark
    ? 'bg-[#0F172A] border-slate-700 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900'
  const subBg = isDark
    ? 'bg-[#1E293B] border-slate-700'
    : 'bg-slate-50 border-slate-200'
  const inputBg = isDark
    ? 'bg-[#1E293B] border-slate-600 text-slate-100 placeholder-slate-400'
    : 'bg-white border-slate-300 text-slate-800 placeholder-slate-400'

  // Render Detail Modal via Portal so it covers the entire viewport cleanly
  const renderDetailModal = () => {
    if (!detailRow) return null
    const tps = Array.isArray(detailRow.tp_selected) ? detailRow.tp_selected : []
    const snap = Array.isArray(detailRow.ceklist_snapshot) ? detailRow.ceklist_snapshot : []
    const kelasTabs = Array.from(new Set(snap.map(s => String(s.kelas || '')))).filter(Boolean).sort()
    const q = detailSearch.trim().toLowerCase()
    const visibleSnap = snap.filter(s => {
      if (detailKelasTab !== 'ALL' && String(s.kelas) !== detailKelasTab) return false
      if (q && !String(s.nama || '').toLowerCase().includes(q) && !String(s.nisn || '').toLowerCase().includes(q)) return false
      return true
    })

    const tpInfoById = {}
    tps.forEach((tp, idx) => {
      tpInfoById[String(tp.komponen_id)] = {
        code: `TP${idx + 1}`,
        text: tp.deskripsi_erapor || tp.deskripsi || '',
        isExtra: false
      }
    })
    let extraIdx = 1
    const getTpChip = (kid) => {
      const k = String(kid)
      if (tpInfoById[k]) return tpInfoById[k]
      const extraText = extraTpMap[k] || 'TP dari kelas paralel (belum masuk daftar TP utama)'
      tpInfoById[k] = { code: `TP+${extraIdx++}`, text: extraText, isExtra: true }
      return tpInfoById[k]
    }
    const statusMeta = STATUS_META[detailRow.status] || STATUS_META.draft

    const isLockedDetail = ['disetujui_admin', 'tersinkron'].includes(detailRow.status)

    return createPortal(
      <div
        className="fixed inset-0 z-[9999] bg-slate-950/75 flex items-center justify-center p-3 sm:p-5"
        onClick={closeDetailModal}
      >
        <div
          className={`w-full max-w-6xl max-h-[90vh] rounded-2xl border shadow-xl flex flex-col overflow-hidden ${cardBg}`}
          onClick={e => e.stopPropagation()}
        >
          {/* Modal Header — Solid Navy eBudiMulia */}
          <div className="px-5 py-4 border-b border-slate-800 bg-[#0F3460] text-white flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded-md bg-emerald-400 text-slate-950 text-[10px] font-black uppercase tracking-wider">
                  e-Rapor SMP
                </span>
                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${statusMeta.cls}`}>
                  {statusMeta.label}
                </span>
                {detailHasEdits && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 text-[10px] font-black">
                    Ada Editan Belum Disimpan
                  </span>
                )}
              </div>
              <h3 className="text-base font-bold text-white mt-1 truncate">
                {detailRow.guru_nama || detailRow.guru_id} — {detailRow.mapel_nama} (Kelas {detailRow.tingkat})
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                {tps.length} Tujuan Pembelajaran • {snap.length} siswa ({kelasTabs.join(', ') || '—'})
              </p>
            </div>
            <button
              type="button"
              onClick={closeDetailModal}
              className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Tutup"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Modal Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* 1. Daftar & Editor TP */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    1. Daftar TP yang Akan Masuk e-Rapor ({tps.length}/{adminTpDrafts.length || tps.length} dipilih)
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {isLockedDetail
                      ? 'Status terkunci — klik "Buka Kunci (ke Draft)" di bawah jika Admin ingin mengedit atau mengatur pilihan TP.'
                      : 'Centang TP yang masuk e-Rapor & edit teks langsung di sini. Perubahan teks TP otomatis tersinkron ke data Guru saat disimpan.'}
                  </p>
                </div>
                {!isLockedDetail && adminTpDrafts.length > 0 && (
                  <button
                    type="button"
                    onClick={handleNormalizeAllAdminTps}
                    className="px-3 py-1.5 rounded-xl bg-[#0F3460] hover:bg-[#164278] text-white text-[11px] font-bold cursor-pointer transition-colors"
                    title="Hapus awalan seperti 'Murid dapat', 'Peserta didik mampu', dll. dan ubah huruf awal menjadi kecil"
                  >
                    ✨ Rapikan Semua TP
                  </button>
                )}
              </div>
              {loadingAdminTps && adminTpDrafts.length === 0 ? (
                <div className={`px-4 py-4 rounded-xl border text-xs text-slate-500 ${subBg}`}>
                  Memuat daftar seluruh TP aktif guru…
                </div>
              ) : (
                <div className="space-y-2">
                  {(() => {
                    let activeCounter = 0
                    const listToRender = adminTpDrafts.length > 0
                      ? adminTpDrafts
                      : tps.map((tp, idx) => ({
                          komponen_id: String(tp.komponen_id || idx),
                          bab: tp.bab || '',
                          nama: `TP ${idx + 1}`,
                          text: tp.deskripsi_erapor || tp.deskripsi || '',
                          originalDeskripsi: tp.deskripsi || tp.deskripsi_erapor || '',
                          include: true
                        }))
                    return listToRender.map((tp, idx) => {
                      const txt = tp.text || ''
                      const len = txt.length
                      const isIncluded = Boolean(tp.include && txt.trim() !== '')
                      const tpNumber = isIncluded ? ++activeCounter : null
                      const isEdited = txt.trim() !== '' && txt.trim() !== String(tp.originalDeskripsi || '').trim()
                      return (
                        <div
                          key={tp.komponen_id || idx}
                          className={`px-3 py-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-2.5 transition-colors ${
                            isIncluded
                              ? subBg
                              : (isDark ? 'bg-slate-900/50 border-slate-800 opacity-70' : 'bg-slate-100/70 border-slate-200 opacity-75')
                          }`}
                        >
                          <div className="flex items-center gap-2 shrink-0">
                            <input
                              type="checkbox"
                              checked={Boolean(tp.include)}
                              disabled={isLockedDetail || txt.trim() === ''}
                              onChange={e => handleToggleAdminTpInclude(tp.komponen_id, e.target.checked)}
                              className="w-4 h-4 accent-[#0F3460] cursor-pointer disabled:opacity-40"
                              title={isLockedDetail ? 'Buka kunci terlebih dahulu untuk mengubah pilihan TP' : 'Centang agar TP ini masuk ke e-Rapor'}
                            />
                            <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] whitespace-nowrap ${
                              tpNumber
                                ? 'bg-[#0F3460] text-white'
                                : (isDark ? 'bg-slate-700 text-slate-300' : 'bg-slate-300 text-slate-700')
                            }`}>
                              {tpNumber ? `TP${tpNumber}` : 'Tidak Masuk'}
                            </span>
                            {(tp.bab || tp.nama) && (
                              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 max-w-[170px] truncate" title={`${tp.bab}${tp.nama ? ` • ${tp.nama}` : ''}`}>
                                {tp.bab}{tp.nama ? ` • ${tp.nama}` : ''}
                              </span>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            {isLockedDetail ? (
                              <div className="text-xs font-medium leading-relaxed">{txt || <span className="italic text-slate-400">Belum ada deskripsi</span>}</div>
                            ) : (
                              <input
                                type="text"
                                value={txt}
                                onChange={e => handleChangeAdminTpText(tp.komponen_id, e.target.value)}
                                onBlur={() => handleBlurAdminTpText(tp.komponen_id)}
                                placeholder="Ketik deskripsi TP (huruf awal kecil, maks. 100 karakter)..."
                                className={`w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none ${
                                  len > 100
                                    ? 'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200'
                                    : inputBg
                                }`}
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                            {isEdited && (
                              <span
                                className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-700"
                                title="Akan otomatis diperbarui juga ke data TP asli di Input Nilai Guru saat disimpan"
                              >
                                Sync Guru
                              </span>
                            )}
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${
                              len > 100
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                : len === 0
                                  ? 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                  : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            }`}>
                              {len}/100 kar
                            </span>
                          </div>
                        </div>
                      )
                    })
                  })()}
                </div>
              )}
            </div>

            {/* 2. Preview & Edit Ceklist T/R Siswa */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    2. Preview &amp; Edit Ceklist T/R Siswa
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {isLockedDetail
                      ? 'Status terkunci — klik "Buka Kunci (ke Draft)" di bawah jika Admin ingin mengedit ceklist T/R.'
                      : 'Klik badge TP (TP1..TPn) untuk mencentang/menghapus langsung. TP yang dipilih di satu sisi otomatis terkunci di sisi lain.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isLockedDetail && tps.length > 0 && (
                    <button
                      type="button"
                      onClick={handleRecalcAdminAdaptive}
                      className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-[11px] font-extrabold cursor-pointer transition-colors"
                      title="Terapkan aturan rentang nilai terbaru: 90–100 (2T/0R), 83–89 (2T/1R), 0–82 (1T/2R)"
                    >
                      ⚡ Hitung Ulang (90+ / 83–89 / 0–82)
                    </button>
                  )}
                  <input
                    type="text"
                    value={detailSearch}
                    onChange={e => setDetailSearch(e.target.value)}
                    placeholder="Cari nama siswa..."
                    className={`px-3 py-1.5 rounded-xl border text-xs w-44 focus:outline-none ${inputBg}`}
                  />
                  <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    <button
                      type="button"
                      onClick={() => setDetailKelasTab('ALL')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                        detailKelasTab === 'ALL'
                          ? 'bg-[#0F3460] text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                      }`}
                    >
                      Semua ({snap.length})
                    </button>
                    {kelasTabs.map(k => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setDetailKelasTab(k)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                          detailKelasTab === k
                            ? 'bg-[#0F3460] text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                        }`}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className={`overflow-x-auto rounded-xl border ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                <table className="w-full text-xs">
                  <thead className="bg-[#0F3460] text-white">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-bold uppercase text-[10px] tracking-wider">Kelas</th>
                      <th className="px-3 py-2.5 text-left font-bold uppercase text-[10px] tracking-wider">Nama Siswa</th>
                      <th className="px-3 py-2.5 text-center font-bold uppercase text-[10px] tracking-wider">Nilai</th>
                      <th className="px-3 py-2.5 text-left font-bold uppercase text-[10px] tracking-wider">Tercapai Optimal (T)</th>
                      <th className="px-3 py-2.5 text-left font-bold uppercase text-[10px] tracking-wider">Perlu Peningkatan (R)</th>
                      <th className="px-3 py-2.5 text-center font-bold uppercase text-[10px] tracking-wider">Validasi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {visibleSnap.map((s, i) => {
                      const trObj = s.tr || {}
                      const tpsIds = new Set(tps.map(t => String(t.komponen_id)))
                      const extraT = Object.entries(trObj).filter(([kid, v]) => v === 'T' && !tpsIds.has(String(kid))).map(([kid]) => ({ kid, ...getTpChip(kid) }))
                      const extraR = Object.entries(trObj).filter(([kid, v]) => v === 'R' && !tpsIds.has(String(kid))).map(([kid]) => ({ kid, ...getTpChip(kid) }))
                      return (
                        <tr key={`${s.kelas}_${s.nisn}_${i}`} className={isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-50'}>
                          <td className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-300 align-top">{s.kelas}</td>
                          <td className="px-3 py-2 font-medium align-top">{s.nama}</td>
                          <td className="px-3 py-2 text-center font-bold align-top">{s.nilai ?? '—'}</td>
                          <td className="px-3 py-2 align-top">
                            <div className="flex flex-wrap gap-1">
                              {tps.map((tp, tIdx) => {
                                const kid = String(tp.komponen_id)
                                const tpText = tp.deskripsi_erapor || tp.deskripsi || ''
                                const mark = trObj[kid] || ''
                                const isT = mark === 'T'
                                const isLockedByR = mark === 'R'
                                const sc = getStudentTpScore(kid, s.nisn)
                                const scoreStr = sc !== null ? ` (${sc})` : ''
                                return (
                                  <button
                                    key={kid}
                                    type="button"
                                    disabled={isLockedDetail || isLockedByR}
                                    onClick={() => handleToggleAdminCellTR(s, kid, 'T')}
                                    title={isLockedByR ? `TP${tIdx + 1} sudah dipilih di sisi R — hapus R dulu untuk memindahkan` : `TP${tIdx + 1}${scoreStr}: ${tpText}`}
                                    className={`px-2 py-0.5 rounded-md border text-[11px] font-bold transition-colors ${
                                      isT
                                        ? 'bg-emerald-600 border-emerald-600 text-white cursor-pointer'
                                        : isLockedByR
                                          ? 'bg-slate-100 border-slate-200 text-slate-400 line-through opacity-50 cursor-not-allowed dark:bg-slate-800 dark:border-slate-700 dark:text-slate-500'
                                          : isLockedDetail
                                            ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-default dark:bg-slate-800 dark:border-slate-700'
                                            : 'bg-white border-slate-200 text-slate-600 hover:border-emerald-500 cursor-pointer dark:bg-[#1E293B] dark:border-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {isT ? `✓ TP${tIdx + 1}${scoreStr}` : `TP${tIdx + 1}${scoreStr}`}
                                  </button>
                                )
                              })}
                              {extraT.map(ex => (
                                <button
                                  key={ex.kid}
                                  type="button"
                                  disabled={isLockedDetail}
                                  onClick={() => handleToggleAdminCellTR(s, ex.kid, 'T')}
                                  title={`${ex.text} (klik untuk hapus)`}
                                  className="px-2 py-0.5 rounded-md border text-[11px] font-semibold bg-slate-200 border-slate-300 text-slate-700 cursor-pointer"
                                >
                                  ✓ {ex.code}
                                </button>
                              ))}
                            </div>
                          </td>
                          <td className="px-3 py-2 align-top">
                            <div className="flex flex-wrap gap-1">
                              {tps.map((tp, tIdx) => {
                                const kid = String(tp.komponen_id)
                                const tpText = tp.deskripsi_erapor || tp.deskripsi || ''
                                const mark = trObj[kid] || ''
                                const isR = mark === 'R'
                                const isLockedByT = mark === 'T'
                                const sc = getStudentTpScore(kid, s.nisn)
                                const scoreStr = sc !== null ? ` (${sc})` : ''
                                return (
                                  <button
                                    key={kid}
                                    type="button"
                                    disabled={isLockedDetail || isLockedByT}
                                    onClick={() => handleToggleAdminCellTR(s, kid, 'R')}
                                    title={isLockedByT ? `TP${tIdx + 1} sudah dipilih di sisi T — hapus T dulu untuk memindahkan` : `TP${tIdx + 1}${scoreStr}: ${tpText}`}
                                    className={`px-2 py-0.5 rounded-md border text-[11px] font-bold transition-colors ${
                                      isR
                                        ? 'bg-rose-600 border-rose-600 text-white cursor-pointer'
                                        : isLockedByT
                                          ? 'bg-slate-100 border-slate-200 text-slate-400 line-through opacity-50 cursor-not-allowed dark:bg-slate-800 dark:border-slate-700 dark:text-slate-500'
                                          : isLockedDetail
                                            ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-default dark:bg-slate-800 dark:border-slate-700'
                                            : 'bg-white border-slate-200 text-slate-600 hover:border-rose-500 cursor-pointer dark:bg-[#1E293B] dark:border-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {isR ? `✓ TP${tIdx + 1}${scoreStr}` : `TP${tIdx + 1}${scoreStr}`}
                                  </button>
                                )
                              })}
                              {extraR.map(ex => (
                                <button
                                  key={ex.kid}
                                  type="button"
                                  disabled={isLockedDetail}
                                  onClick={() => handleToggleAdminCellTR(s, ex.kid, 'R')}
                                  title={`${ex.text} (klik untuk hapus)`}
                                  className="px-2 py-0.5 rounded-md border text-[11px] font-semibold bg-slate-200 border-slate-300 text-slate-700 cursor-pointer"
                                >
                                  ✓ {ex.code}
                                </button>
                              ))}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-center align-top">
                            {s.valid ? (
                              <span className="inline-flex px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200 text-[11px] font-bold">
                                Valid
                              </span>
                            ) : (
                              <span className="inline-flex px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950 dark:text-rose-200 text-[11px] font-bold">
                                {s.alasan || 'Invalid'}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5">
                Arahkan kursor ke badge TP (mis. TP1, TP2) untuk melihat deskripsi lengkap &amp; skor nilainya. Maks. 2 T dan 2 R; Nilai 100 wajib 0 R.
              </p>
            </div>

            {detailRow.sync_log && (
              <div className={`p-3.5 rounded-xl border text-xs ${subBg}`}>
                <div className="font-semibold mb-1 text-slate-600 dark:text-slate-300">Log Sinkron Bot Terakhir</div>
                <pre className="whitespace-pre-wrap text-[11px] font-mono text-slate-600 dark:text-slate-400">{detailRow.sync_log}</pre>
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className={`px-5 py-3.5 border-t flex flex-wrap items-center justify-end gap-2 shrink-0 ${subBg}`}>
            {detailHasEdits && !isLockedDetail && (
              <button
                type="button"
                disabled={savingDetailEdits}
                onClick={handleSaveDetailEdits}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-50 mr-auto"
              >
                {savingDetailEdits ? 'Menyimpan…' : '💾 Simpan Perubahan (TP & Ceklist)'}
              </button>
            )}
            {detailRow.status === 'dikonfirmasi_guru' && (
              <>
                <button
                  type="button"
                  disabled={busyId === detailRow.id}
                  onClick={() => { setRejectModalRow(detailRow); setRejectReason('') }}
                  className="px-4 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  Tolak &amp; Beri Catatan
                </button>
                <button
                  type="button"
                  disabled={busyId === detailRow.id}
                  onClick={() => handleApprove(detailRow)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                >
                  {detailHasEdits ? 'Simpan & Setujui untuk Sinkron Bot' : 'Setujui untuk Sinkron Bot'}
                </button>
              </>
            )}
            {(detailRow.status === 'disetujui_admin' || detailRow.status === 'tersinkron') && (
              <button
                type="button"
                disabled={busyId === detailRow.id}
                onClick={() => handleUnlockToDraft(detailRow)}
                className="px-4 py-2 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                Buka Kunci (ke Draft)
              </button>
            )}
            <button
              type="button"
              onClick={closeDetailModal}
              className={`px-4 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}
            >
              Tutup
            </button>
          </div>
        </div>
      </div>,
      document.body
    )
  }

  // Render Reject Modal via Portal
  const renderRejectModal = () => {
    if (!rejectModalRow) return null
    return createPortal(
      <div
        className="fixed inset-0 z-[10000] bg-slate-950/75 flex items-center justify-center p-4"
        onClick={() => setRejectModalRow(null)}
      >
        <div
          className={`w-full max-w-md rounded-2xl border shadow-xl overflow-hidden ${cardBg}`}
          onClick={e => e.stopPropagation()}
        >
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <div>
              <h4 className="text-sm font-bold">Tolak Konfirmasi e-Rapor</h4>
              <p className="text-xs text-slate-500 mt-0.5">
                {rejectModalRow.guru_nama} • {rejectModalRow.mapel_nama} (Kelas {rejectModalRow.tingkat})
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRejectModalRow(null)}
              className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div className="p-5 space-y-2">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Catatan Perbaikan untuk Guru
            </label>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
              placeholder="Contoh: TP nomor 3 terlalu panjang atau nilai kelas 8B masih ada yang kosong."
              className={`w-full p-3 rounded-xl border text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/20 ${inputBg}`}
              autoFocus
            />
          </div>
          <div className={`px-5 py-3.5 border-t flex justify-end gap-2 ${subBg}`}>
            <button
              type="button"
              onClick={() => setRejectModalRow(null)}
              className={`px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}
            >
              Batal
            </button>
            <button
              type="button"
              disabled={busyId === rejectModalRow.id}
              onClick={handleConfirmReject}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
            >
              Kirim Penolakan
            </button>
          </div>
        </div>
      </div>,
      document.body
    )
  }

    return (
    <div className="space-y-4">
      {liveToast && (
        <div className="fixed bottom-5 right-5 z-[9995] px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold shadow-lg flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
          <span>{liveToast}</span>
        </div>
      )}

      {/* Header Card — Solid Navy eBudiMulia */}
      <div className="p-5 rounded-2xl bg-[#0F3460] text-white border border-[#0F3460] flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2 py-0.5 rounded-md bg-emerald-400 text-slate-950 text-[10px] font-black uppercase tracking-wider">
              e-Rapor SMP 2025.2
            </span>
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider flex items-center gap-1 ${realtimeConnected ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40' : 'bg-white/10 text-slate-300'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${realtimeConnected ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'}`} />
              Live
            </span>
            <h2 className="text-lg font-extrabold tracking-tight text-white">Review &amp; Persetujuan Konfirmasi e-Rapor</h2>
          </div>
          <p className="text-xs text-slate-200 mt-1">
            Verifikasi daftar TP, kelengkapan nilai, dan ceklist T/R guru sebelum disinkronkan oleh Bot Admin Portal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSemesterId}
            onChange={e => setSelectedSemesterId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-xs font-bold focus:outline-none"
          >
            {semesters.map(s => (
              <option key={s.id} value={s.id}>
                {s.nomor === 1 ? 'Semester 1 (Ganjil)' : s.nomor === 2 ? 'Semester 2 (Genap)' : `Semester ${s.nomor}`}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => loadRows({ silent: false, syncLive: true })}
            disabled={loading || syncingLive}
            className="px-3.5 py-2 rounded-xl border border-slate-600 bg-[#16213E] hover:bg-[#1E293B] text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
          >
            {loading ? 'Memuat…' : syncingLive ? 'Menyinkronkan…' : 'Refresh'}
          </button>
          <button
            type="button"
            onClick={handleBatchApproveValid}
            disabled={busyId === '__batch__' || stats.dikonfirmasi_guru === 0}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-40"
          >
            Setujui Semua yang Valid
          </button>
        </div>
      </div>

      {lockedSyncNotice && (
        <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-700 flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div>
            <span className="font-extrabold">Pembaruan nilai guru ditampilkan secara live:</span>{' '}
            untuk menyimpan otomatis perubahan nilai pada status <strong>Disetujui Admin</strong> ke database, jalankan SQL{' '}
            <code className="px-1.5 py-0.5 rounded bg-amber-200/70 dark:bg-amber-900 font-mono">supabase/sync_live_nilai_erapor_dan_leger.sql</code> di Supabase SQL Editor.
          </div>
          <button
            type="button"
            onClick={() => setLockedSyncNotice(false)}
            className="px-2.5 py-1 rounded-lg bg-amber-200/80 hover:bg-amber-300/80 dark:bg-amber-800 text-[11px] font-bold shrink-0 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* KPI Filter Cards — Solid Pekat */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { key: 'all', label: 'Semua', count: stats.all, dot: 'bg-slate-400' },
          { key: 'dikonfirmasi_guru', label: 'Menunggu Review', count: stats.dikonfirmasi_guru, dot: 'bg-amber-500' },
          { key: 'disetujui_admin', label: 'Siap Sinkron Bot', count: stats.disetujui_admin, dot: 'bg-emerald-500' },
          { key: 'tersinkron', label: 'Tersinkron', count: stats.tersinkron, dot: 'bg-sky-500' },
          { key: 'ditolak', label: 'Ditolak', count: stats.ditolak, dot: 'bg-rose-500' },
          { key: 'draft', label: 'Draft', count: stats.draft, dot: 'bg-slate-400' }
        ].map(tab => {
          const active = statusFilter === tab.key
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                active
                  ? 'bg-[#0F3460] border-[#0F3460] text-white'
                  : (isDark ? 'bg-[#0F172A] border-slate-700 text-slate-100 hover:bg-[#1E293B]' : 'bg-white border-slate-200 text-slate-900 hover:bg-slate-50')
              }`}
            >
              <div className={`flex items-center gap-1.5 text-[11px] font-bold ${active ? 'text-slate-200' : 'text-slate-500 dark:text-slate-400'}`}>
                <span className={`w-2 h-2 rounded-full ${tab.dot}`} />
                <span className="truncate">{tab.label}</span>
              </div>
              <div className="text-2xl font-black mt-1 tracking-tight">{tab.count}</div>
            </button>
          )
        })}
      </div>

      {/* Bar Kelengkapan per Mata Pelajaran — Solid Pekat */}
      {mapelProgress.items.length > 0 && (
        <div className={`rounded-xl border overflow-hidden ${cardBg}`}>
          <div className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${showMapelProgress ? (isDark ? 'border-b border-slate-700 bg-[#1E293B]' : 'border-b border-slate-200 bg-slate-50') : ''}`}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs sm:text-sm font-extrabold tracking-tight">
                  Kelengkapan Konfirmasi per Mata Pelajaran
                  {tingkatFilter !== 'all' ? ` (Kelas ${tingkatFilter})` : ''}
                </h3>
                <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                  mapelProgress.overallPct === 100
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-700'
                    : 'bg-white text-slate-800 border-slate-300 dark:bg-[#0F172A] dark:text-slate-200 dark:border-slate-600'
                }`}>
                  {mapelProgress.overallDone}/{mapelProgress.overallTotal} kelas ({mapelProgress.overallPct}%) • {mapelProgress.completedMapels}/{mapelProgress.items.length} mapel lengkap
                </span>
              </div>
              <div className="mt-2 h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden flex">
                {mapelProgress.overallSynced > 0 && (
                  <div
                    className="h-full bg-sky-600 transition-all duration-300"
                    style={{ width: `${(mapelProgress.overallSynced / mapelProgress.overallTotal) * 100}%` }}
                    title={`Tersinkron e-Rapor: ${mapelProgress.overallSynced} kelas`}
                  />
                )}
                {mapelProgress.overallApproved > 0 && (
                  <div
                    className="h-full bg-emerald-600 transition-all duration-300"
                    style={{ width: `${(mapelProgress.overallApproved / mapelProgress.overallTotal) * 100}%` }}
                    title={`Disetujui Admin: ${mapelProgress.overallApproved} kelas`}
                  />
                )}
                {mapelProgress.overallPending > 0 && (
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${(mapelProgress.overallPending / mapelProgress.overallTotal) * 100}%` }}
                    title={`Menunggu Review: ${mapelProgress.overallPending} kelas`}
                  />
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-600" />Tersinkron ({mapelProgress.overallSynced})</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-600" />Disetujui ({mapelProgress.overallApproved})</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" />Menunggu Review ({mapelProgress.overallPending})</span>
                <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-500" />Belum ({Math.max(0, mapelProgress.overallTotal - mapelProgress.overallDone)})</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleQuickCopyWa}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer transition-colors"
                title="Langsung salin teks progres untuk ditempel ke Grup WhatsApp Guru"
              >
                {waQuickCopied ? '✓ Tersalin ke Clipboard!' : '📋 Copy Progres WA'}
              </button>
              <button
                type="button"
                onClick={handleOpenWaModal}
                className="px-3 py-1.5 rounded-lg bg-[#0F3460] hover:bg-[#164278] text-white text-[11px] font-extrabold cursor-pointer transition-colors"
                title="Lihat, edit teks, lalu salin atau kirim langsung ke WhatsApp"
              >
                💬 Preview &amp; Kirim WA
              </button>
              <button
                type="button"
                onClick={() => setShowMapelProgress(prev => !prev)}
                className={`px-3 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                  isDark ? 'bg-[#0F172A] border-slate-600 text-slate-200 hover:bg-slate-800' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {showMapelProgress ? '▲ Sembunyikan' : '▼ Lihat per Mapel'}
              </button>
            </div>
          </div>

          {showMapelProgress && (
            <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {mapelProgress.items.map(mp => {
                const isSelectedMapel = searchQuery.trim().toLowerCase() === mp.nama.toLowerCase()
                return (
                  <div
                    key={mp.mapelId}
                    onClick={() => setSearchQuery(isSelectedMapel ? '' : mp.nama)}
                    title="Klik untuk memfilter tabel ke mata pelajaran ini"
                    className={`p-3 rounded-xl border cursor-pointer transition-colors ${
                      isSelectedMapel
                        ? (isDark ? 'bg-[#1E293B] border-amber-400 ring-1 ring-amber-400' : 'bg-amber-50 border-[#0F3460] ring-1 ring-[#0F3460]')
                        : (isDark ? 'bg-[#1E293B] border-slate-700 hover:border-slate-500' : 'bg-white border-slate-200 hover:border-slate-400')
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold truncate text-slate-900 dark:text-white">
                        {mp.nama}
                      </span>
                      <span className={`shrink-0 text-[11px] font-black ${
                        mp.pct === 100
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : mp.done > 0
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}>
                        {mp.done}/{mp.total} ({mp.pct}%)
                      </span>
                    </div>

                    <div className="mt-1.5 h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden flex">
                      {mp.synced > 0 && (
                        <div className="h-full bg-sky-600" style={{ width: `${(mp.synced / mp.total) * 100}%` }} />
                      )}
                      {mp.approved > 0 && (
                        <div className="h-full bg-emerald-600" style={{ width: `${(mp.approved / mp.total) * 100}%` }} />
                      )}
                      {mp.pending > 0 && (
                        <div className="h-full bg-amber-500" style={{ width: `${(mp.pending / mp.total) * 100}%` }} />
                      )}
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1">
                      {mp.kelasDetails.map(kd => {
                        const chipCls = kd.status === 'tersinkron'
                          ? 'bg-sky-100 text-sky-900 border-sky-300 dark:bg-sky-950 dark:text-sky-200 dark:border-sky-700'
                          : kd.status === 'disetujui_admin'
                            ? 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-700'
                            : kd.status === 'dikonfirmasi_guru'
                              ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950 dark:text-amber-200 dark:border-amber-700'
                              : kd.status === 'ditolak'
                                ? 'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950 dark:text-rose-200 dark:border-rose-700'
                                : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-[#0F172A] dark:text-slate-400 dark:border-slate-700'
                        const icon = kd.status === 'tersinkron' || kd.status === 'disetujui_admin'
                          ? '✓'
                          : kd.status === 'dikonfirmasi_guru'
                            ? '⏳'
                            : kd.status === 'ditolak'
                              ? '✕'
                              : '○'
                        const statusText = kd.status === 'tersinkron'
                          ? 'Tersinkron e-Rapor'
                          : kd.status === 'disetujui_admin'
                            ? 'Disetujui Admin'
                            : kd.status === 'dikonfirmasi_guru'
                              ? 'Menunggu Review'
                              : kd.status === 'ditolak'
                                ? 'Ditolak'
                                : 'Belum dikonfirmasi'
                        return (
                          <span
                            key={kd.kelas}
                            title={`${mp.nama} — Kelas ${kd.kelas} (${kd.guruLabel}): ${statusText}`}
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none ${chipCls}`}
                          >
                            <span>{icon}</span>
                            <span>{kd.kelas}</span>
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Search & Tingkat Filter Bar */}
      <div className={`p-3 rounded-xl border flex flex-wrap items-center gap-2.5 ${cardBg}`}>
        <input
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="Cari nama guru atau mata pelajaran..."
          className={`flex-1 min-w-[200px] px-3.5 py-2 rounded-lg border text-xs focus:outline-none ${inputBg}`}
        />
        <div className={`inline-flex items-center p-0.5 rounded-lg border ${isDark ? 'bg-[#1E293B] border-slate-700' : 'bg-slate-100 border-slate-200'}`}>
          {['all', '7', '8', '9'].map(t => (
            <button
              key={t}
              type="button"
              onClick={() => setTingkatFilter(t)}
              className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                tingkatFilter === t
                  ? 'bg-[#0F3460] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t === 'all' ? 'Semua Tingkat' : `Kls ${t}`}
            </button>
          ))}
        </div>
      </div>

      {/* Table Card */}
      <div className={`rounded-xl border overflow-hidden ${cardBg}`}>
        {filteredRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400">
            {loading ? 'Memuat daftar konfirmasi…' : 'Belum ada data konfirmasi e-Rapor pada filter ini.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#0F3460] text-white">
                <tr>
                  <th className="px-4 py-3 text-left font-semibold uppercase text-[10px] tracking-wider">Guru &amp; Mapel</th>
                  <th className="px-3 py-3 text-center font-semibold uppercase text-[10px] tracking-wider">Tingkat</th>
                  <th className="px-3 py-3 text-left font-semibold uppercase text-[10px] tracking-wider">TP Dipilih</th>
                  <th className="px-3 py-3 text-left font-semibold uppercase text-[10px] tracking-wider">Ringkasan Nilai &amp; Ceklist</th>
                  <th className="px-3 py-3 text-center font-semibold uppercase text-[10px] tracking-wider">Status</th>
                  <th className="px-4 py-3 text-right font-semibold uppercase text-[10px] tracking-wider">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRows.map(row => {
                  const t = getRowSummaryTotals(row)
                  const meta = STATUS_META[row.status] || STATUS_META.draft
                  const isBusy = busyId === row.id
                  return (
                    <tr key={row.id} className={isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50/70'}>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900 dark:text-white">{row.guru_nama || row.guru_id}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{row.mapel_nama || row.mapel_id}</div>
                        {row.catatan_guru && (
                          <div className="text-[11px] text-indigo-600 dark:text-indigo-400 mt-1">Catatan guru: {row.catatan_guru}</div>
                        )}
                        {row.catatan_admin && (
                          <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">Catatan admin: {row.catatan_admin}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-[11px]">
                          Kls {row.tingkat}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold">{t.tpCount} TP</div>
                        {t.overLimit > 0 && (
                          <span className="inline-block mt-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                            {t.overLimit} TP &gt; 100 kar
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {(() => {
                          const expected = expectedClassesByRowKey[`${row.guru_id}_${row.mapel_id}_${row.tingkat}`] || []
                          const missingClasses = expected.filter(k => !t.kelasList.includes(k))
                          return t.kelasList.length === 0 && missingClasses.length === 0 ? (
                            <span className="text-slate-400">Belum ada kelas</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {t.kelasList.map(k => {
                                const ks = t.kelasMap[k]
                                const ok = ks.kosong === 0 && ks.invalid === 0 && ks.siswa > 0
                                return (
                                  <span
                                    key={k}
                                    className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                                      ok
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                        : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                                    }`}
                                  >
                                    {k}: {ks.terisi}/{ks.siswa} nilai • {ks.valid}/{ks.siswa} valid
                                  </span>
                                )
                              })}
                              {missingClasses.map(mk => (
                                <span
                                  key={`miss-${mk}`}
                                  className="px-2 py-0.5 rounded-md border text-[10px] font-semibold bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700"
                                  title={`Kelas ${mk} diampu guru ini tetapi belum dikirim konfirmasinya`}
                                >
                                  ○ {mk}: Belum dikirim
                                </span>
                              ))}
                            </div>
                          )
                        })()}
                        <div className="text-[10px] text-slate-400 mt-1">
                          Konfirmasi: {fmtDate(row.confirmed_at)}
                          {row.synced_at ? ` • Sinkron: ${fmtDate(row.synced_at)}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span className={`inline-block px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${meta.cls}`}>
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => { setDetailRow(row); setDetailKelasTab('ALL'); setDetailSearch('') }}
                            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'}`}
                          >
                            Detail
                          </button>
                          {row.status === 'dikonfirmasi_guru' && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleApprove(row)}
                                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                              >
                                Setujui
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => { setRejectModalRow(row); setRejectReason('') }}
                                className="px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                              >
                                Tolak
                              </button>
                            </>
                          )}
                          {(row.status === 'disetujui_admin' || row.status === 'tersinkron') && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleUnlockToDraft(row)}
                              className="px-3 py-1.5 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                            >
                              Buka Kunci
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {renderDetailModal()}
      {renderRejectModal()}
      {renderWaModal()}
    </div>
  )
}
