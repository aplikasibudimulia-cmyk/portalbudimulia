import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { showLocalNotif } from '../utils/pushNotif'
import { savePengajuanDraft, loadPengajuanDraft, clearPengajuanDraft } from '../utils/pengajuanDraftStore'

// ─── Helper deteksi tipe file (termasuk foto langsung dari kamera HP) ───
function isImageFile(file) {
  if (!file) return false
  if (file.type && file.type.startsWith('image/')) return true
  return /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name || '')
}

function isAllowedFile(file) {
  if (!file) return false
  if (isImageFile(file)) return true
  if (ALLOWED_TYPES.includes(file.type)) return true
  return /\.(pdf|docx?)$/i.test(file.name || '')
}

// ─── Kompresi gambar via Canvas (tanpa library eksternal) ───
async function compressImage(file, maxBytes = 1024 * 1024) {
  if (!isImageFile(file) || file.size <= maxBytes) return file
  return new Promise(resolve => {
    const reader = new FileReader()
    reader.onerror = () => resolve(file)
    reader.onload = e => {
      const img = new Image()
      img.onerror = () => resolve(file)
      img.onload = () => {
        const canvas = document.createElement('canvas')
        let { width, height } = img
        const maxDim = 1920
        if (width > maxDim || height > maxDim) {
          if (width > height) { height = Math.round(height * maxDim / width); width = maxDim }
          else { width = Math.round(width * maxDim / height); height = maxDim }
        }
        canvas.width = width; canvas.height = height
        canvas.getContext('2d').drawImage(img, 0, 0, width, height)
        const baseName = (file.name || `foto-${Date.now()}.jpg`).replace(/\.[^.]+$/, '') + '.jpg'
        const tryCompress = q => {
          canvas.toBlob(blob => {
            if (!blob) { resolve(file); return }
            if (blob.size <= maxBytes || q <= 0.3) resolve(new File([blob], baseName, { type: 'image/jpeg', lastModified: Date.now() }))
            else tryCompress(q - 0.1)
          }, 'image/jpeg', q)
        }
        tryCompress(0.85)
      }
      img.src = e.target.result
    }
    reader.readAsDataURL(file)
  })
}

const MAX_FILE_SIZE = 1024 * 1024
const MAX_FILES = 5
const MIN_ALASAN_LENGTH = 15
const ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']

// ─── Helper urutan dan grouping sub-kategori ───
function getSortRank(item) {
  const str = (item.display_no || item.kode || '').toString().trim()
  const matchWithLetter = str.match(/(?:[A-ZIVXLCDM]+\.)?(\d+)(?:\.([a-z]))?/i)
  if (matchWithLetter && matchWithLetter[1]) {
    const num = parseInt(matchWithLetter[1], 10)
    const letterCode = matchWithLetter[2] ? matchWithLetter[2].toLowerCase().charCodeAt(0) - 96 : 0
    return num * 100 + letterCode
  }
  const matchPrefix = str.match(/[A-Z]+-(\d+)/i)
  if (matchPrefix && matchPrefix[1]) {
    return parseInt(matchPrefix[1], 10) * 100
  }
  return 99999
}

function buildArticleGroups(items) {
  const groups = []
  let currentGroup = null

  items.forEach(item => {
    const subKat = item.sub_kategori ? item.sub_kategori.trim() : ''

    if (subKat) {
      if (currentGroup && currentGroup.isGroup && currentGroup.fullSubKat === subKat) {
        currentGroup.items.push(item)
      } else {
        const match = subKat.match(/^(\d+|[A-Z]+)\.\s*(.*)/)
        const articleNo = match ? match[1] : (item.display_no ? item.display_no.split('.')[0] : '')
        const title = match ? match[2] : subKat

        currentGroup = {
          isGroup: true,
          articleNo: articleNo || '',
          title: title || subKat,
          fullSubKat: subKat,
          items: [item]
        }
        groups.push(currentGroup)
      }
    } else {
      currentGroup = null
      groups.push({
        isGroup: false,
        item
      })
    }
  })

  return groups
}

function getCategoryChipLabel(kat) {
  const lower = String(kat || '').toLowerCase()
  if (lower.includes('prestasi') || lower.includes('lomba')) return 'Lomba & Prestasi'
  if (lower.includes('akademik')) return 'Akademik'
  if (lower.includes('organisasi') || lower.includes('kepengurusan')) return 'Organisasi'
  if (lower.includes('upacara') || lower.includes('pelayanan')) return 'Pelayanan & Upacara'
  if (lower.includes('ketertiban') || lower.includes('keteladanan')) return 'Ketertiban'
  return String(kat || '').replace(/^[IVXLCDM]+\.\s*/i, '')
}

function getSubCategoryHint(subKat) {
  const lower = String(subKat || '').toLowerCase()
  if (lower.includes('swasta') || lower.includes('cup')) {
    return 'Termasuk cup antar sekolah, lomba online (Saintech, POSI, dll.), serta lomba klub/komunitas.'
  }
  if (lower.includes('resmi dinas')) {
    return 'Khusus lomba resmi pemerintah/dinas (OSN, O2SN, FLS2N, Kemendikbud). Untuk lomba online/swasta, pilih bagian Lomba Swasta.'
  }
  if (lower.includes('antar kelas')) {
    return 'Khusus kegiatan internal sekolah seperti Class Meeting atau Porseni.'
  }
  return null
}

function supportsMultiQuantity(item) {
  const kode = String(item?.kode || '').toUpperCase().trim()
  if (kode === 'POS-PA-1') return true
  const jenis = String(item?.jenis || '').toLowerCase()
  return jenis.includes('nilai 100')
}

export default function SiswaPengajuanPoinSection({ studentData, activeTa, initialTab = 'katalog' }) {
  const nisn = studentData?.nisn

  // ─── State ───
  const [banInfo, setBanInfo] = useState(null)
  const [banLoading, setBanLoading] = useState(true)
  const [katalog, setKatalog] = useState([])
  const [katalogLoading, setKatalogLoading] = useState(true)
  const [byKategori, setByKategori] = useState({})
  const [selectedKategori, setSelectedKategori] = useState('all')
  const [openKategori, setOpenKategori] = useState({})
  const [search, setSearch] = useState('')
  const [semester, setSemester] = useState(1)

  // Riwayat
  const [activeTab, setActiveTab] = useState(initialTab || 'katalog') // 'katalog' | 'riwayat'
  const [riwayat, setRiwayat] = useState([])
  const [riwayatLoading, setRiwayatLoading] = useState(false)
  const [expandedRiwayatId, setExpandedRiwayatId] = useState(null)

  useEffect(() => {
    if (initialTab && initialTab !== activeTab) {
      setActiveTab(initialTab)
    }
  }, [initialTab])

  useEffect(() => {
    const handleSwitchTab = (e) => {
      if (e.detail?.tab) {
        setActiveTab(e.detail.tab)
      }
    }
    window.addEventListener('switch-pengajuan-tab', handleSwitchTab)
    return () => window.removeEventListener('switch-pengajuan-tab', handleSwitchTab)
  }, [])

  // Modal Pengajuan Satuan (Simpel & Jelas)
  const [modal, setModal] = useState(null)
  const [submitQty, setSubmitQty] = useState(1)
  const [mapelList, setMapelList] = useState([])
  const [tanggalKegiatan, setTanggalKegiatan] = useState(new Date().toISOString().slice(0, 10))
  const [alasan, setAlasan] = useState('')
  const [linkPendukung, setLinkPendukung] = useState('')
  const [files, setFiles] = useState([])
  const [slotFiles, setSlotFiles] = useState({}) // { [slotIdx]: { file, preview, name, size, type } }
  const [slotMapels, setSlotMapels] = useState({}) // { [slotIdx]: 'Matematika' }
  const [duplicateMapelConfirm, setDuplicateMapelConfirm] = useState(null) // { slotIdx, mapel, existingSlots }
  const [fileError, setFileError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [successMsg, setSuccessMsg] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [previewModal, setPreviewModal] = useState(null)

  // Modal Resubmit Revisi
  const [resubmitItem, setResubmitItem] = useState(null)
  const [resubmitTanggalKegiatan, setResubmitTanggalKegiatan] = useState(new Date().toISOString().slice(0, 10))
  const [resubmitAlasan, setResubmitAlasan] = useState('')
  const [resubmitLink, setResubmitLink] = useState('')
  const [resubmitExistingFiles, setResubmitExistingFiles] = useState([])
  const [resubmitNewFiles, setResubmitNewFiles] = useState([])
  const [resubmitError, setResubmitError] = useState('')
  const [resubmitSaving, setResubmitSaving] = useState(false)
  const [restoredDraftNotice, setRestoredDraftNotice] = useState(false)

  const fileInputRef = useRef()
  const cameraInputRef = useRef()
  const hasCheckedBanRef = useRef(false)
  const hasLoadedKatalogRef = useRef(false)
  const draftHydratedRef = useRef(false)
  const activeTaId = activeTa?.id

  // Pulihkan draf & foto terakhir secara otomatis jika tab/browser HP sempat ter-reload saat pindah app
  useEffect(() => {
    if (!nisn) return
    let cancelled = false
    draftHydratedRef.current = false

    loadPengajuanDraft(nisn).then((draft) => {
      if (cancelled) return
      if (draft?.meta) {
        const m = draft.meta
        if (m.kind === 'new' && m.modal) {
          setModal(m.modal)
          setSubmitQty(Math.max(1, Math.min(10, Number(m.submitQty) || 1)))
          if (m.tanggalKegiatan) setTanggalKegiatan(m.tanggalKegiatan)
          if (typeof m.alasan === 'string') setAlasan(m.alasan)
          if (typeof m.linkPendukung === 'string') setLinkPendukung(m.linkPendukung)
          if (m.slotMapels && typeof m.slotMapels === 'object') setSlotMapels(m.slotMapels)
          if (draft.files?.length > 0) setFiles(draft.files)
          if (draft.slotFiles && Object.keys(draft.slotFiles).length > 0) setSlotFiles(draft.slotFiles)
          setRestoredDraftNotice(true)
        } else if (m.kind === 'revisi' && m.resubmitItem) {
          setResubmitItem(m.resubmitItem)
          if (m.resubmitTanggalKegiatan) setResubmitTanggalKegiatan(m.resubmitTanggalKegiatan)
          if (typeof m.resubmitAlasan === 'string') setResubmitAlasan(m.resubmitAlasan)
          if (typeof m.resubmitLink === 'string') setResubmitLink(m.resubmitLink)
          if (Array.isArray(m.resubmitExistingFiles)) setResubmitExistingFiles(m.resubmitExistingFiles)
          if (draft.resubmitNewFiles?.length > 0) setResubmitNewFiles(draft.resubmitNewFiles)
          setRestoredDraftNotice(true)
        }
      }
      draftHydratedRef.current = true
    }).catch(() => {
      draftHydratedRef.current = true
    })

    return () => { cancelled = true }
  }, [nisn])

  // Simpan draf form & bukti secara otomatis setiap ada perubahan agar aman saat pindah tab/kamera/app
  useEffect(() => {
    if (!nisn || !draftHydratedRef.current) return
    if (!modal && !resubmitItem) return

    const timer = setTimeout(() => {
      if (modal) {
        savePengajuanDraft(
          nisn,
          {
            kind: 'new',
            modal,
            submitQty,
            tanggalKegiatan,
            alasan,
            linkPendukung,
            slotMapels,
          },
          { files, slotFiles }
        )
      } else if (resubmitItem) {
        savePengajuanDraft(
          nisn,
          {
            kind: 'revisi',
            resubmitItem,
            resubmitTanggalKegiatan,
            resubmitAlasan,
            resubmitLink,
            resubmitExistingFiles,
          },
          { resubmitNewFiles }
        )
      }
    }, 150)

    return () => clearTimeout(timer)
  }, [
    nisn,
    modal,
    submitQty,
    tanggalKegiatan,
    alasan,
    linkPendukung,
    slotMapels,
    files,
    slotFiles,
    resubmitItem,
    resubmitTanggalKegiatan,
    resubmitAlasan,
    resubmitLink,
    resubmitExistingFiles,
    resubmitNewFiles,
  ])

  useEffect(() => {
    if (nisn) {
      checkBan()
      fetchKatalog()
      fetchSemester()
      fetchRiwayat()
      fetchMapelList()
    }
  }, [nisn, activeTaId])

  const fetchMapelList = async () => {
    const { data } = await supabase.from('mata_pelajaran').select('id, nama, singkatan').order('nama')
    setMapelList(data || [])
  }

  useEffect(() => {
    if (activeTab === 'riwayat' && nisn) fetchRiwayat()
  }, [activeTab, nisn])

  // ─── Fetch helpers ───
  const fetchSemester = async () => {
    if (!activeTaId) return
    const { data } = await supabase.from('semester').select('*').eq('tahun_ajaran_id', activeTaId).order('nomor')
    const today = new Date().toISOString().slice(0, 10)
    const active =
      (data || []).find(s => s.is_aktif) ||
      (data || []).find(s => s.tanggal_mulai <= today && s.tanggal_selesai >= today)
    setSemester(active?.nomor || 1)
  }

  const checkBan = async () => {
    // Hanya tampilkan spinner penuh pada pemuatan pertama agar modal yang sedang diisi tidak pernah tertutup/ter-reset
    if (!hasCheckedBanRef.current) setBanLoading(true)
    const { data } = await supabase.from('pengajuan_poin_ban').select('*').eq('nisn', nisn).eq('is_active', true).maybeSingle()
    if (data && data.banned_until && new Date(data.banned_until) < new Date()) {
      await supabase.from('pengajuan_poin_ban').update({ is_active: false }).eq('nisn', nisn)
      setBanInfo(null)
    } else {
      setBanInfo(data || null)
    }
    hasCheckedBanRef.current = true
    setBanLoading(false)
  }

  const fetchKatalog = async () => {
    if (!hasLoadedKatalogRef.current) setKatalogLoading(true)
    const { data } = await supabase.from('point_catalog').select('*').gt('poin', 0)
    // Sembunyikan POS-PKET-1 (Bulanan), POS-PKET-2 (1 Semester), dan POS-PKET-6 (Menolong warga sekolah) dari pengajuan mandiri siswa
    const list = (data || []).filter(k => {
      const kode = String(k.kode || '').toUpperCase().trim()
      const jenis = String(k.jenis || '').toLowerCase()
      if (kode === 'POS-PKET-1' || kode === 'POS-PKET-2' || kode === 'POS-PKET-6' || kode === 'SP-1') return false
      if (jenis.includes('menolong warga sekolah')) return false
      return true
    })

    // Group per Kategori
    const grouped = {}
    list.forEach(k => {
      if (!grouped[k.kategori]) grouped[k.kategori] = []
      grouped[k.kategori].push(k)
    })

    // Sort items di dalam setiap Kategori secara kronologis
    Object.keys(grouped).forEach(kat => {
      grouped[kat].sort((a, b) => {
        const rankA = getSortRank(a)
        const rankB = getSortRank(b)
        if (rankA !== rankB) return rankA - rankB
        return (a.display_no || a.kode || '').localeCompare(b.display_no || b.kode || '', undefined, { numeric: true, sensitivity: 'base' })
      })
    })

    // Sort Kategori keys secara Natural
    const sortedGrouped = {}
    Object.keys(grouped)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
      .forEach(k => {
        sortedGrouped[k] = grouped[k]
      })

    setKatalog(list)
    setByKategori(sortedGrouped)

    // Default: buka kategori Lomba & Prestasi (hanya pada pemuatan pertama agar tidak menutup kategori pilihan user)
    if (!hasLoadedKatalogRef.current) {
      const keys = Object.keys(sortedGrouped)
      const defaultOpen = {}
      const lombaKey = keys.find(k => k.toLowerCase().includes('lomba') || k.toLowerCase().includes('prestasi'))
      keys.forEach((k, idx) => {
        defaultOpen[k] = lombaKey ? k === lombaKey : idx === 0
      })
      setOpenKategori(defaultOpen)
    }
    hasLoadedKatalogRef.current = true
    setKatalogLoading(false)
  }

  const fetchRiwayat = async () => {
    if (!activeTaId) return
    setRiwayatLoading(true)
    const { data } = await supabase.from('pengajuan_poin_positif').select('*')
      .eq('nisn', nisn).eq('tahun_ajaran_id', activeTaId).order('created_at', { ascending: false })
    setRiwayat(data || [])
    setRiwayatLoading(false)
  }

  const closeModal = () => {
    setModal(null)
    setDuplicateMapelConfirm(null)
    setRestoredDraftNotice(false)
    clearPengajuanDraft(nisn)
  }

  const closeResubmitModal = () => {
    setResubmitItem(null)
    setRestoredDraftNotice(false)
    clearPengajuanDraft(nisn)
  }

  // ─── Filter katalog berdasarkan search ───
  const filtered = search.trim()
    ? katalog.filter(k =>
      k.jenis?.toLowerCase().includes(search.toLowerCase()) ||
      k.kode?.toLowerCase().includes(search.toLowerCase()) ||
      k.kategori?.toLowerCase().includes(search.toLowerCase()) ||
      k.sub_kategori?.toLowerCase().includes(search.toLowerCase()) ||
      k.keterangan?.toLowerCase().includes(search.toLowerCase())
    )
    : null

  // ─── File handling ───
  const handleFileChange = async e => {
    const selected = Array.from(e.target.files || [])
    setFileError('')
    if (files.length + selected.length > MAX_FILES) { setFileError(`Maksimal ${MAX_FILES} file.`); e.target.value = ''; return }
    const newFiles = []
    for (const f of selected) {
      if (!isAllowedFile(f)) { setFileError(`Format tidak didukung: ${f.name}`); continue }
      const isImg = isImageFile(f)
      let processed = isImg ? await compressImage(f, MAX_FILE_SIZE) : f
      if (processed.size > MAX_FILE_SIZE) { setFileError(`File "${f.name}" terlalu besar (maks 1 MB).`); continue }
      const mimeType = processed.type || (isImg ? 'image/jpeg' : 'application/octet-stream')
      const safeName = processed.name || f.name || `foto-bukti-${Date.now()}.jpg`
      let preview = null
      if (isImg) {
        preview = await new Promise(r => { const fr = new FileReader(); fr.onload = evt => r(evt.target.result); fr.onerror = () => r(null); fr.readAsDataURL(processed) })
      }
      newFiles.push({ file: processed, preview, name: safeName, size: processed.size, type: mimeType })
    }
    setFiles(prev => [...prev, ...newFiles])
    e.target.value = ''
  }

  const removeFile = idx => setFiles(prev => prev.filter((_, i) => i !== idx))

  const handleSlotFileChange = async (slotIdx, e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setFileError('')
    if (!isAllowedFile(f)) {
      setFileError(`Format tidak didukung pada Bukti #${slotIdx + 1}: ${f.name}`)
      return
    }
    const isImg = isImageFile(f)
    let processed = isImg ? await compressImage(f, MAX_FILE_SIZE) : f
    if (processed.size > MAX_FILE_SIZE) {
      setFileError(`File Bukti #${slotIdx + 1} terlalu besar (maks 1 MB).`)
      return
    }
    const mimeType = processed.type || (isImg ? 'image/jpeg' : 'application/octet-stream')
    const safeName = processed.name || f.name || `bukti-nilai-${slotIdx + 1}.jpg`
    let preview = null
    if (isImg) {
      preview = await new Promise(r => { const fr = new FileReader(); fr.onload = evt => r(evt.target.result); fr.onerror = () => r(null); fr.readAsDataURL(processed) })
    }
    setSlotFiles(prev => ({
      ...prev,
      [slotIdx]: { file: processed, preview, name: safeName, size: processed.size, type: mimeType }
    }))
  }

  const removeSlotFile = (slotIdx) => {
    setSlotFiles(prev => {
      const next = { ...prev }
      delete next[slotIdx]
      return next
    })
  }

  const handleSlotMapelChange = (slotIdx, nextMapel) => {
    if (!nextMapel) {
      setSlotMapels(prev => ({ ...prev, [slotIdx]: '' }))
      return
    }
    const existingSlots = []
    for (let i = 0; i < submitQty; i++) {
      if (i !== slotIdx && slotMapels[i] === nextMapel) {
        existingSlots.push(i + 1)
      }
    }
    if (existingSlots.length > 0) {
      setDuplicateMapelConfirm({ slotIdx, mapel: nextMapel, existingSlots })
      return
    }
    setSlotMapels(prev => ({ ...prev, [slotIdx]: nextMapel }))
  }

  const updateSubmitQty = (nextQty) => {
    const clamped = Math.max(1, Math.min(10, nextQty))
    setSubmitQty(clamped)
  }

  const formatSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(1) + ' MB'

  const isAutoDisciplineItem = (item) => {
    const kode = String(item?.kode_katalog || '').toUpperCase().trim()
    if (kode === 'POS-PKET-1' || kode === 'POS-PKET-2' || kode === 'POS-PKET-6' || kode === 'SP-1') return true
    const jenis = String(item?.jenis || '').toLowerCase()
    return (
      jenis.includes('tidak pernah terlambat dalam 1 bulan') ||
      jenis.includes('kehadiran sempurna') ||
      jenis.includes('menolong warga sekolah')
    )
  }

  // ─── Resubmit Handling ───
  const openResubmitModal = (item) => {
    if (isAutoDisciplineItem(item)) return
    setResubmitItem(item)
    setResubmitTanggalKegiatan(item.tanggal_kegiatan || item.created_at?.slice(0, 10) || new Date().toISOString().slice(0, 10))
    setResubmitAlasan(item.alasan || '')
    const linkObj = (item.bukti_files || []).find(b => b.type === 'link')
    setResubmitLink(linkObj?.url || '')
    const nonLinkFiles = (item.bukti_files || []).filter(b => b.type !== 'link')
    setResubmitExistingFiles(nonLinkFiles)
    setResubmitNewFiles([])
    setResubmitError('')
  }

  const removeResubmitExistingFile = (idx) => {
    setResubmitExistingFiles(prev => prev.filter((_, i) => i !== idx))
  }

  const removeResubmitNewFile = (idx) => {
    setResubmitNewFiles(prev => prev.filter((_, i) => i !== idx))
  }

  const handleResubmitFileChange = async (e) => {
    const selected = Array.from(e.target.files || [])
    setResubmitError('')
    if (resubmitExistingFiles.length + resubmitNewFiles.length + selected.length > MAX_FILES) {
      setResubmitError(`Maksimal ${MAX_FILES} file.`)
      e.target.value = ''
      return
    }
    const newFiles = []
    for (const f of selected) {
      if (!isAllowedFile(f)) { setResubmitError(`Format tidak didukung: ${f.name}`); continue }
      const isImg = isImageFile(f)
      let processed = isImg ? await compressImage(f, MAX_FILE_SIZE) : f
      if (processed.size > MAX_FILE_SIZE) { setResubmitError(`File "${f.name}" terlalu besar (maks 1 MB).`); continue }
      const mimeType = processed.type || (isImg ? 'image/jpeg' : 'application/octet-stream')
      const safeName = processed.name || f.name || `foto-revisi-${Date.now()}.jpg`
      let preview = null
      if (isImg) {
        preview = await new Promise(r => { const fr = new FileReader(); fr.onload = evt => r(evt.target.result); fr.onerror = () => r(null); fr.readAsDataURL(processed) })
      }
      newFiles.push({ file: processed, preview, name: safeName, size: processed.size, type: mimeType })
    }
    setResubmitNewFiles(prev => [...prev, ...newFiles])
    e.target.value = ''
  }

  const handleResubmitSubmit = async (e) => {
    e.preventDefault()
    if (!resubmitItem) return
    if (!resubmitTanggalKegiatan) { setResubmitError('Tanggal pelaksanaan wajib diisi.'); return }
    if (resubmitAlasan.trim().length < MIN_ALASAN_LENGTH) { setResubmitError(`Keterangan minimal ${MIN_ALASAN_LENGTH} karakter.`); return }
    if (resubmitExistingFiles.length + resubmitNewFiles.length === 0) {
      setResubmitError('Wajib melampirkan minimal 1 file bukti foto/dokumen. Jika tidak memiliki bukti, silakan ajukan langsung ke guru terkait.')
      return
    }
    setResubmitError('')
    setResubmitSaving(true)
    try {
      const updatedBuktiFiles = [...resubmitExistingFiles]

      for (const f of resubmitNewFiles) {
        const ext = f.name.split('.').pop()
        const path = `pengajuan-poin/${nisn}/${resubmitItem.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
        const { error: uploadErr } = await supabase.storage.from('bukti-pengajuan').upload(path, f.file, { contentType: f.type })
        if (uploadErr) throw new Error('Gagal upload file baru: ' + uploadErr.message)
        updatedBuktiFiles.push({ path, name: f.name, type: f.type, size: f.size })
      }

      if (resubmitLink.trim()) {
        let formattedUrl = resubmitLink.trim()
        if (!/^https?:\/\//i.test(formattedUrl)) formattedUrl = 'https://' + formattedUrl
        updatedBuktiFiles.push({ type: 'link', url: formattedUrl, name: 'Link Pendukung' })
      }

      const updateData = {
        alasan: resubmitAlasan.trim(),
        bukti_files: updatedBuktiFiles,
        status: 'pending',
        updated_at: new Date().toISOString(),
      }
      if (resubmitTanggalKegiatan) updateData.tanggal_kegiatan = resubmitTanggalKegiatan

      let { error } = await supabase.from('pengajuan_poin_positif').update(updateData).eq('id', resubmitItem.id)
      if (error && error.message?.includes('tanggal_kegiatan')) {
        delete updateData.tanggal_kegiatan
        const res = await supabase.from('pengajuan_poin_positif').update(updateData).eq('id', resubmitItem.id)
        error = res.error
      }

      if (error) throw error
      closeResubmitModal()
      setSuccessMsg('Revisi pengajuan berhasil dikirim ulang! Menunggu verifikasi guru.')
      showLocalNotif(
        '[Siswa] Revisi Pengajuan Poin Terkirim',
        `Revisi pengajuan "${resubmitItem.jenis}" berhasil dikirim ulang dan menunggu verifikasi guru.`,
        {
          tag: `pengajuan-resubmit-${resubmitItem.id}-${Date.now()}`,
          data: { url: '/dashboard?menu=AJUKAN_POIN&tab=riwayat', targetMenu: 'AJUKAN_POIN', targetTab: 'riwayat', role: 'Siswa' }
        }
      )
      setTimeout(() => setSuccessMsg(''), 7000)
      fetchRiwayat()
    } catch (err) {
      setResubmitError(err.message || 'Terjadi kesalahan.')
    } finally {
      setResubmitSaving(false)
    }
  }

  // ─── Submit pengajuan ───
  const openModal = (katalogItem) => {
    if (banInfo) return
    setSubmitQty(1)
    setTanggalKegiatan(new Date().toISOString().slice(0, 10))
    setAlasan('')
    setLinkPendukung('')
    setFiles([])
    setSlotFiles({})
    setSlotMapels({})
    setDuplicateMapelConfirm(null)
    setRestoredDraftNotice(false)
    setFileError('')
    setErrorMsg('')
    setSuccessMsg('')
    setModal(katalogItem)
  }

  const handleSubmit = async e => {
    e.preventDefault()
    if (!modal || !activeTa?.id) return
    if (!tanggalKegiatan) { setErrorMsg('Tanggal pelaksanaan wajib diisi.'); return }

    const isNilai100 = supportsMultiQuantity(modal)
    const effectiveQty = isNilai100 ? Math.max(1, Math.min(10, submitQty || 1)) : 1

    if (!isNilai100 && alasan.trim().length < MIN_ALASAN_LENGTH) {
      setErrorMsg(`Ceritakan singkat kegiatanmu (minimal ${MIN_ALASAN_LENGTH} karakter).`)
      return
    }

    if (isNilai100) {
      for (let idx = 0; idx < effectiveQty; idx++) {
        if (!String(slotMapels[idx] || '').trim()) {
          setErrorMsg(`Pilih mata pelajaran untuk Nilai 100 #${idx + 1} terlebih dahulu.`)
          return
        }
        if (!slotFiles[idx]) {
          setErrorMsg(`Wajib upload foto/dokumen bukti untuk Nilai 100 #${idx + 1} (${slotMapels[idx]}).`)
          return
        }
      }
    } else if (files.length === 0) {
      setErrorMsg('Wajib upload minimal 1 foto atau dokumen bukti. Jika tidak memiliki bukti, silakan ajukan langsung ke guru terkait.')
      return
    }

    const filesToUpload = isNilai100
      ? Array.from({ length: effectiveQty }, (_, idx) => ({
        ...slotFiles[idx],
        mapel: String(slotMapels[idx] || '').trim()
      }))
      : files

    const totalPoinDiajukan = (Number(modal.poin) || 0) * effectiveQty
    const finalJenis = effectiveQty > 1 ? `${modal.jenis} (${effectiveQty}x)` : modal.jenis
    let finalAlasan = alasan.trim()
    if (isNilai100) {
      const mapelLines = Array.from({ length: effectiveQty }, (_, idx) => `${idx + 1}. ${String(slotMapels[idx] || '').trim()}`).join('\n')
      const headerLine = effectiveQty > 1
        ? `Rincian Nilai 100 (${effectiveQty}x = +${totalPoinDiajukan} Poin):\n${mapelLines}`
        : `Mata Pelajaran: ${String(slotMapels[0] || '').trim()}`
      finalAlasan = finalAlasan ? `${headerLine}\nCatatan: ${finalAlasan}` : headerLine
    }

    setErrorMsg('')
    setSaving(true)
    try {
      setUploading(true)
      const pengajuanId = crypto.randomUUID()
      const buktiFiles = []
      for (let i = 0; i < filesToUpload.length; i++) {
        const f = filesToUpload[i]
        const ext = f.name.split('.').pop()
        const path = `pengajuan-poin/${nisn}/${pengajuanId}/${Date.now()}-${i + 1}-${Math.random().toString(36).slice(2)}.${ext}`
        const { error: uploadErr } = await supabase.storage.from('bukti-pengajuan').upload(path, f.file, { contentType: f.type })
        if (uploadErr) throw new Error('Gagal upload: ' + uploadErr.message)
        buktiFiles.push({
          path,
          name: isNilai100 ? `#${i + 1} ${f.mapel} - ${f.name}` : f.name,
          ...(isNilai100 ? { mapel: f.mapel } : {}),
          type: f.type,
          size: f.size
        })
      }
      if (linkPendukung.trim()) {
        let formattedUrl = linkPendukung.trim()
        if (!/^https?:\/\//i.test(formattedUrl)) formattedUrl = 'https://' + formattedUrl
        buktiFiles.push({ type: 'link', url: formattedUrl, name: 'Link Pendukung' })
      }
      setUploading(false)

      const insertData = {
        id: pengajuanId,
        nisn,
        nama_siswa: studentData?.nama_lengkap,
        kelas: studentData?.kelas,
        tahun_ajaran_id: activeTa.id,
        semester,
        catalog_id: modal.id,
        kode_katalog: modal.kode,
        jenis: finalJenis,
        kategori: modal.kategori,
        poin_diajukan: totalPoinDiajukan,
        tanggal_kegiatan: tanggalKegiatan,
        alasan: finalAlasan,
        bukti_files: buktiFiles,
        status: 'pending',
      }

      let { error } = await supabase.from('pengajuan_poin_positif').insert(insertData)
      if (error && error.message?.includes('tanggal_kegiatan')) {
        delete insertData.tanggal_kegiatan
        const res = await supabase.from('pengajuan_poin_positif').insert(insertData)
        error = res.error
      }

      if (error) throw error
      closeModal()
      setSuccessMsg(`Pengajuan "${finalJenis}" (+${totalPoinDiajukan} Poin) berhasil dikirim! Menunggu verifikasi guru.`)
      showLocalNotif(
        '[Siswa] Pengajuan Poin Berhasil Dikirim',
        `Pengajuan "${finalJenis}" (+${totalPoinDiajukan} Poin) telah dikirim dan menunggu verifikasi guru.`,
        {
          tag: `pengajuan-send-${pengajuanId}`,
          data: { url: '/dashboard?menu=AJUKAN_POIN&tab=riwayat', targetMenu: 'AJUKAN_POIN', targetTab: 'riwayat', role: 'Siswa' }
        }
      )
      setTimeout(() => setSuccessMsg(''), 7000)
      setActiveTab('riwayat')
      fetchRiwayat()
    } catch (err) {
      setErrorMsg(err.message || 'Terjadi kesalahan.')
      setUploading(false)
    } finally {
      setSaving(false)
    }
  }

  const openFile = async bukti => {
    if (bukti.type === 'link') {
      setPreviewModal({ url: bukti.url, type: 'link', name: bukti.name || 'Link Pendukung' })
      return
    }
    const { data } = await supabase.storage.from('bukti-pengajuan').createSignedUrl(bukti.path, 300)
    if (data?.signedUrl) {
      setPreviewModal({ url: data.signedUrl, type: bukti.type, name: bukti.name || 'Bukti File' })
    }
  }

  const statusBadge = s => {
    if (s === 'pending') return <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500 text-white">Menunggu</span>
    if (s === 'revisi') return <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-bold bg-blue-600 text-white">Revisi</span>
    if (s === 'disetujui') return <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-extrabold">Disetujui</span>
    if (s === 'ditolak') return <span style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-bold">Ditolak</span>
    return null
  }

  const revisiCount = riwayat.filter(r => r.status === 'revisi').length
  const kategoriKeys = Object.keys(byKategori)
  const visibleKategoriKeys = selectedKategori === 'all'
    ? kategoriKeys
    : kategoriKeys.filter(k => k === selectedKategori)

  if (banLoading) return <div className="flex justify-center py-16"><div className="w-8 h-8 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin" /></div>

  const isNilai100Mode = Boolean(modal && supportsMultiQuantity(modal))
  const completedSlotCount = isNilai100Mode
    ? Array.from({ length: submitQty }, (_, idx) => Boolean(slotFiles[idx] && String(slotMapels[idx] || '').trim())).filter(Boolean).length
    : 0

  const missingSubmitReason = isNilai100Mode
    ? (completedSlotCount < submitQty
      ? `Pilih mapel & upload bukti untuk semua ${submitQty} nilai 100 (${completedSlotCount}/${submitQty} lengkap)`
      : '')
    : alasan.trim().length < MIN_ALASAN_LENGTH
      ? `Tulis keterangan minimal ${MIN_ALASAN_LENGTH} karakter`
      : (files.length === 0 ? 'Upload minimal 1 foto atau dokumen bukti terlebih dahulu' : '')

  return (
    <div className="space-y-4 animate-fade-in">

      {/* Header Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <p className="text-slate-500 text-xs">{activeTa?.nama} — Pilih kegiatan yang sesuai lalu upload buktinya</p>
        <div className="flex gap-1 bg-slate-100 p-1 rounded-xl self-start sm:self-auto">
          <button
            onClick={() => setActiveTab('katalog')}
            style={activeTab === 'katalog' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${activeTab === 'katalog' ? '' : 'text-slate-600 hover:text-slate-900'}`}
          >
            Ajukan Poin
          </button>
          <button
            onClick={() => setActiveTab('riwayat')}
            style={activeTab === 'riwayat' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${activeTab === 'riwayat' ? '' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <span>Riwayat Saya</span>
            {revisiCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-extrabold leading-none">
                {revisiCount} Revisi
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Ketentuan Wajib Upload Bukti */}
      {activeTab === 'katalog' && !banInfo && (
        <div className="px-4 py-3 bg-white border border-slate-200 border-l-4 border-l-slate-900 rounded-xl flex items-start gap-2.5 text-xs">
          <svg className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <p className="text-slate-700 leading-relaxed">
            <strong className="text-slate-900">Wajib Upload Bukti:</strong> Setiap pengajuan poin lewat aplikasi wajib melampirkan minimal 1 foto/dokumen bukti (sertifikat, piala, atau lembar nilai). Jika tidak memiliki bukti, silakan lapor langsung ke guru terkait.
          </p>
        </div>
      )}

      {/* Ban Alert */}
      {banInfo && (
        <div className="bg-white border border-slate-200 border-l-4 border-l-[#E94560] rounded-2xl p-4 flex items-start gap-3">
          <div style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="10" /><line x1="4.93" y1="4.93" x2="19.07" y2="19.07" /></svg>
          </div>
          <div>
            <p className="font-bold text-slate-900 text-sm">Pengajuan Diblokir</p>
            <p className="text-slate-600 text-xs mt-0.5">{banInfo.alasan || 'Hubungi guru BK untuk info lebih lanjut.'}</p>
            {banInfo.banned_until && <p className="text-red-600 text-xs mt-1 font-semibold">Berlaku hingga: {new Date(banInfo.banned_until).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</p>}
            {!banInfo.banned_until && <p className="text-red-600 text-xs mt-1 font-semibold">Status: Blokir permanen</p>}
          </div>
        </div>
      )}

      {/* Success */}
      {successMsg && (
        <div className="bg-white border border-slate-200 border-l-4 border-l-[#7AE582] rounded-2xl p-4 text-slate-900 text-xs sm:text-sm font-semibold">{successMsg}</div>
      )}

      {/* ─── TAB: KATALOG (1-KLIK & SIMPEL) ─── */}
      {activeTab === 'katalog' && (
        <div className="space-y-3">
          {/* Pencarian */}
          <div className="relative">
            <svg className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
            <input
              type="text"
              placeholder="Cari kegiatan (mis. juara lomba, nilai 100, OSIS, paduan suara)..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-10 pr-9 py-2.5 border border-slate-200 rounded-xl text-sm bg-white focus:border-slate-400 outline-none"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer p-0.5">
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            )}
          </div>

          {/* Filter Cepat Kategori (1 Klik Langsung Tampil Tanpa Nested Dropdown) */}
          {!search.trim() && kategoriKeys.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedKategori('all')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 border transition-colors cursor-pointer ${selectedKategori === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
              >
                Semua ({katalog.length})
              </button>
              {kategoriKeys.map(kat => (
                <button
                  key={kat}
                  type="button"
                  onClick={() => {
                    setSelectedKategori(kat)
                    setOpenKategori(prev => ({ ...prev, [kat]: true }))
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 border transition-colors cursor-pointer ${selectedKategori === kat
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                >
                  {getCategoryChipLabel(kat)} ({byKategori[kat]?.length || 0})
                </button>
              ))}
            </div>
          )}

          {katalogLoading ? (
            <div className="flex justify-center py-10"><div className="w-7 h-7 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin" /></div>
          ) : search.trim() ? (
            /* ─── Mode Search: flat list ─── */
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs text-slate-600 font-semibold">
                {filtered.length} hasil untuk &ldquo;{search}&rdquo;
              </div>
              {filtered.length === 0 ? (
                <div className="py-10 text-center text-slate-400 text-xs font-medium">Tidak ada jenis poin yang cocok dengan pencarianmu.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {filtered.map(k => (
                    <KatalogItem
                      key={k.id}
                      item={k}
                      showCategory={true}
                      onAjukan={openModal}
                      disabled={!!banInfo}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* ─── Mode Normal: 1-Lapis Kategori (Sub-kategori langsung terbuka rapi sebagai judul seksi) ─── */
            <div className="space-y-3">
              {visibleKategoriKeys.map(kat => {
                const isCatOpen = selectedKategori !== 'all' || !!openKategori[kat]
                return (
                  <div key={kat} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    {/* Header Kategori */}
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedKategori === 'all') {
                          setOpenKategori(prev => ({ ...prev, [kat]: !prev[kat] }))
                        }
                      }}
                      className={`w-full flex items-center justify-between px-4 py-3.5 text-left transition-colors ${selectedKategori === 'all' ? 'hover:bg-slate-50 cursor-pointer' : 'bg-slate-50 cursor-default'
                        }`}
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 text-xs sm:text-sm leading-snug">{kat}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{byKategori[kat].length} jenis kegiatan</p>
                      </div>
                      {selectedKategori === 'all' && (
                        <svg className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${isCatOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                        </svg>
                      )}
                    </button>

                    {/* Isi Kategori: Sub-kategori langsung terlihat tanpa klik kedua */}
                    {isCatOpen && (
                      <div className="border-t border-slate-200 divide-y divide-slate-100">
                        {buildArticleGroups(byKategori[kat] || []).map((group, gIdx) => {
                          if (group.isGroup) {
                            const hint = getSubCategoryHint(group.fullSubKat)
                            return (
                              <div key={group.fullSubKat || gIdx}>
                                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-100">
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-extrabold text-slate-800 tracking-tight">
                                      {group.title}
                                    </p>
                                    <span className="text-[10px] font-bold text-slate-400 shrink-0">
                                      {group.items.length} pilihan
                                    </span>
                                  </div>
                                  {hint && (
                                    <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                      {hint}
                                    </p>
                                  )}
                                </div>
                                <div className="divide-y divide-slate-100 bg-white">
                                  {group.items.map(k => (
                                    <KatalogItem
                                      key={k.id}
                                      item={k}
                                      onAjukan={openModal}
                                      disabled={!!banInfo}
                                    />
                                  ))}
                                </div>
                              </div>
                            )
                          }
                          return (
                            <KatalogItem
                              key={group.item.id || gIdx}
                              item={group.item}
                              onAjukan={openModal}
                              disabled={!!banInfo}
                            />
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* ─── TAB: RIWAYAT ─── */}
      {activeTab === 'riwayat' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
            <h3 className="font-bold text-slate-900 text-sm">Riwayat Pengajuan Saya</h3>
            <button type="button" onClick={fetchRiwayat} className="text-xs text-slate-700 font-bold hover:text-slate-950 cursor-pointer">
              Refresh
            </button>
          </div>
          {riwayatLoading ? (
            <div className="flex justify-center py-10"><div className="w-7 h-7 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin" /></div>
          ) : riwayat.length === 0 ? (
            <div className="py-14 text-center px-4">
              <svg className="w-11 h-11 text-slate-200 mx-auto mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
              <p className="text-slate-500 text-sm font-semibold">Belum ada pengajuan poin</p>
              <p className="text-slate-400 text-xs mt-1">Buka tab Ajukan Poin untuk mulai mengajukan prestasi atau kegiatanmu.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {riwayat.map(r => {
                const isExpanded = expandedRiwayatId === r.id
                return (
                  <div key={r.id} className="transition-colors">
                    {/* Baris Ringkas: Nama Katalog | +Poin | Status | Chevron */}
                    <button
                      type="button"
                      onClick={() => setExpandedRiwayatId(prev => (prev === r.id ? null : r.id))}
                      className="w-full px-4 py-3 text-left flex items-center justify-between gap-2.5 hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-900 text-xs sm:text-sm leading-snug line-clamp-2">
                          {r.jenis}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {new Date(r.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                          {r.status === 'revisi' && (
                            <span className="text-amber-600 font-semibold"> • Ketuk untuk kirim revisi</span>
                          )}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                          className="text-[11px] font-extrabold px-2 py-0.5 rounded-lg tabular-nums"
                        >
                          +{r.poin_diajukan}
                        </span>
                        {statusBadge(r.status)}
                        <svg
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth="2.2"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                        </svg>
                      </div>
                    </button>

                    {/* Rincian Lengkap (Muncul Saat Baris Diklik) */}
                    {isExpanded && (
                      <div className="px-4 pb-4 pt-2.5 bg-slate-50 border-t border-slate-100 space-y-2.5 animate-fade-in">
                        <p className="text-xs text-slate-700 bg-white border border-slate-200 rounded-xl px-3 py-2 leading-relaxed whitespace-pre-line">
                          {r.alasan}
                        </p>

                        {/* Keterangan Disetujui (Flat Solid eBudiMulia) */}
                        {r.status === 'disetujui' && (
                          <div className="bg-white border border-slate-200 border-l-4 border-l-[#7AE582] rounded-xl p-3 text-xs space-y-1.5">
                            <div className="flex items-center gap-2">
                              <span
                                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                                className="w-4 h-4 rounded-md inline-flex items-center justify-center text-[10px] font-black shrink-0"
                              >
                                ✓
                              </span>
                              <p className="font-bold text-slate-900">
                                Disetujui oleh {r.reviewed_by || 'Guru / Kesiswaan'}
                              </p>
                            </div>
                            {r.reviewed_at && (
                              <p className="text-[11px] text-slate-500">
                                {new Date(r.reviewed_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} WIB
                              </p>
                            )}
                            {r.catatan_reviewer && (
                              <p className="text-xs text-slate-800 bg-slate-50 px-2.5 py-2 rounded-lg border border-slate-200 mt-1">
                                <span className="font-semibold text-slate-600">Catatan Guru:</span> &ldquo;{r.catatan_reviewer}&rdquo;
                              </p>
                            )}
                          </div>
                        )}

                        {/* Catatan Reviewer jika Ditolak (Flat Solid eBudiMulia) */}
                        {r.status === 'ditolak' && (
                          <div className="bg-white border border-slate-200 border-l-4 border-l-[#E94560] rounded-xl p-3 text-xs space-y-1.5">
                            <div className="flex items-center gap-2">
                              <span
                                style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                                className="w-4 h-4 rounded-md inline-flex items-center justify-center text-[10px] font-black shrink-0"
                              >
                                ✕
                              </span>
                              <p className="font-bold text-slate-900">
                                Ditolak oleh {r.reviewed_by || 'Guru / Kesiswaan'}
                              </p>
                            </div>
                            {r.catatan_reviewer && (
                              <p className="text-xs text-slate-800 bg-slate-50 px-2.5 py-2 rounded-lg border border-slate-200 mt-1">
                                <span className="font-semibold text-slate-600">Alasan:</span> &ldquo;{r.catatan_reviewer}&rdquo;
                              </p>
                            )}
                          </div>
                        )}

                        {/* Card Alert jika Perlu Revisi (Flat Solid eBudiMulia) */}
                        {r.status === 'revisi' && (
                          <div className="bg-white border border-slate-200 border-l-4 border-l-amber-500 rounded-xl p-3.5 text-xs space-y-2.5">
                            <div className="flex items-center gap-2">
                              <span className="w-4 h-4 rounded-md bg-amber-500 text-white inline-flex items-center justify-center text-[10px] font-black shrink-0">
                                !
                              </span>
                              <p className="font-bold text-slate-900">
                                Instruksi Revisi dari Guru ({r.reviewed_by || 'Reviewer'})
                              </p>
                            </div>
                            <p className="text-slate-800 bg-slate-50 p-2.5 rounded-lg border border-slate-200 leading-relaxed">
                              {r.catatan_reviewer || 'Silakan perbaiki data pengajuan sesuai instruksi guru.'}
                            </p>

                            {r.reviewer_attachment && (
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-slate-700 text-[11px]">Lampiran Guru:</span>
                                <button
                                  type="button"
                                  onClick={() => openFile(r.reviewer_attachment)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-slate-800 font-bold text-[11px] hover:bg-slate-50 cursor-pointer"
                                >
                                  {r.reviewer_attachment.name || 'File Lampiran Guru'}
                                </button>
                              </div>
                            )}

                            <div>
                              {isAutoDisciplineItem(r) ? (
                                <p className="text-[11px] font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                                  Butir katalog ini kini tidak lagi melalui pengajuan mandiri siswa (diproses langsung oleh sekolah/guru).
                                </p>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openResubmitModal(r)}
                                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                                  className="w-full sm:w-auto px-4 py-2 hover:opacity-90 font-bold text-xs rounded-xl transition-opacity cursor-pointer"
                                >
                                  Edit &amp; Kirim Ulang Revisi
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {r.bukti_files?.length > 0 && (
                          <div className="flex gap-1.5 flex-wrap">
                            {r.bukti_files.map((bf, i) => (
                              <button key={i} type="button" onClick={() => openFile(bf)}
                                className="flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-[11px] text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer">
                                <span>{bf.type === 'link' ? '🔗' : bf.type?.startsWith('image/') ? '🖼️' : '📄'}</span>
                                <span className="truncate max-w-[160px]">{bf.name || `Bukti ${i + 1}`}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* ─── MODAL PENGAJUAN BARU (FLAT SOLID KHAS eBUDIMULIA) ─── */}
      {modal && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-3 sm:p-5 animate-fade-in"
          onClick={e => e.target === e.currentTarget && !saving && closeModal()}
        >
          <div className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Header Bersih Flat */}
            <div className="px-5 py-4 bg-white border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  {getCategoryChipLabel(modal.kategori)}
                </span>
                <h3 className="text-slate-900 font-bold text-sm sm:text-[15px] leading-snug mt-0.5">
                  {modal.jenis}
                </h3>
                {modal.keterangan && (
                  <p className="text-slate-500 text-[11px] mt-1">{modal.keterangan}</p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-2.5 py-1 rounded-lg text-xs font-extrabold tabular-nums"
                >
                  +{(Number(modal.poin) || 0) * (supportsMultiQuantity(modal) ? submitQty : 1)} Poin
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={closeModal}
                  className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 font-bold text-sm flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Body Form */}
            <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
              {restoredDraftNotice && (
                <div className="px-3 py-2 bg-white border border-slate-200 border-l-4 border-l-[#7AE582] rounded-xl flex items-center justify-between gap-2 text-[11px] text-slate-700 font-semibold">
                  <span>Draf &amp; bukti terakhir dipulihkan otomatis.</span>
                  <button
                    type="button"
                    onClick={() => setRestoredDraftNotice(false)}
                    className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}
              {/* Stepper Jumlah (Khusus Nilai 100 Asesmen Harian) */}
              {supportsMultiQuantity(modal) && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900">Jumlah Nilai 100 yang Diajukan</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {submitQty} × +{modal.poin} = <strong className="text-slate-900">+{(Number(modal.poin) || 0) * submitQty} Poin</strong> (upload bukti semua nilai)
                    </p>
                  </div>
                  <div className="inline-flex items-center bg-white border border-slate-300 rounded-xl p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateSubmitQty(submitQty - 1)}
                      disabled={submitQty <= 1 || saving}
                      className="w-8 h-8 rounded-lg hover:bg-slate-100 disabled:opacity-35 text-slate-900 font-extrabold text-sm cursor-pointer"
                    >
                      −
                    </button>
                    <span className="w-8 text-center text-sm font-extrabold text-slate-900 tabular-nums">
                      {submitQty}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateSubmitQty(submitQty + 1)}
                      disabled={submitQty >= 10 || saving}
                      className="w-8 h-8 rounded-lg hover:bg-slate-100 disabled:opacity-35 text-slate-900 font-extrabold text-sm cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}

              {/* 1. Tanggal Kegiatan */}
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1.5">
                  1. Kapan kegiatannya berlangsung? <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  value={tanggalKegiatan}
                  onChange={e => setTanggalKegiatan(e.target.value)}
                  max={new Date().toISOString().slice(0, 10)}
                  required
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 bg-white focus:border-slate-400 outline-none"
                />
              </div>

              {/* 2. Keterangan Singkat (Untuk Nilai 100 bersifat opsional karena mapel sudah dipilih per bukti) */}
              {!isNilai100Mode && (
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1.5">
                    2. Ceritakan singkat kegiatanmu <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    value={alasan}
                    onChange={e => setAlasan(e.target.value)}
                    required
                    rows={3}
                    placeholder="Contoh: Juara 1 lomba basket putri antar kelas saat Class Meeting..."
                    className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:border-slate-400 outline-none resize-none"
                  />
                  <p className={`text-[11px] mt-1 ${alasan.trim().length < MIN_ALASAN_LENGTH ? 'text-amber-600 font-medium' : 'text-emerald-600 font-semibold'}`}>
                    {alasan.trim().length < MIN_ALASAN_LENGTH
                      ? `Minimal ${MIN_ALASAN_LENGTH} karakter (${alasan.trim().length}/${MIN_ALASAN_LENGTH})`
                      : `✓ Keterangan sudah cukup (${alasan.trim().length} karakter)`}
                  </p>
                </div>
              )}

              {/* 3. Upload Bukti (Khusus Nilai 100: N Kolom Mapel + Foto Bukti Terpisah) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-bold text-slate-800">
                    {isNilai100Mode ? '2. Pilih Mapel & Upload Bukti Nilai 100' : '3. Upload Foto / Dokumen Bukti'} <span className="text-red-500">*</span>
                  </label>
                  {isNilai100Mode && (
                    <span className={`text-[11px] font-bold tabular-nums ${completedSlotCount === submitQty ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {completedSlotCount}/{submitQty} lengkap
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mb-2.5 leading-relaxed">
                  {isNilai100Mode
                    ? `Pilih mata pelajaran dan upload foto lembar nilai untuk masing-masing ${submitQty} nilai 100 di bawah ini.`
                    : 'Pastikan foto sertifikat, piala, atau lembar nilai terlihat jelas (nama kamu terbaca). Jika tidak punya bukti, silakan lapor langsung ke guru terkait.'}
                </p>

                {isNilai100Mode ? (
                  <div className="space-y-2.5">
                    {Array.from({ length: submitQty }, (_, slotIdx) => {
                      const sf = slotFiles[slotIdx]
                      const selectedMapel = slotMapels[slotIdx] || ''
                      const isSlotComplete = Boolean(sf && selectedMapel.trim())
                      const slotInputId = `nilai-slot-file-${slotIdx}`
                      const slotCamId = `nilai-slot-cam-${slotIdx}`
                      const sameMapelOtherSlots = selectedMapel
                        ? Array.from({ length: submitQty }, (_, i) => i)
                          .filter(i => i !== slotIdx && slotMapels[i] === selectedMapel)
                          .map(i => `#${i + 1}`)
                        : []

                      return (
                        <div
                          key={slotIdx}
                          className={`p-3 rounded-xl border space-y-2.5 transition-colors ${isSlotComplete ? 'bg-white border-slate-300' : 'bg-slate-50 border-slate-200'
                            }`}
                        >
                          {/* Header Slot */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                style={isSlotComplete ? { backgroundColor: '#7AE582', color: '#0F172A' } : { backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                                className="w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-extrabold shrink-0"
                              >
                                {isSlotComplete ? '✓' : slotIdx + 1}
                              </span>
                              <span className="text-xs font-bold text-slate-900">
                                Nilai 100 #{slotIdx + 1}
                              </span>
                            </div>
                            <span
                              style={isSlotComplete ? { backgroundColor: '#7AE582', color: '#0F172A' } : undefined}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${isSlotComplete ? '' : 'bg-slate-200 text-slate-600'
                                }`}
                            >
                              {isSlotComplete ? 'Lengkap' : 'Wajib diisi'}
                            </span>
                          </div>

                          {/* Dropdown Pilih Mata Pelajaran */}
                          <div className="space-y-1">
                            <select
                              value={selectedMapel}
                              onChange={e => handleSlotMapelChange(slotIdx, e.target.value)}
                              disabled={saving}
                              className="w-full px-3 py-2 bg-white border border-slate-200 focus:border-slate-900 rounded-xl text-xs font-semibold text-slate-800 outline-none cursor-pointer"
                            >
                              <option value="">-- Pilih Mata Pelajaran --</option>
                              {mapelList.map(m => (
                                <option key={m.id} value={m.nama}>
                                  {m.nama}
                                </option>
                              ))}
                              <option value="Lainnya">Lainnya</option>
                            </select>
                            {sameMapelOtherSlots.length > 0 && (
                              <p className="text-[10px] font-semibold text-amber-700 leading-snug">
                                Mapel sama dengan Nilai 100 {sameMapelOtherSlots.join(', ')} — wajib lampirkan bukti lembar nilai yang berbeda.
                              </p>
                            )}
                          </div>

                          {/* Hidden Inputs: Kamera Langsung & Galeri/File */}
                          <input
                            id={slotCamId}
                            type="file"
                            accept="image/*"
                            capture="environment"
                            onChange={e => handleSlotFileChange(slotIdx, e)}
                            className="hidden"
                          />
                          <input
                            id={slotInputId}
                            type="file"
                            accept="image/*,.pdf,.doc,.docx"
                            onChange={e => handleSlotFileChange(slotIdx, e)}
                            className="hidden"
                          />

                          {/* Upload Foto / Dokumen Bukti Khusus Slot Ini */}
                          {sf ? (
                            <div className="flex items-center justify-between gap-2 pt-0.5">
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                {sf.preview ? (
                                  <img
                                    src={sf.preview}
                                    alt={sf.name}
                                    onClick={() => setPreviewModal({ url: sf.preview, type: sf.type || 'image/jpeg', name: `#${slotIdx + 1} ${selectedMapel || 'Nilai 100'} - ${sf.name}` })}
                                    className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0 cursor-pointer"
                                  />
                                ) : (
                                  <span className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-sm shrink-0">
                                    📄
                                  </span>
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="text-[11px] font-semibold text-slate-800 truncate">{sf.name}</p>
                                  <p className="text-[10px] text-slate-400">{formatSize(sf.size)}</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <label
                                  htmlFor={slotCamId}
                                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                                  className="px-2 py-1.5 rounded-lg hover:opacity-90 text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                                  title="Foto ulang pakai kamera"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><circle cx="12" cy="13" r="3" /></svg>
                                  <span>Foto</span>
                                </label>
                                <label
                                  htmlFor={slotInputId}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                                >
                                  Ganti
                                </label>
                                <button
                                  type="button"
                                  onClick={() => removeSlotFile(slotIdx)}
                                  className="w-7 h-7 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center justify-center cursor-pointer"
                                  title="Hapus bukti"
                                >
                                  ✕
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              <p className="text-[11px] text-slate-500">
                                Bukti foto lembar nilai #{slotIdx + 1} <span className="text-red-500">*</span>
                              </p>
                              <div className="grid grid-cols-2 gap-2">
                                <label
                                  htmlFor={slotCamId}
                                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                                  className="py-2 px-2.5 rounded-xl hover:opacity-90 text-[11px] font-bold cursor-pointer flex items-center justify-center gap-1.5 transition-opacity"
                                >
                                  <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.1"><path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><circle cx="12" cy="13" r="3" /></svg>
                                  <span>Foto Kamera</span>
                                </label>
                                <label
                                  htmlFor={slotInputId}
                                  className="py-2 px-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold cursor-pointer flex items-center justify-center gap-1.5 transition-colors"
                                >
                                  <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.1"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                                  <span>Galeri / File</span>
                                </label>
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <>
                    {files.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-2.5">
                        {files.map((f, i) => (
                          <div key={i} className="relative">
                            {f.preview
                              ? <img src={f.preview} alt={f.name} className="w-full aspect-square object-cover rounded-xl border border-slate-200 cursor-pointer" onClick={() => setPreviewModal({ url: f.preview, type: f.type || 'image/jpeg', name: f.name })} />
                              : <div className="w-full aspect-square rounded-xl border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-1 p-1.5">
                                <span className="text-lg">📄</span>
                                <span className="text-[9px] text-slate-500 text-center truncate w-full">{f.name}</span>
                              </div>
                            }
                            <button
                              type="button"
                              onClick={() => removeFile(i)}
                              className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-600 text-white rounded-full text-[10px] font-bold flex items-center justify-center cursor-pointer"
                              title="Hapus file"
                            >
                              ✕
                            </button>
                            <p className="text-[9px] text-slate-400 mt-0.5 text-center">{formatSize(f.size)}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {files.length < MAX_FILES && (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => cameraInputRef.current?.click()}
                            style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                            className="py-3 px-3 rounded-xl hover:opacity-90 flex flex-col items-center justify-center gap-1 transition-opacity cursor-pointer"
                          >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><circle cx="12" cy="13" r="3" /></svg>
                            <span className="text-xs font-bold">Foto Kamera</span>
                            <span className="text-[10px] opacity-80">Ambil foto langsung</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="py-3 px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer"
                          >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                            <span className="text-xs font-bold">Galeri / File</span>
                            <span className="text-[10px] text-slate-500">
                              {files.length === 0 ? 'Pilih foto atau PDF' : `Tambah (${files.length}/${MAX_FILES})`}
                            </span>
                          </button>
                        </div>
                        <p className="text-[10px] text-slate-400 text-center">
                          JPG, PNG, PDF, DOC (maks. {MAX_FILES} file, dikompres otomatis)
                        </p>
                      </div>
                    )}
                    <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" onChange={handleFileChange} className="hidden" />
                    <input ref={fileInputRef} type="file" multiple accept="image/*,.pdf,.doc,.docx" onChange={handleFileChange} className="hidden" />
                  </>
                )}

                {fileError && <p className="text-xs text-red-600 mt-1.5 font-semibold">{fileError}</p>}
              </div>

              {/* Catatan Tambahan Opsional (Khusus Mode Nilai 100) */}
              {isNilai100Mode && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    3. Catatan Tambahan <span className="text-slate-400 font-normal">(opsional — mis. UH Bab 3 / Asesmen Sumatif)</span>
                  </label>
                  <textarea
                    value={alasan}
                    onChange={e => setAlasan(e.target.value)}
                    rows={2}
                    placeholder="Opsional: tulis nama bab atau catatan tambahan..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs text-slate-800 focus:border-slate-400 outline-none resize-none"
                  />
                </div>
              )}

              {/* 4. Link Tambahan (Opsional) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Link Tambahan <span className="text-slate-400 font-normal">(opsional — YouTube / Google Drive)</span>
                </label>
                <input
                  type="url"
                  value={linkPendukung}
                  onChange={e => setLinkPendukung(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:border-slate-400 outline-none"
                />
              </div>

              {errorMsg && (
                <div className="bg-white border border-slate-200 border-l-4 border-l-[#E94560] rounded-xl p-3 text-red-700 text-xs font-semibold">
                  {errorMsg}
                </div>
              )}

              {/* Footer Actions */}
              <div className="pt-2 border-t border-slate-200 space-y-2">
                {missingSubmitReason && (
                  <p className="text-[11px] text-slate-500 text-center">
                    {missingSubmitReason}
                  </p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={saving}
                    className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={saving || Boolean(missingSubmitReason)}
                    className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-xl text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {saving ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        <span>{uploading ? 'Mengupload bukti...' : 'Mengirim...'}</span>
                      </>
                    ) : (
                      <span>
                        Kirim Pengajuan (+{(Number(modal.poin) || 0) * (supportsMultiQuantity(modal) ? submitQty : 1)} Poin)
                      </span>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ─── MODAL REVISI PENGAJUAN (FLAT SOLID) ─── */}
      {resubmitItem && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-3 sm:p-5 animate-fade-in"
          onClick={e => e.target === e.currentTarget && !resubmitSaving && closeResubmitModal()}
        >
          <div className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 bg-white border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Revisi Pengajuan</span>
                <p className="text-slate-900 font-bold text-sm sm:text-[15px] leading-snug mt-0.5">{resubmitItem.jenis}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-2.5 py-1 rounded-lg text-xs font-extrabold tabular-nums"
                >
                  +{resubmitItem.poin_diajukan} Poin
                </span>
                <button
                  type="button"
                  disabled={resubmitSaving}
                  onClick={closeResubmitModal}
                  className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 font-bold text-sm flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            <form onSubmit={handleResubmitSubmit} className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
              {restoredDraftNotice && (
                <div className="px-3 py-2 bg-white border border-slate-200 border-l-4 border-l-[#7AE582] rounded-xl flex items-center justify-between gap-2 text-[11px] text-slate-700 font-semibold">
                  <span>Draf revisi &amp; bukti terakhir dipulihkan otomatis.</span>
                  <button
                    type="button"
                    onClick={() => setRestoredDraftNotice(false)}
                    className="text-slate-400 hover:text-slate-700 font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}
              <div className="bg-white border border-slate-200 border-l-4 border-l-amber-500 p-3.5 rounded-xl space-y-2">
                <div className="flex items-center gap-2">
                  <span className="w-4 h-4 rounded-md bg-amber-500 text-white inline-flex items-center justify-center text-[10px] font-black shrink-0">
                    !
                  </span>
                  <p className="font-bold text-slate-900">
                    Catatan Guru ({resubmitItem.reviewed_by || 'Reviewer'})
                  </p>
                </div>
                <p className="text-slate-800 bg-slate-50 p-2.5 rounded-lg border border-slate-200 leading-relaxed">
                  {resubmitItem.catatan_reviewer || 'Silakan perbaiki data pengajuan sesuai petunjuk.'}
                </p>
                {resubmitItem.reviewer_attachment && (
                  <div className="flex items-center gap-2 pt-1">
                    <span className="font-semibold text-slate-700">Lampiran Guru:</span>
                    <button
                      type="button"
                      onClick={() => openFile(resubmitItem.reviewer_attachment)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-slate-800 font-bold text-[11px] hover:bg-slate-50 cursor-pointer"
                    >
                      📎 {resubmitItem.reviewer_attachment.name || 'File Lampiran Guru'}
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1.5">
                  Tanggal Pelaksanaan / Kegiatan <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  value={resubmitTanggalKegiatan}
                  onChange={e => setResubmitTanggalKegiatan(e.target.value)}
                  max={new Date().toISOString().slice(0, 10)}
                  required
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 bg-white focus:border-slate-400 outline-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1.5">
                  Keterangan Pengajuan <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={resubmitAlasan}
                  onChange={e => setResubmitAlasan(e.target.value)}
                  required
                  rows={3}
                  placeholder="Perbaiki keterangan pengajuanmu sesuai catatan guru..."
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm focus:border-slate-400 outline-none resize-none"
                />
                <p className={`text-[11px] mt-1 ${resubmitAlasan.trim().length < MIN_ALASAN_LENGTH ? 'text-amber-600' : 'text-emerald-600 font-semibold'}`}>
                  {resubmitAlasan.trim().length < MIN_ALASAN_LENGTH
                    ? `Minimal ${MIN_ALASAN_LENGTH} karakter (${resubmitAlasan.trim().length}/${MIN_ALASAN_LENGTH})`
                    : `✓ ${resubmitAlasan.trim().length} karakter`}
                </p>
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1.5">
                  File Bukti Pendukung <span className="text-red-500">*</span>{' '}
                  <span className="text-slate-400 font-normal">(wajib min. 1 file, maks {MAX_FILES} file)</span>
                </label>

                {resubmitExistingFiles.length > 0 && (
                  <div className="space-y-1.5 mb-2">
                    <span className="text-[10px] text-slate-500 font-semibold block">File sebelumnya:</span>
                    <div className="flex flex-wrap gap-1.5">
                      {resubmitExistingFiles.map((f, i) => (
                        <div key={i} className="flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200">
                          <span>{f.type?.startsWith('image/') ? '🖼️' : '📄'}</span>
                          <span className="truncate max-w-[140px]">{f.name || `Bukti ${i + 1}`}</span>
                          <button type="button" onClick={() => removeResubmitExistingFile(i)} className="text-slate-500 hover:text-red-600 font-bold ml-1 cursor-pointer">✕</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {resubmitNewFiles.length > 0 && (
                  <div className="space-y-1.5 mb-2">
                    <span className="text-[10px] text-slate-600 font-bold block">File baru yang akan diupload:</span>
                    <div className="flex flex-wrap gap-1.5">
                      {resubmitNewFiles.map((f, i) => (
                        <div key={i} className="flex items-center gap-1.5 bg-white text-slate-800 px-2.5 py-1 rounded-lg border border-slate-300 font-semibold">
                          <span>{f.type?.startsWith('image/') ? '🖼️' : '📄'}</span>
                          <span className="truncate max-w-[140px]">{f.name}</span>
                          <button type="button" onClick={() => removeResubmitNewFile(i)} className="text-slate-500 hover:text-red-600 font-bold ml-0.5 cursor-pointer">✕</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {resubmitExistingFiles.length + resubmitNewFiles.length < MAX_FILES && (
                  <div className="grid grid-cols-2 gap-2">
                    <label
                      style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                      className="py-2.5 px-3 font-bold text-xs rounded-xl cursor-pointer hover:opacity-90 transition-opacity inline-flex items-center justify-center gap-1.5"
                    >
                      <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><circle cx="12" cy="13" r="3" /></svg>
                      <span>Foto Kamera</span>
                      <input type="file" accept="image/*" capture="environment" onChange={handleResubmitFileChange} className="hidden" />
                    </label>
                    <label className="py-2.5 px-3 bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs rounded-xl cursor-pointer border border-slate-300 transition-colors inline-flex items-center justify-center gap-1.5">
                      <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                      <span>Galeri / File</span>
                      <input type="file" multiple accept="image/*,.pdf,.doc,.docx" onChange={handleResubmitFileChange} className="hidden" />
                    </label>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Link Tambahan <span className="text-slate-400 font-normal">(opsional)</span>
                </label>
                <input
                  type="url"
                  value={resubmitLink}
                  onChange={e => setResubmitLink(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:border-slate-400 outline-none"
                />
              </div>

              {resubmitError && (
                <div className="p-3 bg-white border border-slate-200 border-l-4 border-l-[#E94560] rounded-xl text-red-700 font-semibold">
                  {resubmitError}
                </div>
              )}

              <div className="flex gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={closeResubmitModal}
                  disabled={resubmitSaving}
                  className="px-4 py-2.5 border border-slate-300 text-slate-700 rounded-xl font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={resubmitSaving || resubmitAlasan.trim().length < MIN_ALASAN_LENGTH || resubmitExistingFiles.length + resubmitNewFiles.length === 0}
                  className="flex-1 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                >
                  {resubmitSaving ? <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : 'Kirim Ulang Revisi'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Pop-up Konfirmasi Mapel Duplikat (Flat Solid eBudiMulia) */}
      {duplicateMapelConfirm && createPortal(
        <div
          className="fixed inset-0 z-[10000] bg-black/65 flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setDuplicateMapelConfirm(null)}
        >
          <div
            className="bg-white w-full max-w-sm rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-amber-500 text-white font-black text-sm flex items-center justify-center shrink-0">
                  !
                </span>
                <h4 className="text-sm font-extrabold text-slate-900">Mapel Sudah Terpilih</h4>
              </div>
              <button
                type="button"
                onClick={() => setDuplicateMapelConfirm(null)}
                className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-xs flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700 leading-relaxed">
              <p>
                Mata pelajaran <strong className="text-slate-900">{duplicateMapelConfirm.mapel}</strong> sudah dipilih pada{' '}
                <strong className="text-slate-900">
                  Nilai 100 {duplicateMapelConfirm.existingSlots.map(n => `#${n}`).join(', ')}
                </strong>.
              </p>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 border-l-4 border-l-amber-500 text-slate-700">
                Jika kamu benar-benar mendapat nilai 100 lebih dari sekali di mapel ini, kamu <strong className="text-slate-900">wajib melampirkan bukti foto lembar nilai yang berbeda</strong> (misalnya ulangan/asesmen bab yang berbeda).
              </div>
              <p className="text-[11px] text-slate-500">
                Apakah kamu ingin tetap memilih mapel ini untuk Nilai 100 #{duplicateMapelConfirm.slotIdx + 1}?
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDuplicateMapelConfirm(null)}
                className="py-2.5 px-3 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs rounded-xl cursor-pointer transition-colors"
              >
                Batalkan
              </button>
              <button
                type="button"
                onClick={() => {
                  const { slotIdx, mapel } = duplicateMapelConfirm
                  setSlotMapels(prev => ({ ...prev, [slotIdx]: mapel }))
                  setDuplicateMapelConfirm(null)
                }}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="py-2.5 px-3 hover:opacity-90 font-bold text-xs rounded-xl cursor-pointer transition-opacity"
              >
                Lanjutkan
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Pop-up Preview Viewer Universal */}
      {previewModal && createPortal(
        <div className="fixed inset-0 z-[10000] bg-black/75 flex items-center justify-center p-3 sm:p-6 animate-fade-in" onClick={() => setPreviewModal(null)}>
          <div className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-base">{previewModal.type === 'link' ? '🔗' : previewModal.type?.startsWith('image/') ? '🖼️' : '📄'}</span>
                <p className="font-bold text-xs sm:text-sm truncate">{previewModal.name}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a href={previewModal.url} target="_blank" rel="noreferrer"
                  className="px-3 py-1 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold rounded-lg transition-colors">
                  Buka Tab Baru ↗
                </a>
                <button type="button" onClick={() => setPreviewModal(null)} className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white font-bold text-sm cursor-pointer">✕</button>
              </div>
            </div>
            <div className="p-3 sm:p-4 flex-1 overflow-auto bg-slate-100 flex items-center justify-center min-h-[300px]">
              {previewModal.type === 'link' ? (
                <div className="bg-white p-6 rounded-2xl border border-slate-200 max-w-md text-center space-y-4">
                  <div className="text-2xl">🔗</div>
                  <p className="text-xs text-slate-700 break-all font-mono bg-slate-50 p-2.5 rounded-lg border border-slate-200">{previewModal.url}</p>
                  <a href={previewModal.url} target="_blank" rel="noreferrer"
                    className="inline-block px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl">
                    Kunjungi Tautan ↗
                  </a>
                </div>
              ) : previewModal.type?.startsWith('image/') ? (
                <img src={previewModal.url} alt={previewModal.name} className="max-w-full max-h-[75vh] rounded-lg object-contain" />
              ) : (
                <iframe src={previewModal.url} title={previewModal.name} className="w-full h-[75vh] rounded-xl border border-slate-200 bg-white" />
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

// ─── Sub-komponen: 1 Baris Katalog Bersih (Cukup 1 Tombol "Ajukan", Tanpa Keranjang & Stepper Membingungkan) ───
function KatalogItem({ item, showCategory = false, onAjukan, disabled }) {
  return (
    <div
      onClick={() => !disabled && onAjukan(item)}
      className={`flex items-center justify-between gap-3 px-4 py-3.5 transition-colors ${disabled ? 'opacity-50 cursor-not-allowed' : 'hover:bg-slate-50 cursor-pointer'
        }`}
    >
      <div className="min-w-0 flex-1">
        {showCategory && item.kategori && (
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-0.5 truncate">
            {getCategoryChipLabel(item.kategori)}
          </p>
        )}
        <p className="font-semibold text-slate-900 text-xs sm:text-sm leading-snug">
          {item.jenis}
        </p>
        {item.keterangan && (
          <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
            {item.keterangan}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span
          style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
          className="text-xs font-extrabold px-2.5 py-1 rounded-lg tabular-nums"
        >
          +{item.poin}
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation()
            onAjukan(item)
          }}
          style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
          className="px-3 py-1.5 hover:opacity-90 disabled:opacity-40 text-xs font-bold rounded-xl transition-opacity cursor-pointer disabled:cursor-not-allowed"
        >
          Ajukan
        </button>
      </div>
    </div>
  )
}
