import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { fetchHiddenKelasSet, isHiddenKelas } from '../utils/kelasHelper'
import { useConfirm } from '../utils/useConfirm'
import { sendFCMPushNotification } from '../utils/fcmSender'

// Helper paginasi penuh untuk mengambil seluruh baris pengajuan (> 1000 baris)
const fetchAllRows = async (queryBuilder, pageSize = 1000) => {
  let allRows = []
  let from = 0
  while (true) {
    const to = from + pageSize - 1
    const { data, error } = await queryBuilder(from, to)
    if (error) throw error
    if (!data || data.length === 0) break
    allRows = allRows.concat(data)
    if (data.length < pageSize) break
    from += pageSize
  }
  return allRows
}

export default function AdminPengajuanPoinSection({ session, activeTa, readOnly = false }) {
  const [activeTab, setActiveTab] = useState('pengajuan') // 'pengajuan' | 'ban'
  const [pengajuanList, setPengajuanList] = useState([])
  const [loading, setLoading] = useState(true)
  const [filterStatus, setFilterStatus] = useState('all') // Default: 'all' (Semua Status)
  const [filterKelas, setFilterKelas] = useState('all')
  const [filterKategori, setFilterKategori] = useState('all')
  const [allKelas, setAllKelas] = useState([])
  const [search, setSearch] = useState('')
  const [allPengajuan, setAllPengajuan] = useState([])

  // Settings
  const [spamThreshold, setSpamThreshold] = useState(3)
  const [spamBanDays, setSpamBanDays] = useState(30)
  const [savingSettings, setSavingSettings] = useState(false)

  // Ban management
  const [banList, setBanList] = useState([])
  const [banLoading, setBanLoading] = useState(false)

  // Modal state
  const [reviewModal, setReviewModal] = useState(null) // { pengajuan, mode: 'setujui'|'revisi'|'tolak'|'spam' }
  const [catatanReviewer, setCatatanReviewer] = useState('')
  const [reviewerAttachmentFile, setReviewerAttachmentFile] = useState(null)
  const [reviewSaving, setReviewSaving] = useState(false)
  const [expandedId, setExpandedId] = useState(null)
  const [previewModal, setPreviewModal] = useState(null) // { url, type, name }

  // Selection / Bulk approval state
  const [selectedIds, setSelectedIds] = useState([])
  const [bulkProcessing, setBulkProcessing] = useState(false)
  const [cleaningLegacyAuto, setCleaningLegacyAuto] = useState(false)

  // Katalog Poin Positif (untuk fitur Ubah Katalog langsung oleh Admin saat review)
  const [positiveCatalogList, setPositiveCatalogList] = useState([])
  const [catalogEditTargetId, setCatalogEditTargetId] = useState(null)
  const [catalogSearch, setCatalogSearch] = useState('')
  const [catalogUpdating, setCatalogUpdating] = useState(false)

  // View Mode ('daftar' | 'per_murid') & Pop-up Modal Per Murid
  const [viewMode, setViewMode] = useState('daftar')
  const [studentModalNisn, setStudentModalNisn] = useState(null)
  const [studentModalOrder, setStudentModalOrder] = useState([]) // Urutan antrean murid tetap saat pop-up dibuka agar tidak loncat balik ke murid yang di-skip
  const [studentModalFilter, setStudentModalFilter] = useState('all') // 'all' | 'pending' | 'disetujui'
  const [studentModalSelectedIds, setStudentModalSelectedIds] = useState([])
  const [studentModalDetailItem, setStudentModalDetailItem] = useState(null)
  const [studentModalProcessing, setStudentModalProcessing] = useState(false)
  const [studentModalPointSummary, setStudentModalPointSummary] = useState(null) // { totalPoin, poinDefault, loading }
  const [studentModalBatchCatatan, setStudentModalBatchCatatan] = useState('')
  const [detailCatatan, setDetailCatatan] = useState('')
  const [detailEvidenceList, setDetailEvidenceList] = useState([])
  const [detailEvidenceIdx, setDetailEvidenceIdx] = useState(0)
  const [detailEvidenceLoading, setDetailEvidenceLoading] = useState(false)

  // Mode Review Kilat (Quick Review Queue)
  const [quickReviewOpen, setQuickReviewOpen] = useState(false)
  const [quickReviewIndex, setQuickReviewIndex] = useState(0)
  const [quickSelectedOverride, setQuickSelectedOverride] = useState(null)
  const [quickCatatan, setQuickCatatan] = useState('')
  const [quickSaving, setQuickSaving] = useState(false)
  const [quickEvidenceList, setQuickEvidenceList] = useState([])
  const [quickEvidenceIdx, setQuickEvidenceIdx] = useState(0)
  const [quickEvidenceLoading, setQuickEvidenceLoading] = useState(false)

  const { requestConfirm, ConfirmModalComponent } = useConfirm()

  const reviewerName = session?.nama_guru || session?.email || 'Admin'

  const allKategori = [...new Set(allPengajuan.map(p => p.kategori).filter(Boolean))].sort()

  const isAutoDisciplineSubmission = useCallback((p) => {
    const kode = String(p?.kode_katalog || '').toUpperCase().trim()
    if (kode === 'POS-PKET-1' || kode === 'POS-PKET-2' || kode === 'POS-PKET-6' || kode === 'SP-1') return true
    const jenis = String(p?.jenis || '').toLowerCase()
    return (
      jenis.includes('tidak pernah terlambat dalam 1 bulan') ||
      jenis.includes('kehadiran sempurna') ||
      jenis.includes('menolong warga sekolah')
    )
  }, [])

  const legacyAutoDisciplinePending = useMemo(() => {
    return allPengajuan.filter(p => (p.status === 'pending' || p.status === 'revisi') && isAutoDisciplineSubmission(p))
  }, [allPengajuan, isAutoDisciplineSubmission])

  const handleCleanupLegacyAutoDiscipline = async () => {
    if (cleaningLegacyAuto || legacyAutoDisciplinePending.length === 0) return
    const ids = legacyAutoDisciplinePending.map(p => p.id)
    const countBulan = legacyAutoDisciplinePending.filter(p => String(p.kode_katalog || '').toUpperCase() === 'POS-PKET-1' || String(p.jenis || '').toLowerCase().includes('1 bulan')).length
    const countSem = legacyAutoDisciplinePending.filter(p => String(p.kode_katalog || '').toUpperCase() === 'POS-PKET-2' || String(p.jenis || '').toLowerCase().includes('kehadiran sempurna')).length
    const countMenolong = ids.length - countBulan - countSem
    const parts = [
      countBulan > 0 ? `${countBulan} bulanan POS-PKET-1` : null,
      countSem > 0 ? `${countSem} semester POS-PKET-2` : null,
      countMenolong > 0 ? `${countMenolong} menolong warga sekolah POS-PKET-6` : null
    ].filter(Boolean).join(', ')
    const confirmed = await requestConfirm({
      title: `Hapus ${ids.length} Pengajuan Tertunda?`,
      message: `Hapus permanen ${ids.length} sisa pengajuan mandiri (${parts}) yang masih berstatus Menunggu/Revisi? Katalog tersebut kini sudah dinonaktifkan dari pengajuan mandiri siswa.`,
      confirmLabel: `Ya, Hapus (${ids.length})`,
      confirmColor: 'red',
      icon: 'danger'
    })
    if (!confirmed) return

    setCleaningLegacyAuto(true)
    try {
      const chunkSize = 100
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize)
        const { error } = await supabase.from('pengajuan_poin_positif').delete().in('id', chunk)
        if (error) throw error
      }
      setStudentModalSelectedIds(prev => prev.filter(id => !ids.includes(id)))
      if (studentModalDetailItem && ids.includes(studentModalDetailItem.id)) {
        setStudentModalDetailItem(null)
      }
      await fetchPengajuan()
    } catch (err) {
      console.error('Gagal menghapus sisa pengajuan POS-PKET:', err)
      alert('Gagal menghapus sisa pengajuan: ' + (err?.message || err))
    } finally {
      setCleaningLegacyAuto(false)
    }
  }

  const filteredPositiveCatalogs = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase()
    if (!q) return positiveCatalogList
    return positiveCatalogList.filter(c =>
      String(c.jenis || '').toLowerCase().includes(q) ||
      String(c.kategori || '').toLowerCase().includes(q) ||
      String(c.kode || '').toLowerCase().includes(q)
    )
  }, [positiveCatalogList, catalogSearch])

  const handleChangeSubmissionCatalog = async (item, newCatalog) => {
    if (readOnly || !item || !newCatalog || catalogUpdating || item.status === 'disetujui') return
    setCatalogUpdating(true)
    try {
      const updateFields = {
        catalog_id: newCatalog.id,
        kode_katalog: newCatalog.kode || null,
        kategori: newCatalog.kategori || 'Umum',
        jenis: newCatalog.jenis,
        poin_diajukan: Number(newCatalog.poin) || 0,
        updated_at: new Date().toISOString()
      }
      const { error } = await supabase
        .from('pengajuan_poin_positif')
        .update(updateFields)
        .eq('id', item.id)

      if (error) throw error

      const updatedItem = { ...item, ...updateFields }
      setAllPengajuan(prev => prev.map(p => (p.id === item.id ? { ...p, ...updateFields } : p)))
      if (studentModalDetailItem?.id === item.id) {
        setStudentModalDetailItem(updatedItem)
      }
      if (quickSelectedOverride?.id === item.id) {
        setQuickSelectedOverride(updatedItem)
      }
      setCatalogEditTargetId(null)
      setCatalogSearch('')
    } catch (err) {
      console.error('Gagal mengubah katalog pengajuan:', err)
      alert('Gagal mengubah katalog pengajuan: ' + (err?.message || err))
    } finally {
      setCatalogUpdating(false)
    }
  }

  // Key unik per (Murid + Katalog Poin) untuk deteksi pengajuan berulang
  const getCatalogKey = useCallback((p) => {
    const nisnKey = String(p?.nisn || '').trim()
    const catKey = p?.catalog_id || p?.kode_katalog || String(p?.jenis || '').trim().toLowerCase()
    return `${nisnKey}::${catKey}`
  }, [])

  // Peta seluruh pengajuan per (Murid + Katalog) lintas semua status (termasuk yg sudah disetujui/ditolak)
  const studentCatalogMap = useMemo(() => {
    const map = {}
    allPengajuan.forEach(p => {
      const key = getCatalogKey(p)
      if (!map[key]) map[key] = []
      map[key].push(p)
    })
    return map
  }, [allPengajuan, getCatalogKey])

  // Peta seluruh riwayat pengajuan per Murid (lintas semua status)
  const studentAllHistoryMap = useMemo(() => {
    const map = {}
    allPengajuan.forEach(p => {
      const key = String(p.nisn || '').trim()
      if (!map[key]) map[key] = []
      map[key].push(p)
    })
    return map
  }, [allPengajuan])

  // Pengelompokan Per Murid berdasarkan filter aktif (diurutkan dari pending terbanyak)
  const studentGroups = useMemo(() => {
    const groupMap = new Map()
    pengajuanList.forEach(p => {
      const nisnKey = String(p.nisn || '').trim()
      if (!groupMap.has(nisnKey)) {
        const allHist = studentAllHistoryMap[nisnKey] || []
        const repeatItems = allHist.filter(item => (studentCatalogMap[getCatalogKey(item)]?.length || 0) > 1)
        groupMap.set(nisnKey, {
          nisn: nisnKey,
          nama_siswa: p.nama_siswa,
          kelas: p.kelas,
          filteredItems: [],
          allHistory: allHist,
          pendingCount: allHist.filter(i => i.status === 'pending').length,
          approvedCount: allHist.filter(i => i.status === 'disetujui').length,
          rejectedCount: allHist.filter(i => i.status === 'ditolak').length,
          hasRepeatCatalog: repeatItems.length > 0,
          repeatCount: repeatItems.length
        })
      }
      groupMap.get(nisnKey).filteredItems.push(p)
    })
    return Array.from(groupMap.values()).sort((a, b) => {
      if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount
      if (b.filteredItems.length !== a.filteredItems.length) return b.filteredItems.length - a.filteredItems.length
      return String(a.nama_siswa || '').localeCompare(String(b.nama_siswa || ''))
    })
  }, [pengajuanList, studentAllHistoryMap, studentCatalogMap, getCatalogKey])

  // Antrean Review Kilat (khusus status pending yang sesuai filter kategori/kelas/pencarian aktif)
  const quickPendingQueue = useMemo(() => {
    return allPengajuan.filter(p => {
      if (p.status !== 'pending') return false
      if (filterKategori !== 'all' && p.kategori !== filterKategori) return false
      return true
    })
  }, [allPengajuan, filterKategori])

  const activeQuickItem = quickReviewOpen
    ? (quickSelectedOverride
        ? (allPengajuan.find(p => p.id === quickSelectedOverride.id) || quickSelectedOverride)
        : (quickPendingQueue[Math.min(quickReviewIndex, Math.max(0, quickPendingQueue.length - 1))] || null))
    : null

  // Auto-load signed URL bukti saat item Review Kilat berganti
  useEffect(() => {
    if (!quickReviewOpen || !activeQuickItem) {
      setQuickEvidenceList([])
      setQuickEvidenceIdx(0)
      return
    }
    let cancelled = false
    setQuickCatatan('')
    setQuickEvidenceIdx(0)
    const files = activeQuickItem.bukti_files || []
    if (files.length === 0) {
      setQuickEvidenceList([])
      setQuickEvidenceLoading(false)
      return
    }
    setQuickEvidenceLoading(true)
    ;(async () => {
      const resolved = await Promise.all(
        files.map(async (bf, idx) => {
          if (bf.type === 'link') {
            return { url: bf.url, type: 'link', name: bf.name || `Tautan ${idx + 1}` }
          }
          try {
            const { data } = await supabase.storage.from('bukti-pengajuan').createSignedUrl(bf.path, 300)
            return { url: data?.signedUrl || '', type: bf.type || 'application/octet-stream', name: bf.name || `Bukti ${idx + 1}` }
          } catch {
            return { url: '', type: bf.type || 'application/octet-stream', name: bf.name || `Bukti ${idx + 1}` }
          }
        })
      )
      if (!cancelled) {
        setQuickEvidenceList(resolved)
        setQuickEvidenceLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [quickReviewOpen, activeQuickItem?.id])

  // Auto-load signed URL bukti saat membuka Detail Pengajuan di dalam Pop-up Per Murid
  useEffect(() => {
    if (!studentModalDetailItem) {
      setDetailEvidenceList([])
      setDetailEvidenceIdx(0)
      setDetailCatatan('')
      return
    }
    let cancelled = false
    setDetailCatatan(studentModalDetailItem.catatan_reviewer || '')
    setDetailEvidenceIdx(0)
    const files = studentModalDetailItem.bukti_files || []
    if (files.length === 0) {
      setDetailEvidenceList([])
      setDetailEvidenceLoading(false)
      return
    }
    setDetailEvidenceLoading(true)
    ;(async () => {
      const resolved = await Promise.all(
        files.map(async (bf, idx) => {
          if (bf.type === 'link') {
            return { url: bf.url, type: 'link', name: bf.name || `Tautan ${idx + 1}` }
          }
          try {
            const { data } = await supabase.storage.from('bukti-pengajuan').createSignedUrl(bf.path, 300)
            return { url: data?.signedUrl || '', type: bf.type || 'application/octet-stream', name: bf.name || `Bukti ${idx + 1}` }
          } catch {
            return { url: '', type: bf.type || 'application/octet-stream', name: bf.name || `Bukti ${idx + 1}` }
          }
        })
      )
      if (!cancelled) {
        setDetailEvidenceList(resolved)
        setDetailEvidenceLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [studentModalDetailItem?.id])

  useEffect(() => {
    setCatalogEditTargetId(null)
    setCatalogSearch('')
  }, [studentModalDetailItem?.id, activeQuickItem?.id, studentModalNisn])

  useEffect(() => {
    fetchSettings()
    fetchKelas()
    fetchPositiveCatalog()
  }, [])

  useEffect(() => {
    if (activeTa?.id) fetchPengajuan()
  }, [activeTa, filterKelas, search])

  useEffect(() => {
    setSelectedIds([])
    if (allPengajuan.length > 0) {
      let filtered = allPengajuan
      if (filterStatus !== 'all') {
        filtered = filtered.filter(p => p.status === filterStatus)
      }
      if (filterKategori !== 'all') {
        filtered = filtered.filter(p => p.kategori === filterKategori)
      }
      setPengajuanList(filtered)
    } else {
      setPengajuanList([])
    }
  }, [filterStatus, filterKategori, allPengajuan])

  useEffect(() => {
    if (activeTab === 'ban') fetchBanList()
  }, [activeTab])

  const fetchSettings = async () => {
    const { data } = await supabase.from('pengaturan_sekolah').select('setting_key, setting_value')
      .in('setting_key', ['spam_threshold_pengajuan_poin', 'spam_ban_days_pengajuan_poin'])
    ;(data || []).forEach(d => {
      if (d.setting_key === 'spam_threshold_pengajuan_poin') setSpamThreshold(parseInt(d.setting_value) || 3)
      if (d.setting_key === 'spam_ban_days_pengajuan_poin') setSpamBanDays(parseInt(d.setting_value) || 30)
    })
  }

  const fetchKelas = async () => {
    const [{ data }, hiddenSet] = await Promise.all([
      supabase.from('siswa_lengkap').select('kelas').eq('is_aktif', true),
      fetchHiddenKelasSet(supabase, activeTa?.id)
    ])
    const unique = [...new Set((data || []).map(d => d.kelas).filter(k => k && !isHiddenKelas(k, hiddenSet)))].sort()
    setAllKelas(unique)
  }

  const fetchPositiveCatalog = async () => {
    const { data } = await supabase
      .from('point_catalog')
      .select('id, kode, kategori, sub_kategori, jenis, poin')
      .gt('poin', 0)
      .order('kategori')
      .order('kode')
    setPositiveCatalogList(data || [])
  }

  const fetchPengajuan = async () => {
    if (!activeTa?.id) return
    setLoading(true)
    try {
      const data = await fetchAllRows((from, to) => {
        let query = supabase.from('pengajuan_poin_positif').select('*')
          .eq('tahun_ajaran_id', activeTa.id)
          .order('created_at', { ascending: false })

        if (filterKelas !== 'all') query = query.eq('kelas', filterKelas)
        if (search.trim()) query = query.or(`nama_siswa.ilike.%${search}%,nisn.ilike.%${search}%`)
        return query.range(from, to)
      })

      const list = data || []
      setAllPengajuan(list)
      if (filterStatus === 'all') {
        setPengajuanList(list)
      } else {
        setPengajuanList(list.filter(p => p.status === filterStatus))
      }
    } catch (err) {
      console.error('Gagal mengambil pengajuan poin:', err)
    } finally {
      setLoading(false)
    }
  }

  const fetchBanList = async () => {
    setBanLoading(true)
    const { data } = await supabase.from('pengajuan_poin_ban').select('*').order('created_at', { ascending: false })
    setBanList(data || [])
    setBanLoading(false)
  }

  const openFile = async (bukti) => {
    if (bukti.type === 'link') {
      setPreviewModal({ url: bukti.url, type: 'link', name: bukti.name || 'Link Pendukung' })
      return
    }
    const { data } = await supabase.storage.from('bukti-pengajuan').createSignedUrl(bukti.path, 300)
    if (data?.signedUrl) {
      setPreviewModal({ url: data.signedUrl, type: bukti.type, name: bukti.name || 'Bukti File' })
    }
  }

  const handleSaveSettings = async () => {
    setSavingSettings(true)
    await supabase.from('pengaturan_sekolah').upsert([
      { setting_key: 'spam_threshold_pengajuan_poin', setting_value: spamThreshold.toString() },
      { setting_key: 'spam_ban_days_pengajuan_poin', setting_value: spamBanDays.toString() },
    ], { onConflict: 'setting_key' })
    setSavingSettings(false)
    alert('Setting berhasil disimpan.')
  }

  const openReviewModal = (pengajuan, mode) => {
    setCatatanReviewer(pengajuan.catatan_reviewer || '')
    setReviewerAttachmentFile(null)
    setReviewModal({ pengajuan, mode })
  }

  // Core reusable decision processor (dipakai oleh Modal Review biasa & Mode Review Kilat)
  const executeReviewDecision = async ({ pengajuan, mode, catatanText = '', attachmentFile = null }) => {
    const isSpam = mode === 'spam'
    const isDitolak = mode === 'tolak' || isSpam
    const isRevisi = mode === 'revisi'

    if ((isDitolak || isRevisi) && !catatanText.trim()) {
      alert(isRevisi ? 'Isi catatan/instruksi revisi untuk siswa terlebih dahulu.' : 'Isi catatan/alasan penolakan terlebih dahulu.')
      return false
    }

    const now = new Date().toISOString()
    const previousStatus = pengajuan.status

    let attachmentObj = pengajuan.reviewer_attachment || null
    if (isRevisi && attachmentFile) {
      const ext = attachmentFile.name.split('.').pop()
      const path = `teacher-attachments/${pengajuan.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
      const { error: upFileErr } = await supabase.storage.from('bukti-pengajuan').upload(path, attachmentFile, { contentType: attachmentFile.type })
      if (!upFileErr) {
        attachmentObj = {
          path,
          name: attachmentFile.name,
          type: attachmentFile.type,
          size: attachmentFile.size
        }
      } else {
        console.error('Gagal upload lampiran guru:', upFileErr)
      }
    }

    let targetStatus = 'disetujui'
    if (isDitolak) targetStatus = 'ditolak'
    if (isRevisi) targetStatus = 'revisi'

    // 1. Update status pengajuan
    const updatePayload = {
      status: targetStatus,
      catatan_reviewer: catatanText.trim() || null,
      reviewed_by: reviewerName,
      reviewed_at: now,
      is_spam: isSpam,
      updated_at: now,
    }

    if (attachmentObj) {
      updatePayload.reviewer_attachment = attachmentObj
    }

    let { error: upErr } = await supabase.from('pengajuan_poin_positif').update(updatePayload).eq('id', pengajuan.id)

    if (upErr && upErr.message?.includes('reviewer_attachment')) {
      delete updatePayload.reviewer_attachment
      const retryRes = await supabase.from('pengajuan_poin_positif').update(updatePayload).eq('id', pengajuan.id)
      upErr = retryRes.error
    }

    if (upErr) {
      if (upErr.message?.includes('status_check')) {
        alert('Gagal: Database Supabase belum mengizinkan status "revisi". Silakan jalankan perintah SQL di Supabase SQL Editor (lihat file supabase/add_reviewer_attachment_column.sql).')
      } else {
        alert('Gagal: ' + upErr.message)
      }
      return false
    }

    // 2. Logika Penyesuaian Poin:
    if (previousStatus !== 'disetujui' && targetStatus === 'disetujui') {
      const tanggalHariIni = new Date().toISOString().slice(0, 10)
      let targetNisn = pengajuan.nisn
      if (pengajuan.nama_siswa) {
        try {
          const { data: stdBio } = await supabase.from('siswa_permanent')
            .select('nisn')
            .ilike('nama_lengkap', pengajuan.nama_siswa.trim())
            .maybeSingle()
          if (stdBio?.nisn && stdBio.nisn !== pengajuan.nisn) {
            targetNisn = stdBio.nisn
            await supabase.from('pengajuan_poin_positif').update({ nisn: targetNisn }).eq('id', pengajuan.id)
          }
        } catch (e) {
          console.warn('Resolve active NISN warning:', e)
        }
      }

      const { error: recErr } = await supabase.from('point_records').insert({
        nisn: targetNisn,
        nama_siswa: pengajuan.nama_siswa,
        kelas: pengajuan.kelas,
        tahun_ajaran_id: pengajuan.tahun_ajaran_id,
        semester: pengajuan.semester,
        catalog_id: pengajuan.catalog_id,
        kode_katalog: pengajuan.kode_katalog,
        jenis: pengajuan.jenis,
        poin_diberikan: pengajuan.poin_diajukan,
        keterangan: `[Pengajuan Mandiri] ${pengajuan.alasan?.slice(0, 100)}`,
        dicatat_oleh: reviewerName,
        tanggal: tanggalHariIni,
      })
      if (recErr) console.error('Gagal insert point_records:', recErr)

      const { data: spData } = await supabase.from('student_points').select('*')
        .eq('nisn', targetNisn).eq('tahun_ajaran_id', pengajuan.tahun_ajaran_id)
        .eq('semester', pengajuan.semester).maybeSingle()

      const defaultPoin = spData?.poin_default ?? 100
      const currentPoin = spData?.total_poin ?? defaultPoin
      const newPoin = currentPoin + pengajuan.poin_diajukan

      await supabase.from('student_points').upsert({
        nisn: targetNisn,
        tahun_ajaran_id: pengajuan.tahun_ajaran_id,
        semester: pengajuan.semester,
        total_poin: newPoin,
        poin_default: defaultPoin,
        updated_at: now,
      }, { onConflict: 'nisn,tahun_ajaran_id,semester' })
    }

    if (previousStatus === 'disetujui' && targetStatus !== 'disetujui') {
      await supabase.from('point_records')
        .delete()
        .eq('nisn', pengajuan.nisn)
        .eq('tahun_ajaran_id', pengajuan.tahun_ajaran_id)
        .eq('semester', pengajuan.semester)
        .eq('catalog_id', pengajuan.catalog_id)
        .ilike('keterangan', '%[Pengajuan Mandiri]%')

      const { data: spData } = await supabase.from('student_points').select('*')
        .eq('nisn', pengajuan.nisn).eq('tahun_ajaran_id', pengajuan.tahun_ajaran_id)
        .eq('semester', pengajuan.semester).maybeSingle()

      if (spData) {
        const defaultPoin = spData.poin_default ?? 100
        const currentPoin = spData.total_poin ?? defaultPoin
        const newPoin = Math.max(0, currentPoin - pengajuan.poin_diajukan)

        await supabase.from('student_points').upsert({
          nisn: pengajuan.nisn,
          tahun_ajaran_id: pengajuan.tahun_ajaran_id,
          semester: pengajuan.semester,
          total_poin: newPoin,
          poin_default: defaultPoin,
          updated_at: now,
        }, { onConflict: 'nisn,tahun_ajaran_id,semester' })
      }
    }

    // 3. Jika SPAM: update ban record
    if (isSpam) {
      const { data: existingBan } = await supabase.from('pengajuan_poin_ban')
        .select('*').eq('nisn', pengajuan.nisn).maybeSingle()

      const newSpamCount = (existingBan?.spam_count || 0) + 1
      const shouldBan = newSpamCount >= spamThreshold

      const bannedUntil = shouldBan
        ? new Date(Date.now() + spamBanDays * 24 * 60 * 60 * 1000).toISOString()
        : existingBan?.banned_until || null

      await supabase.from('pengajuan_poin_ban').upsert({
        nisn: pengajuan.nisn,
        nama_siswa: pengajuan.nama_siswa,
        alasan: shouldBan
          ? `Pengajuan spam terdeteksi ${newSpamCount}x. Diblokir otomatis selama ${spamBanDays} hari oleh ${reviewerName}.`
          : `Spam ${newSpamCount}x (belum mencapai batas ${spamThreshold}x).`,
        banned_by: reviewerName,
        banned_at: now,
        banned_until: bannedUntil,
        is_active: shouldBan,
        spam_count: newSpamCount,
        updated_at: now,
      }, { onConflict: 'nisn' })
    }

    // 4. Kirim notifikasi sistem & FCM Push Notification
    try {
      let notifJudul = ''
      let notifPesan = ''
      let notifTipe = 'info'

      const alasanRingkas = pengajuan.alasan ? (pengajuan.alasan.length > 50 ? pengajuan.alasan.slice(0, 50) + '...' : pengajuan.alasan) : 'Kegiatan Positif'
      const cleanCatatan = catatanText.trim()

      if (targetStatus === 'disetujui') {
        notifJudul = `Pengajuan Poin Disetujui (+${pengajuan.poin_diajukan} Poin)`
        notifPesan = `Selamat! Pengajuan poin mandiri Anda untuk "${alasanRingkas}" telah disetujui oleh ${reviewerName}. Poin Anda bertambah +${pengajuan.poin_diajukan} poin.` + (cleanCatatan ? `\n\nCatatan Guru: "${cleanCatatan}"` : '')
        notifTipe = 'poin'
      } else if (targetStatus === 'revisi') {
        notifJudul = `Pengajuan Poin Memerlukan Revisi`
        notifPesan = `Pengajuan poin mandiri Anda untuk "${alasanRingkas}" memerlukan perbaikan/kelengkapan bukti.` + (cleanCatatan ? `\n\nCatatan Guru: "${cleanCatatan}"` : '\n\nSilakan periksa catatan dan kirim ulang di menu Pengajuan Poin Positif.')
        notifTipe = 'warning'
      } else if (targetStatus === 'ditolak') {
        notifJudul = `Pengajuan Poin Ditolak`
        notifPesan = `Pengajuan poin mandiri Anda untuk "${alasanRingkas}" belum dapat disetujui oleh ${reviewerName}.` + (cleanCatatan ? `\n\nAlasan Penolakan: "${cleanCatatan}"` : '')
        notifTipe = 'info'
      } else if (isSpam) {
        notifJudul = `Pengajuan Ditandai Sebagai Spam`
        notifPesan = `Pengajuan poin Anda ditandai sebagai spam oleh ${reviewerName}. Mohon pastikan bukti dan data yang Anda ajukan valid dan sesuai tata tertib.`
        notifTipe = 'warning'
      }

      if (notifJudul) {
        await supabase.from('notifikasi').insert({
          judul: notifJudul,
          pesan: notifPesan,
          tipe: notifTipe,
          target_nisn: pengajuan.nisn,
          target_kelas: pengajuan.kelas || null,
          dibuat_oleh: reviewerName,
          created_at: now
        })

        const targetChannels = [
          `dashboard-siswa-live-${pengajuan.nisn}`,
          `app-notif-${pengajuan.nisn}`
        ]
        targetChannels.forEach(chName => {
          const notifChannel = supabase.channel(chName, { config: { broadcast: { self: true } } })
          if (notifChannel.state === 'joined') {
            notifChannel.send({
              type: 'broadcast',
              event: 'pengajuan_poin_update',
              payload: { judul: notifJudul, pesan: notifPesan, status: targetStatus, poin: pengajuan.poin_diajukan, nisn: pengajuan.nisn }
            })
          } else {
            notifChannel.subscribe(async (status) => {
              if (status === 'SUBSCRIBED') {
                await notifChannel.send({
                  type: 'broadcast',
                  event: 'pengajuan_poin_update',
                  payload: { judul: notifJudul, pesan: notifPesan, status: targetStatus, poin: pengajuan.poin_diajukan, nisn: pengajuan.nisn }
                })
                setTimeout(() => supabase.removeChannel(notifChannel), 3000)
              }
            })
          }
        })

        sendFCMPushNotification({
          nisn: pengajuan.nisn,
          role: 'Siswa',
          title: notifJudul,
          body: notifPesan,
          targetMenu: 'AJUKAN_POIN',
          data: { targetTab: 'riwayat', url: '/dashboard?menu=AJUKAN_POIN&tab=riwayat' }
        }).catch(fcmErr => console.warn('[FCM Poin] Push error:', fcmErr))
      }
    } catch (notifErr) {
      console.warn('Gagal insert notifikasi siswa:', notifErr)
    }

    return true
  }

  const handleReview = async () => {
    if (!reviewModal) return
    setReviewSaving(true)
    const ok = await executeReviewDecision({
      pengajuan: reviewModal.pengajuan,
      mode: reviewModal.mode,
      catatanText: catatanReviewer,
      attachmentFile: reviewerAttachmentFile
    })
    setReviewSaving(false)
    if (ok) {
      setReviewModal(null)
      fetchPengajuan()
    }
  }

  const handleQuickReviewAction = async (mode, targetOverride = null) => {
    const targetItem = targetOverride || activeQuickItem
    if (!targetItem || quickSaving) return
    setQuickSaving(true)
    const ok = await executeReviewDecision({
      pengajuan: targetItem,
      mode,
      catatanText: targetOverride ? '' : quickCatatan
    })
    setQuickSaving(false)
    if (ok) {
      if (!targetOverride) setQuickCatatan('')
      await fetchPengajuan()
    }
  }

  const jumpToStudentHistory = (nisn, e) => {
    if (e) e.stopPropagation()
    const cleanNisn = String(nisn || '').trim()
    const snapshotOrder = studentGroups.map(sg => sg.nisn)
    if (cleanNisn && !snapshotOrder.includes(cleanNisn)) {
      snapshotOrder.unshift(cleanNisn)
    }
    setStudentModalOrder(snapshotOrder)
    setStudentModalNisn(cleanNisn)
    setStudentModalFilter('all')
    setStudentModalSelectedIds([])
    setStudentModalBatchCatatan('')
    setStudentModalDetailItem(null)
  }

  // Peta cepat studentGroups berdasarkan NISN
  const studentGroupByNisn = useMemo(() => {
    const map = new Map()
    studentGroups.forEach(sg => map.set(sg.nisn, sg))
    return map
  }, [studentGroups])

  // Urutan navigasi stabil: mempertahankan posisi saat pop-up dibuka (tidak acak ulang saat jumlah menunggu berubah)
  const stableNavOrder = useMemo(() => {
    const base = studentModalOrder.length > 0 ? studentModalOrder : studentGroups.map(sg => sg.nisn)
    const filtered = base.filter(n => n === studentModalNisn || studentGroupByNisn.has(n))
    // Tambahkan murid baru dari studentGroups yang belum masuk snapshot (jika ada refresh)
    studentGroups.forEach(sg => {
      if (!filtered.includes(sg.nisn)) filtered.push(sg.nisn)
    })
    return filtered
  }, [studentModalOrder, studentGroups, studentModalNisn, studentGroupByNisn])

  const activeStudentModalIdx = useMemo(() => {
    if (!studentModalNisn) return -1
    return stableNavOrder.indexOf(studentModalNisn)
  }, [studentModalNisn, stableNavOrder])

  const isCurrentInFilteredGroups = Boolean(studentModalNisn && studentGroupByNisn.has(studentModalNisn))

  const switchStudentByNisn = (targetNisn) => {
    if (studentModalProcessing || !targetNisn) return
    const keepDetailOpen = Boolean(studentModalDetailItem)
    setStudentModalNisn(targetNisn)
    setStudentModalSelectedIds([])
    setStudentModalBatchCatatan('')
    if (keepDetailOpen) {
      const nextHist = studentAllHistoryMap[targetNisn] || []
      const firstPending = nextHist.find(i => i.status === 'pending')
      setStudentModalDetailItem(firstPending || nextHist[0] || null)
    }
  }

  // Pindah ke murid berikutnya / sebelumnya sesuai urutan stabil (melanjutkan dari posisi sekarang, tidak balik ke atas)
  const stepStudentModal = (direction) => {
    if (studentModalProcessing || stableNavOrder.length === 0) return
    const len = stableNavOrder.length
    const curIdx = activeStudentModalIdx >= 0 ? activeStudentModalIdx : 0
    for (let step = 1; step <= len; step++) {
      const candidateIdx = ((curIdx + direction * step) % len + len) % len
      const candidateNisn = stableNavOrder[candidateIdx]
      if (candidateNisn && candidateNisn !== studentModalNisn && studentGroupByNisn.has(candidateNisn)) {
        switchStudentByNisn(candidateNisn)
        return
      }
    }
  }

  // Murid berikutnya yang masih memiliki pengajuan menunggu (mulai dari posisi tepat setelah murid saat ini di urutan stabil)
  const nextPendingStudentGroup = useMemo(() => {
    if (!studentModalNisn || stableNavOrder.length === 0) return null
    const len = stableNavOrder.length
    const startIdx = activeStudentModalIdx >= 0 ? activeStudentModalIdx + 1 : 0
    for (let offset = 0; offset < len; offset++) {
      const candidateNisn = stableNavOrder[(startIdx + offset) % len]
      if (candidateNisn === studentModalNisn) continue
      const candidate = studentGroupByNisn.get(candidateNisn)
      if (candidate && candidate.pendingCount > 0) {
        return candidate
      }
    }
    return null
  }, [studentModalNisn, stableNavOrder, activeStudentModalIdx, studentGroupByNisn])

  const activeStudentModalGroup = useMemo(() => {
    if (!studentModalNisn) return null
    const allHist = studentAllHistoryMap[studentModalNisn] || []
    if (allHist.length === 0) return null
    const first = allHist[0]
    return {
      nisn: studentModalNisn,
      nama_siswa: first.nama_siswa,
      kelas: first.kelas,
      allHistory: allHist,
      pendingItems: allHist.filter(i => i.status === 'pending'),
      approvedCount: allHist.filter(i => i.status === 'disetujui').length
    }
  }, [studentModalNisn, studentAllHistoryMap])

  const fetchStudentModalPoints = useCallback(async (nisn) => {
    if (!nisn || !activeTa?.id) {
      setStudentModalPointSummary(null)
      return
    }
    setStudentModalPointSummary(prev => ({ ...(prev || {}), loading: true }))
    try {
      const [{ data: spData }, { data: recRows }, { data: defaultSetting }] = await Promise.all([
        supabase
          .from('student_points')
          .select('poin_default')
          .eq('nisn', nisn)
          .eq('tahun_ajaran_id', activeTa.id)
          .order('semester', { ascending: true })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('point_records')
          .select('poin_diberikan')
          .eq('nisn', nisn)
          .eq('tahun_ajaran_id', activeTa.id)
          .limit(5000),
        supabase
          .from('pengaturan_sekolah')
          .select('setting_value')
          .eq('setting_key', 'poin_default_siswa')
          .maybeSingle()
      ])
      const fallbackDefault = defaultSetting?.setting_value ? parseInt(defaultSetting.setting_value, 10) : 100
      const poinDefault = spData?.poin_default ?? (Number.isNaN(fallbackDefault) ? 100 : fallbackDefault)
      const delta = (recRows || []).reduce((sum, r) => sum + (Number(r.poin_diberikan) || 0), 0)
      setStudentModalPointSummary({
        poinDefault,
        totalPoin: poinDefault + delta,
        loading: false
      })
    } catch (err) {
      console.warn('Gagal memuat total poin siswa di modal:', err)
      setStudentModalPointSummary({ poinDefault: 100, totalPoin: null, loading: false })
    }
  }, [activeTa?.id])

  useEffect(() => {
    if (studentModalNisn) {
      fetchStudentModalPoints(studentModalNisn)
    } else {
      setStudentModalPointSummary(null)
    }
  }, [studentModalNisn, fetchStudentModalPoints])

  const handleStudentDetailAction = async (item, mode, isQuickRowAction = false) => {
    if (!item || studentModalProcessing) return
    setStudentModalProcessing(true)
    const ok = await executeReviewDecision({
      pengajuan: item,
      mode,
      catatanText: isQuickRowAction ? '' : detailCatatan
    })
    setStudentModalProcessing(false)
    if (ok) {
      if (!isQuickRowAction) setDetailCatatan('')
      await Promise.all([
        fetchPengajuan(),
        studentModalNisn ? fetchStudentModalPoints(studentModalNisn) : Promise.resolve()
      ])
    }
  }

  const handleStudentModalBatchAction = async (itemsToProcess, mode = 'setujui', catatanText = '') => {
    const targets = (itemsToProcess || []).filter(i => i.status !== 'disetujui')
    if (targets.length === 0) {
      alert('Tidak ada pengajuan menunggu yang dipilih.')
      return
    }

    const cleanNote = (catatanText || '').trim()
    if ((mode === 'revisi' || mode === 'tolak' || mode === 'spam') && !cleanNote) {
      alert(
        mode === 'revisi'
          ? `Isi catatan revisi untuk ${targets.length} pengajuan terpilih terlebih dahulu.`
          : `Isi catatan/alasan ${mode === 'spam' ? 'spam' : 'penolakan'} untuk ${targets.length} pengajuan terpilih terlebih dahulu.`
      )
      return
    }

    const totalBatchPoin = targets.reduce((sum, i) => sum + (Number(i.poin_diajukan) || 0), 0)
    const studentName = activeStudentModalGroup?.nama_siswa || 'siswa ini'
    const notePreview = cleanNote ? `\n\nCatatan: "${cleanNote}"` : ''

    const confirmConfig =
      mode === 'setujui'
        ? {
            title: `Setujui ${targets.length} Pengajuan (+${totalBatchPoin} Poin)?`,
            message: `Setujui ${targets.length} pengajuan poin untuk ${studentName} sekaligus? Total +${totalBatchPoin} poin akan langsung ditambahkan ke skor siswa.${notePreview}`,
            confirmLabel: `Ya, Setujui (+${totalBatchPoin} Poin)`,
            confirmColor: 'emerald',
            icon: 'success'
          }
        : mode === 'revisi'
          ? {
              title: `Minta Revisi untuk ${targets.length} Pengajuan?`,
              message: `Kirim permintaan revisi dengan catatan yang sama ke ${targets.length} pengajuan milik ${studentName}?${notePreview}`,
              confirmLabel: `Ya, Kirim Revisi (${targets.length})`,
              confirmColor: 'amber',
              icon: 'info'
            }
          : mode === 'spam'
            ? {
                title: `Tandai ${targets.length} Pengajuan sebagai Spam?`,
                message: `${targets.length} pengajuan milik ${studentName} akan ditolak dan ditandai sebagai spam dengan catatan yang sama.${notePreview}`,
                confirmLabel: `Ya, Tandai Spam (${targets.length})`,
                confirmColor: 'red',
                icon: 'danger'
              }
            : {
                title: `Tolak ${targets.length} Pengajuan?`,
                message: `Tolak ${targets.length} pengajuan milik ${studentName} dengan catatan yang sama?${notePreview}`,
                confirmLabel: `Ya, Tolak (${targets.length})`,
                confirmColor: 'red',
                icon: 'danger'
              }

    const confirmed = await requestConfirm(confirmConfig)
    if (!confirmed) return

    setStudentModalProcessing(true)
    try {
      for (const item of targets) {
        await executeReviewDecision({ pengajuan: item, mode, catatanText: cleanNote })
      }
      setStudentModalSelectedIds([])
      setStudentModalBatchCatatan('')
      await Promise.all([
        fetchPengajuan(),
        studentModalNisn ? fetchStudentModalPoints(studentModalNisn) : Promise.resolve()
      ])
    } finally {
      setStudentModalProcessing(false)
    }
  }

  const handleToggleSelectAll = () => {
    if (selectedIds.length === pengajuanList.length && pengajuanList.length > 0) {
      setSelectedIds([])
    } else {
      setSelectedIds(pengajuanList.map(p => p.id))
    }
  }

  const handleToggleSelectRow = (id, e) => {
    if (e) e.stopPropagation()
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    )
  }

  const handleBulkApprove = async () => {
    if (selectedIds.length === 0) return
    const selectedItems = pengajuanList.filter(p => selectedIds.includes(p.id))
    const itemsToApprove = selectedItems.filter(p => p.status !== 'disetujui')

    if (itemsToApprove.length === 0) {
      alert('Semua pengajuan yang Anda pilih sudah berstatus Disetujui.')
      return
    }

    const totalPoin = itemsToApprove.reduce((sum, item) => sum + (item.poin_diajukan || 0), 0)

    const confirmed = await requestConfirm({
      title: `Setujui ${itemsToApprove.length} Pengajuan Terpilih?`,
      message: `Pengajuan terpilih akan langsung disetujui dan poin (+${totalPoin} poin total) akan ditambahkan ke rekap poin masing-masing siswa.`,
      confirmLabel: `Ya, Setujui (${itemsToApprove.length})`,
      confirmColor: 'green',
      icon: 'info',
    })

    if (!confirmed) return

    setBulkProcessing(true)
    const now = new Date().toISOString()
    const tanggalHariIni = now.slice(0, 10)

    for (const item of itemsToApprove) {
      const updatePayload = {
        status: 'disetujui',
        reviewed_by: reviewerName,
        reviewed_at: now,
        updated_at: now,
      }

      const { error: upErr } = await supabase.from('pengajuan_poin_positif').update(updatePayload).eq('id', item.id)
      if (upErr) {
        console.error(`Gagal approve item ${item.id}:`, upErr)
        continue
      }

      // Resolve active NISN dari siswa_permanent jika ada pembaharuan NISN di sekolah
      let targetNisn = item.nisn
      if (item.nama_siswa) {
        try {
          const { data: stdBio } = await supabase.from('siswa_permanent')
            .select('nisn')
            .ilike('nama_lengkap', item.nama_siswa.trim())
            .maybeSingle()
          if (stdBio?.nisn && stdBio.nisn !== item.nisn) {
            targetNisn = stdBio.nisn
            await supabase.from('pengajuan_poin_positif').update({ nisn: targetNisn }).eq('id', item.id)
          }
        } catch (e) {
          console.warn('Resolve active NISN warning in batch:', e)
        }
      }

      // Insert point_records
      await supabase.from('point_records').insert({
        nisn: targetNisn,
        nama_siswa: item.nama_siswa,
        kelas: item.kelas,
        tahun_ajaran_id: item.tahun_ajaran_id,
        semester: item.semester,
        catalog_id: item.catalog_id,
        kode_katalog: item.kode_katalog,
        jenis: item.jenis,
        poin_diberikan: item.poin_diajukan,
        keterangan: `[Pengajuan Mandiri] ${item.alasan?.slice(0, 100)}`,
        dicatat_oleh: reviewerName,
        tanggal: tanggalHariIni,
      })

      // Update student_points
      const { data: spData } = await supabase.from('student_points').select('*')
        .eq('nisn', targetNisn).eq('tahun_ajaran_id', item.tahun_ajaran_id)
        .eq('semester', item.semester).maybeSingle()

      const defaultPoin = spData?.poin_default ?? 100
      const currentPoin = spData?.total_poin ?? defaultPoin
      const newPoin = currentPoin + item.poin_diajukan

      await supabase.from('student_points').upsert({
        nisn: targetNisn,
        tahun_ajaran_id: item.tahun_ajaran_id,
        semester: item.semester,
        total_poin: newPoin,
        poin_default: defaultPoin,
        updated_at: now,
      }, { onConflict: 'nisn,tahun_ajaran_id,semester' })
    }

    // Kirim notifikasi massal ke seluruh siswa yang disetujui
    try {
      const notifInserts = itemsToApprove.map(item => {
        const alasanRingkas = item.alasan ? (item.alasan.length > 50 ? item.alasan.slice(0, 50) + '...' : item.alasan) : 'Kegiatan Positif'
        return {
          judul: `Pengajuan Poin Disetujui (+${item.poin_diajukan} Poin)`,
          pesan: `Selamat! Pengajuan poin mandiri Anda untuk "${alasanRingkas}" telah disetujui oleh ${reviewerName}. Poin Anda bertambah +${item.poin_diajukan} poin.`,
          tipe: 'poin',
          target_nisn: item.nisn,
          target_kelas: item.kelas || null,
          dibuat_oleh: reviewerName,
          created_at: now
        }
      })
      if (notifInserts.length > 0) {
        await supabase.from('notifikasi').insert(notifInserts)

        // Kirim realtime broadcast untuk masing-masing siswa (kedua channel)
        itemsToApprove.forEach(item => {
          const alasanRingkas = item.alasan ? (item.alasan.length > 50 ? item.alasan.slice(0, 50) + '...' : item.alasan) : 'Kegiatan Positif'
          const judul = `Pengajuan Poin Disetujui (+${item.poin_diajukan} Poin)`
          const pesan = `Selamat! Pengajuan poin mandiri Anda untuk "${alasanRingkas}" telah disetujui oleh ${reviewerName}.`

          const targetChannels = [
            `dashboard-siswa-live-${item.nisn}`,
            `app-notif-${item.nisn}`
          ]
          targetChannels.forEach(chName => {
            const notifChannel = supabase.channel(chName, { config: { broadcast: { self: true } } })
            if (notifChannel.state === 'joined') {
              notifChannel.send({
                type: 'broadcast',
                event: 'pengajuan_poin_update',
                payload: {
                  judul,
                  pesan,
                  status: 'disetujui',
                  poin: item.poin_diajukan,
                  nisn: item.nisn
                }
              })
            } else {
              notifChannel.subscribe(async (status) => {
                if (status === 'SUBSCRIBED') {
                  await notifChannel.send({
                    type: 'broadcast',
                    event: 'pengajuan_poin_update',
                    payload: {
                      judul,
                      pesan,
                      status: 'disetujui',
                      poin: item.poin_diajukan,
                      nisn: item.nisn
                    }
                  })
                  setTimeout(() => supabase.removeChannel(notifChannel), 3000)
                }
              })
            }
          })

          sendFCMPushNotification({
            nisn: item.nisn,
            role: 'Siswa',
            title: judul,
            body: pesan,
            targetMenu: 'AJUKAN_POIN',
            data: {
              targetTab: 'riwayat',
              url: '/dashboard?menu=AJUKAN_POIN&tab=riwayat'
            }
          }).catch(fcmErr => console.warn('[FCM Bulk Poin] Push error:', fcmErr))
        })
      }
    } catch (nErr) {
      console.warn('Gagal bulk insert notifikasi:', nErr)
    }

    setBulkProcessing(false)
    setSelectedIds([])
    fetchPengajuan()
  }

  const handleToggleBan = async (ban) => {
    const confirmed = await requestConfirm({
      title: ban.is_active ? 'Cabut Blokir Siswa?' : 'Aktifkan Blokir Siswa?',
      message: ban.is_active
        ? `Cabut blokir pengajuan poin untuk ${ban.nama_siswa}? Siswa ini akan bisa mengajukan poin kembali.`
        : `Aktifkan kembali blokir untuk ${ban.nama_siswa}?`,
      confirmLabel: ban.is_active ? 'Cabut Blokir' : 'Blokir',
      confirmColor: ban.is_active ? 'green' : 'red',
      icon: ban.is_active ? 'info' : 'danger',
    })
    if (!confirmed) return
    await supabase.from('pengajuan_poin_ban').update({
      is_active: !ban.is_active,
      updated_at: new Date().toISOString(),
    }).eq('id', ban.id)
    fetchBanList()
  }

  const handleDeleteBan = async (ban) => {
    const confirmed = await requestConfirm({
      title: 'Hapus Record Ban?',
      message: `Hapus catatan ban untuk ${ban.nama_siswa}? Data spam count akan terhapus.`,
      confirmLabel: 'Hapus', confirmColor: 'red', icon: 'danger',
    })
    if (!confirmed) return
    await supabase.from('pengajuan_poin_ban').delete().eq('id', ban.id)
    fetchBanList()
  }

  const pendingCount = pengajuanList.filter(p => p.status === 'pending').length
  const statusColor = (s) => {
    if (s === 'pending') return 'bg-amber-100 text-amber-700 border-amber-200'
    if (s === 'revisi') return 'bg-blue-100 text-blue-800 border-blue-200'
    if (s === 'disetujui') return 'bg-emerald-100 text-emerald-700 border-emerald-200'
    if (s === 'ditolak') return 'bg-red-100 text-red-700 border-red-200'
    return 'bg-slate-100 text-slate-600 border-slate-200'
  }
  const statusLabel = (s) => {
    if (s === 'pending') return '⏳ Menunggu'
    if (s === 'revisi') return '✏️ Perlu Revisi'
    if (s === 'disetujui') return '✅ Disetujui'
    if (s === 'ditolak') return '❌ Ditolak'
    return s
  }

  const statsCount = {
    total: allPengajuan.length,
    pending: allPengajuan.filter(p => p.status === 'pending').length,
    revisi: allPengajuan.filter(p => p.status === 'revisi').length,
    disetujui: allPengajuan.filter(p => p.status === 'disetujui').length,
    ditolak: allPengajuan.filter(p => p.status === 'ditolak').length,
  }

  return (
    <div className="animate-slide-up space-y-5">
      {ConfirmModalComponent}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            Pengajuan Poin Positif
            {statsCount.pending > 0 && (
              <span className="text-xs font-black bg-amber-500 text-white px-2.5 py-0.5 rounded-full">{statsCount.pending} Menunggu</span>
            )}
          </h2>
          <p className="text-slate-500 text-sm mt-0.5">{activeTa?.nama} — Review pengajuan poin mandiri dari siswa</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {!readOnly && activeTab === 'pengajuan' && quickPendingQueue.length > 0 && (
            <button
              type="button"
              onClick={() => { setQuickReviewIndex(0); setQuickReviewOpen(true) }}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <span>⚡ Review Kilat</span>
              <span className="px-1.5 py-0.5 rounded-md bg-amber-400 text-slate-950 text-[10px] font-black">
                {quickPendingQueue.length}
              </span>
            </button>
          )}
          <button onClick={() => setActiveTab('pengajuan')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${activeTab === 'pengajuan' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            📋 Daftar Pengajuan
          </button>
          {!readOnly && (
            <button onClick={() => setActiveTab('ban')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${activeTab === 'ban' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
              🚫 Manajemen Blokir
            </button>
          )}
        </div>
      </div>

      {/* ─── TAB: PENGAJUAN ─── */}
      {activeTab === 'pengajuan' && (
        <div className="space-y-3">
          {/* Quick Status Filter Tabs / Chips */}
          <div className="flex items-center gap-1.5 flex-wrap bg-slate-100/80 p-1.5 rounded-2xl border border-slate-200/80">
            <button
              onClick={() => setFilterStatus('all')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                filterStatus === 'all'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
              }`}
            >
              <span>Semua Status</span>
              <span className={`px-1.5 py-0.2 text-[10px] rounded-full font-extrabold ${filterStatus === 'all' ? 'bg-white text-indigo-700' : 'bg-slate-200 text-slate-700'}`}>
                {statsCount.total}
              </span>
            </button>

            <button
              onClick={() => setFilterStatus('pending')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                filterStatus === 'pending'
                  ? 'bg-amber-500 text-white shadow-sm'
                  : 'text-amber-700 hover:bg-amber-100/70'
              }`}
            >
              <span>⏳ Menunggu Review</span>
              {statsCount.pending > 0 && (
                <span className={`px-1.5 py-0.2 text-[10px] rounded-full font-extrabold ${filterStatus === 'pending' ? 'bg-white text-amber-600' : 'bg-amber-200 text-amber-800'}`}>
                  {statsCount.pending}
                </span>
              )}
            </button>

            <button
              onClick={() => setFilterStatus('revisi')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                filterStatus === 'revisi'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-blue-700 hover:bg-blue-100/70'
              }`}
            >
              <span>✏️ Perlu Revisi</span>
              {statsCount.revisi > 0 && (
                <span className={`px-1.5 py-0.2 text-[10px] rounded-full font-extrabold ${filterStatus === 'revisi' ? 'bg-white text-blue-700' : 'bg-blue-200 text-blue-800'}`}>
                  {statsCount.revisi}
                </span>
              )}
            </button>

            <button
              onClick={() => setFilterStatus('disetujui')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                filterStatus === 'disetujui'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-emerald-700 hover:bg-emerald-100/70'
              }`}
            >
              <span>✅ Disetujui</span>
              {statsCount.disetujui > 0 && (
                <span className={`px-1.5 py-0.2 text-[10px] rounded-full font-extrabold ${filterStatus === 'disetujui' ? 'bg-white text-emerald-700' : 'bg-emerald-200 text-emerald-800'}`}>
                  {statsCount.disetujui}
                </span>
              )}
            </button>

            <button
              onClick={() => setFilterStatus('ditolak')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                filterStatus === 'ditolak'
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-red-700 hover:bg-red-100/70'
              }`}
            >
              <span>❌ Ditolak</span>
              {statsCount.ditolak > 0 && (
                <span className={`px-1.5 py-0.2 text-[10px] rounded-full font-extrabold ${filterStatus === 'ditolak' ? 'bg-white text-red-700' : 'bg-red-200 text-red-800'}`}>
                  {statsCount.ditolak}
                </span>
              )}
            </button>
          </div>

          {/* Search Bar, View Switcher & Class Filter */}
          <div className="flex flex-wrap gap-2 items-center">
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('daftar')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  viewMode === 'daftar' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                📋 Daftar
              </button>
              <button
                type="button"
                onClick={() => setViewMode('per_murid')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'per_murid' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>👤 Per Murid</span>
                <span className="px-1.5 py-0.2 rounded-full bg-slate-200 text-slate-700 text-[10px] font-extrabold">
                  {studentGroups.length}
                </span>
              </button>
            </div>

            <div className="relative flex-1 min-w-[200px]">
              <svg className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              <input type="text" placeholder="Cari nama atau NISN..." value={search} onChange={e => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none" />
            </div>
            <select value={filterKelas} onChange={e => setFilterKelas(e.target.value)}
              className="px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white font-medium text-slate-700 focus:ring-2 focus:ring-indigo-500 outline-none">
              <option value="all">Semua Kelas</option>
              {allKelas.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
            {allKategori.length > 0 && (
              <select value={filterKategori} onChange={e => setFilterKategori(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-xl text-sm bg-white font-medium text-slate-700 focus:ring-2 focus:ring-indigo-500 outline-none max-w-[200px] truncate"
                title="Filter berdasarkan Kategori Poin">
                <option value="all">Semua Kategori ({allKategori.length})</option>
                {allKategori.map(kat => <option key={kat} value={kat}>{kat}</option>)}
              </select>
            )}
            <button onClick={fetchPengajuan}
              className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-600 hover:bg-slate-50 transition-colors font-medium flex items-center gap-1.5">
              🔄 Refresh
            </button>
          </div>

          {/* Banner Pembersihan Sisa Pengajuan Lama POS-PKET-1 / POS-PKET-2 / POS-PKET-6 (Otomatis Hilang Jika Sudah 0) */}
          {!readOnly && legacyAutoDisciplinePending.length > 0 && (
            <div className="px-4 py-3 bg-white border border-slate-200 border-l-4 border-l-slate-900 rounded-xl flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900">
                  Ditemukan {legacyAutoDisciplinePending.length} sisa pengajuan tertunda dari katalog non-mandiri (Bulanan / 1 Semester / Menolong Warga Sekolah)
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Katalog POS-PKET-1, POS-PKET-2, dan Menolong Warga Sekolah (POS-PKET-6) sudah dinonaktifkan dari pengajuan mandiri siswa. Sisa pengajuan tertunda bisa langsung dihapus sekaligus.
                </p>
              </div>
              <button
                type="button"
                disabled={cleaningLegacyAuto}
                onClick={handleCleanupLegacyAutoDiscipline}
                className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors shrink-0"
              >
                {cleaningLegacyAuto ? 'Menghapus...' : `Hapus Semua Tertunda (${legacyAutoDisciplinePending.length})`}
              </button>
            </div>
          )}

          {/* Tabel / List Ringkas Expandable */}
          {loading ? (
            <div className="flex justify-center py-12"><div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" /></div>
          ) : pengajuanList.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl py-16 text-center shadow-sm">
              <svg className="w-12 h-12 text-slate-200 mx-auto mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
              <p className="text-slate-400 font-medium text-sm">Tidak ada pengajuan {filterStatus !== 'all' ? `dengan status "${statusLabel(filterStatus)}"` : ''}</p>
            </div>
          ) : viewMode === 'per_murid' ? (
            /* ─── TAMPILAN RINGKAS PER MURID (KLIK BUKA POP-UP VALIDASI) ─── */
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs text-slate-500 font-semibold flex justify-between items-center flex-wrap gap-2">
                <span>{studentGroups.length} Murid Memiliki Pengajuan</span>
                <span className="text-[11px] text-slate-500">
                  Klik nama murid untuk membuka pop-up daftar &amp; validasi poin
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {studentGroups.map(sg => (
                  <button
                    key={sg.nisn}
                    type="button"
                    onClick={() => jumpToStudentHistory(sg.nisn)}
                    className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1 flex-wrap">
                      <span className="font-bold text-slate-900 text-sm truncate">{sg.nama_siswa}</span>
                      <span className="text-[10px] font-extrabold bg-slate-200 text-slate-700 px-2 py-0.5 rounded-md shrink-0">
                        {sg.kelas}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">NISN: {sg.nisn}</span>
                      {sg.hasRepeatCatalog && (
                        <span className="text-[10px] font-bold bg-violet-100 text-violet-800 border border-violet-200 px-2 py-0.5 rounded-full shrink-0">
                          🔁 Ada Katalog Berulang
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {sg.pendingCount > 0 && (
                        <span className="text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                          ⏳ {sg.pendingCount} Menunggu
                        </span>
                      )}
                      <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full hidden sm:inline">
                        ✅ {sg.approvedCount} Disetujui
                      </span>
                      <span className="text-[11px] font-bold text-slate-500">
                        Total {sg.allHistory.length}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold">
                        Buka →
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs text-slate-500 font-semibold flex justify-between items-center flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  {!readOnly && pengajuanList.length > 0 && (
                    <label className="flex items-center gap-1.5 cursor-pointer select-none text-slate-700 hover:text-indigo-600 transition-colors">
                      <input
                        type="checkbox"
                        checked={pengajuanList.length > 0 && selectedIds.length === pengajuanList.length}
                        onChange={handleToggleSelectAll}
                        className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                      />
                      <span className="text-xs font-bold">Pilih Semua</span>
                    </label>
                  )}
                  {(!readOnly && pengajuanList.length > 0) && <span className="text-slate-300">|</span>}
                  <span>{pengajuanList.length} Pengajuan Ditemukan</span>
                </div>

                {selectedIds.length > 0 && !readOnly && (
                  <div className="flex items-center gap-2 animate-fade-in">
                    <span className="text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-lg">
                      {selectedIds.length} Terpilih
                    </span>
                    <button
                      type="button"
                      onClick={handleBulkApprove}
                      disabled={bulkProcessing}
                      className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all shadow-sm flex items-center gap-1.5 disabled:opacity-60"
                    >
                      {bulkProcessing ? (
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      ) : (
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                      <span>Setujui ({selectedIds.length}) Terpilih</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="px-2 py-1 text-slate-500 hover:text-slate-700 text-xs font-medium hover:bg-slate-200/60 rounded-lg transition-colors"
                    >
                      Batal
                    </button>
                  </div>
                )}

                {selectedIds.length === 0 && (
                  <span className="text-[10px] text-slate-400">Klik baris untuk rincian | Centang untuk setujui sekaligus</span>
                )}
              </div>
              <div className="divide-y divide-slate-100">
                {pengajuanList.map(p => {
                  const isExpanded = expandedId === p.id
                  const isSelected = selectedIds.includes(p.id)
                  const sameCatalogList = studentCatalogMap[getCatalogKey(p)] || []
                  const isRepeatCatalog = sameCatalogList.length > 1
                  const dateFormatted = new Date(p.created_at).toLocaleDateString('id-ID', {
                    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit'
                  })
                  return (
                    <div
                      key={p.id}
                      className={`transition-colors ${
                        isRepeatCatalog
                          ? 'bg-violet-50/70 border-l-4 border-l-violet-500 hover:bg-violet-50'
                          : 'hover:bg-slate-50/70'
                      }`}
                    >
                      {/* Baris Ringkas (1 Baris Default) */}
                      <div className="flex items-center">
                        {!readOnly && (
                          <div className="pl-4 pr-1 py-3 shrink-0 flex items-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={(e) => handleToggleSelectRow(p.id, e)}
                              onClick={(e) => e.stopPropagation()}
                              className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                            />
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : p.id)}
                          className={`w-full px-3.5 sm:px-4 py-2.5 sm:py-3 text-left transition-colors flex items-center justify-between gap-3 ${
                            isExpanded ? 'bg-indigo-50/50' : ''
                          } ${isSelected ? 'bg-indigo-50/20' : ''}`}
                        >
                          {/* Kiri: Nama Siswa & Kelas (dan Waktu di desktop) */}
                          <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap sm:flex-nowrap">
                            <span className="text-[11px] font-mono text-slate-400 shrink-0 w-24 hidden sm:inline">
                              {dateFormatted}
                            </span>
                            <p className="font-bold text-slate-800 text-xs sm:text-sm truncate">
                              {p.nama_siswa}
                            </p>
                            <span className="text-[9px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-100 px-1.5 py-0.2 rounded-full shrink-0">
                              {p.kelas}
                            </span>
                            {isRepeatCatalog && (
                              <span
                                role="button"
                                tabIndex={0}
                                onClick={(e) => jumpToStudentHistory(p.nisn, e)}
                                title="Murid ini mengajukan katalog poin yang sama lebih dari 1x. Klik untuk bandingkan riwayat murid."
                                className="text-[10px] font-extrabold bg-violet-600 hover:bg-violet-700 text-white px-2 py-0.5 rounded-full shrink-0 cursor-pointer transition-colors"
                              >
                                🔁 Pernah diajukan ({sameCatalogList.length}x)
                              </span>
                            )}
                            {p.is_spam && (
                              <span className="text-[9px] font-bold bg-orange-100 text-orange-700 border border-orange-200 px-1 rounded shrink-0">
                                Spam
                              </span>
                            )}
                          </div>

                          {/* Kanan: Hanya Status & Panah Chevron */}
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusColor(p.status)}`}>
                              {statusLabel(p.status)}
                            </span>
                            <svg
                              className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${isExpanded ? 'rotate-180 text-indigo-600' : ''}`}
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth="2.5"
                            >
                              <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                            </svg>
                          </div>
                        </button>
                      </div>

                      {/* Detail Terbuka (Expanded Area) */}
                      {isExpanded && (
                        <div className="px-4 py-4 bg-slate-50/90 border-t border-slate-100 space-y-3 animate-fade-in text-xs">
                          {/* Rincian Kategori, Butir Kegiatan & Poin */}
                          <div className="bg-gradient-to-r from-indigo-50/90 via-blue-50/40 to-emerald-50/30 border border-indigo-100 rounded-xl p-3 sm:p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-indigo-700 bg-indigo-100/90 border border-indigo-200 px-2.5 py-0.5 rounded-lg inline-flex items-center gap-1.5 shadow-2xs">
                                  <span>🏷️</span>
                                  <span>Kategori: <strong className="text-indigo-900">{p.kategori || 'Umum'}</strong></span>
                                </span>
                                {p.kode_katalog && (
                                  <span className="font-mono text-[10px] font-bold text-slate-600 bg-white px-2 py-0.5 rounded-md border border-slate-200 shadow-2xs">
                                    Kode: {p.kode_katalog}
                                  </span>
                                )}
                              </div>

                              <div className="inline-flex items-center gap-1.5 bg-emerald-600 text-white px-2.5 py-1 rounded-xl shadow-xs shrink-0">
                                <span className="text-xs">⭐</span>
                                <span className="text-xs sm:text-sm font-black tracking-tight">+{p.poin_diajukan} Poin</span>
                              </div>
                            </div>

                            <div>
                              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-0.5">Nama Kegiatan / Butir Poin Diajukan:</p>
                              <p className="text-sm sm:text-base font-extrabold text-slate-800 leading-snug">
                                {p.jenis}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between text-slate-500 text-[11px] flex-wrap gap-2 pb-1 border-b border-slate-200/60">
                            <span>NISN: <strong className="font-mono text-slate-700">{p.nisn}</strong></span>
                            <span>Tgl Pelaksanaan Kegiatan: <strong className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">{p.tanggal_kegiatan ? new Date(p.tanggal_kegiatan).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) : new Date(p.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</strong></span>
                            <span>Tgl Diajukan: <strong>{new Date(p.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</strong></span>
                          </div>

                          {/* Alasan */}
                          <div>
                            <p className="font-bold text-slate-500 uppercase tracking-wider text-[10px] mb-1">Alasan Pengajuan</p>
                            <p className="bg-white p-3 rounded-xl border border-slate-200 text-slate-700 leading-relaxed font-normal">{p.alasan}</p>
                          </div>

                          {/* Catatan Reviewer */}
                          {p.catatan_reviewer && (
                            <div>
                              <p className="font-bold text-red-500 uppercase tracking-wider text-[10px] mb-1">Catatan Reviewer ({p.reviewed_by})</p>
                              <p className="bg-red-50 p-3 rounded-xl border border-red-200 text-red-700 font-medium">{p.catatan_reviewer}</p>
                            </div>
                          )}

                          {/* Bukti File / Link */}
                          {p.bukti_files?.length > 0 && (
                            <div>
                              <p className="font-bold text-slate-500 uppercase tracking-wider text-[10px] mb-1.5">Bukti ({p.bukti_files.length})</p>
                              <div className="flex gap-2 flex-wrap">
                                {p.bukti_files.map((bf, i) => (
                                  <button key={i} type="button" onClick={() => openFile(bf)}
                                    className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-indigo-700 hover:border-indigo-300 hover:bg-indigo-50 transition-colors shadow-sm">
                                    {bf.type === 'link' ? '🔗' : bf.type?.startsWith('image/') ? '🖼️' : '📄'} {bf.name || `Bukti ${i+1}`}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Tombol Aksional Review */}
                          {!readOnly && (
                            <div className="flex gap-2 flex-wrap pt-2 border-t border-slate-200/60 items-center">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mr-1">Ubah Status / Review:</span>
                              <button onClick={() => openReviewModal(p, 'setujui')}
                                className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-xl transition-colors shadow-sm ${
                                  p.status === 'disetujui' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                }`}>
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                                {p.status === 'disetujui' ? '✓ Disetujui' : 'Setujui'}
                              </button>
                              <button onClick={() => openReviewModal(p, 'revisi')}
                                className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-xl transition-colors shadow-sm ${
                                  p.status === 'revisi' ? 'bg-blue-100 text-blue-800 border border-blue-300' : 'bg-amber-500 hover:bg-amber-600 text-white'
                                }`}>
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                                {p.status === 'revisi' ? '✏️ Perlu Revisi' : 'Revisi'}
                              </button>
                              <button onClick={() => openReviewModal(p, 'tolak')}
                                className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-xl transition-colors ${
                                  p.status === 'ditolak' ? 'bg-red-100 text-red-800 border border-red-300' : 'bg-red-50 hover:bg-red-100 text-red-700 border border-red-200'
                                }`}>
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                                {p.status === 'ditolak' ? '✕ Ditolak' : 'Tolak'}
                              </button>
                              <button onClick={() => openReviewModal(p, 'spam')}
                                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 text-xs font-bold rounded-xl transition-colors">
                                🚫 Tandai Spam
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── TAB: BAN MANAGEMENT ─── */}
      {activeTab === 'ban' && !readOnly && (
        <div className="space-y-4">
          {/* Settings spam */}
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5">
            <p className="font-bold text-amber-800 text-sm mb-1">⚙️ Pengaturan Anti-Spam</p>
            <p className="text-amber-600 text-xs mb-4">Atur batas spam sebelum siswa diblokir otomatis.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-amber-800 mb-1">Batas Spam (kali)</label>
                <div className="flex items-center gap-2">
                  <input type="number" value={spamThreshold} onChange={e => setSpamThreshold(parseInt(e.target.value) || 1)} min={1} max={20}
                    className="w-24 px-3 py-2 border border-amber-200 rounded-xl text-sm font-bold text-amber-700 bg-white focus:ring-2 focus:ring-amber-400 outline-none text-center" />
                  <span className="text-xs text-amber-600">kali tag spam → auto-blokir</span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-amber-800 mb-1">Durasi Blokir Otomatis (hari)</label>
                <div className="flex items-center gap-2">
                  <input type="number" value={spamBanDays} onChange={e => setSpamBanDays(parseInt(e.target.value) || 1)} min={1} max={365}
                    className="w-24 px-3 py-2 border border-amber-200 rounded-xl text-sm font-bold text-amber-700 bg-white focus:ring-2 focus:ring-amber-400 outline-none text-center" />
                  <span className="text-xs text-amber-600">hari</span>
                </div>
              </div>
            </div>
            <button onClick={handleSaveSettings} disabled={savingSettings}
              className="mt-4 px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition-colors">
              {savingSettings ? 'Menyimpan...' : 'Simpan Setting'}
            </button>
          </div>

          {/* Ban list */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-slate-800 text-sm">Daftar Siswa Terblokir</h3>
              <button onClick={fetchBanList} className="text-xs text-indigo-600 font-semibold hover:text-indigo-800">Refresh</button>
            </div>
            {banLoading ? (
              <div className="flex justify-center py-8"><div className="w-7 h-7 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" /></div>
            ) : banList.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-slate-400 text-sm">Tidak ada siswa yang diblokir</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-50">
                {banList.map(ban => (
                  <div key={ban.id} className={`p-4 flex items-start gap-4 ${ban.is_active ? 'bg-red-50/30' : 'bg-slate-50/50'}`}>
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${ban.is_active ? 'bg-red-100' : 'bg-slate-100'}`}>
                      <svg className={`w-4 h-4 ${ban.is_active ? 'text-red-500' : 'text-slate-400'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-slate-800 text-sm">{ban.nama_siswa || ban.nisn}</p>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${ban.is_active ? 'bg-red-100 text-red-700 border-red-200' : 'bg-slate-100 text-slate-500 border-slate-200'}`}>
                          {ban.is_active ? '🚫 Aktif' : '✓ Tidak Aktif'}
                        </span>
                        <span className="text-[10px] text-orange-600 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded-full font-bold">{ban.spam_count}x spam</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">{ban.alasan}</p>
                      {ban.banned_until && (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Berakhir: {new Date(ban.banned_until).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                          {new Date(ban.banned_until) < new Date() && <span className="text-emerald-600 ml-1">(sudah berakhir)</span>}
                        </p>
                      )}
                      {!ban.banned_until && ban.is_active && <p className="text-[11px] text-red-400 mt-0.5">Blokir permanen</p>}
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button onClick={() => handleToggleBan(ban)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${ban.is_active ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200' : 'bg-red-50 text-red-600 hover:bg-red-100 border border-red-200'}`}>
                        {ban.is_active ? 'Cabut Blokir' : 'Blokir Lagi'}
                      </button>
                      <button onClick={() => handleDeleteBan(ban)}
                        className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors border border-transparent hover:border-red-200" title="Hapus record">
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── POP-UP MODAL VALIDASI PENGAJUAN PER MURID (CLEAN 3-COLUMN SPLIT + LIVE POINT SUMMARY) ─── */}
      {activeStudentModalGroup && createPortal(
        (() => {
          const modalList = activeStudentModalGroup.allHistory.filter(i => {
            if (studentModalFilter === 'pending') return i.status === 'pending'
            if (studentModalFilter === 'disetujui') return i.status === 'disetujui'
            return true
          })
          const pendingInList = modalList.filter(i => i.status === 'pending')
          const allPendingChecked = pendingInList.length > 0 && pendingInList.every(i => studentModalSelectedIds.includes(i.id))

          const selectedPendingItems = activeStudentModalGroup.pendingItems.filter(i => studentModalSelectedIds.includes(i.id))
          const selectedPointsTotal = selectedPendingItems.reduce((sum, i) => sum + (Number(i.poin_diajukan) || 0), 0)
          const allPendingPointsTotal = activeStudentModalGroup.pendingItems.reduce((sum, i) => sum + (Number(i.poin_diajukan) || 0), 0)
          const hasSelected = selectedPendingItems.length > 0
          const pointsToAdd = hasSelected ? selectedPointsTotal : allPendingPointsTotal
          const itemsToAddCount = hasSelected ? selectedPendingItems.length : activeStudentModalGroup.pendingItems.length
          const currentTotalPoin = studentModalPointSummary?.totalPoin
          const projectedTotalPoin = typeof currentTotalPoin === 'number' ? currentTotalPoin + pointsToAdd : null

          const liveDetailItem = studentModalDetailItem
            ? (activeStudentModalGroup.allHistory.find(i => i.id === studentModalDetailItem.id) || studentModalDetailItem)
            : null
          const sameCatalogAll = liveDetailItem ? (studentCatalogMap[getCatalogKey(liveDetailItem)] || []) : []
          const prevSameCatalog = liveDetailItem ? sameCatalogAll.filter(x => x.id !== liveDetailItem.id) : []
          const activeFile = detailEvidenceList[detailEvidenceIdx] || null

          const renderStatusDot = (s) => {
            if (s === 'pending') return <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700"><span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />Menunggu</span>
            if (s === 'disetujui') return <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />Disetujui</span>
            if (s === 'revisi') return <span className="inline-flex items-center gap-1.5 font-semibold text-blue-700"><span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />Revisi</span>
            if (s === 'ditolak') return <span className="inline-flex items-center gap-1.5 font-semibold text-red-700"><span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />Ditolak</span>
            return <span className="font-semibold text-slate-600">{s}</span>
          }

          return (
            <div
              onClick={() => !studentModalProcessing && setStudentModalNisn(null)}
              className="fixed inset-0 z-[9997] bg-black/60 flex items-center justify-center p-2.5 sm:p-5 animate-fade-in"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className={`bg-white rounded-2xl border border-slate-200 shadow-2xl w-full flex flex-col overflow-hidden transition-all duration-200 ${
                  liveDetailItem ? 'max-w-[96vw] xl:max-w-[1380px] h-[88vh]' : 'max-w-2xl max-h-[88vh]'
                }`}
              >
                {/* Header Clean: Identitas Murid + Ringkasan Poin Live + Switcher Murid */}
                <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-4 shrink-0 flex-wrap">
                  {/* Identitas Murid */}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-[15px] font-bold text-slate-900 truncate tracking-tight">
                        {activeStudentModalGroup.nama_siswa}
                      </h3>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold shrink-0">
                        {activeStudentModalGroup.kelas}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      NISN <span className="font-mono text-slate-600">{activeStudentModalGroup.nisn}</span>
                      <span className="mx-1.5 text-slate-300">•</span>
                      <span>{activeStudentModalGroup.pendingItems.length} Menunggu</span>
                      <span className="mx-1.5 text-slate-300">•</span>
                      <span>{activeStudentModalGroup.approvedCount} Disetujui</span>
                    </p>
                  </div>

                  {/* Ringkasan Poin Siswa & Poin yang Akan Ditambahkan (Live) */}
                  <div className="inline-flex items-stretch bg-slate-50 border border-slate-200 rounded-xl divide-x divide-slate-200 overflow-hidden shrink-0">
                    <div className="px-3.5 py-1.5 flex flex-col justify-center">
                      <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Poin Saat Ini</span>
                      <span className="text-sm font-extrabold text-slate-900 tabular-nums leading-tight mt-0.5">
                        {studentModalPointSummary?.loading && currentTotalPoin === undefined ? '...' : (currentTotalPoin ?? '—')}
                      </span>
                    </div>
                    <div className="px-3.5 py-1.5 flex flex-col justify-center">
                      <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                        {hasSelected ? `Terpilih (${itemsToAddCount})` : `Menunggu (${itemsToAddCount})`}
                      </span>
                      <span className={`text-sm font-extrabold tabular-nums leading-tight mt-0.5 ${pointsToAdd > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                        +{pointsToAdd}
                      </span>
                    </div>
                    <div className="px-3.5 py-1.5 flex flex-col justify-center bg-white">
                      <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Total Baru</span>
                      <span className={`text-sm font-extrabold tabular-nums leading-tight mt-0.5 ${pointsToAdd > 0 ? 'text-emerald-700' : 'text-slate-800'}`}>
                        {projectedTotalPoin ?? '—'}
                      </span>
                    </div>
                  </div>

                  {/* Navigasi Murid & Kontrol */}
                  <div className="flex items-center gap-2 shrink-0">
                    {studentGroups.length > 0 && (studentGroups.length > 1 || !isCurrentInFilteredGroups) && (
                      <div className="inline-flex items-center bg-slate-50 border border-slate-200 rounded-xl p-0.5">
                        <button
                          type="button"
                          disabled={studentModalProcessing}
                          onClick={() => stepStudentModal(-1)}
                          title="Murid Sebelumnya"
                          className="w-7 h-7 rounded-lg hover:bg-white hover:shadow-2xs text-slate-700 flex items-center justify-center cursor-pointer transition-all disabled:opacity-40"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
                        </button>
                        <span className="px-2 text-[11px] font-bold text-slate-600 tabular-nums select-none">
                          {!isCurrentInFilteredGroups
                            ? `Selesai · ${studentGroups.length} tersisa`
                            : `${activeStudentModalIdx + 1} / ${stableNavOrder.length}`}
                        </span>
                        <button
                          type="button"
                          disabled={studentModalProcessing}
                          onClick={() => stepStudentModal(1)}
                          title="Murid Berikutnya"
                          className="w-7 h-7 rounded-lg hover:bg-white hover:shadow-2xs text-slate-700 flex items-center justify-center cursor-pointer transition-all disabled:opacity-40"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                        </button>
                      </div>
                    )}

                    {liveDetailItem && (
                      <button
                        type="button"
                        disabled={studentModalProcessing}
                        onClick={() => setStudentModalDetailItem(null)}
                        className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 text-xs font-semibold cursor-pointer transition-colors"
                      >
                        Sembunyikan Detail
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={studentModalProcessing}
                      onClick={() => setStudentModalNisn(null)}
                      title="Tutup"
                      className="w-8 h-8 rounded-xl hover:bg-slate-100 text-slate-500 hover:text-slate-900 font-bold text-sm flex items-center justify-center cursor-pointer shrink-0 transition-colors"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                {/* Body: 3 Kolom Proporsional (Daftar Kiri | Bukti Tengah | Detail & Aksi Kanan) */}
                <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
                  {/* KOLOM 1 (KIRI): DAFTAR PENGAJUAN RINGKAS */}
                  <div
                    className={`flex flex-col min-h-0 bg-white ${
                      liveDetailItem
                        ? 'w-full lg:w-[340px] xl:w-[360px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 max-h-[32vh] lg:max-h-none'
                        : 'w-full flex-1'
                    }`}
                  >
                    {/* Segmented Filter Tabs */}
                    <div className="px-3.5 py-2.5 border-b border-slate-200 bg-white shrink-0">
                      <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl">
                        {[
                          { id: 'all', label: `Semua (${activeStudentModalGroup.allHistory.length})` },
                          { id: 'pending', label: `Menunggu (${activeStudentModalGroup.pendingItems.length})` },
                          { id: 'disetujui', label: `Disetujui (${activeStudentModalGroup.approvedCount})` }
                        ].map(tab => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setStudentModalFilter(tab.id)}
                            className={`py-1.5 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer truncate ${
                              studentModalFilter === tab.id
                                ? 'bg-white text-slate-900 shadow-2xs'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Bar Pilih Semua Menunggu */}
                    {!readOnly && pendingInList.length > 0 && (
                      <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] shrink-0">
                        <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={allPendingChecked}
                            onChange={() => {
                              if (allPendingChecked) setStudentModalSelectedIds([])
                              else setStudentModalSelectedIds(pendingInList.map(i => i.id))
                            }}
                            className="w-3.5 h-3.5 rounded border-slate-300 text-slate-900 cursor-pointer"
                          />
                          <span>Pilih semua menunggu ({pendingInList.length})</span>
                        </label>
                        {hasSelected && (
                          <span className="font-bold text-emerald-700 tabular-nums">
                            {selectedPendingItems.length} dipilih (+{selectedPointsTotal})
                          </span>
                        )}
                      </div>
                    )}

                    {/* Daftar Baris Bersih (2 Baris Rapi, Tanpa Tombol Berlebihan) */}
                    <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                      {modalList.length === 0 ? (
                        <div className="p-8 text-center space-y-3">
                          <div className="w-10 h-10 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto text-sm font-bold">
                            ✓
                          </div>
                          <div>
                            <p className="text-xs font-bold text-slate-700">
                              {studentModalFilter === 'pending'
                                ? 'Semua pengajuan menunggu murid ini selesai!'
                                : 'Tidak ada pengajuan pada filter ini.'}
                            </p>
                            {studentModalFilter === 'pending' && nextPendingStudentGroup && (
                              <p className="text-[11px] text-slate-500 mt-1">
                                Berikutnya: <span className="font-semibold text-slate-700">{nextPendingStudentGroup.nama_siswa}</span> ({nextPendingStudentGroup.kelas}) • {nextPendingStudentGroup.pendingCount} Menunggu
                              </p>
                            )}
                          </div>
                          {studentModalFilter === 'pending' && nextPendingStudentGroup && (
                            <button
                              type="button"
                              disabled={studentModalProcessing}
                              onClick={() => switchStudentByNisn(nextPendingStudentGroup.nisn)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer transition-colors"
                            >
                              <span>Lanjut ke Murid Berikutnya</span>
                              <span>→</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        modalList.map(item => {
                          const sameList = studentCatalogMap[getCatalogKey(item)] || []
                          const isRepeat = sameList.length > 1
                          const isPending = item.status === 'pending'
                          const isChecked = studentModalSelectedIds.includes(item.id)
                          const isActiveDetail = liveDetailItem?.id === item.id
                          return (
                            <div
                              key={item.id}
                              onClick={() => setStudentModalDetailItem(item)}
                              className={`px-3.5 py-3 flex items-start gap-2.5 cursor-pointer transition-colors border-l-[3px] ${
                                isActiveDetail
                                  ? 'bg-slate-100/90 border-l-slate-900'
                                  : isRepeat
                                    ? 'bg-white hover:bg-slate-50 border-l-violet-400'
                                    : 'bg-white hover:bg-slate-50 border-l-transparent'
                              }`}
                            >
                              {!readOnly && (
                                <input
                                  type="checkbox"
                                  disabled={!isPending || studentModalProcessing}
                                  checked={isChecked}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={() => {
                                    setStudentModalSelectedIds(prev =>
                                      prev.includes(item.id) ? prev.filter(id => id !== item.id) : [...prev, item.id]
                                    )
                                  }}
                                  className="w-3.5 h-3.5 mt-0.5 rounded border-slate-300 text-slate-900 cursor-pointer disabled:opacity-25 shrink-0"
                                />
                              )}

                              <div className="min-w-0 flex-1">
                                {/* Baris 1: Judul Kegiatan + Nilai Poin rata kanan */}
                                <div className="flex items-start justify-between gap-2">
                                  <p className={`text-[12.5px] leading-snug line-clamp-1 ${isActiveDetail ? 'font-bold text-slate-950' : 'font-semibold text-slate-800'}`}>
                                    {item.jenis}
                                  </p>
                                  <span className="text-xs font-extrabold text-emerald-700 tabular-nums shrink-0">
                                    +{item.poin_diajukan}
                                  </span>
                                </div>

                                {/* Baris 2: Status Dot + Tanggal + Lampiran + Tag Berulang */}
                                <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-slate-500">
                                  <div className="flex items-center gap-2 min-w-0 truncate">
                                    {renderStatusDot(item.status)}
                                    <span className="text-slate-300">·</span>
                                    <span>
                                      {item.tanggal_kegiatan
                                        ? new Date(item.tanggal_kegiatan).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
                                        : new Date(item.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                                    </span>
                                    {item.bukti_files?.length > 0 && (
                                      <span className="text-slate-400">· 📎 {item.bukti_files.length}</span>
                                    )}
                                  </div>
                                  {isRepeat && (
                                    <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px] font-bold shrink-0">
                                      Berulang {sameList.length}x
                                    </span>
                                  )}
                                </div>
                              </div>

                              {!liveDetailItem && (
                                <svg className="w-4 h-4 text-slate-300 self-center shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                              )}
                            </div>
                          )
                        })
                      )}
                    </div>

                    {/* Footer Kiri: Aksi Massal (atau Tombol Lanjut ke Murid Berikutnya jika 0 Menunggu) */}
                    {!readOnly && activeStudentModalGroup.pendingItems.length > 0 ? (
                      <div className="p-3 bg-slate-50 border-t border-slate-200 space-y-2 shrink-0">
                        {hasSelected ? (
                          <>
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-bold text-slate-700">
                                Aksi untuk {selectedPendingItems.length} pengajuan terpilih
                              </span>
                              <button
                                type="button"
                                disabled={studentModalProcessing}
                                onClick={() => {
                                  setStudentModalSelectedIds([])
                                  setStudentModalBatchCatatan('')
                                }}
                                className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                              >
                                Batal pilih
                              </button>
                            </div>

                            <textarea
                              rows={2}
                              value={studentModalBatchCatatan}
                              onChange={e => setStudentModalBatchCatatan(e.target.value)}
                              disabled={studentModalProcessing}
                              placeholder={`Tulis catatan bersama untuk ${selectedPendingItems.length} pengajuan terpilih (wajib utk Revisi/Tolak)...`}
                              className="w-full px-2.5 py-2 bg-white border border-slate-200 focus:border-slate-400 rounded-xl text-[11.5px] text-slate-800 outline-none resize-none transition-colors"
                            />

                            <button
                              type="button"
                              disabled={studentModalProcessing}
                              onClick={() => handleStudentModalBatchAction(selectedPendingItems, 'setujui', studentModalBatchCatatan)}
                              className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors tabular-nums"
                            >
                              {studentModalProcessing ? 'Memproses...' : `✓ Setujui ${selectedPendingItems.length} Terpilih (+${selectedPointsTotal} Poin)`}
                            </button>

                            <div className="grid grid-cols-3 gap-1.5">
                              <button
                                type="button"
                                disabled={studentModalProcessing}
                                onClick={() => handleStudentModalBatchAction(selectedPendingItems, 'revisi', studentModalBatchCatatan)}
                                className="py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold rounded-xl text-[11px] cursor-pointer transition-colors disabled:opacity-50"
                              >
                                Revisi ({selectedPendingItems.length})
                              </button>
                              <button
                                type="button"
                                disabled={studentModalProcessing}
                                onClick={() => handleStudentModalBatchAction(selectedPendingItems, 'tolak', studentModalBatchCatatan)}
                                className="py-1.5 bg-white hover:bg-red-50 border border-red-200 text-red-700 font-semibold rounded-xl text-[11px] cursor-pointer transition-colors disabled:opacity-50"
                              >
                                Tolak ({selectedPendingItems.length})
                              </button>
                              <button
                                type="button"
                                disabled={studentModalProcessing}
                                onClick={() => handleStudentModalBatchAction(selectedPendingItems, 'spam', studentModalBatchCatatan)}
                                className="py-1.5 bg-white hover:bg-amber-50 border border-amber-200 text-amber-700 font-semibold rounded-xl text-[11px] cursor-pointer transition-colors disabled:opacity-50"
                              >
                                Spam ({selectedPendingItems.length})
                              </button>
                            </div>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={studentModalProcessing}
                            onClick={() => handleStudentModalBatchAction(activeStudentModalGroup.pendingItems, 'setujui', '')}
                            className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors tabular-nums"
                          >
                            {studentModalProcessing ? 'Memproses...' : `✓ Setujui Semua Menunggu (${activeStudentModalGroup.pendingItems.length} · +${allPendingPointsTotal} Poin)`}
                          </button>
                        )}
                      </div>
                    ) : nextPendingStudentGroup ? (
                      <div className="p-3 bg-slate-50 border-t border-slate-200 shrink-0">
                        <button
                          type="button"
                          disabled={studentModalProcessing}
                          onClick={() => switchStudentByNisn(nextPendingStudentGroup.nisn)}
                          className="w-full py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors flex items-center justify-between gap-2"
                        >
                          <span className="truncate">Lanjut: {nextPendingStudentGroup.nama_siswa}</span>
                          <span className="shrink-0 text-slate-300 font-semibold">
                            {nextPendingStudentGroup.pendingCount} Menunggu →
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {/* KOLOM 2 (TENGAH): PRATINJAU BUKTI FOTO / DOKUMEN */}
                  {liveDetailItem && (
                    <div className="flex-1 min-w-0 bg-slate-100/80 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-[240px]">
                      <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Bukti Pengajuan ({detailEvidenceList.length})
                        </span>
                        {activeFile?.url && (
                          <a
                            href={activeFile.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] font-semibold text-slate-600 hover:text-slate-950 hover:underline"
                          >
                            Buka Penuh ↗
                          </a>
                        )}
                      </div>

                      <div className="flex-1 min-h-0 p-4 flex items-center justify-center overflow-hidden">
                        {detailEvidenceLoading ? (
                          <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
                        ) : !activeFile ? (
                          <div className="text-center space-y-1.5">
                            <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto text-slate-400 text-lg">
                              🖼️
                            </div>
                            <p className="text-xs text-slate-500 font-medium">Tidak ada bukti dilampirkan</p>
                          </div>
                        ) : activeFile.type === 'link' ? (
                          <div className="p-6 bg-white border border-slate-200 rounded-2xl text-center space-y-3 max-w-sm">
                            <div className="text-2xl">🔗</div>
                            <p className="text-xs font-mono text-slate-700 break-all bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                              {activeFile.url}
                            </p>
                            <a
                              href={activeFile.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-block px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold"
                            >
                              Buka Tautan Bukti ↗
                            </a>
                          </div>
                        ) : activeFile.type?.startsWith('image/') && activeFile.url ? (
                          <img
                            src={activeFile.url}
                            alt={activeFile.name}
                            className="max-w-full max-h-full object-contain rounded-xl border border-slate-200 bg-white shadow-xs"
                          />
                        ) : activeFile.url ? (
                          <iframe
                            src={activeFile.url}
                            title={activeFile.name}
                            className="w-full h-full rounded-xl border border-slate-200 bg-white"
                          />
                        ) : (
                          <p className="text-xs text-rose-500 font-semibold">Gagal memuat pratinjau file.</p>
                        )}
                      </div>

                      {detailEvidenceList.length > 1 && (
                        <div className="px-4 py-2.5 bg-white border-t border-slate-200 flex items-center justify-center gap-1.5 flex-wrap shrink-0">
                          {detailEvidenceList.map((f, idx) => {
                            const mapelTag = f.name?.startsWith('#') ? f.name.split(' - ')[0] : `Bukti ${idx + 1}`
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => setDetailEvidenceIdx(idx)}
                                className={`px-3 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                                  detailEvidenceIdx === idx
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                {mapelTag}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* KOLOM 3 (KANAN): DETAIL PENGAJUAN, RIWAYAT KATALOG SAMA & FOOTER AKSI */}
                  {liveDetailItem && (
                    <div className="w-full lg:w-[370px] xl:w-[410px] shrink-0 bg-white flex flex-col min-h-0">
                      <div className="flex-1 overflow-y-auto p-5 space-y-5">
                        {/* Header Detail Terpadu */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-bold uppercase tracking-wider text-slate-400 truncate">
                              {liveDetailItem.kategori || 'Umum'}
                            </span>
                            <div className="shrink-0">{renderStatusDot(liveDetailItem.status)}</div>
                          </div>

                          <div className="flex items-start justify-between gap-3">
                            <h4 className="text-[15px] font-bold text-slate-900 leading-snug">
                              {liveDetailItem.jenis}
                            </h4>
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-extrabold shrink-0 tabular-nums">
                              +{liveDetailItem.poin_diajukan} Poin
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <p className="text-[11px] text-slate-500">
                              Tanggal kegiatan: <span className="font-semibold text-slate-700">{liveDetailItem.tanggal_kegiatan ? new Date(liveDetailItem.tanggal_kegiatan).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}</span>
                            </p>
                            {!readOnly && liveDetailItem.status !== 'disetujui' && positiveCatalogList.length > 0 && (
                              <button
                                type="button"
                                disabled={catalogUpdating || studentModalProcessing}
                                onClick={() => {
                                  if (catalogEditTargetId === liveDetailItem.id) {
                                    setCatalogEditTargetId(null)
                                    setCatalogSearch('')
                                  } else {
                                    setCatalogEditTargetId(liveDetailItem.id)
                                    setCatalogSearch('')
                                  }
                                }}
                                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer transition-colors"
                              >
                                {catalogEditTargetId === liveDetailItem.id ? 'Batal Ubah' : 'Ubah Katalog'}
                              </button>
                            )}
                          </div>

                          {/* Panel Inline Ubah Katalog Pengajuan */}
                          {catalogEditTargetId === liveDetailItem.id && (
                            <div className="p-3 rounded-xl bg-slate-50 border border-slate-300 space-y-2 animate-fade-in">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                                  Pilih Katalog Pengganti (Poin Otomatis Ikut Berubah)
                                </span>
                              </div>
                              <input
                                type="text"
                                autoFocus
                                value={catalogSearch}
                                onChange={e => setCatalogSearch(e.target.value)}
                                placeholder="Cari katalog (mis. juara 1, antar kelas, OSIS)..."
                                className="w-full px-3 py-1.5 bg-white border border-slate-200 focus:border-slate-400 rounded-lg text-xs text-slate-800 outline-none"
                              />
                              <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 bg-white border border-slate-200 rounded-lg">
                                {filteredPositiveCatalogs.length === 0 ? (
                                  <p className="p-3 text-center text-[11px] text-slate-400">Katalog tidak ditemukan.</p>
                                ) : (
                                  filteredPositiveCatalogs.map(cat => {
                                    const isCurrent = cat.id === liveDetailItem.catalog_id || (cat.kode && cat.kode === liveDetailItem.kode_katalog)
                                    return (
                                      <button
                                        key={cat.id}
                                        type="button"
                                        disabled={catalogUpdating}
                                        onClick={() => handleChangeSubmissionCatalog(liveDetailItem, cat)}
                                        className={`w-full px-3 py-2 text-left flex items-start justify-between gap-2 transition-colors cursor-pointer disabled:opacity-50 ${
                                          isCurrent ? 'bg-slate-100' : 'hover:bg-slate-50'
                                        }`}
                                      >
                                        <div className="min-w-0 flex-1">
                                          <p className="text-xs font-semibold text-slate-800 leading-snug">{cat.jenis}</p>
                                          <p className="text-[10px] text-slate-400 truncate mt-0.5">{cat.kategori}</p>
                                        </div>
                                        <span className="text-[11px] font-extrabold text-emerald-700 tabular-nums shrink-0 mt-0.5">
                                          +{cat.poin}
                                        </span>
                                      </button>
                                    )
                                  })
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Keterangan Siswa */}
                        <div className="space-y-1.5">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Keterangan Siswa
                          </p>
                          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-[13px] text-slate-700 leading-relaxed whitespace-pre-line">
                            {liveDetailItem.alasan || '-'}
                          </div>
                        </div>

                        {/* Riwayat Katalog Sama (Bisa Diklik untuk Buka & Validasi) */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Riwayat Katalog Sama ({prevSameCatalog.length})
                            </p>
                            {prevSameCatalog.length > 0 && (
                              <span className="text-[10px] text-slate-400">Klik untuk buka</span>
                            )}
                          </div>

                          {prevSameCatalog.length === 0 ? (
                            <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-xs font-medium">
                              Pengajuan pertama untuk butir katalog ini.
                            </div>
                          ) : (
                            <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                              {prevSameCatalog.map(prev => (
                                <div
                                  key={prev.id}
                                  onClick={() => setStudentModalDetailItem(prev)}
                                  className="p-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-slate-300 flex items-center justify-between gap-2.5 text-[11px] cursor-pointer transition-colors"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                      {renderStatusDot(prev.status)}
                                      <span className="text-slate-300">·</span>
                                      <span className="text-slate-500">
                                        {prev.tanggal_kegiatan ? new Date(prev.tanggal_kegiatan).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) : new Date(prev.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                                      </span>
                                      {prev.bukti_files?.length > 0 && (
                                        <span className="text-slate-400">· 📎 {prev.bukti_files.length}</span>
                                      )}
                                    </div>
                                    <p className="text-slate-700 truncate mt-1">{prev.alasan}</p>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {!readOnly && prev.status === 'pending' && (
                                      <button
                                        type="button"
                                        disabled={studentModalProcessing}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          handleStudentDetailAction(prev, 'setujui', true)
                                        }}
                                        className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                                      >
                                        ✓ Setujui
                                      </button>
                                    )}
                                    <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Catatan Guru */}
                        {!readOnly && (
                          <div className="space-y-1.5">
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                              Catatan Guru <span className="normal-case font-normal">(wajib untuk Revisi / Tolak)</span>
                            </label>
                            <textarea
                              rows={2}
                              value={detailCatatan}
                              onChange={e => setDetailCatatan(e.target.value)}
                              placeholder="Tulis catatan singkat jika perlu revisi atau penolakan..."
                              className="w-full px-3 py-2 bg-slate-50 focus:bg-white border border-slate-200 focus:border-slate-400 rounded-xl text-xs text-slate-800 outline-none resize-none transition-colors"
                            />
                          </div>
                        )}
                      </div>

                      {/* Footer Aksi Kanan (Anchored Clean, Hierarki Warna Tenang) */}
                      {!readOnly && (
                        <div className="p-4 bg-slate-50 border-t border-slate-200 space-y-2 shrink-0">
                          {liveDetailItem.status === 'disetujui' ? (
                            <div className="w-full py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold rounded-xl text-xs text-center">
                              ✓ Sudah Disetujui (+{liveDetailItem.poin_diajukan} Poin)
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={studentModalProcessing}
                              onClick={() => handleStudentDetailAction(liveDetailItem, 'setujui')}
                              className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer"
                            >
                              {studentModalProcessing ? 'Memproses...' : `✓ Setujui (+${liveDetailItem.poin_diajukan} Poin)`}
                            </button>
                          )}
                          <div className="grid grid-cols-3 gap-2">
                            <button
                              type="button"
                              disabled={studentModalProcessing}
                              onClick={() => handleStudentDetailAction(liveDetailItem, 'revisi')}
                              className="py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold rounded-xl text-xs cursor-pointer transition-colors"
                            >
                              Revisi
                            </button>
                            <button
                              type="button"
                              disabled={studentModalProcessing}
                              onClick={() => handleStudentDetailAction(liveDetailItem, 'tolak')}
                              className="py-2 bg-white hover:bg-red-50 border border-red-200 text-red-700 font-semibold rounded-xl text-xs cursor-pointer transition-colors"
                            >
                              Tolak
                            </button>
                            <button
                              type="button"
                              disabled={studentModalProcessing}
                              onClick={() => handleStudentDetailAction(liveDetailItem, 'spam')}
                              className="py-2 bg-white hover:bg-amber-50 border border-amber-200 text-amber-700 font-semibold rounded-xl text-xs cursor-pointer transition-colors"
                            >
                              Spam
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })(),
        document.body
      )}

      {/* ─── MODE REVIEW KILAT MODAL (FLAT SOLID, FOTO LANGSUNG TERBUKA + RIWAYAT KATALOG SAMA) ─── */}
      {quickReviewOpen && createPortal(
        <div
          onClick={() => { if (!quickSaving) { setQuickSelectedOverride(null); setQuickReviewOpen(false) } }}
          className="fixed inset-0 z-[9998] bg-black/65 flex items-center justify-center p-3 sm:p-5 animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Top Bar */}
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 text-xs font-black shrink-0">
                  ⚡ Review Kilat
                </span>
                {quickSelectedOverride ? (
                  <button
                    type="button"
                    onClick={() => setQuickSelectedOverride(null)}
                    className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold cursor-pointer shrink-0"
                  >
                    ← Kembali ke Antrean
                  </button>
                ) : quickPendingQueue.length > 0 && activeQuickItem ? (
                  <p className="text-xs sm:text-sm font-bold truncate">
                    Antrean {Math.min(quickReviewIndex + 1, quickPendingQueue.length)} dari {quickPendingQueue.length} Menunggu
                  </p>
                ) : (
                  <p className="text-xs sm:text-sm font-bold">Semua Pengajuan Selesai Direview!</p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {quickPendingQueue.length > 1 && (
                  <>
                    <button
                      type="button"
                      disabled={quickSaving}
                      onClick={() => { setQuickSelectedOverride(null); setQuickReviewIndex(i => (i - 1 + quickPendingQueue.length) % quickPendingQueue.length) }}
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
                    >
                      ← Sebelumnya
                    </button>
                    <button
                      type="button"
                      disabled={quickSaving}
                      onClick={() => { setQuickSelectedOverride(null); setQuickReviewIndex(i => (i + 1) % quickPendingQueue.length) }}
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold cursor-pointer"
                    >
                      Lewati →
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => { setQuickSelectedOverride(null); setQuickReviewOpen(false) }}
                  className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 font-bold text-sm flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            {!activeQuickItem ? (
              <div className="p-12 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 font-black text-2xl flex items-center justify-center mx-auto">
                  ✓
                </div>
                <h3 className="text-lg font-extrabold text-slate-900">Antrean Menunggu Sudah Habis!</h3>
                <p className="text-xs text-slate-500">Semua pengajuan poin yang menunggu review telah diproses.</p>
                <button
                  type="button"
                  onClick={() => setQuickReviewOpen(false)}
                  className="px-5 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            ) : (() => {
              const sameCatalogAll = studentCatalogMap[getCatalogKey(activeQuickItem)] || []
              const prevSameCatalog = sameCatalogAll.filter(x => x.id !== activeQuickItem.id)
              const activeFile = quickEvidenceList[quickEvidenceIdx] || null

              return (
                <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 min-h-0">
                  {/* Kolom Kiri: Preview Bukti Langsung Terbuka */}
                  <div className="lg:col-span-7 bg-slate-100 border-b lg:border-b-0 lg:border-r border-slate-200 p-4 flex flex-col gap-3 min-h-[300px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Bukti Pengajuan ({quickEvidenceList.length})
                      </span>
                      {activeFile?.url && (
                        <a
                          href={activeFile.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-bold text-slate-700 hover:text-slate-950 underline"
                        >
                          Buka Penuh ↗
                        </a>
                      )}
                    </div>

                    <div className="flex-1 bg-white border border-slate-200 rounded-xl flex items-center justify-center overflow-hidden min-h-[260px] max-h-[55vh] p-2">
                      {quickEvidenceLoading ? (
                        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
                      ) : !activeFile ? (
                        <p className="text-xs text-slate-400 font-semibold">Tidak ada file bukti dilampirkan.</p>
                      ) : activeFile.type === 'link' ? (
                        <div className="p-6 text-center space-y-3 max-w-sm">
                          <div className="text-3xl">🔗</div>
                          <p className="text-xs font-mono text-slate-700 break-all bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                            {activeFile.url}
                          </p>
                          <a
                            href={activeFile.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-block px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold"
                          >
                            Buka Tautan Bukti ↗
                          </a>
                        </div>
                      ) : activeFile.type?.startsWith('image/') && activeFile.url ? (
                        <img
                          src={activeFile.url}
                          alt={activeFile.name}
                          className="max-w-full max-h-[52vh] object-contain rounded-lg"
                        />
                      ) : activeFile.url ? (
                        <iframe
                          src={activeFile.url}
                          title={activeFile.name}
                          className="w-full h-[50vh] rounded-lg border-0"
                        />
                      ) : (
                        <p className="text-xs text-rose-500 font-semibold">Gagal memuat pratinjau file.</p>
                      )}
                    </div>

                    {quickEvidenceList.length > 1 && (
                      <div className="flex gap-1.5 flex-wrap">
                        {quickEvidenceList.map((f, idx) => {
                          const mapelTag = f.name?.startsWith('#') ? f.name.split(' - ')[0] : `Bukti ${idx + 1}`
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setQuickEvidenceIdx(idx)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                quickEvidenceIdx === idx
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                              }`}
                            >
                              {f.type === 'link' ? '🔗' : f.type?.startsWith('image/') ? '🖼️' : '📄'} {mapelTag}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* Kolom Kanan: Rincian, Deteksi Katalog Berulang, & Tombol Aksi Cepat */}
                  <div className="lg:col-span-5 p-5 flex flex-col justify-between gap-4 bg-white">
                    <div className="space-y-3.5 text-xs">
                      {/* Header Murid & Poin */}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-extrabold text-slate-900">{activeQuickItem.nama_siswa}</h3>
                            <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-800 text-[10px] font-extrabold">
                              {activeQuickItem.kelas}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 font-mono mt-0.5">NISN: {activeQuickItem.nisn}</p>
                        </div>
                        <span className="px-2.5 py-1 rounded-xl bg-emerald-600 text-white text-xs font-black shrink-0">
                          +{activeQuickItem.poin_diajukan} Poin
                        </span>
                      </div>

                      {/* Katalog & Alasan */}
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600">
                            {activeQuickItem.kategori || 'Umum'}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-semibold text-slate-500">
                              Kegiatan: {activeQuickItem.tanggal_kegiatan ? new Date(activeQuickItem.tanggal_kegiatan).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}
                            </span>
                            {!readOnly && activeQuickItem.status !== 'disetujui' && positiveCatalogList.length > 0 && (
                              <button
                                type="button"
                                disabled={catalogUpdating || quickSaving}
                                onClick={() => {
                                  if (catalogEditTargetId === activeQuickItem.id) {
                                    setCatalogEditTargetId(null)
                                    setCatalogSearch('')
                                  } else {
                                    setCatalogEditTargetId(activeQuickItem.id)
                                    setCatalogSearch('')
                                  }
                                }}
                                className="px-2 py-0.5 rounded-md bg-white hover:bg-slate-200 border border-slate-300 text-slate-700 text-[10px] font-bold cursor-pointer"
                              >
                                {catalogEditTargetId === activeQuickItem.id ? 'Batal' : 'Ubah Katalog'}
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="font-extrabold text-slate-900 text-sm leading-snug">{activeQuickItem.jenis}</p>
                        {catalogEditTargetId === activeQuickItem.id && (
                          <div className="p-2.5 rounded-xl bg-white border border-slate-300 space-y-2 mt-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={catalogSearch}
                              onChange={e => setCatalogSearch(e.target.value)}
                              placeholder="Cari katalog pengganti..."
                              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 outline-none"
                            />
                            <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                              {filteredPositiveCatalogs.map(cat => (
                                <button
                                  key={cat.id}
                                  type="button"
                                  disabled={catalogUpdating}
                                  onClick={() => handleChangeSubmissionCatalog(activeQuickItem, cat)}
                                  className="w-full px-2.5 py-1.5 text-left flex items-start justify-between gap-2 hover:bg-slate-50 cursor-pointer"
                                >
                                  <span className="text-[11px] font-semibold text-slate-800 leading-snug">{cat.jenis}</span>
                                  <span className="text-[11px] font-extrabold text-emerald-700 shrink-0">+{cat.poin}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        <p className="text-slate-700 leading-relaxed pt-1 border-t border-slate-200 whitespace-pre-line">{activeQuickItem.alasan}</p>
                      </div>

                      {/* Box Cek Riwayat Katalog Sama oleh Murid Ini (Flat Solid) */}
                      {prevSameCatalog.length === 0 ? (
                        <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-bold">
                          ✓ Baru pertama kali mengajukan butir katalog ini.
                        </div>
                      ) : (
                        <div className="p-3 rounded-xl bg-white border border-slate-300 border-l-4 border-l-slate-900 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-extrabold text-slate-900">
                              🔁 Pernah diajukan {prevSameCatalog.length}x sebelumnya
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setQuickSelectedOverride(null)
                                setQuickReviewOpen(false)
                                jumpToStudentHistory(activeQuickItem.nisn)
                              }}
                              className="text-[10px] font-bold text-slate-700 hover:underline cursor-pointer"
                            >
                              Lihat Semua →
                            </button>
                          </div>
                          <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                            {prevSameCatalog.map(prev => (
                              <div
                                key={prev.id}
                                onClick={() => setQuickSelectedOverride(prev)}
                                className="p-2 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 hover:border-slate-400 flex items-center justify-between gap-2 text-[11px] cursor-pointer transition-colors"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${statusColor(prev.status)}`}>
                                      {statusLabel(prev.status)}
                                    </span>
                                    <span className="text-[10px] text-slate-500 font-semibold">
                                      {prev.tanggal_kegiatan ? new Date(prev.tanggal_kegiatan).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }) : new Date(prev.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                                    </span>
                                    {prev.bukti_files?.length > 0 && (
                                      <span className="text-[10px] text-slate-400">📎 {prev.bukti_files.length}</span>
                                    )}
                                  </div>
                                  <p className="text-slate-700 truncate mt-0.5">{prev.alasan}</p>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {prev.status === 'pending' && (
                                    <button
                                      type="button"
                                      disabled={quickSaving}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        handleQuickReviewAction('setujui', prev)
                                      }}
                                      className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                                    >
                                      ✓ Setujui
                                    </button>
                                  )}
                                  <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 text-[10px] font-bold">
                                    Buka →
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Catatan Cepat */}
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Catatan Guru <span className="font-normal text-slate-400">(opsional untuk Setujui, wajib untuk Revisi/Tolak)</span>
                        </label>
                        <textarea
                          rows={2}
                          value={quickCatatan}
                          onChange={e => setQuickCatatan(e.target.value)}
                          placeholder="Tulis catatan singkat jika perlu revisi/tolak..."
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 outline-none focus:border-slate-900 resize-none"
                        />
                      </div>
                    </div>

                    {/* Tombol Aksi Cepat */}
                    <div className="space-y-2 pt-3 border-t border-slate-200">
                      {activeQuickItem.status === 'disetujui' ? (
                        <div className="w-full py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-extrabold rounded-xl text-xs text-center">
                          ✓ Sudah Disetujui (+{activeQuickItem.poin_diajukan} Poin)
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={quickSaving}
                          onClick={() => handleQuickReviewAction('setujui')}
                          className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold rounded-xl text-xs transition-colors cursor-pointer"
                        >
                          {quickSaving ? 'Memproses...' : `✓ Setujui (+${activeQuickItem.poin_diajukan} Poin)`}
                        </button>
                      )}
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          disabled={quickSaving}
                          onClick={() => handleQuickReviewAction('revisi')}
                          className="py-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold rounded-xl text-xs cursor-pointer"
                        >
                          ✏️ Revisi
                        </button>
                        <button
                          type="button"
                          disabled={quickSaving}
                          onClick={() => handleQuickReviewAction('tolak')}
                          className="py-2 bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs cursor-pointer"
                        >
                          ✕ Tolak
                        </button>
                        <button
                          type="button"
                          disabled={quickSaving}
                          onClick={() => handleQuickReviewAction('spam')}
                          className="py-2 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white font-bold rounded-xl text-xs cursor-pointer"
                        >
                          🚫 Spam
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })()}
          </div>
        </div>,
        document.body
      )}

      {/* ─── REVIEW MODAL (FLAT SOLID KHAS eBudiMulia) ─── */}
      {reviewModal && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-4 animate-fade-in" onClick={e => e.target === e.currentTarget && setReviewModal(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden border border-slate-200">
            {/* Modal header solid bersih */}
            <div className="px-5 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider border ${
                    reviewModal.mode === 'setujui' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                    reviewModal.mode === 'revisi' ? 'bg-amber-50 text-amber-800 border-amber-200' :
                    reviewModal.mode === 'spam' ? 'bg-orange-50 text-orange-800 border-orange-200' :
                    'bg-rose-50 text-rose-700 border-rose-200'
                  }`}>
                    {reviewModal.mode === 'setujui' ? 'Persetujuan' :
                     reviewModal.mode === 'revisi' ? 'Revisi' :
                     reviewModal.mode === 'spam' ? 'Spam' : 'Penolakan'}
                  </span>
                </div>
                <p className="text-slate-900 font-extrabold text-base">
                  {reviewModal.mode === 'setujui' ? 'Setujui Pengajuan Poin' :
                   reviewModal.mode === 'revisi' ? 'Minta Revisi ke Murid' :
                   reviewModal.mode === 'spam' ? 'Tandai sebagai Spam' : 'Tolak Pengajuan Poin'}
                </p>
                <p className="text-slate-500 text-xs truncate mt-0.5">{reviewModal.pengajuan.nama_siswa}</p>
              </div>
              <button
                type="button"
                onClick={() => setReviewModal(null)}
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm flex items-center justify-center cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Highlight Kategori & Poin di Modal Review */}
              <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-3 text-xs space-y-1.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                    <span>🏷️</span>
                    <span>Kategori: <strong>{reviewModal.pengajuan.kategori || 'Umum'}</strong></span>
                  </span>
                  <span className="text-[11px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                    +{reviewModal.pengajuan.poin_diajukan} Poin
                  </span>
                </div>
                <p className="font-bold text-slate-800 text-xs sm:text-sm">
                  {reviewModal.pengajuan.jenis}
                </p>
              </div>

              {reviewModal.mode === 'setujui' && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
                  <p className="text-emerald-800 font-bold text-sm mb-1">Konfirmasi Persetujuan</p>
                  <p className="text-emerald-700 text-xs">Poin <strong>+{reviewModal.pengajuan.poin_diajukan}</strong> akan ditambahkan ke rekap poin {reviewModal.pengajuan.nama_siswa} secara otomatis.</p>
                </div>
              )}

              {reviewModal.mode === 'revisi' && (
                <div className="space-y-3">
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-amber-800 text-xs">
                    Siswa dapat mengedit &amp; mengirim ulang pengajuan ini berdasarkan catatan &amp; lampiran dari Anda.
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Catatan / Instruksi Revisi <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      value={catatanReviewer}
                      onChange={e => setCatatanReviewer(e.target.value)}
                      placeholder="Contoh: Silakan upload foto bukti fisik sertifikat yang lebih jelas, atau isi form berikut..."
                      rows={3}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-amber-500 outline-none resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Lampiran File Dari Guru / Form <span className="text-slate-400 font-normal">(opsional)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <label className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer border border-slate-300 transition-colors inline-flex items-center gap-1.5">
                        <span>📎 Upload File / Template</span>
                        <input
                          type="file"
                          onChange={e => setReviewerAttachmentFile(e.target.files?.[0] || null)}
                          className="hidden"
                        />
                      </label>
                      {reviewerAttachmentFile && (
                        <div className="flex items-center gap-1 text-xs bg-indigo-50 text-indigo-700 px-2.5 py-1 rounded-lg border border-indigo-200 truncate max-w-[200px]">
                          <span className="truncate">{reviewerAttachmentFile.name}</span>
                          <button type="button" onClick={() => setReviewerAttachmentFile(null)} className="text-indigo-400 hover:text-red-600 font-bold ml-1">✕</button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {(reviewModal.mode === 'tolak' || reviewModal.mode === 'spam') && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Catatan / Alasan {reviewModal.mode === 'spam' ? 'Penandaan Spam' : 'Penolakan'} <span className="text-red-500">*</span>
                  </label>
                  <textarea value={catatanReviewer} onChange={e => setCatatanReviewer(e.target.value)}
                    placeholder={reviewModal.mode === 'spam' ? 'Contoh: Bukti tidak valid / pengajuan berulang tanpa dasar...' : 'Jelaskan alasan penolakan kepada siswa...'}
                    rows={3} className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none resize-none" />
                </div>
              )}

              {reviewModal.mode === 'spam' && (
                <div className="bg-orange-50 border border-orange-200 rounded-xl p-3">
                  <p className="text-orange-700 text-xs"><strong>Perhatian:</strong> Jika siswa ini sudah mencapai batas spam ({spamThreshold}x), mereka akan otomatis diblokir selama {spamBanDays} hari.</p>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button onClick={() => setReviewModal(null)} disabled={reviewSaving}
                  className="flex-1 py-2.5 border border-slate-200 text-slate-700 rounded-xl text-sm font-bold hover:bg-slate-50 transition-colors disabled:opacity-50">
                  Batal
                </button>
                <button onClick={handleReview} disabled={reviewSaving}
                  className={`flex-1 py-2.5 text-white rounded-xl text-sm font-bold transition-colors disabled:opacity-50 flex items-center justify-center gap-2 ${
                    reviewModal.mode === 'setujui' ? 'bg-emerald-600 hover:bg-emerald-700' :
                    reviewModal.mode === 'revisi' ? 'bg-amber-600 hover:bg-amber-700' :
                    reviewModal.mode === 'spam' ? 'bg-orange-500 hover:bg-orange-600' : 'bg-red-600 hover:bg-red-700'
                  }`}>
                  {reviewSaving ? <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : (
                    reviewModal.mode === 'setujui' ? 'Ya, Setujui' :
                    reviewModal.mode === 'revisi' ? 'Kirim Minta Revisi' :
                    reviewModal.mode === 'spam' ? 'Tandai Spam' : 'Tolak Pengajuan'
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Pop-up Preview Viewer Universal */}
      {previewModal && createPortal(
        <div className="fixed inset-0 z-[10000] bg-black/75 flex items-center justify-center p-3 sm:p-6 animate-fade-in" onClick={() => setPreviewModal(null)}>
          <div className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden animate-slide-up flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-base">{previewModal.type === 'link' ? '🔗' : previewModal.type?.startsWith('image/') ? '🖼️' : '📄'}</span>
                <p className="font-bold text-xs sm:text-sm truncate">{previewModal.name}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a href={previewModal.url} target="_blank" rel="noreferrer"
                  className="px-3 py-1 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-lg transition-colors flex items-center gap-1">
                  <span>Buka Tab Baru</span>
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
                </a>
                <button onClick={() => setPreviewModal(null)} className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white font-bold text-sm">✕</button>
              </div>
            </div>
            <div className="p-2 sm:p-4 flex-1 overflow-auto bg-slate-100 flex items-center justify-center min-h-[300px]">
              {previewModal.type === 'link' ? (
                <div className="bg-white p-6 rounded-2xl shadow-sm max-w-md text-center space-y-4">
                  <div className="w-14 h-14 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center mx-auto text-2xl">🔗</div>
                  <div>
                    <p className="font-bold text-slate-800 text-sm">Tautan Pendukung</p>
                    <p className="text-xs text-indigo-600 mt-1 break-all font-mono bg-slate-50 p-2 rounded-lg border border-slate-200">{previewModal.url}</p>
                  </div>
                  <a href={previewModal.url} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all">
                    Kunjungi Tautan
                  </a>
                </div>
              ) : previewModal.type?.startsWith('image/') ? (
                <img src={previewModal.url} alt={previewModal.name} className="max-w-full max-h-[75vh] rounded-lg object-contain shadow-md"/>
              ) : (
                <iframe src={previewModal.url} title={previewModal.name} className="w-full h-[75vh] rounded-xl border border-slate-200 bg-white"/>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
