import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { showLocalNotif } from '../utils/pushNotif'

// ─── Kompresi gambar via Canvas (tanpa library eksternal) ───
async function compressImage(file, maxBytes = 1024 * 1024) {
  if (!file.type.startsWith('image/') || file.size <= maxBytes) return file
  return new Promise(resolve => {
    const reader = new FileReader()
    reader.onload = e => {
      const img = new Image()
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
        const tryCompress = q => {
          canvas.toBlob(blob => {
            if (!blob) { resolve(file); return }
            if (blob.size <= maxBytes || q <= 0.3) resolve(new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() }))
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
const ALLOWED_TYPES = ['image/jpeg','image/jpg','image/png','image/webp','image/gif','application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document']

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
        const articleTitle = match ? match[2] : subKat
        
        currentGroup = {
          isGroup: true,
          articleNo: articleNo || '',
          title: articleTitle || subKat,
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

export default function SiswaPengajuanPoinSection({ studentData, activeTa, initialTab = 'katalog' }) {
  const nisn = studentData?.nisn

  // ─── State ───
  const [banInfo, setBanInfo]           = useState(null)
  const [banLoading, setBanLoading]     = useState(true)
  const [katalog, setKatalog]           = useState([])
  const [katalogLoading, setKatalogLoading] = useState(true)
  const [byKategori, setByKategori]     = useState({})
  const [openKategori, setOpenKategori] = useState({})
  const [openSubKategori, setOpenSubKategori] = useState({})
  const [search, setSearch]             = useState('')
  const [semester, setSemester]         = useState(1)

  // Riwayat
  const [activeTab, setActiveTab]       = useState(initialTab || 'katalog') // 'katalog' | 'riwayat'
  const [riwayat, setRiwayat]           = useState([])
  const [riwayatLoading, setRiwayatLoading] = useState(false)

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

  // Modal pengajuan
  const [modal, setModal]               = useState(null) // katalog item yang dipilih
  const [tanggalKegiatan, setTanggalKegiatan] = useState(new Date().toISOString().slice(0, 10))
  const [alasan, setAlasan]             = useState('')
  const [linkPendukung, setLinkPendukung] = useState('')
  const [files, setFiles]               = useState([])
  const [fileError, setFileError]       = useState('')
  const [uploading, setUploading]       = useState(false)
  const [saving, setSaving]             = useState(false)
  const [successMsg, setSuccessMsg]     = useState('')
  const [errorMsg, setErrorMsg]         = useState('')
  const [previewModal, setPreviewModal] = useState(null) // { url, type, name }

  // Modal Resubmit Revisi
  const [resubmitItem, setResubmitItem]           = useState(null)
  const [resubmitTanggalKegiatan, setResubmitTanggalKegiatan] = useState(new Date().toISOString().slice(0, 10))
  const [resubmitAlasan, setResubmitAlasan]       = useState('')
  const [resubmitLink, setResubmitLink]           = useState('')
  const [resubmitExistingFiles, setResubmitExistingFiles] = useState([])
  const [resubmitNewFiles, setResubmitNewFiles]   = useState([])
  const [resubmitError, setResubmitError]         = useState('')
  const [resubmitSaving, setResubmitSaving]       = useState(false)

  // ─── Keranjang Pengajuan Poin (Multi-Item Checkout ala Shopee/Tokopedia) ───
  const [cart, setCart]                           = useState({}) // { [catalogId]: { item, qty, tanggal_kegiatan, alasan, link, files, fileError } }
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false)
  const [checkoutSaving, setCheckoutSaving]       = useState(false)
  const [checkoutError, setCheckoutError]         = useState('')

  const cartList = Object.values(cart)
  const totalCartQty = cartList.reduce((sum, c) => sum + (c.qty || 1), 0)
  const totalCartPoints = cartList.reduce((sum, c) => sum + ((c.qty || 1) * (c.item.poin || 0)), 0)

  const fileInputRef = useRef()

  useEffect(() => {
    if (nisn) { checkBan(); fetchKatalog(); fetchSemester() }
  }, [nisn, activeTa])

  useEffect(() => {
    if (activeTab === 'riwayat' && nisn) fetchRiwayat()
  }, [activeTab, nisn])

  // ─── Fetch helpers ───
  const fetchSemester = async () => {
    if (!activeTa?.id) return
    const { data } = await supabase.from('semester').select('*').eq('tahun_ajaran_id', activeTa.id).order('nomor')
    const today = new Date().toISOString().slice(0, 10)
    const active =
      (data || []).find(s => s.is_aktif) ||
      (data || []).find(s => s.tanggal_mulai <= today && s.tanggal_selesai >= today)
    setSemester(active?.nomor || 1)
  }

  const checkBan = async () => {
    setBanLoading(true)
    const { data } = await supabase.from('pengajuan_poin_ban').select('*').eq('nisn', nisn).eq('is_active', true).maybeSingle()
    if (data && data.banned_until && new Date(data.banned_until) < new Date()) {
      await supabase.from('pengajuan_poin_ban').update({ is_active: false }).eq('nisn', nisn)
      setBanInfo(null)
    } else { setBanInfo(data || null) }
    setBanLoading(false)
  }

  const fetchKatalog = async () => {
    setKatalogLoading(true)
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
    
    // Buka semua kategori by default
    const allOpen = {}
    Object.keys(sortedGrouped).forEach(k => allOpen[k] = true)
    setOpenKategori(allOpen)
    setKatalogLoading(false)
  }

  const fetchRiwayat = async () => {
    if (!activeTa?.id) return
    setRiwayatLoading(true)
    const { data } = await supabase.from('pengajuan_poin_positif').select('*')
      .eq('nisn', nisn).eq('tahun_ajaran_id', activeTa.id).order('created_at', { ascending: false })
    setRiwayat(data || [])
    setRiwayatLoading(false)
  }

  // ─── Filter katalog berdasarkan search ───
  const filtered = search.trim()
    ? katalog.filter(k =>
        k.jenis?.toLowerCase().includes(search.toLowerCase()) ||
        k.kode?.toLowerCase().includes(search.toLowerCase()) ||
        k.kategori?.toLowerCase().includes(search.toLowerCase()) ||
        k.keterangan?.toLowerCase().includes(search.toLowerCase())
      )
    : null

  // ─── File handling ───
  const handleFileChange = async e => {
    const selected = Array.from(e.target.files || [])
    setFileError('')
    if (files.length + selected.length > MAX_FILES) { setFileError(`Maks ${MAX_FILES} file.`); return }
    const newFiles = []
    for (const f of selected) {
      if (!ALLOWED_TYPES.includes(f.type)) { setFileError(`Format tidak didukung: ${f.name}`); continue }
      let processed = f.type.startsWith('image/') ? await compressImage(f, MAX_FILE_SIZE) : f
      if (processed.size > MAX_FILE_SIZE) { setFileError(`File "${f.name}" terlalu besar (maks 1 MB).`); continue }
      let preview = null
      if (processed.type.startsWith('image/')) {
        preview = await new Promise(r => { const fr = new FileReader(); fr.onload = e => r(e.target.result); fr.readAsDataURL(processed) })
      }
      newFiles.push({ file: processed, preview, name: f.name, size: processed.size, type: processed.type })
    }
    setFiles(prev => [...prev, ...newFiles])
    e.target.value = ''
  }

  const removeFile = idx => setFiles(prev => prev.filter((_, i) => i !== idx))

  const formatSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b/1024).toFixed(1) + ' KB' : (b/1048576).toFixed(1) + ' MB'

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
      return
    }
    const newFiles = []
    for (const f of selected) {
      if (!ALLOWED_TYPES.includes(f.type)) { setResubmitError(`Format tidak didukung: ${f.name}`); continue }
      let processed = f.type.startsWith('image/') ? await compressImage(f, MAX_FILE_SIZE) : f
      if (processed.size > MAX_FILE_SIZE) { setResubmitError(`File "${f.name}" terlalu besar (maks 1 MB).`); continue }
      let preview = null
      if (processed.type.startsWith('image/')) {
        preview = await new Promise(r => { const fr = new FileReader(); fr.onload = evt => r(evt.target.result); fr.readAsDataURL(processed) })
      }
      newFiles.push({ file: processed, preview, name: f.name, size: processed.size, type: processed.type })
    }
    setResubmitNewFiles(prev => [...prev, ...newFiles])
    e.target.value = ''
  }

  const handleResubmitSubmit = async (e) => {
    e.preventDefault()
    if (!resubmitItem) return
    if (!resubmitTanggalKegiatan) { setResubmitError('Tanggal pelaksanaan wajib diisi.'); return }
    if (resubmitAlasan.trim().length < 20) { setResubmitError('Alasan minimal 20 karakter.'); return }
    if (resubmitExistingFiles.length + resubmitNewFiles.length === 0) {
      setResubmitError('Wajib melampirkan minimal 1 file bukti foto/dokumen. Jika tidak memiliki bukti, silakan ajukan langsung ke guru terkait.')
      return
    }
    setResubmitError(''); setResubmitSaving(true)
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
        updatedBuktiFiles.push({ type: 'link', url: formattedUrl, name: 'Link Pendukung (YouTube/Drive/dll)' })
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
      setResubmitItem(null)
      setSuccessMsg('Revisi pengajuan berhasil dikirim ulang! Menunggu review guru BK.')
      showLocalNotif(
        '[Siswa] Revisi Pengajuan Poin Terkirim',
        `Revisi pengajuan "${resubmitItem.jenis}" berhasil dikirim ulang dan menunggu review guru BK.`,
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

  // ─── Keranjang Pengajuan Handlers (Ala Shopee / Tokopedia - Rinci Per Butir) ───
  const handleToggleCart = (item) => {
    if (banInfo) return
    setCart(prev => {
      const next = { ...prev }
      if (next[item.id]) {
        delete next[item.id]
      } else {
        next[item.id] = {
          item,
          qty: 1,
          tanggal_kegiatan: new Date().toISOString().slice(0, 10),
          alasan: '',
          link: '',
          files: [],
          fileError: ''
        }
      }
      return next
    })
  }

  const handleUpdateCartQty = (itemId, delta) => {
    setCart(prev => {
      const current = prev[itemId]
      if (!current) return prev
      const newQty = (current.qty || 1) + delta
      const next = { ...prev }
      if (newQty <= 0) {
        delete next[itemId]
      } else {
        next[itemId] = { ...current, qty: Math.min(newQty, 20) }
      }
      return next
    })
  }

  const handleUpdateCartItemField = (itemId, field, value) => {
    setCart(prev => {
      const current = prev[itemId]
      if (!current) return prev
      return {
        ...prev,
        [itemId]: { ...current, [field]: value }
      }
    })
  }

  const handleItemFileChange = async (itemId, e) => {
    const selected = Array.from(e.target.files || [])
    const current = cart[itemId]
    if (!current) return

    const currentFiles = current.files || []
    if (currentFiles.length + selected.length > MAX_FILES) {
      handleUpdateCartItemField(itemId, 'fileError', `Maksimal ${MAX_FILES} file per butir poin.`)
      return
    }

    handleUpdateCartItemField(itemId, 'fileError', '')
    const newFiles = []
    for (const f of selected) {
      if (!ALLOWED_TYPES.includes(f.type)) {
        handleUpdateCartItemField(itemId, 'fileError', `Format tidak didukung: ${f.name}`)
        continue
      }
      let processed = f.type.startsWith('image/') ? await compressImage(f, MAX_FILE_SIZE) : f
      if (processed.size > MAX_FILE_SIZE) {
        handleUpdateCartItemField(itemId, 'fileError', `File "${f.name}" terlalu besar (maks 1 MB).`)
        continue
      }
      let preview = null
      if (f.type.startsWith('image/')) preview = URL.createObjectURL(processed)
      newFiles.push({ file: processed, name: f.name, type: f.type, size: processed.size, preview })
    }

    handleUpdateCartItemField(itemId, 'files', [...currentFiles, ...newFiles])
  }

  const handleItemRemoveFile = (itemId, fileIndex) => {
    const current = cart[itemId]
    if (!current) return
    const currentFiles = current.files || []
    const removed = currentFiles[fileIndex]
    if (removed?.preview) URL.revokeObjectURL(removed.preview)
    const updated = currentFiles.filter((_, idx) => idx !== fileIndex)
    handleUpdateCartItemField(itemId, 'files', updated)
  }

  const handleCheckoutSubmit = async e => {
    e.preventDefault()
    if (!activeTa?.id || totalCartQty === 0) return

    // Validasi setiap item di keranjang harus memiliki tanggal, alasan >= 20 karakter, dan wajib minimal 1 file bukti
    for (let i = 0; i < cartList.length; i++) {
      const c = cartList[i]
      if (!c.tanggal_kegiatan) {
        setCheckoutError(`Tanggal pelaksanaan pada butir #${i + 1} ("${c.item.jenis}") wajib diisi.`)
        return
      }
      if ((c.alasan || '').trim().length < 20) {
        setCheckoutError(`Rincian penjelasan pada butir #${i + 1} ("${c.item.jenis}") minimal 20 karakter.`)
        return
      }
      if ((c.files || []).length === 0) {
        setCheckoutError(`Bukti foto/dokumen pada butir #${i + 1} ("${c.item.jenis}") wajib diupload. Jika tidak memiliki bukti, silakan ajukan langsung ke guru terkait.`)
        return
      }
    }

    setCheckoutError('')
    setCheckoutSaving(true)

    try {
      const batchSessionId = crypto.randomUUID()
      const rowsToInsert = []

      // Upload file bukti spesifik per butir dan siapkan row pengajuan
      for (let i = 0; i < cartList.length; i++) {
        const c = cartList[i]
        const itemQty = c.qty || 1
        const totalPoinItem = c.item.poin * itemQty
        const jenisLabel = itemQty > 1 ? `${c.item.jenis} (${itemQty}x)` : c.item.jenis
        const buktiFiles = []

        // Upload bukti files untuk item ini
        for (const f of (c.files || [])) {
          const ext = f.name.split('.').pop()
          const safeKode = (c.item.kode || `item_${i}`).replace(/[^a-zA-Z0-9_-]/g, '_')
          const path = `pengajuan-poin/${nisn}/${batchSessionId}/${safeKode}_${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
          const { error: uploadErr } = await supabase.storage
            .from('bukti-pengajuan')
            .upload(path, f.file, { contentType: f.type })
          if (uploadErr) throw new Error(`Gagal upload bukti untuk "${c.item.jenis}": ` + uploadErr.message)
          buktiFiles.push({ path, name: f.name, type: f.type, size: f.size })
        }

        // Link pendukung spesifik untuk item ini
        if ((c.link || '').trim()) {
          let formattedUrl = c.link.trim()
          if (!/^https?:\/\//i.test(formattedUrl)) formattedUrl = 'https://' + formattedUrl
          buktiFiles.push({ type: 'link', url: formattedUrl, name: 'Link Pendukung' })
        }

        const keteranganAlasan = itemQty > 1
          ? `${c.alasan.trim()}\n[Kuantitas: ${itemQty}x (${itemQty} × ${c.item.poin} = +${totalPoinItem} Poin)]`
          : c.alasan.trim()

        rowsToInsert.push({
          id: crypto.randomUUID(),
          nisn,
          nama_siswa: studentData?.nama_lengkap,
          kelas: studentData?.kelas,
          tahun_ajaran_id: activeTa.id,
          semester,
          catalog_id: c.item.id,
          kode_katalog: c.item.kode,
          jenis: jenisLabel,
          kategori: c.item.kategori,
          poin_diajukan: totalPoinItem,
          tanggal_kegiatan: c.tanggal_kegiatan,
          alasan: keteranganAlasan,
          bukti_files: buktiFiles,
          status: 'pending'
        })
      }

      const { error: insErr } = await supabase.from('pengajuan_poin_positif').insert(rowsToInsert)
      if (insErr) throw insErr

      const msg = `🎉 Berhasil mengirim ${cartList.length} jenis pengajuan (Total ${totalCartQty} butir • +${totalCartPoints} Poin)! Menunggu review guru BK.`
      setSuccessMsg(msg)
      showLocalNotif(
        '[Siswa] Pengajuan Poin Berhasil Dikirim',
        `Pengajuan ${cartList.length} jenis poin (+${totalCartPoints} Poin) telah dikirim ke guru BK.`,
        {
          tag: `pengajuan-cart-${batchSessionId}`,
          data: { url: '/dashboard?menu=AJUKAN_POIN&tab=riwayat', targetMenu: 'AJUKAN_POIN', targetTab: 'riwayat', role: 'Siswa' }
        }
      )

      // Bersihkan keranjang & modal
      setCart({})
      setCheckoutModalOpen(false)
      setTimeout(() => setSuccessMsg(''), 7000)

      setActiveTab('riwayat')
      fetchRiwayat()
    } catch (err) {
      console.error('Error checkout submit:', err)
      setCheckoutError(err.message || 'Terjadi kesalahan saat mengirim pengajuan.')
    } finally {
      setCheckoutSaving(false)
    }
  }

  // ─── Submit pengajuan satuan (langsung) ───
  const openModal = async (katalogItem) => {
    if (banInfo) return
    setTanggalKegiatan(new Date().toISOString().slice(0, 10))
    setAlasan(''); setLinkPendukung(''); setFiles([]); setFileError(''); setErrorMsg(''); setSuccessMsg('')
    setModal(katalogItem)
  }

  const handleSubmit = async e => {
    e.preventDefault()
    if (!modal || !activeTa?.id) return
    if (!tanggalKegiatan) { setErrorMsg('Tanggal pelaksanaan wajib diisi.'); return }
    if (alasan.trim().length < 20) { setErrorMsg('Alasan minimal 20 karakter.'); return }
    if (files.length === 0) {
      setErrorMsg('Wajib upload minimal 1 file bukti foto/dokumen. Jika tidak memiliki bukti, silakan ajukan langsung ke guru terkait.')
      return
    }
    setErrorMsg(''); setSaving(true)
    try {
      setUploading(true)
      const pengajuanId = crypto.randomUUID()
      const buktiFiles = []
      for (const f of files) {
        const ext = f.name.split('.').pop()
        const path = `pengajuan-poin/${nisn}/${pengajuanId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
        const { error: uploadErr } = await supabase.storage.from('bukti-pengajuan').upload(path, f.file, { contentType: f.type })
        if (uploadErr) throw new Error('Gagal upload: ' + uploadErr.message)
        buktiFiles.push({ path, name: f.name, type: f.type, size: f.size })
      }
      // Jika ada link pendukung, tambahkan ke buktiFiles
      if (linkPendukung.trim()) {
        let formattedUrl = linkPendukung.trim()
        if (!/^https?:\/\//i.test(formattedUrl)) formattedUrl = 'https://' + formattedUrl
        buktiFiles.push({ type: 'link', url: formattedUrl, name: 'Link Pendukung (YouTube/Drive/dll)' })
      }
      setUploading(false)

      const insertData = {
        id: pengajuanId, nisn, nama_siswa: studentData?.nama_lengkap,
        kelas: studentData?.kelas, tahun_ajaran_id: activeTa.id, semester,
        catalog_id: modal.id, kode_katalog: modal.kode, jenis: modal.jenis,
        kategori: modal.kategori, poin_diajukan: modal.poin,
        tanggal_kegiatan: tanggalKegiatan,
        alasan: alasan.trim(), bukti_files: buktiFiles, status: 'pending',
      }

      let { error } = await supabase.from('pengajuan_poin_positif').insert(insertData)
      if (error && error.message?.includes('tanggal_kegiatan')) {
        delete insertData.tanggal_kegiatan
        const res = await supabase.from('pengajuan_poin_positif').insert(insertData)
        error = res.error
      }

      if (error) throw error
      const modalJenis = modal.jenis
      const modalPoin = modal.poin
      setModal(null)
      setSuccessMsg(`Pengajuan "${modalJenis}" berhasil dikirim! Menunggu review guru BK.`)
      showLocalNotif(
        '[Siswa] Pengajuan Poin Berhasil Dikirim',
        `Pengajuan "${modalJenis}" (+${modalPoin} Poin) telah dikirim dan menunggu review guru BK.`,
        {
          tag: `pengajuan-send-${pengajuanId}`,
          data: { url: '/dashboard?menu=AJUKAN_POIN&tab=riwayat', targetMenu: 'AJUKAN_POIN', targetTab: 'riwayat', role: 'Siswa' }
        }
      )
      setTimeout(() => setSuccessMsg(''), 7000)
      setActiveTab('riwayat'); fetchRiwayat()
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
    if (s === 'pending')    return <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-200"><span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse inline-block"/>Menunggu Review</span>
    if (s === 'revisi')     return <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">Perlu Revisi</span>
    if (s === 'disetujui')  return <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">Disetujui</span>
    if (s === 'ditolak')    return <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700 border border-red-200">Ditolak</span>
    return null
  }

  if (banLoading) return <div className="flex justify-center py-16"><div className="w-8 h-8 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin"/></div>

  return (
    <div className="space-y-4 animate-fade-in">

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">Pengajuan Poin Positif</h2>
          <p className="text-slate-500 text-xs mt-0.5">{activeTa?.nama} — Ajukan poin atas prestasimu</p>
        </div>
        <div className="flex gap-1 bg-slate-100 p-1 rounded-xl self-start sm:self-auto">
          <button
            onClick={() => setActiveTab('katalog')}
            style={activeTab === 'katalog' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${activeTab === 'katalog' ? '' : 'text-slate-600 hover:text-slate-900'}`}
          >
            Katalog Poin
          </button>
          <button
            onClick={() => setActiveTab('riwayat')}
            style={activeTab === 'riwayat' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${activeTab === 'riwayat' ? '' : 'text-slate-600 hover:text-slate-900'}`}
          >
            Riwayat Saya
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
            <strong className="text-slate-900">Wajib Upload Bukti:</strong> Setiap pengajuan poin mandiri melalui aplikasi wajib melampirkan minimal 1 bukti foto/dokumen. Jika tidak memiliki bukti, silakan ajukan langsung ke guru yang bersangkutan.
          </p>
        </div>
      )}

      {/* Ban Alert */}
      {banInfo && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start gap-3">
          <div className="w-9 h-9 bg-red-100 rounded-full flex items-center justify-center shrink-0">
            <svg className="w-5 h-5 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
          </div>
          <div>
            <p className="font-bold text-red-800 text-sm">Pengajuan Diblokir</p>
            <p className="text-red-600 text-xs mt-0.5">{banInfo.alasan || 'Hubungi guru BK untuk info lebih lanjut.'}</p>
            {banInfo.banned_until && <p className="text-red-500 text-xs mt-1 font-medium">Berlaku hingga: {new Date(banInfo.banned_until).toLocaleDateString('id-ID', { day:'numeric', month:'long', year:'numeric' })}</p>}
            {!banInfo.banned_until && <p className="text-red-500 text-xs mt-1 font-medium">Status: Blokir permanen</p>}
          </div>
        </div>
      )}

      {/* Success */}
      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 text-emerald-700 text-sm font-semibold">{successMsg}</div>
      )}

      {/* ─── TAB: KATALOG ─── */}
      {activeTab === 'katalog' && (
        <div className="space-y-3">
          {/* ─── STICKY TOP CHECKOUT BAR (Ala Shopee di Atas — Solid Pekat) ─── */}
          {totalCartQty > 0 && (
            <div
              style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
              className="sticky top-0 z-30 p-3 sm:p-3.5 rounded-2xl flex items-center justify-between gap-2.5 shadow-md"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="relative w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                >
                  <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                  </svg>
                  <span
                    style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                    className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold flex items-center justify-center leading-none"
                  >
                    {totalCartQty}
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-xs sm:text-sm leading-tight truncate">
                    {cartList.length} Jenis &bull; <span style={{ color: '#7AE582' }}>+{totalCartPoints} Poin</span>
                  </p>
                  <p className="text-[10px] sm:text-[11px] opacity-75 truncate mt-0.5">
                    {totalCartQty} item siap diajukan
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setCart({})}
                  style={{ backgroundColor: '#16213E', color: '#F9F7F7' }}
                  className="px-2.5 py-2 text-[11px] font-bold hover:opacity-90 rounded-xl transition-all cursor-pointer"
                  title="Bersihkan Keranjang"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => setCheckoutModalOpen(true)}
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-3.5 py-2 hover:opacity-90 active:scale-95 font-extrabold text-xs rounded-xl transition-all flex items-center gap-1 cursor-pointer"
                >
                  <span>Ajukan</span>
                  <span>&rarr;</span>
                </button>
              </div>
            </div>
          )}

          {/* Search */}
          <div className="relative">
            <svg className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            <input type="text" placeholder="Cari jenis poin positif..." value={search} onChange={e => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 border border-slate-200 rounded-xl text-sm bg-white focus:ring-2 focus:ring-emerald-500 outline-none" />
            {search && (
              <button onClick={() => setSearch('')} className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600">
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            )}
          </div>

          {katalogLoading ? (
            <div className="flex justify-center py-10"><div className="w-7 h-7 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin"/></div>
          ) : search.trim() ? (
            /* ─── Mode Search: flat list ─── */
            <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-100 text-xs text-slate-500 font-medium">
                {filtered.length} hasil untuk "{search}"
              </div>
              {filtered.length === 0 ? (
                <div className="py-10 text-center text-slate-400 text-sm">Tidak ada hasil yang cocok</div>
              ) : (
                <div className="divide-y divide-slate-50">
                  {filtered.map(k => (
                    <KatalogItem
                      key={k.id}
                      item={k}
                      onAjukan={openModal}
                      disabled={!!banInfo}
                      cartQty={cart[k.id]?.qty || 0}
                      onToggleCart={handleToggleCart}
                      onUpdateQty={handleUpdateCartQty}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* ─── Mode Normal: accordion per kategori ─── */
            <div className="space-y-2">
              {Object.keys(byKategori).map(kat => (
                <div key={kat} className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
                  {/* Accordion header */}
                  <button type="button" onClick={() => setOpenKategori(prev => ({ ...prev, [kat]: !prev[kat] }))}
                    className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-slate-50 transition-colors text-left">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                        className="w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M11.48 3.499a.562.562 0 011.04 0l2.125 5.111a.563.563 0 00.475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 00-.182.557l1.285 5.385a.562.562 0 01-.84.61l-4.725-2.885a.563.563 0 00-.586 0L6.982 20.54a.562.562 0 01-.84-.61l1.285-5.386a.562.562 0 00-.182-.557l-4.204-3.602a.562.562 0 01.321-.988l5.518-.442a.563.563 0 00.475-.345L11.48 3.5z"/></svg>
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 text-xs sm:text-sm leading-snug">{kat}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">{byKategori[kat].length} jenis poin</p>
                      </div>
                    </div>
                    <svg className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-200 ${openKategori[kat] ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5"/></svg>
                  </button>

                  {/* Accordion body */}
                  {openKategori[kat] && (
                    <div className="border-t border-slate-100 divide-y divide-slate-100 animate-fade-in">
                      {buildArticleGroups(byKategori[kat] || []).map((group, gIdx) => {
                        if (group.isGroup) {
                          const subKatKey = `${kat}__${group.fullSubKat}`
                          const isSubOpen = !!openSubKategori[subKatKey]
                          return (
                            <div key={group.fullSubKat || gIdx} className="bg-white">
                              {/* Sub-kategori Dropdown Header */}
                              <button
                                type="button"
                                onClick={() => setOpenSubKategori(prev => ({ ...prev, [subKatKey]: !prev[subKatKey] }))}
                                className="w-full bg-slate-50 hover:bg-slate-100 border-y border-slate-100 px-4 py-2.5 flex items-center justify-between transition-colors text-left select-none group"
                              >
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-[11px] font-black text-slate-800 bg-white border border-slate-200 px-1.5 py-0.5 rounded-md">
                                    {group.articleNo || '•'}
                                  </span>
                                  <span className="text-xs font-bold text-slate-900 tracking-tight">
                                    {group.title}
                                  </span>
                                  <span
                                    style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                                    className="text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                                  >
                                    {group.items.length} butir
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0 text-slate-500">
                                  <span className="text-[11px] font-bold hidden sm:inline">
                                    {isSubOpen ? 'Tutup' : 'Buka'}
                                  </span>
                                  <svg
                                    className={`w-4 h-4 transition-transform duration-200 ${isSubOpen ? 'rotate-180' : ''}`}
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                    strokeWidth="2.5"
                                  >
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                                  </svg>
                                </div>
                              </button>

                              {/* Sub-kategori Items */}
                              {isSubOpen && (
                                <div className="divide-y divide-slate-100 bg-white animate-fade-in">
                                  {group.items.map(k => (
                                    <KatalogItem
                                      key={k.id}
                                      item={k}
                                      isNested={true}
                                      onAjukan={openModal}
                                      disabled={!!banInfo}
                                      cartQty={cart[k.id]?.qty || 0}
                                      onToggleCart={handleToggleCart}
                                      onUpdateQty={handleUpdateCartQty}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          )
                        }
                        return (
                          <KatalogItem
                            key={group.item.id || gIdx}
                            item={group.item}
                            isNested={false}
                            onAjukan={openModal}
                            disabled={!!banInfo}
                            cartQty={cart[group.item.id]?.qty || 0}
                            onToggleCart={handleToggleCart}
                            onUpdateQty={handleUpdateCartQty}
                          />
                        )
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── TAB: RIWAYAT ─── */}
      {activeTab === 'riwayat' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="font-bold text-slate-800 text-sm">Riwayat Pengajuan Saya</h3>
            <button onClick={fetchRiwayat} className="text-xs text-emerald-600 font-semibold hover:text-emerald-800">Refresh</button>
          </div>
          {riwayatLoading ? (
            <div className="flex justify-center py-10"><div className="w-7 h-7 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin"/></div>
          ) : riwayat.length === 0 ? (
            <div className="py-14 text-center">
              <svg className="w-12 h-12 text-slate-200 mx-auto mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
              <p className="text-slate-400 text-sm font-medium">Belum ada pengajuan</p>
              <p className="text-slate-300 text-xs mt-1">Klik tombol "Ajukan Poin" di tab Katalog</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-50">
              {riwayat.map(r => (
                <div key={r.id} className="p-5">
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-slate-800 text-sm">{r.jenis}</span>
                        <span className="text-xs font-black text-emerald-600 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">+{r.poin_diajukan}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">{r.kategori} · {new Date(r.created_at).toLocaleDateString('id-ID', { day:'numeric', month:'long', year:'numeric' })}</p>
                    </div>
                    {statusBadge(r.status)}
                  </div>
                  <p className="text-xs text-slate-600 bg-slate-50 rounded-lg px-3 py-2 mb-2 line-clamp-2">{r.alasan}</p>

                  {/* Keterangan Disetujui */}
                  {r.status === 'disetujui' && (
                    <div className="bg-emerald-50/80 border border-emerald-200/80 rounded-xl p-3 mb-2 text-xs space-y-1 animate-fade-in">
                      <div className="flex items-center gap-1.5 font-bold text-emerald-800">
                        <svg className="w-4 h-4 text-emerald-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7"/></svg>
                        <span>Disetujui oleh: <strong>{r.reviewed_by || 'Guru / Kesiswaan'}</strong></span>
                      </div>
                      {r.reviewed_at && (
                        <p className="text-[11px] text-emerald-600/90 font-medium">
                          Waktu verifikasi: {new Date(r.reviewed_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} WIB
                        </p>
                      )}
                      {r.catatan_reviewer && (
                        <p className="text-xs text-emerald-900 bg-white/80 p-2 rounded-lg border border-emerald-200/60 mt-1.5 italic font-medium">
                          Catatan Guru: "{r.catatan_reviewer}"
                        </p>
                      )}
                    </div>
                  )}
                  
                  {/* Catatan Reviewer jika Ditolak */}
                  {r.status === 'ditolak' && (
                    <div className="bg-rose-50 border border-rose-200/80 rounded-xl p-3 mb-2 text-xs space-y-1 animate-fade-in">
                      <div className="flex items-center gap-1.5 font-bold text-rose-800">
                        <svg className="w-4 h-4 text-rose-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
                        <span>Ditolak oleh: <strong>{r.reviewed_by || 'Guru / Kesiswaan'}</strong></span>
                      </div>
                      {r.reviewed_at && (
                        <p className="text-[11px] text-rose-500 font-medium">
                          Waktu: {new Date(r.reviewed_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} WIB
                        </p>
                      )}
                      {r.catatan_reviewer && (
                        <p className="text-xs text-rose-900 bg-white/80 p-2 rounded-lg border border-rose-200/60 mt-1.5 font-medium">
                          Alasan: "{r.catatan_reviewer}"
                        </p>
                      )}
                    </div>
                  )}

                  {/* Card Alert jika Perlu Revisi */}
                  {r.status === 'revisi' && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 mb-3 text-xs space-y-2.5 animate-fade-in">
                      <div className="flex items-center gap-1.5 font-bold text-amber-900">
                        <span>Instruksi Revisi dari Guru ({r.reviewed_by || 'Reviewer'}):</span>
                      </div>
                      <p className="text-amber-900 bg-white p-3 rounded-lg border border-amber-200/80 font-medium leading-relaxed">
                        {r.catatan_reviewer || 'Silakan perbaiki data pengajuan sesuai instruksi guru.'}
                      </p>

                      {/* Lampiran Guru jika ada */}
                      {r.reviewer_attachment && (
                        <div className="flex items-center gap-2 pt-1 flex-wrap">
                          <span className="font-semibold text-slate-700 text-[11px]">Lampiran dari Guru:</span>
                          <button
                            type="button"
                            onClick={() => openFile(r.reviewer_attachment)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-amber-300 rounded-lg text-amber-900 font-bold text-xxs hover:bg-amber-100 transition-colors shadow-2xs"
                          >
                            {r.reviewer_attachment.name || 'File Lampiran Guru'}
                          </button>
                        </div>
                      )}

                      {/* Tombol Edit & Kirim Ulang (dikunci untuk POS-PKET-1 / POS-PKET-2 yang sudah otomatis dari sekolah) */}
                      <div className="pt-1">
                        {isAutoDisciplineItem(r) ? (
                          <p className="text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-2">
                            Butir katalog ini kini tidak lagi melalui pengajuan mandiri siswa (diproses langsung oleh sekolah/guru).
                          </p>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openResubmitModal(r)}
                            className="w-full sm:w-auto px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl shadow-xs transition-colors flex items-center justify-center gap-1.5"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                            </svg>
                            Edit &amp; Kirim Ulang Revisi
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {r.bukti_files?.length > 0 && (
                    <div className="flex gap-2 flex-wrap">
                      {r.bukti_files.map((bf, i) => (
                        <button key={i} type="button" onClick={() => openFile(bf)}
                          className="flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-xs text-emerald-700 hover:border-emerald-300 hover:bg-emerald-50 transition-colors font-medium">
                          {bf.name || `Bukti ${i+1}`}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── MODAL PENGAJUAN ─── */}
      {modal && createPortal(
        <div className="fixed inset-0 z-[9999] bg-slate-900/65 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in" onClick={e => e.target === e.currentTarget && setModal(null)}>
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-slide-up my-auto flex flex-col max-h-[85vh] border border-slate-100">
            {/* Modal header */}
            <div className="bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-4 shrink-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className="bg-white/20 text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full backdrop-blur-sm">{modal.kategori}</span>
                    <span className="font-mono text-[10px] text-emerald-100 font-bold bg-black/20 px-2 py-0.5 rounded-lg">{modal.display_no || modal.kode}</span>
                  </div>
                  <p className="text-white font-bold text-sm sm:text-base leading-snug">{modal.jenis}</p>
                </div>
                <div className="shrink-0 text-center bg-white/20 rounded-xl px-3 py-1.5 backdrop-blur-sm">
                  <p className="text-white text-xl sm:text-2xl font-black">+{modal.poin}</p>
                  <p className="text-white/80 text-[9px] font-bold tracking-wider">POIN</p>
                </div>
              </div>
              {modal.keterangan && <p className="text-emerald-100 text-xs mt-2 line-clamp-2">{modal.keterangan}</p>}
            </div>

            {/* Modal body */}
            <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">

              {/* Tanggal Pelaksanaan Kegiatan */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Tanggal Pelaksanaan / Kegiatan <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  value={tanggalKegiatan}
                  onChange={e => setTanggalKegiatan(e.target.value)}
                  max={new Date().toISOString().slice(0, 10)}
                  required
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 bg-white focus:ring-2 focus:ring-emerald-500 outline-none"
                />
                <p className="text-[10px] text-slate-400 mt-1">Pilih tanggal kapan kamu melaksanakan kegiatan ini.</p>
              </div>

              {/* Alasan */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Jelaskan mengapa kamu layak mendapat poin ini <span className="text-red-500">*</span>
                </label>
                <textarea value={alasan} onChange={e => setAlasan(e.target.value)} required rows={4}
                  placeholder="Contoh: Saya meraih juara 1 lomba olimpiade Matematika tingkat Kota pada tanggal ... yang diselenggarakan oleh ..."
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500 outline-none resize-none"/>
                <p className={`text-[10px] mt-1 ${alasan.length < 20 ? 'text-amber-500' : 'text-emerald-600 font-medium'}`}>
                  {alasan.length < 20 ? `${alasan.length}/20 karakter minimum` : `✓ ${alasan.length} karakter`}
                </p>
              </div>

              {/* Link Pendukung */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Link / URL Pendukung <span className="text-slate-400 font-normal">(opsional)</span>
                </label>
                <input type="url" value={linkPendukung} onChange={e => setLinkPendukung(e.target.value)}
                  placeholder="https://youtube.com/watch?... atau https://drive.google.com/..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-emerald-500 outline-none"/>
              </div>

              {/* Upload bukti (WAJIB) */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Upload Bukti Foto / Dokumen <span className="text-red-500">*</span>{' '}
                  <span className="text-slate-400 font-normal">(wajib min. 1 file, maks {MAX_FILES} file × 1 MB)</span>
                </label>

                {files.length > 0 && (
                  <div className="grid grid-cols-4 gap-2 mb-3">
                    {files.map((f, i) => (
                      <div key={i} className="relative group">
                        {f.preview
                          ? <img src={f.preview} alt={f.name} className="w-full aspect-square object-cover rounded-xl border border-slate-200 cursor-pointer" onClick={() => setPreviewModal({ url: f.preview, type: f.type || 'image/jpeg', name: f.name })}/>
                          : <div className="w-full aspect-square rounded-xl border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-1 p-1">
                              <span className="text-lg">📄</span>
                              <span className="text-[9px] text-slate-400 text-center truncate w-full px-1">{f.name}</span>
                            </div>
                        }
                        <button type="button" onClick={() => removeFile(i)}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 text-white rounded-full text-[10px] flex items-center justify-center shadow-sm opacity-0 group-hover:opacity-100 transition-opacity">✕</button>
                        <p className="text-[9px] text-slate-400 mt-0.5 text-center">{formatSize(f.size)}</p>
                      </div>
                    ))}
                  </div>
                )}

                {files.length < MAX_FILES && (
                  <button type="button" onClick={() => fileInputRef.current?.click()}
                    className={`w-full border-2 border-dashed rounded-xl py-5 flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                      files.length === 0
                        ? 'border-amber-300 bg-amber-50/40 text-amber-700 hover:border-emerald-400 hover:bg-emerald-50/30 hover:text-emerald-700'
                        : 'border-slate-200 text-slate-400 hover:border-emerald-400 hover:bg-emerald-50/30 hover:text-emerald-600'
                    }`}>
                    <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
                    <span className="text-xs font-bold">Upload bukti foto / dokumen ({files.length}/{MAX_FILES})</span>
                    <span className="text-[10px]">JPG, PNG, PDF, DOC — jika tidak ada bukti, ajukan langsung ke guru</span>
                  </button>
                )}
                <input ref={fileInputRef} type="file" multiple accept="image/*,.pdf,.doc,.docx" onChange={handleFileChange} className="hidden"/>

                {fileError && <p className="text-xs text-red-600 mt-1.5 font-medium">{fileError}</p>}
              </div>

              {errorMsg && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-red-700 text-sm">{errorMsg}</div>}

              {/* Actions */}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => setModal(null)} disabled={saving}
                  className="flex-1 py-2.5 border border-slate-200 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-50 transition-colors disabled:opacity-50">
                  Batal
                </button>
                <button type="submit" disabled={saving || alasan.trim().length < 20 || files.length === 0}
                  className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-bold rounded-xl text-sm transition-all flex items-center justify-center gap-2">
                  {saving
                    ? <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"/>{uploading ? 'Mengupload...' : 'Mengirim...'}</>
                    : <><svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/></svg>Kirim Pengajuan</>
                  }
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ─── MODAL REVISI PENGAJUAN (SISWA) ─── */}
      {resubmitItem && createPortal(
        <div className="fixed inset-0 z-[9999] bg-slate-900/65 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in" onClick={e => e.target === e.currentTarget && setResubmitItem(null)}>
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-slide-up my-auto flex flex-col max-h-[85vh] border border-slate-100">
            
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-amber-600 to-orange-600 px-5 py-4 shrink-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <span className="bg-white/20 text-white text-[10px] font-bold px-2 py-0.5 rounded-full backdrop-blur-sm">Revisi Pengajuan</span>
                  <p className="text-white font-bold text-sm sm:text-base leading-snug mt-1">{resubmitItem.jenis}</p>
                </div>
                <div className="shrink-0 text-center bg-white/20 rounded-xl px-3 py-1.5 backdrop-blur-sm">
                  <p className="text-white text-xl sm:text-2xl font-black">+{resubmitItem.poin_diajukan}</p>
                  <p className="text-white/80 text-[9px] font-bold tracking-wider">POIN</p>
                </div>
              </div>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleResubmitSubmit} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 text-xs">
              
              {/* Catatan Reviewer & Attachment Reference */}
              <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-xl space-y-2">
                <p className="font-bold text-amber-900 flex items-center gap-1.5">
                  <span>📌 Catatan Guru ({resubmitItem.reviewed_by || 'Reviewer'}):</span>
                </p>
                <p className="text-amber-800 font-medium bg-amber-100/70 p-2.5 rounded-lg border border-amber-200/60">
                  {resubmitItem.catatan_reviewer || 'Silakan perbaiki data pengajuan sesuai petunjuk.'}
                </p>
                {resubmitItem.reviewer_attachment && (
                  <div className="flex items-center gap-2 pt-1">
                    <span className="font-semibold text-slate-700">Lampiran dari Guru:</span>
                    <button
                      type="button"
                      onClick={() => openFile(resubmitItem.reviewer_attachment)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-amber-300 rounded-lg text-amber-900 font-bold text-xxs hover:bg-amber-100 transition-colors shadow-2xs"
                    >
                      <span>📎</span> {resubmitItem.reviewer_attachment.name || 'File Lampiran Guru'}
                    </button>
                  </div>
                )}
              </div>

              {/* Tanggal Pelaksanaan Kegiatan */}
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  Tanggal Pelaksanaan / Kegiatan <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  value={resubmitTanggalKegiatan}
                  onChange={e => setResubmitTanggalKegiatan(e.target.value)}
                  max={new Date().toISOString().slice(0, 10)}
                  required
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 bg-white focus:ring-2 focus:ring-amber-500 outline-none"
                />
                <p className="text-[10px] text-slate-400 mt-1">Pilih tanggal kapan kamu melaksanakan kegiatan ini.</p>
              </div>

              {/* Alasan */}
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  Alasan / Keterangan Pengajuan <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={resubmitAlasan}
                  onChange={e => setResubmitAlasan(e.target.value)}
                  required
                  rows={4}
                  placeholder="Jelaskan atau perbaiki keterangan pengajuan Anda..."
                  className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-amber-500 outline-none resize-none"
                />
                <p className={`text-[10px] mt-1 ${resubmitAlasan.length < 20 ? 'text-amber-500' : 'text-emerald-600 font-medium'}`}>
                  {resubmitAlasan.length < 20 ? `${resubmitAlasan.length}/20 karakter minimum` : `✓ ${resubmitAlasan.length} karakter`}
                </p>
              </div>

              {/* Link Pendukung */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Link / URL Pendukung <span className="text-slate-400 font-normal">(opsional)</span>
                </label>
                <input
                  type="url"
                  value={resubmitLink}
                  onChange={e => setResubmitLink(e.target.value)}
                  placeholder="https://youtube.com/... atau https://drive.google.com/..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-amber-500 outline-none"
                />
              </div>

              {/* Bukti Existing & Bukti Baru (WAJIB) */}
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  File Bukti Pendukung <span className="text-red-500">*</span>{' '}
                  <span className="text-slate-400 font-normal">(wajib min. 1 file, maks {MAX_FILES} file)</span>
                </label>

                {/* Existing files */}
                {resubmitExistingFiles.length > 0 && (
                  <div className="space-y-1.5 mb-2">
                    <span className="text-[10px] text-slate-500 font-semibold block">File yang sudah diupload sebelumnya:</span>
                    <div className="flex flex-wrap gap-1.5">
                      {resubmitExistingFiles.map((f, i) => (
                        <div key={i} className="flex items-center gap-1 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-lg border border-slate-200">
                          <span>{f.type === 'link' ? '🔗' : f.type?.startsWith('image/') ? '🖼️' : '📄'}</span>
                          <span className="truncate max-w-[140px]">{f.name || `Bukti ${i+1}`}</span>
                          <button type="button" onClick={() => removeResubmitExistingFile(i)} className="text-slate-400 hover:text-red-600 font-bold ml-1">✕</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* New files */}
                {resubmitNewFiles.length > 0 && (
                  <div className="space-y-1.5 mb-2">
                    <span className="text-[10px] text-emerald-600 font-semibold block">File baru yang akan diupload:</span>
                    <div className="flex flex-wrap gap-1.5">
                      {resubmitNewFiles.map((f, i) => (
                        <div key={i} className="flex items-center gap-1 bg-emerald-50 text-emerald-700 px-2.5 py-1 rounded-lg border border-emerald-200">
                          <span>{f.type?.startsWith('image/') ? '🖼️' : '📄'}</span>
                          <span className="truncate max-w-[140px]">{f.name}</span>
                          <button type="button" onClick={() => removeResubmitNewFile(i)} className="text-emerald-400 hover:text-red-600 font-bold ml-1">✕</button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {resubmitExistingFiles.length + resubmitNewFiles.length < MAX_FILES && (
                  <label className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl cursor-pointer border border-slate-300 transition-colors inline-flex items-center gap-1.5">
                    <span>📷 Tambah File Bukti Baru</span>
                    <input type="file" multiple onChange={handleResubmitFileChange} className="hidden" />
                  </label>
                )}
              </div>

              {resubmitError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 font-semibold">
                  {resubmitError}
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResubmitItem(null)}
                  disabled={resubmitSaving}
                  className="flex-1 py-2.5 border border-slate-200 text-slate-700 rounded-xl font-bold hover:bg-slate-50 transition-colors"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={resubmitSaving || resubmitExistingFiles.length + resubmitNewFiles.length === 0}
                  className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white rounded-xl font-bold transition-colors shadow-sm flex items-center justify-center gap-2"
                >
                  {resubmitSaving ? <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : 'Kirim Ulang Revisi'}
                </button>
              </div>

            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Pop-up Preview Viewer Universal */}
      {previewModal && createPortal(
        <div className="fixed inset-0 z-[10000] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 animate-fade-in" onClick={() => setPreviewModal(null)}>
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

      {/* ─── MODAL CHECKOUT MULTI-PENGAJUAN (Solid Pekat & Compact Typography) ─── */}
      {checkoutModalOpen && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5 bg-black/60" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 }}>
          <div className="bg-white w-full max-w-2xl max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
            {/* Solid Midnight Header */}
            <div
              style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
              className="px-4 py-3.5 flex items-center justify-between gap-3 shrink-0"
            >
              <div className="min-w-0">
                <h3 className="font-bold text-sm leading-tight">Checkout Pengajuan Poin</h3>
                <p className="text-[11px] opacity-85 mt-0.5 truncate">
                  {cartList.length} jenis &bull; Total <strong style={{ color: '#7AE582' }}>+{totalCartPoints} Poin</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutModalOpen(false)}
                disabled={checkoutSaving}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="w-7 h-7 rounded-full hover:opacity-90 flex items-center justify-center text-xs font-bold transition-all disabled:opacity-50 cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleCheckoutSubmit} className="p-3.5 sm:p-5 space-y-4 overflow-y-auto flex-1 bg-slate-50">
              {checkoutError && (
                <div
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                  className="text-xs font-bold p-3 rounded-xl flex items-center gap-2"
                >
                  <span className="leading-relaxed">{checkoutError}</span>
                </div>
              )}

              {/* Rincian Setiap Pengajuan (Card Per Butir) */}
              <div className="space-y-3.5">
                {cartList.map((c, idx) => {
                  const itemFiles = c.files || []
                  const itemQty = c.qty || 1
                  const subtotalPoin = c.item.poin * itemQty
                  const inputId = `file-input-${c.item.id}`

                  return (
                    <div
                      key={c.item.id}
                      className="bg-white rounded-2xl border border-slate-200 overflow-hidden"
                    >
                      {/* Card Header */}
                      <div className="p-3 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                            className="w-6 h-6 rounded-lg font-extrabold text-[11px] flex items-center justify-center shrink-0"
                          >
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                                className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0"
                              >
                                {c.item.display_no || c.item.kode}
                              </span>
                              <span className="font-bold text-slate-900 text-xs truncate">
                                {c.item.jenis}
                              </span>
                            </div>
                            <p className="text-[10px] text-slate-500 mt-0.5 truncate">
                              {c.item.kategori}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {/* Stepper Kuantitas */}
                          <div className="flex items-center bg-white border border-slate-200 rounded-lg p-0.5">
                            <button
                              type="button"
                              onClick={() => handleUpdateCartQty(c.item.id, -1)}
                              className="w-5 h-5 flex items-center justify-center rounded bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
                              title="Kurangi kuantitas"
                            >
                              -
                            </button>
                            <span className="px-1.5 text-xs font-extrabold text-slate-800 min-w-5 text-center">
                              {itemQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleUpdateCartQty(c.item.id, 1)}
                              className="w-5 h-5 flex items-center justify-center rounded bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
                              title="Tambah kuantitas"
                            >
                              +
                            </button>
                          </div>

                          <span
                            style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                            className="text-[11px] font-extrabold px-2 py-0.5 rounded-lg"
                          >
                            +{subtotalPoin}
                          </span>

                          <button
                            type="button"
                            onClick={() => handleToggleCart(c.item)}
                            className="w-6 h-6 text-slate-400 hover:text-rose-600 rounded-lg text-xs font-bold cursor-pointer flex items-center justify-center"
                            title="Hapus butir ini"
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      {/* Card Body (Compact Form) */}
                      <div className="p-3.5 space-y-3">
                        {/* 1. Tanggal Pelaksanaan */}
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Tanggal Kegiatan <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="date"
                            value={c.tanggal_kegiatan || ''}
                            onChange={e => handleUpdateCartItemField(c.item.id, 'tanggal_kegiatan', e.target.value)}
                            max={new Date().toISOString().slice(0, 10)}
                            required
                            className="w-full sm:w-56 px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 bg-white focus:ring-2 focus:ring-[#0F3460] outline-none"
                          />
                        </div>

                        {/* 2. Rincian / Alasan Penjelasan */}
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Rincian / Keterangan <span className="text-rose-500">*</span>
                          </label>
                          <textarea
                            value={c.alasan || ''}
                            onChange={e => handleUpdateCartItemField(c.item.id, 'alasan', e.target.value)}
                            required
                            rows={2}
                            placeholder={`Tuliskan rincian untuk "${c.item.jenis}" (mapel, nomor SK, kronologi, dll)...`}
                            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-[#0F3460] outline-none resize-none bg-white"
                          />
                          <div className="flex justify-between items-center mt-1">
                            <p className={`text-[10px] ${(c.alasan || '').trim().length < 20 ? 'text-amber-600 font-bold' : 'text-emerald-600 font-semibold'}`}>
                              {(c.alasan || '').trim().length < 20
                                ? `${(c.alasan || '').trim().length}/20 karakter minimum`
                                : `${(c.alasan || '').trim().length} karakter`}
                            </p>
                          </div>
                        </div>

                        {/* 3. Foto / Dokumen Bukti Khusus Butir Ini (WAJIB) */}
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Bukti Foto / Dokumen <span className="text-rose-500">*</span>{' '}
                            <span className="text-slate-400 font-normal">(wajib min. 1 file, maks {MAX_FILES} file)</span>
                          </label>

                          {itemFiles.length > 0 && (
                            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 mb-2">
                              {itemFiles.map((f, fileIdx) => (
                                <div key={fileIdx} className="relative group">
                                  {f.preview ? (
                                    <img
                                      src={f.preview}
                                      alt={f.name}
                                      className="w-full aspect-square object-cover rounded-xl border border-slate-200 cursor-pointer"
                                      onClick={() => setPreviewModal({ url: f.preview, type: f.type || 'image/jpeg', name: f.name })}
                                    />
                                  ) : (
                                    <div className="w-full aspect-square rounded-xl border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-1 p-1">
                                      <span className="text-[9px] text-slate-500 truncate w-full text-center px-1 font-mono">{f.name}</span>
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleItemRemoveFile(c.item.id, fileIdx)}
                                    style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center cursor-pointer"
                                    title="Hapus file"
                                  >
                                    ✕
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}

                          {itemFiles.length < MAX_FILES && (
                            <div>
                              <input
                                id={inputId}
                                type="file"
                                multiple
                                accept={ALLOWED_TYPES.join(',')}
                                onChange={e => handleItemFileChange(c.item.id, e)}
                                className="hidden"
                              />
                              <label
                                htmlFor={inputId}
                                className={`w-full py-2 px-3 border border-dashed rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                  itemFiles.length === 0
                                    ? 'border-amber-400 bg-amber-50 text-amber-800 hover:border-[#0F3460]'
                                    : 'border-slate-300 bg-slate-50 text-slate-600 hover:border-[#0F3460]'
                                }`}
                              >
                                <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                                </svg>
                                <span className="text-[11px] font-bold">
                                  {itemFiles.length === 0
                                    ? `Upload Bukti Wajib (0/${MAX_FILES})`
                                    : `Tambah Bukti (${itemFiles.length}/${MAX_FILES})`}
                                </span>
                              </label>
                            </div>
                          )}

                          {itemFiles.length === 0 && (
                            <p className="text-[10px] text-slate-500 mt-1">
                              Wajib melampirkan bukti foto/dokumen. Jika tidak ada bukti, ajukan langsung ke guru terkait.
                            </p>
                          )}

                          {c.fileError && (
                            <p className="text-[10px] text-rose-500 mt-1">{c.fileError}</p>
                          )}
                        </div>

                        {/* 4. Link Pendukung Khusus Butir Ini */}
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Link Pendukung <span className="text-slate-400 font-normal">(opsional)</span>
                          </label>
                          <input
                            type="url"
                            value={c.link || ''}
                            onChange={e => handleUpdateCartItemField(c.item.id, 'link', e.target.value)}
                            placeholder="https://drive.google.com/..."
                            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-[#0F3460] outline-none bg-white"
                          />
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Footer Modal Actions */}
              <div className="pt-3 sticky bottom-0 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setCheckoutModalOpen(false)}
                  disabled={checkoutSaving}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="px-4 py-2.5 hover:opacity-90 font-bold text-xs rounded-xl transition-all cursor-pointer disabled:opacity-50 shrink-0"
                >
                  Kembali
                </button>

                <button
                  type="submit"
                  disabled={checkoutSaving || totalCartQty === 0}
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="flex-1 px-4 py-2.5 hover:opacity-90 active:scale-95 font-extrabold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {checkoutSaving ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-slate-900/30 border-t-slate-900 rounded-full animate-spin" />
                      <span>Mengirim...</span>
                    </>
                  ) : (
                    <span>Kirim Pengajuan (+{totalCartPoints} Poin)</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

// ─── Sub-komponen: satu baris katalog (Mendukung Checkbox & Stepper Kuantitas Shopee/Tokopedia) ───
function KatalogItem({
  item,
  isNested = false,
  onAjukan,
  disabled,
  cartQty = 0,
  onToggleCart,
  onUpdateQty
}) {
  const displayBadge = item.display_no || item.kode
  const isInCart = cartQty > 0

  return (
    <div
      className={`flex items-center gap-2.5 sm:gap-3 px-3.5 sm:px-5 py-3 sm:py-3.5 transition-colors border-l-3 ${
        isInCart
          ? 'bg-emerald-50/50 border-l-emerald-500'
          : 'hover:bg-emerald-50/20 border-l-transparent'
      } ${isNested ? 'pl-5 sm:pl-8' : ''}`}
    >
      {/* Checkbox Keranjang */}
      <button
        type="button"
        onClick={() => onToggleCart && onToggleCart(item)}
        disabled={disabled}
        aria-label="Pilih poin untuk diajukan"
        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-all cursor-pointer ${
          isInCart
            ? 'bg-emerald-600 border-emerald-600 text-white shadow-2xs'
            : 'border-slate-300 hover:border-emerald-500 bg-white'
        }`}
        title={isInCart ? 'Batalkan pilihan' : 'Pilih dan masukkan ke keranjang pengajuan'}
      >
        {isInCart && (
          <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
      </button>

      {/* Rincian Poin */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap mb-0.5">
          {isNested && <span className="text-emerald-400 font-bold text-xs">↳</span>}
          <span className="font-mono text-[10px] sm:text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/80 px-1.5 sm:px-2 py-0.5 rounded-md shrink-0 shadow-2xs">
            {displayBadge}
          </span>
          <span className="font-bold text-slate-800 text-xs sm:text-sm leading-snug">
            {item.jenis}
          </span>
        </div>
        {item.keterangan && (
          <p className={`text-[11px] sm:text-xs text-slate-500 line-clamp-2 mt-0.5 ${isNested ? 'pl-3 sm:pl-4' : ''}`}>
            {item.keterangan}
          </p>
        )}
      </div>

      {/* Aksi & Kuantitas */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <span className="text-xs font-black text-emerald-600 bg-emerald-50 border border-emerald-200 px-2 sm:px-2.5 py-1 rounded-xl shadow-2xs">
          +{item.poin}
        </span>

        {isInCart ? (
          /* Stepper Kuantitas (Shopee Style) */
          <div className="flex items-center bg-emerald-100/60 border border-emerald-300 rounded-xl p-0.5 shadow-2xs">
            <button
              type="button"
              onClick={() => onUpdateQty && onUpdateQty(item.id, -1)}
              className="w-5 sm:w-6 h-5 sm:h-6 flex items-center justify-center rounded-lg bg-white text-slate-700 hover:bg-emerald-50 active:scale-95 font-black text-xs transition-colors cursor-pointer"
              title="Kurangi kuantitas"
            >
              -
            </button>
            <span className="px-1.5 sm:px-2 text-xs font-black text-emerald-900 min-w-4 sm:min-w-5 text-center">
              {cartQty}
            </span>
            <button
              type="button"
              onClick={() => onUpdateQty && onUpdateQty(item.id, 1)}
              className="w-5 sm:w-6 h-5 sm:h-6 flex items-center justify-center rounded-lg bg-white text-slate-700 hover:bg-emerald-50 active:scale-95 font-black text-xs transition-colors cursor-pointer"
              title="Tambah kuantitas (misal beberapa mapel/ujian)"
            >
              +
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onToggleCart && onToggleCart(item)}
            disabled={disabled}
            className="px-2 sm:px-2.5 py-1 sm:py-1.5 bg-white border border-slate-300 hover:border-emerald-500 hover:text-emerald-700 active:scale-95 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed text-slate-700 text-xs font-bold rounded-xl transition-all shadow-2xs flex items-center gap-1 cursor-pointer"
            title="Tambah ke keranjang pengajuan"
          >
            <span>+</span>
            <span className="hidden sm:inline">Pilih</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onAjukan(item)}
          disabled={disabled}
          className="px-2.5 sm:px-3 py-1 sm:py-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-black rounded-xl transition-all shadow-xs shadow-emerald-200 cursor-pointer"
          title="Ajukan langsung satu item ini"
        >
          Ajukan
        </button>
      </div>
    </div>
  )
}
