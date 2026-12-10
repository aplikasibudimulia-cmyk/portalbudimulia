import React, { useState, useEffect, useMemo, useRef } from 'react'
import { supabase } from '../supabaseClient'
import { useThemeMode } from './ThemeModeToggle'
import {
  guessEraporMapelCode,
  normalizeTpForErapor,
  exportEraporTpExcel,
  parseEraporNilaiTemplate,
  autoMatchTpColumns,
  computeAutoTR,
  validateEraporRow,
  buildDeskripsiPreview,
  fillAndExportEraporNilaiExcel,
  buildAndExportEraporNilaiFromBank,
  arrayBufferToBase64,
  base64ToArrayBuffer
} from '../utils/eraporSmpHelper'

/**
 * EraporSmpModal
 * Wizard 2 Langkah untuk integrasi 100% kompatibel dengan e-Rapor SMP Versi 2025.2:
 * - Langkah 1: Export FORMAT IMPORT TP (1-klik langsung, auto huruf kecil & maks 100 karakter)
 * - Langkah 2: Auto-Isi FORMAT IMPORT NILAI RAPOR (Nilai bulat + maks 2 T & 2 R + preview deskripsi + cache template)
 */
export default function EraporSmpModal({
  kelas = '',
  mapelNama = '',
  mapelId = '',
  semesterId = '',
  semesterNomor = 1,
  students = [],
  tpKomponens = [], // Komponen TP non-sumatif & non-karakter milik guru di kelas aktif
  nilaiData = {},   // { [komponenId]: { [nisn]: nilai } }
  hitungNilaiAkhir, // (nisn) => number | string | null
  onTpUpdated,      // (updates: Array<{ id, deskripsi }>) => void
  onClose
}) {
  const { isDark } = useThemeMode()
  const [step, setStep] = useState('tp') // 'tp' | 'nilai'

  const tingkatNum = useMemo(() => {
    const m = String(kelas || '').match(/\d+/)
    return m ? Number(m[0]) : 7
  }, [kelas])

  // Cek kelengkapan deskripsi TP guru
  const tpStatus = useMemo(() => {
    const total = tpKomponens.length
    const described = tpKomponens.filter(k => Boolean(k.deskripsi && String(k.deskripsi).trim() !== ''))
    const missing = total - described.length
    return { total, described, missing }
  }, [tpKomponens])

  // ─── STEP 1: EXPORT TP STATE ────────────────────────────────────────────────
  const mapelCodeStorageKey = `ebm_erapor_mapel_code_${mapelId || mapelNama}`
  const [mapelKode, setMapelKode] = useState(() => {
    const guessed = guessEraporMapelCode(mapelNama)
    try {
      const saved = localStorage.getItem(mapelCodeStorageKey)
      if (saved) {
        // Auto-perbaiki cache kode lama K13 jika sudah ada kode Kurikulum Merdeka terbaru
        const lower = String(mapelNama || '').toLowerCase()
        if (lower.includes('musik') && saved === '500010000' && guessed) {
          localStorage.setItem(mapelCodeStorageKey, guessed)
          return guessed
        }
        if ((lower.includes('pancasila') || lower.includes('ppkn')) && saved === '200010000' && guessed) {
          localStorage.setItem(mapelCodeStorageKey, guessed)
          return guessed
        }
        return saved
      }
    } catch {}
    return guessed
  })

  const [tpDrafts, setTpDrafts] = useState([])
  useEffect(() => {
    const rows = []
    tpKomponens.forEach(k => {
      const norm = k.deskripsi ? normalizeTpForErapor(k.deskripsi) : ''
      rows.push({
        id: k.id,
        bab: k.bab_nama || 'Tanpa Bab',
        nama: k.nama || '',
        tingkat: tingkatNum,
        fase: 'D',
        semester: Number(semesterNomor) || 1,
        text: norm,
        originalText: norm,
        include: Boolean(norm)
      })
    })
    setTpDrafts(rows)
  }, [tpKomponens, tingkatNum, semesterNomor])

  const filledDraftCount = useMemo(
    () => tpDrafts.filter(r => r.text.trim() !== '').length,
    [tpDrafts]
  )
  const emptyDraftCount = tpDrafts.length - filledDraftCount

  const [exportingTp, setExportingTp] = useState(false)
  const [savingTpToDb, setSavingTpToDb] = useState(false)
  const [syncEditedTpToDb, setSyncEditedTpToDb] = useState(true)
  const [tpSaveNotice, setTpSaveNotice] = useState('')

  const editedTpRows = useMemo(
    () => tpDrafts.filter(r => r.text.trim() !== '' && r.text.trim() !== r.originalText.trim()),
    [tpDrafts]
  )

  const handleSaveEditedTpsToDb = async (silent = false) => {
    const toUpdate = tpDrafts.filter(r => r.text.trim() !== '' && r.text.trim() !== r.originalText.trim())
    if (toUpdate.length === 0) return true
    setSavingTpToDb(true)
    setTpSaveNotice('')
    try {
      await Promise.all(
        toUpdate.map(row =>
          supabase
            .from('nilai_komponen')
            .update({ deskripsi: row.text.trim() })
            .eq('id', row.id)
        )
      )
      setTpDrafts(prev => prev.map(r => {
        const matched = toUpdate.find(u => u.id === r.id)
        return matched ? { ...r, text: matched.text.trim(), originalText: matched.text.trim() } : r
      }))
      onTpUpdated?.(toUpdate.map(u => ({ id: u.id, deskripsi: u.text.trim() })))
      if (!silent) {
        setTpSaveNotice(`✓ ${toUpdate.length} deskripsi TP asli berhasil diperbarui di eBudiMulia.`)
      }
      return true
    } catch (err) {
      alert('Gagal menyimpan perubahan ke TP asli: ' + (err?.message || 'Terjadi kesalahan'))
      return false
    } finally {
      setSavingTpToDb(false)
    }
  }

  const handleSaveMapelKode = (val) => {
    setMapelKode(val)
    try { localStorage.setItem(mapelCodeStorageKey, val) } catch {}
  }

  const handleExportTp = async () => {
    const selected = tpDrafts.filter(r => r.include && r.text.trim() !== '')
    if (selected.length === 0) {
      alert('Belum ada TP yang siap diekspor. Pastikan guru sudah mengisi deskripsi TP di Input Nilai.')
      return
    }
    const overLimit = selected.filter(r => r.text.length > 100)
    if (overLimit.length > 0) {
      alert(`Masih ada ${overLimit.length} TP yang panjangnya lebih dari 100 karakter. Mohon pendekkan terlebih dahulu agar tidak ditolak e-Rapor.`)
      return
    }
    setExportingTp(true)
    try {
      // Jika guru mengedit teks TP di sini dan opsi sinkron aktif, simpan juga ke TP asli di database
      if (syncEditedTpToDb && editedTpRows.length > 0) {
        await handleSaveEditedTpsToDb(false)
      }
      await exportEraporTpExcel({
        mapelNama,
        mapelKode: mapelKode.trim(),
        tpRows: selected
      })
    } catch (err) {
      alert('Gagal mengekspor Format Import TP: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setExportingTp(false)
    }
  }

  // ─── STEP 2: EXPORT NILAI RAPOR STATE ───────────────────────────────────────
  const templateCacheKey = `ebm_erapor_tpl_${semesterId}_${mapelId}_${kelas}`
  const tpBankCacheKey = `ebm_erapor_tpbank_${semesterId}_${mapelId}_t${tingkatNum}`
  const fileInputRef = useRef(null)
  const bankUploadInputRef = useRef(null)

  const [templateBuffer, setTemplateBuffer] = useState(null)
  const [templateFileName, setTemplateFileName] = useState('')
  const [parsedTemplate, setParsedTemplate] = useState(null)
  const [templateError, setTemplateError] = useState('')
  const [tpMapping, setTpMapping] = useState({}) // { [colIndex]: komponenId }
  const [trMode, setTrMode] = useState('adaptive') // 'adaptive' | '2_2' | '1_1'
  const [maxTPick, setMaxTPick] = useState(2)
  const [maxRPick, setMaxRPick] = useState(2)
  const [rowStates, setRowStates] = useState({}) // { [rowIndex]: { nilaiBulat, trMap } }
  const [showMappingBox, setShowMappingBox] = useState(false)
  const [viewMode, setViewMode] = useState('checklist') // 'checklist' (persis e-Rapor) | 'grid'
  const [onlyMyTps, setOnlyMyTps] = useState(true) // Default: hanya tampilkan & pilih TP buatan guru di eBudiMulia
  const [showDeskripsiCol, setShowDeskripsiCol] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [searchStudent, setSearchStudent] = useState('')
  const [statusFilter, setStatusFilter] = useState('all') // 'all' | 'valid' | 'invalid'
  const [exportingNilai, setExportingNilai] = useState(false)

  // Bank UUID 12 Kelas (Supabase + fallback lokal)
  const [rombelBank, setRombelBank] = useState(null)
  const [tpBank, setTpBank] = useState(null)
  const [templateSourceMode, setTemplateSourceMode] = useState('') // 'bank' | 'upload'
  const [loadingBank, setLoadingBank] = useState(false)
  const [uploadingBank, setUploadingBank] = useState(false)
  const [bankNotice, setBankNotice] = useState('')

  // Indeks siswa eBudiMulia by NISN (strip leading zeros juga untuk fallback) & nama lowercase
  const studentLookup = useMemo(() => {
    const byNisn = {}
    const byNisnNoZero = {}
    const byName = {}
    students.forEach(s => {
      const n = String(s.nisn || '').trim()
      if (n) {
        byNisn[n] = s
        byNisnNoZero[n.replace(/^0+/, '')] = s
      }
      const nm = String(s.nama_lengkap || '').trim().toLowerCase()
      if (nm) byName[nm] = s
    })
    return { byNisn, byNisnNoZero, byName }
  }, [students])

  const matchStudent = (tplStudent) => {
    const n = String(tplStudent.nisn || '').trim()
    if (n && studentLookup.byNisn[n]) return studentLookup.byNisn[n]
    const nNoZero = n.replace(/^0+/, '')
    if (nNoZero && studentLookup.byNisnNoZero[nNoZero]) return studentLookup.byNisnNoZero[nNoZero]
    const nm = String(tplStudent.nama || '').trim().toLowerCase()
    if (nm && studentLookup.byName[nm]) return studentLookup.byName[nm]
    return null
  }

  const getEffectiveTpCols = (parsed, mapping, useOnlyMine) => {
    if (!parsed) return []
    if (!useOnlyMine) return parsed.tpCols
    const matched = parsed.tpCols.filter(tp => Boolean(mapping?.[tp.colIndex]))
    return matched.length > 0 ? matched : parsed.tpCols
  }

  const computeAllRows = (parsed, mapping, mT, mR, modeOverride = trMode, onlyMineOverride = onlyMyTps) => {
    if (!parsed) return {}
    const effectiveTps = getEffectiveTpCols(parsed, mapping, onlyMineOverride)
    const out = {}
    parsed.templateStudents.forEach(ts => {
      const matched = matchStudent(ts)
      const nisn = matched ? String(matched.nisn) : null
      const naRaw = nisn && hitungNilaiAkhir ? hitungNilaiAkhir(nisn) : null
      const nilaiBulat = (naRaw !== null && naRaw !== undefined && naRaw !== '' && !Number.isNaN(Number(naRaw)))
        ? Math.max(0, Math.min(100, Math.round(Number(naRaw))))
        : null

      const tpScoresByCol = {}
      if (nisn) {
        effectiveTps.forEach(tp => {
          const kompId = mapping[tp.colIndex]
          if (kompId && nilaiData[kompId]) {
            tpScoresByCol[tp.colIndex] = nilaiData[kompId][nisn]
          }
        })
      }

      const trMap = computeAutoTR({
        nilaiBulat,
        tpCols: effectiveTps,
        tpScoresByCol,
        maxT: mT,
        maxR: mR,
        mode: modeOverride === 'adaptive' ? 'adaptive' : 'fixed'
      })
      out[ts.rowIndex] = { nilaiBulat, trMap, matchedNisn: nisn }
    })
    return out
  }

  // Bangun objek parsedTemplate virtual dari Bank UUID Rombel + Bank UUID TP
  const applyFromUuidBank = (rBank, tBank) => {
    if (!rBank || !tBank || !Array.isArray(rBank.students) || !Array.isArray(tBank.tp_cols) || tBank.tp_cols.length === 0) {
      return false
    }
    const virtualParsed = {
      title: `FORMAT IMPORT NILAI RAPOR ${(tBank.erapor_mapel_label || mapelNama || '').toUpperCase()}, KELAS  ${rBank.erapor_kelas_label}`,
      rombelUuid: rBank.rombel_uuid,
      mapelKode: tBank.mapel_kode || mapelKode,
      eraporMapelLabel: tBank.erapor_mapel_label || mapelNama,
      eraporKelasLabel: rBank.erapor_kelas_label,
      kelasShort: rBank.kelas,
      tingkat: rBank.tingkat,
      tpCols: tBank.tp_cols.map((tp, idx) => ({
        colIndex: tp.colIndex || (8 + idx),
        colLetter: tp.colLetter || '',
        uuid: tp.uuid,
        text: tp.text,
        code: tp.code
      })),
      templateStudents: rBank.students.map((s, idx) => ({
        rowIndex: 7 + idx,
        no: String(s.no || (idx + 1)),
        anggota_rombel_uuid: s.anggota_rombel_uuid,
        peserta_didik_uuid: s.peserta_didik_uuid,
        nisn: String(s.nisn || ''),
        nama: String(s.nama || '')
      }))
    }
    const autoMap = autoMatchTpColumns(virtualParsed.tpCols, tpKomponens)
    const initialRows = computeAllRows(virtualParsed, autoMap, maxTPick, maxRPick)

    setTemplateBuffer(null)
    setTemplateFileName(`Bank UUID Otomatis — ${rBank.erapor_kelas_label} (${tBank.source_file_name || `Tingkat ${tingkatNum}`})`)
    setParsedTemplate(virtualParsed)
    setTpMapping(autoMap)
    setRowStates(initialRows)
    setTemplateSourceMode('bank')
    if (tBank.mapel_kode && !mapelKode) {
      handleSaveMapelKode(tBank.mapel_kode)
    }
    return true
  }

  // Simpan TP UUID ke erapor_tp_bank (Supabase) + localStorage agar kelas paralel otomatis dapat
  const saveTpBankToCloudAndLocal = async (parsed, fName) => {
    if (!parsed?.tpCols?.length) return null
    const payload = {
      semester_id: semesterId,
      mapel_id: String(mapelId || mapelNama),
      tingkat: tingkatNum,
      mapel_kode: String(parsed.mapelKode || mapelKode || ''),
      erapor_mapel_label: String(parsed.eraporMapelLabel || mapelNama || '').toUpperCase(),
      tp_cols: parsed.tpCols.map(tp => ({
        colIndex: tp.colIndex,
        colLetter: tp.colLetter,
        uuid: tp.uuid,
        text: tp.text,
        code: tp.code
      })),
      source_file_name: fName || ''
    }
    try {
      localStorage.setItem(tpBankCacheKey, JSON.stringify(payload))
    } catch {}
    if (semesterId && mapelId) {
      try {
        await supabase
          .from('erapor_tp_bank')
          .upsert(payload, { onConflict: 'semester_id,mapel_id,tingkat' })
      } catch (e) {
        console.warn('[eRapor] Skip simpan erapor_tp_bank cloud:', e?.message)
      }
    }
    setTpBank(payload)
    return payload
  }

  const loadTemplateFromBuffer = async (buf, fName, saveCache = false) => {
    setTemplateError('')
    setBankNotice('')
    try {
      const parsed = await parseEraporNilaiTemplate(buf)

      // Validasi tingkat jika template jelas-jelas dari tingkat berbeda
      if (parsed.tingkat && Number(parsed.tingkat) !== Number(tingkatNum)) {
        throw new Error(`Template yang diunggah berasal dari Kelas ${parsed.kelasShort} (Tingkat ${parsed.tingkat}), sedangkan kelas aktif saat ini adalah ${kelas} (Tingkat ${tingkatNum}). Mohon unggah template dari Tingkat ${tingkatNum}.`)
      }

      // Simpan UUID TP ke Bank TP tingkat ini agar kelas paralel (A/B/C/D) otomatis siap 1-klik Download!
      const savedTp = saveCache ? await saveTpBankToCloudAndLocal(parsed, fName) : tpBank

      const uploadedSameClass = !parsed.kelasShort || parsed.kelasShort.toUpperCase() === String(kelas || '').toUpperCase()

      // Jika guru mengunggah file kelas paralel (misal 8A) saat sedang membuka 8B, dan Bank UUID 8B tersedia -> langsung rakit 8B!
      if (!uploadedSameClass && rombelBank && savedTp) {
        applyFromUuidBank(rombelBank, savedTp)
        setBankNotice(`✓ UUID TP dari ${parsed.eraporKelasLabel || fName} tersimpan! Kelas ${kelas} langsung dirakit otomatis dari Bank UUID.`)
        return
      }

      const autoMap = autoMatchTpColumns(parsed.tpCols, tpKomponens)
      const initialRows = computeAllRows(parsed, autoMap, maxTPick, maxRPick)

      setTemplateBuffer(buf)
      setTemplateFileName(fName)
      setParsedTemplate(parsed)
      setTpMapping(autoMap)
      setRowStates(initialRows)
      setTemplateSourceMode('upload')

      if (parsed.mapelKode && !mapelKode) {
        handleSaveMapelKode(parsed.mapelKode)
      }

      if (saveCache) {
        try {
          const b64 = arrayBufferToBase64(buf)
          localStorage.setItem(templateCacheKey, JSON.stringify({ fileName: fName, b64 }))
        } catch (e) {
          console.warn('[eRapor] Cache template dilewati (storage penuh):', e)
        }
        if (rombelBank) {
          setBankNotice(`✓ UUID TP Tingkat ${tingkatNum} tersimpan! Kelas paralel (${tingkatNum}A–${tingkatNum}D) sekarang otomatis siap 1-klik Download tanpa unggah ulang.`)
        }
      }
    } catch (err) {
      setTemplateError(err?.message || 'Gagal membaca file template e-Rapor.')
      setParsedTemplate(null)
    }
  }

  // Muat Bank UUID Rombel + Bank UUID TP dari Supabase / lokal saat pindah ke Langkah 2
  useEffect(() => {
    if (step !== 'nilai') return
    let cancelled = false

    const initStep2 = async () => {
      setLoadingBank(true)
      let foundRombel = rombelBank
      let foundTp = tpBank

      try {
        if (!foundRombel && kelas) {
          const { data: rb } = await supabase
            .from('erapor_rombel_bank')
            .select('*')
            .eq('kelas', String(kelas).toUpperCase())
            .maybeSingle()
          if (!cancelled && rb) {
            foundRombel = rb
            setRombelBank(rb)
          }
        }
      } catch (e) {
        console.warn('[eRapor] erapor_rombel_bank belum tersedia:', e?.message)
      }

      try {
        if (!foundTp && semesterId && mapelId) {
          const { data: tb } = await supabase
            .from('erapor_tp_bank')
            .select('*')
            .eq('semester_id', semesterId)
            .eq('mapel_id', String(mapelId))
            .eq('tingkat', tingkatNum)
            .maybeSingle()
          if (!cancelled && tb) {
            foundTp = tb
            setTpBank(tb)
          }
        }
      } catch (e) {
        console.warn('[eRapor] erapor_tp_bank belum tersedia:', e?.message)
      }

      if (!foundTp) {
        try {
          const rawTp = localStorage.getItem(tpBankCacheKey)
          if (rawTp) {
            const parsedTp = JSON.parse(rawTp)
            if (parsedTp?.tp_cols?.length > 0 && !cancelled) {
              foundTp = parsedTp
              setTpBank(parsedTp)
            }
          }
        } catch {}
      }

      if (cancelled) return
      setLoadingBank(false)

      if (parsedTemplate) return

      // Prioritas 1: Exact class template cache di localStorage
      try {
        const raw = localStorage.getItem(templateCacheKey)
        if (raw) {
          const cached = JSON.parse(raw)
          if (cached?.b64) {
            const buf = base64ToArrayBuffer(cached.b64)
            await loadTemplateFromBuffer(buf, cached.fileName || 'template_erapor.xlsx', false)
            return
          }
        }
      } catch {}

      // Prioritas 2: Auto-rakit dari Bank UUID 12 Kelas + Bank TP Tingkat ini (0x upload untuk kelas paralel!)
      if (foundRombel && foundTp) {
        applyFromUuidBank(foundRombel, foundTp)
      }
    }

    initStep2()
    return () => { cancelled = true }
  }, [step, kelas, semesterId, mapelId, tingkatNum])

  const handleUploadTemplateFile = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    const buf = await file.arrayBuffer()
    await loadTemplateFromBuffer(buf, file.name, true)
  }

  // Multi-file upload untuk Admin/Kurikulum memperbarui Bank UUID Rombel & Siswa (misal di tahun ajaran baru)
  const handleUploadRombelBankFiles = async (e) => {
    const files = Array.from(e.target.files || [])
    if (files.length === 0) return
    e.target.value = ''
    setUploadingBank(true)
    setTemplateError('')
    setBankNotice('')
    try {
      const rowsToUpsert = []
      for (const file of files) {
        const buf = await file.arrayBuffer()
        const parsed = await parseEraporNilaiTemplate(buf)
        if (!parsed.kelasShort || !parsed.rombelUuid || parsed.templateStudents.length === 0) continue
        rowsToUpsert.push({
          kelas: parsed.kelasShort.toUpperCase(),
          erapor_kelas_label: parsed.eraporKelasLabel || `KELAS ${parsed.kelasShort}`,
          tingkat: Number(parsed.tingkat) || 7,
          rombel_uuid: parsed.rombelUuid,
          students: parsed.templateStudents.map(s => ({
            no: Number(s.no) || 1,
            anggota_rombel_uuid: s.anggota_rombel_uuid,
            peserta_didik_uuid: s.peserta_didik_uuid,
            nisn: s.nisn,
            nama: s.nama
          })),
          student_count: parsed.templateStudents.length,
          updated_at: new Date().toISOString()
        })
      }
      if (rowsToUpsert.length === 0) {
        throw new Error('Tidak ada file template e-Rapor valid yang terbaca.')
      }
      const { error } = await supabase
        .from('erapor_rombel_bank')
        .upsert(rowsToUpsert, { onConflict: 'kelas' })
      if (error) throw error

      const currentRow = rowsToUpsert.find(r => r.kelas === String(kelas || '').toUpperCase())
      if (currentRow) {
        setRombelBank(currentRow)
        if (tpBank) applyFromUuidBank(currentRow, tpBank)
      }
      const totalSiswa = rowsToUpsert.reduce((sum, r) => sum + r.student_count, 0)
      setBankNotice(`✓ Bank UUID diperbarui: ${rowsToUpsert.length} kelas (${totalSiswa} siswa) berhasil disimpan ke database.`)
    } catch (err) {
      setTemplateError('Gagal memperbarui Bank UUID: ' + (err?.message || 'Pastikan tabel erapor_rombel_bank sudah dibuat.'))
    } finally {
      setUploadingBank(false)
    }
  }

  const handleClearCachedTemplate = async () => {
    try {
      localStorage.removeItem(templateCacheKey)
      localStorage.removeItem(tpBankCacheKey)
    } catch {}
    if (semesterId && mapelId) {
      try {
        await supabase
          .from('erapor_tp_bank')
          .delete()
          .eq('semester_id', semesterId)
          .eq('mapel_id', String(mapelId))
          .eq('tingkat', tingkatNum)
      } catch {}
    }
    setTemplateBuffer(null)
    setTemplateFileName('')
    setParsedTemplate(null)
    setTpBank(null)
    setTemplateSourceMode('')
    setRowStates({})
    setTemplateError('')
    setBankNotice('')
  }

  const matchedTpCols = useMemo(() => {
    if (!parsedTemplate) return []
    return parsedTemplate.tpCols.filter(tp => Boolean(tpMapping[tp.colIndex]))
  }, [parsedTemplate, tpMapping])

  const activeTpCols = useMemo(() => {
    if (!parsedTemplate) return []
    if (onlyMyTps && matchedTpCols.length > 0) return matchedTpCols
    return parsedTemplate.tpCols
  }, [parsedTemplate, onlyMyTps, matchedTpCols])

  const handleRecalculateAll = (nextMapping = tpMapping, mT = maxTPick, mR = maxRPick, nextMode = trMode, nextOnlyMine = onlyMyTps) => {
    if (!parsedTemplate) return
    setRowStates(computeAllRows(parsedTemplate, nextMapping, mT, mR, nextMode, nextOnlyMine))
  }

  // Toggle klik 1x pada sel TP siswa: '' -> 'T' -> 'R' -> '' (dengan batas maks 2 T & maks 2 R)
  const handleToggleCellTR = (rowIndex, colIndex, targetMark) => {
    if (!parsedTemplate) return
    setRowStates(prev => {
      const cur = prev[rowIndex] || { nilaiBulat: null, trMap: {} }
      const nextTr = { ...(cur.trMap || {}) }
      const currentVal = nextTr[colIndex] || ''
      const nextVal = currentVal === targetMark ? '' : targetMark

      // Cek batas maks T dan maks R
      if (nextVal === 'T') {
        const cntT = parsedTemplate.tpCols.filter(tp => tp.colIndex !== colIndex && nextTr[tp.colIndex] === 'T').length
        if (cntT >= maxTPick) {
          alert(`Maksimal hanya boleh memilih ${maxTPick} TP Tuntas (T) per siswa.`)
          return prev
        }
      }
      if (nextVal === 'R') {
        if (Number(cur.nilaiBulat) === 100) {
          alert('Nilai 100 tidak boleh memiliki TP Perlu Peningkatan (R) sesuai aturan validasi e-Rapor.')
          return prev
        }
        const cntR = parsedTemplate.tpCols.filter(tp => tp.colIndex !== colIndex && nextTr[tp.colIndex] === 'R').length
        if (cntR >= maxRPick) {
          alert(`Maksimal hanya boleh memilih ${maxRPick} TP Perlu Peningkatan (R) per siswa.`)
          return prev
        }
      }

      if (nextVal) nextTr[colIndex] = nextVal
      else delete nextTr[colIndex]

      return { ...prev, [rowIndex]: { ...cur, trMap: nextTr } }
    })
  }

  const validationStats = useMemo(() => {
    if (!parsedTemplate) return { total: 0, valid: 0, invalid: 0 }
    let valid = 0
    let invalid = 0
    parsedTemplate.templateStudents.forEach(ts => {
      const st = rowStates[ts.rowIndex] || {}
      const v = validateEraporRow(st.nilaiBulat, st.trMap, parsedTemplate.tpCols, maxTPick, maxRPick)
      if (v.valid) valid++
      else invalid++
    })
    return { total: parsedTemplate.templateStudents.length, valid, invalid }
  }, [parsedTemplate, rowStates, maxTPick, maxRPick])

  const handleExportNilai = async () => {
    if (!parsedTemplate || exportingNilai) return
    if (!templateBuffer && !(rombelBank && tpBank)) return
    if (tpStatus.described.length === 0) {
      alert('Anda belum mengisi deskripsi TP di eBudiMulia. Lengkapi TP terlebih dahulu sebelum mengekspor nilai.')
      return
    }
    setExportingNilai(true)
    try {
      const rowOutputs = parsedTemplate.templateStudents.map(ts => {
        const st = rowStates[ts.rowIndex] || {}
        return {
          rowIndex: ts.rowIndex,
          nilaiBulat: st.nilaiBulat,
          trMap: st.trMap || {}
        }
      })

      if (templateBuffer) {
        const baseName = templateFileName.replace(/\.xlsx$/i, '') || `f_nilai_${kelas}_${mapelNama}`
        await fillAndExportEraporNilaiExcel({
          arrayBuffer: templateBuffer,
          fileName: `${baseName}_SIAP_IMPORT.xlsx`,
          rowOutputs
        })
      } else {
        const safeMapel = String(mapelNama || 'Mapel').replace(/[^a-zA-Z0-9_-]+/g, '_')
        await buildAndExportEraporNilaiFromBank({
          rombelBank,
          tpBank,
          mapelNama,
          semesterNomor,
          fileName: `f_nilai_Kelas_${kelas}_${safeMapel}_SIAP_IMPORT.xlsx`,
          rowOutputs
        })
      }
    } catch (err) {
      alert('Gagal mengekspor file Nilai e-Rapor: ' + (err?.message || 'Terjadi kesalahan'))
    } finally {
      setExportingNilai(false)
    }
  }

  const bgModal = isDark ? 'bg-[#0F172A] text-slate-100 border-slate-700' : 'bg-white text-slate-900 border-slate-200'
  const bgCard = isDark ? 'bg-[#1E293B] border-slate-700' : 'bg-slate-50 border-slate-200'

  const filteredTemplateStudents = useMemo(() => {
    if (!parsedTemplate) return []
    const q = searchStudent.trim().toLowerCase()
    return parsedTemplate.templateStudents.filter(ts => {
      if (q && !String(ts.nama || '').toLowerCase().includes(q) && !String(ts.nisn || '').toLowerCase().includes(q)) {
        return false
      }
      if (statusFilter !== 'all') {
        const st = rowStates[ts.rowIndex] || {}
        const v = validateEraporRow(st.nilaiBulat, st.trMap, parsedTemplate.tpCols, maxTPick, maxRPick)
        if (statusFilter === 'valid' && !v.valid) return false
        if (statusFilter === 'invalid' && v.valid) return false
      }
      return true
    })
  }, [parsedTemplate, searchStudent, statusFilter, rowStates, maxTPick, maxRPick])

  return (
    <div
      className={`fixed inset-0 z-[330] flex items-center justify-center bg-slate-950/70 ${isFullscreen ? 'p-0' : 'p-1.5 sm:p-3'}`}
      onClick={onClose}
    >
      <div
        className={`w-full border shadow-2xl flex flex-col overflow-hidden transition-all ${bgModal} ${
          isFullscreen ? 'h-screen max-w-none rounded-none border-0' : 'max-w-[96vw] h-[94vh] rounded-2xl'
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-2.5 bg-[#0F3460] text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex items-center gap-2 flex-wrap">
            <span className="px-2 py-0.5 rounded bg-emerald-400 text-slate-950 text-[10px] font-black uppercase">
              e-Rapor SMP 2025.2
            </span>
            <h3 className="text-sm sm:text-base font-black truncate">
              Export Siap Impor e-Rapor — {mapelNama} (Kelas {kelas})
            </h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsFullscreen(prev => !prev)}
              className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer"
              title={isFullscreen ? 'Keluar layar penuh' : 'Perluas layar penuh'}
            >
              {isFullscreen ? '↙ Perkecil' : '⛶ Layar Penuh'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>

        {/* Stepper Tabs */}
        <div className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-100 border-slate-200'}`}>
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStep('tp')}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
                step === 'tp' ? 'bg-[#0F3460] text-white' : isDark ? 'bg-slate-800 text-slate-300' : 'bg-white text-slate-700 border border-slate-200'
              }`}
            >
              1. Export Daftar TP ({filledDraftCount}/{tpDrafts.length})
            </button>
            <button
              type="button"
              onClick={() => {
                if (filledDraftCount === 0) {
                  alert('Silakan isi minimal 1 deskripsi TP terlebih dahulu di Tab 1 sebelum mengekspor Nilai Rapor.')
                  return
                }
                setStep('nilai')
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
                step === 'nilai' ? 'bg-[#0F3460] text-white' : isDark ? 'bg-slate-800 text-slate-300' : 'bg-white text-slate-700 border border-slate-200'
              }`}
            >
              2. Export Nilai &amp; Deskripsi e-Rapor
            </button>
          </div>

          {filledDraftCount === 0 ? (
            <span className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-extrabold">
              ⚠ Belum ada TP berdeskripsi • Silakan isi langsung di tabel bawah
            </span>
          ) : emptyDraftCount > 0 ? (
            <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-extrabold">
              ⓘ {filledDraftCount} TP siap • {emptyDraftCount} TP belum berdeskripsi
            </span>
          ) : (
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
              ✓ Semua {filledDraftCount} TP sudah berdeskripsi
            </span>
          )}
        </div>

        {/* Body */}
        <div className={`flex-1 min-h-0 flex flex-col p-3 sm:p-4 ${step === 'tp' ? 'overflow-y-auto space-y-4' : 'overflow-hidden space-y-2.5'}`}>
          {tpKomponens.length === 0 ? (
            <div className="p-6 rounded-2xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 text-center space-y-2">
              <div className="text-base font-black text-rose-700 dark:text-rose-300">
                Belum Ada Kolom TP di Kelas Ini
              </div>
              <p className="text-xs text-rose-700/90 dark:text-rose-200 max-w-lg mx-auto">
                Tambahkan minimal 1 Bab dan kolom TP di halaman <strong>Input Nilai Guru</strong> terlebih dahulu.
              </p>
            </div>
          ) : step === 'tp' ? (
            /* ─── TAB 1: EXPORT FORMAT IMPORT TP ─── */
            <div className="space-y-3">
              <div className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${bgCard}`}>
                <div className="space-y-0.5">
                  <div className="text-xs font-extrabold">Daftar Seluruh TP per Bab — Format Import TP e-Rapor SMP</div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    TP yang masih kosong bisa langsung Anda isi di sini (otomatis ikut tersimpan ke TP asli). Huruf pertama otomatis <strong>huruf kecil</strong> &amp; maks. <strong>100 karakter</strong>.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-[11px] font-bold">Kode Mapel e-Rapor:</label>
                  <input
                    type="text"
                    value={mapelKode}
                    onChange={e => handleSaveMapelKode(e.target.value)}
                    placeholder="mis. 401000000"
                    className={`w-32 px-2.5 py-1.5 rounded-lg border text-xs font-mono font-bold outline-none ${isDark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                  />
                </div>
              </div>

              <div className={`rounded-xl border overflow-x-auto ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#0F3460] text-white text-[11px] uppercase font-extrabold">
                      <th className="px-2 py-2 text-center w-10">Pilih</th>
                      <th className="px-2.5 py-2 text-left min-w-[190px] max-w-[240px]">Bab &amp; Komponen</th>
                      <th className="px-2 py-2 text-center w-12">Tk.</th>
                      <th className="px-2 py-2 text-center w-12">Fase</th>
                      <th className="px-2 py-2 text-center w-12">Sem</th>
                      <th className="px-3 py-2 text-left min-w-[320px]">Tujuan Pembelajaran (Maks. 100 Karakter, Huruf Awal Kecil)</th>
                      <th className="px-2.5 py-2 text-center w-24">Status</th>
                    </tr>
                  </thead>
                  <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                    {tpDrafts.map((row, idx) => {
                      const isEmpty = row.text.trim() === ''
                      const tooLong = row.text.length > 100
                      return (
                        <tr
                          key={row.id}
                          className={
                            isEmpty
                              ? (isDark ? 'bg-amber-950/20' : 'bg-amber-50/50')
                              : (isDark ? (idx % 2 === 1 ? 'bg-slate-800/45' : 'bg-[#0F172A]') : (idx % 2 === 1 ? 'bg-slate-50' : 'bg-white'))
                          }
                        >
                          <td className="px-2 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={row.include && !isEmpty}
                              disabled={isEmpty}
                              onChange={e => setTpDrafts(prev => prev.map((r, i) => i === idx ? { ...r, include: e.target.checked } : r))}
                              className="w-4 h-4 accent-[#0F3460] disabled:opacity-40"
                            />
                          </td>
                          <td className="px-2.5 py-2">
                            <div className="font-extrabold text-[11.5px] leading-snug text-[#0F3460] dark:text-sky-300">
                              {row.bab}
                            </div>
                            <div className="inline-flex items-center gap-1 mt-0.5">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-black ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-200/80 text-slate-700'}`}>
                                {row.nama}
                              </span>
                            </div>
                          </td>
                          <td className="px-2 py-2 text-center font-extrabold">{row.tingkat}</td>
                          <td className="px-2 py-2 text-center font-bold">{row.fase}</td>
                          <td className="px-2 py-2 text-center font-bold">{row.semester}</td>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={row.text}
                              placeholder="Belum diisi — ketik deskripsi TP di sini (huruf awal kecil, maks. 100 karakter)..."
                              onChange={e => {
                                const val = e.target.value
                                setTpDrafts(prev => prev.map((r, i) => i === idx ? { ...r, text: val, include: val.trim() !== '' } : r))
                              }}
                              className={`w-full px-2.5 py-1.5 rounded-lg border text-xs outline-none ${
                                tooLong
                                  ? 'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200'
                                  : isEmpty
                                    ? (isDark ? 'border-amber-600/70 bg-slate-900 text-white placeholder:text-amber-400/70' : 'border-amber-400 bg-white text-slate-900 placeholder:text-amber-600/75')
                                    : isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'
                              }`}
                            />
                          </td>
                          <td className="px-2.5 py-2 text-center whitespace-nowrap">
                            {isEmpty ? (
                              <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-black">
                                Belum diisi
                              </span>
                            ) : (
                              <span className={`font-black ${tooLong ? 'text-rose-600' : 'text-emerald-600'}`}>
                                {row.text.length}/100
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Opsi Sinkronkan Edit TP ke TP Asli di eBudiMulia */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-bold cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={syncEditedTpToDb}
                    onChange={e => setSyncEditedTpToDb(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#0F3460]"
                  />
                  <span>Perubahan teks TP di atas ikut disimpan ke <strong>TP asli</strong> di Input Nilai Guru</span>
                </label>

                <div className="flex items-center gap-2">
                  {tpSaveNotice && (
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                      {tpSaveNotice}
                    </span>
                  )}
                  {editedTpRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleSaveEditedTpsToDb(false)}
                      disabled={savingTpToDb}
                      className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-500 disabled:opacity-50 text-slate-950 text-xs font-extrabold cursor-pointer"
                    >
                      {savingTpToDb ? 'Menyimpan...' : `Simpan ${editedTpRows.length} Perubahan ke TP Asli`}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* ─── TAB 2: EXPORT FORMAT IMPORT NILAI RAPOR ─── */
            <div className="flex-1 min-h-0 flex flex-col gap-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx"
                onChange={handleUploadTemplateFile}
                className="hidden"
              />
              <input
                ref={bankUploadInputRef}
                type="file"
                accept=".xlsx"
                multiple
                onChange={handleUploadRombelBankFiles}
                className="hidden"
              />

              {bankNotice && (
                <div className="p-2.5 rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-800 text-xs font-extrabold text-emerald-800 dark:text-emerald-200">
                  {bankNotice}
                </div>
              )}

              {loadingBank ? (
                <div className={`p-6 rounded-2xl border text-center text-xs font-bold text-slate-500 ${bgCard}`}>
                  Memeriksa Bank UUID e-Rapor untuk Kelas {kelas}...
                </div>
              ) : !parsedTemplate ? (
                <div className={`p-6 rounded-2xl border-2 border-dashed text-center space-y-3 ${isDark ? 'border-slate-600 bg-slate-900/50' : 'border-slate-300 bg-slate-50'}`}>
                  {rombelBank ? (
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                      ✓ Bank UUID Kelas {kelas} Aktif ({rombelBank.student_count} siswa) — Cukup 1× Unggah per Tingkat!
                    </div>
                  ) : null}
                  <div className="text-sm font-extrabold">
                    Unggah 1× Template Kosong Nilai dari e-Rapor SMP (<code className="font-mono">f_nilai_...xlsx</code>)
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
                    {rombelBank ? (
                      <>
                        Buka e-Rapor SMP → <strong>Import Nilai Rapor</strong> → pilih <strong>1 kelas perwakilan Tingkat {tingkatNum}</strong> (mis. Kelas {tingkatNum}A) → <strong>Download Format Nilai Kelas ini</strong> → unggah di sini. Kelas paralel lainnya (<strong>{tingkatNum}A–{tingkatNum}D</strong>) otomatis langsung siap 1-klik Download!
                      </>
                    ) : (
                      <>
                        Buka e-Rapor SMP → <strong>Input Nilai Rapor → Import Nilai Rapor → Download Format Nilai Kelas ini</strong>. Unggah file kosong tersebut sekali saja di sini — eBudiMulia akan otomatis menyimpan struktur UUID-nya sehingga selanjutnya cukup 1-klik Export!
                      </>
                    )}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-4 py-2 rounded-xl bg-[#0F3460] hover:bg-[#16457A] text-white text-xs font-extrabold cursor-pointer"
                    >
                      Pilih File Template f_nilai_...xlsx
                    </button>
                    <button
                      type="button"
                      onClick={() => bankUploadInputRef.current?.click()}
                      disabled={uploadingBank}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer ${isDark ? 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'}`}
                      title="Khusus Admin/Kurikulum: pilih 12 file kosong sekaligus untuk memperbarui Bank UUID Rombel & Siswa di tahun ajaran baru"
                    >
                      {uploadingBank ? 'Menyimpan Bank UUID...' : 'Perbarui Bank UUID Siswa (Multi-file)'}
                    </button>
                  </div>
                  {templateError && (
                    <div className="p-3 rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/50 text-xs font-bold text-rose-700 dark:text-rose-300 max-w-xl mx-auto">
                      {templateError}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* Toolbar Kompak: Info Template + Filter Cepat + Kontrol */}
                  <div className={`px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 shrink-0 ${bgCard}`}>
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {templateSourceMode === 'bank' && (
                        <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-black uppercase">
                          Auto Bank UUID
                        </span>
                      )}
                      <input
                        type="text"
                        value={searchStudent}
                        onChange={e => setSearchStudent(e.target.value)}
                        placeholder="Cari nama / NISN..."
                        className={`w-40 sm:w-48 px-2.5 py-1 rounded-lg border text-xs outline-none ${isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-800'}`}
                      />
                      <div className="inline-flex items-center rounded-lg border overflow-hidden text-[11px] font-extrabold border-slate-300 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => setStatusFilter('all')}
                          className={`px-2 py-1 cursor-pointer ${statusFilter === 'all' ? 'bg-[#0F3460] text-white' : isDark ? 'bg-slate-900 text-slate-300' : 'bg-white text-slate-700'}`}
                        >
                          Semua ({validationStats.total})
                        </button>
                        <button
                          type="button"
                          onClick={() => setStatusFilter('valid')}
                          className={`px-2 py-1 cursor-pointer border-l border-slate-300 dark:border-slate-700 ${statusFilter === 'valid' ? 'bg-emerald-600 text-white' : isDark ? 'bg-slate-900 text-emerald-400' : 'bg-white text-emerald-700'}`}
                        >
                          Valid ({validationStats.valid})
                        </button>
                        {validationStats.invalid > 0 && (
                          <button
                            type="button"
                            onClick={() => setStatusFilter('invalid')}
                            className={`px-2 py-1 cursor-pointer border-l border-slate-300 dark:border-slate-700 ${statusFilter === 'invalid' ? 'bg-rose-600 text-white' : isDark ? 'bg-slate-900 text-rose-400' : 'bg-white text-rose-600'}`}
                          >
                            Belum Valid ({validationStats.invalid})
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={trMode}
                        onChange={e => {
                          const val = e.target.value
                          setTrMode(val)
                          if (val === 'adaptive') {
                            setMaxTPick(2)
                            setMaxRPick(2)
                            handleRecalculateAll(tpMapping, 2, 2, 'adaptive')
                          } else {
                            const [mT, mR] = val.split('_').map(Number)
                            setMaxTPick(mT)
                            setMaxRPick(mR)
                            handleRecalculateAll(tpMapping, mT, mR, val)
                          }
                        }}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-extrabold outline-none ${isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-800'}`}
                      >
                        <option value="adaptive">Adaptif Nilai Rapor (Rekomendasi)</option>
                        <option value="2_2">Tetap Maks. 2 T &amp; 2 R</option>
                        <option value="1_1">Tetap Maks. 1 T &amp; 1 R</option>
                      </select>

                      <div className="inline-flex items-center rounded-lg border overflow-hidden text-[11px] font-extrabold border-slate-300 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => setViewMode('checklist')}
                          className={`px-2 py-1 cursor-pointer ${viewMode === 'checklist' ? 'bg-[#0F3460] text-white' : isDark ? 'bg-slate-900 text-slate-300' : 'bg-white text-slate-700'}`}
                          title="Tampilan ceklist 2 kolom (Optimal & Perlu Peningkatan) persis seperti e-Rapor SMP"
                        >
                          ☑ Ceklist e-Rapor
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewMode('grid')}
                          className={`px-2 py-1 cursor-pointer border-l border-slate-300 dark:border-slate-700 ${viewMode === 'grid' ? 'bg-[#0F3460] text-white' : isDark ? 'bg-slate-900 text-slate-300' : 'bg-white text-slate-700'}`}
                          title="Tampilan matriks ringkas kode TP (T/R)"
                        >
                          ▦ Grid T/R
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          const nextVal = !onlyMyTps
                          setOnlyMyTps(nextVal)
                          handleRecalculateAll(tpMapping, maxTPick, maxRPick, trMode, nextVal)
                        }}
                        disabled={matchedTpCols.length === 0}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-extrabold cursor-pointer disabled:opacity-50 ${
                          onlyMyTps && matchedTpCols.length > 0
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : isDark ? 'bg-slate-800 border-slate-600 text-slate-200' : 'bg-white border-slate-300 text-slate-700'
                        }`}
                        title="Jika aktif, hanya menampilkan & memilih TP yang dibuat guru di eBudiMulia (TP lama e-Rapor tetap aman dibiarkan kosong di Excel)"
                      >
                        {onlyMyTps && matchedTpCols.length > 0
                          ? `✓ Hanya TP Saya (${matchedTpCols.length}/${parsedTemplate.tpCols.length})`
                          : `Semua TP e-Rapor (${parsedTemplate.tpCols.length})`}
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowDeskripsiCol(prev => !prev)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          showDeskripsiCol
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : isDark ? 'bg-slate-800 border-slate-600 text-slate-200' : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        {showDeskripsiCol ? 'Sembunyikan Deskripsi' : 'Lihat Deskripsi'}
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowMappingBox(prev => !prev)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                          showMappingBox
                            ? 'bg-[#0F3460] border-[#0F3460] text-white'
                            : isDark ? 'bg-slate-800 border-slate-600 text-slate-200' : 'bg-white border-slate-300 text-slate-700'
                        }`}
                      >
                        {showMappingBox ? 'Tutup Pemetaan TP' : `Pemetaan TP (${parsedTemplate.tpCols.length})`}
                      </button>

                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-slate-950 text-[11px] font-extrabold cursor-pointer"
                      >
                        Ganti Template
                      </button>

                      <button
                        type="button"
                        onClick={handleClearCachedTemplate}
                        className="px-2 py-1 rounded-lg border border-rose-300 text-rose-600 text-[11px] font-bold cursor-pointer hover:bg-rose-50"
                        title="Hapus cache template ini"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  {/* Peringatan jika belum ada TP eBudiMulia yang cocok di template e-Rapor */}
                  {matchedTpCols.length === 0 && (
                    <div className="px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 text-[11.5px] font-bold text-amber-900 dark:text-amber-200 shrink-0">
                      ⚠ Belum ada TP di template e-Rapor ini yang cocok dengan TP buatan Anda di eBudiMulia (sehingga seluruh {parsedTemplate.tpCols.length} TP bawaan e-Rapor ditampilkan). Agar hanya TP buatan Anda yang tampil, impor file TP dari <strong>Tab 1</strong> ke e-Rapor terlebih dahulu, unduh ulang 1 template kosong, lalu klik <strong>Ganti Template</strong>.
                    </div>
                  )}

                  {/* Pemetaan Kolom TP e-Rapor <-> TP eBudiMulia */}
                  {showMappingBox && (
                    <div className={`p-3 rounded-xl border space-y-2 shrink-0 max-h-[28vh] overflow-y-auto ${bgCard}`}>
                      <div className="text-xs font-extrabold">Pemetaan Kolom TP e-Rapor ↔ TP di eBudiMulia</div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                        {parsedTemplate.tpCols.map(tp => (
                          <div key={tp.colIndex} className={`p-2 rounded-lg border flex flex-col gap-1 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
                            <div className="text-[11px] font-extrabold text-indigo-600 dark:text-indigo-400">
                              {tp.code} (Kolom {tp.colLetter})
                            </div>
                            <div className="text-[11px] text-slate-500 line-clamp-2">{tp.text}</div>
                            <select
                              value={tpMapping[tp.colIndex] || ''}
                              onChange={e => {
                                const nextMap = { ...tpMapping, [tp.colIndex]: e.target.value }
                                setTpMapping(nextMap)
                                handleRecalculateAll(nextMap, maxTPick, maxRPick)
                              }}
                              className={`mt-1 px-2 py-1 rounded border text-[11px] font-bold outline-none ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'}`}
                            >
                              <option value="">-- Tidak Dipetakan --</option>
                              {tpKomponens.map(k => (
                                <option key={k.id} value={k.id}>
                                  {k.bab_nama} • {k.nama} — {(k.deskripsi || '').slice(0, 50)}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Preview Table Siswa + Ceklist TP e-Rapor / Grid T-R */}
                  <div className={`flex-1 min-h-0 rounded-xl border overflow-auto ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                    <table className="w-full text-xs border-collapse">
                      <thead className="sticky top-0 z-20">
                        <tr className="bg-[#0F3460] text-white text-[10.5px] uppercase font-extrabold">
                          <th className="sticky left-0 z-30 bg-[#0F3460] px-2 py-2 text-center w-9 border-r border-white/10">No</th>
                          <th className="sticky left-9 z-30 bg-[#0F3460] px-2.5 py-2 text-left min-w-[185px] max-w-[210px] border-r border-white/10">Siswa</th>
                          <th className="sticky left-[221px] z-30 bg-[#0F3460] px-2 py-2 text-center w-12 border-r border-white/15">Nilai</th>
                          {viewMode === 'checklist' ? (
                            <>
                              <th className="px-3 py-2 text-left min-w-[280px] border-r border-white/15">
                                TP Yang Diukur &amp; Tercapai Optimal (T)
                              </th>
                              <th className="px-3 py-2 text-left min-w-[280px] border-r border-white/15">
                                TP Yang Diukur &amp; Perlu Peningkatan (R)
                              </th>
                            </>
                          ) : (
                            activeTpCols.map(tp => (
                              <th key={tp.colIndex} className="px-1.5 py-2 text-center w-16 whitespace-nowrap" title={tp.text}>
                                {tp.code}
                              </th>
                            ))
                          )}
                          <th className="px-2 py-2 text-center w-24 whitespace-nowrap">Status</th>
                          {showDeskripsiCol && (
                            <th className="px-2.5 py-2 text-left min-w-[280px]">Simulasi Deskripsi e-Rapor</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                        {filteredTemplateStudents.map((ts, idx) => {
                          const st = rowStates[ts.rowIndex] || { nilaiBulat: null, trMap: {} }
                          const valCheck = validateEraporRow(st.nilaiBulat, st.trMap, parsedTemplate.tpCols, maxTPick, maxRPick)
                          const desc = showDeskripsiCol ? buildDeskripsiPreview(st.trMap, parsedTemplate.tpCols) : null
                          const rowBg = isDark
                            ? (idx % 2 === 1 ? 'bg-[#162033]' : 'bg-[#0F172A]')
                            : (idx % 2 === 1 ? 'bg-slate-50' : 'bg-white')
                          return (
                            <tr key={ts.rowIndex} className={rowBg}>
                              <td className={`sticky left-0 z-10 ${rowBg} px-2 py-1.5 text-center text-slate-400 font-semibold border-r border-slate-200/60 dark:border-slate-800 align-top`}>
                                {ts.no}
                              </td>
                              <td className={`sticky left-9 z-10 ${rowBg} px-2.5 py-1.5 border-r border-slate-200/60 dark:border-slate-800 min-w-[185px] max-w-[210px] align-top`}>
                                <div className="font-extrabold truncate leading-tight" title={ts.nama}>{ts.nama}</div>
                                <div className="text-[10px] font-mono text-slate-400 leading-tight">
                                  {ts.nisn} {!st.matchedNisn && <span className="text-rose-500 font-bold">• Tidak cocok</span>}
                                </div>
                              </td>
                              <td className={`sticky left-[221px] z-10 ${rowBg} px-2 py-1.5 text-center font-black text-indigo-600 dark:text-indigo-400 border-r border-slate-200 dark:border-slate-700 align-top`}>
                                {st.nilaiBulat ?? '—'}
                              </td>
                              {viewMode === 'checklist' ? (
                                <>
                                  {/* Kolom Kiri: TP Tercapai Optimal (T) */}
                                  <td className="px-2.5 py-1.5 border-r border-slate-200/70 dark:border-slate-800 align-top">
                                    <div className="flex flex-wrap gap-1">
                                      {activeTpCols.map(tp => {
                                        const isT = st.trMap?.[tp.colIndex] === 'T'
                                        const mappedKompId = tpMapping[tp.colIndex]
                                        const tpScore = (mappedKompId && st.matchedNisn && nilaiData[mappedKompId])
                                          ? nilaiData[mappedKompId][st.matchedNisn]
                                          : null
                                        return (
                                          <button
                                            key={tp.colIndex}
                                            type="button"
                                            onClick={() => handleToggleCellTR(ts.rowIndex, tp.colIndex, 'T')}
                                            className={`inline-flex items-start gap-1.5 px-2 py-1 rounded-lg border text-[11px] leading-snug text-left cursor-pointer select-none transition-colors ${
                                              isT
                                                ? 'bg-emerald-600 border-emerald-600 text-white font-bold'
                                                : isDark
                                                  ? 'bg-slate-900/70 border-slate-700 text-slate-300 hover:border-emerald-500/60'
                                                  : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-400'
                                            }`}
                                            title={`${tp.code}: ${tp.text}`}
                                          >
                                            <span className={`mt-0.5 w-3.5 h-3.5 rounded border flex items-center justify-center text-[9px] font-black shrink-0 ${
                                              isT
                                                ? 'bg-white text-emerald-700 border-white'
                                                : isDark ? 'border-slate-500 bg-slate-800' : 'border-slate-300 bg-white'
                                            }`}>
                                              {isT ? '✓' : ''}
                                            </span>
                                            <span className="max-w-[230px]">
                                              {tp.text}
                                              {tpScore !== null && tpScore !== undefined && tpScore !== '' && (
                                                <span className={`ml-1 text-[10px] font-mono ${isT ? 'text-emerald-100' : 'text-slate-400'}`}>
                                                  ({tpScore})
                                                </span>
                                              )}
                                            </span>
                                          </button>
                                        )
                                      })}
                                    </div>
                                  </td>
                                  {/* Kolom Kanan: TP Perlu Peningkatan (R) */}
                                  <td className="px-2.5 py-1.5 border-r border-slate-200/70 dark:border-slate-800 align-top">
                                    <div className="flex flex-wrap gap-1">
                                      {activeTpCols.map(tp => {
                                        const isR = st.trMap?.[tp.colIndex] === 'R'
                                        const mappedKompId = tpMapping[tp.colIndex]
                                        const tpScore = (mappedKompId && st.matchedNisn && nilaiData[mappedKompId])
                                          ? nilaiData[mappedKompId][st.matchedNisn]
                                          : null
                                        return (
                                          <button
                                            key={tp.colIndex}
                                            type="button"
                                            onClick={() => handleToggleCellTR(ts.rowIndex, tp.colIndex, 'R')}
                                            className={`inline-flex items-start gap-1.5 px-2 py-1 rounded-lg border text-[11px] leading-snug text-left cursor-pointer select-none transition-colors ${
                                              isR
                                                ? 'bg-rose-600 border-rose-600 text-white font-bold'
                                                : isDark
                                                  ? 'bg-slate-900/70 border-slate-700 text-slate-300 hover:border-rose-500/60'
                                                  : 'bg-white border-slate-200 text-slate-700 hover:border-rose-400'
                                            }`}
                                            title={`${tp.code}: ${tp.text}`}
                                          >
                                            <span className={`mt-0.5 w-3.5 h-3.5 rounded border flex items-center justify-center text-[9px] font-black shrink-0 ${
                                              isR
                                                ? 'bg-white text-rose-700 border-white'
                                                : isDark ? 'border-slate-500 bg-slate-800' : 'border-slate-300 bg-white'
                                            }`}>
                                              {isR ? '✓' : ''}
                                            </span>
                                            <span className="max-w-[230px]">
                                              {tp.text}
                                              {tpScore !== null && tpScore !== undefined && tpScore !== '' && (
                                                <span className={`ml-1 text-[10px] font-mono ${isR ? 'text-rose-100' : 'text-slate-400'}`}>
                                                  ({tpScore})
                                                </span>
                                              )}
                                            </span>
                                          </button>
                                        )
                                      })}
                                    </div>
                                  </td>
                                </>
                              ) : (
                                activeTpCols.map(tp => {
                                  const mark = st.trMap?.[tp.colIndex] || ''
                                  const mappedKompId = tpMapping[tp.colIndex]
                                  const tpScore = (mappedKompId && st.matchedNisn && nilaiData[mappedKompId])
                                    ? nilaiData[mappedKompId][st.matchedNisn]
                                    : null
                                  const scoreHint = tpScore !== null && tpScore !== undefined && tpScore !== '' ? ` (Skor: ${tpScore})` : ''
                                  return (
                                    <td key={tp.colIndex} className="px-1 py-1 text-center whitespace-nowrap">
                                      <div className="inline-flex items-center gap-0.5">
                                        <button
                                          type="button"
                                          onClick={() => handleToggleCellTR(ts.rowIndex, tp.colIndex, 'T')}
                                          className={`w-6 h-6 rounded text-[10px] font-black cursor-pointer transition-colors ${
                                            mark === 'T'
                                              ? 'bg-emerald-600 text-white'
                                              : isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                                          }`}
                                          title={`Tercapai Optimal (T) — ${tp.code}${scoreHint}: ${tp.text}`}
                                        >
                                          T
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleToggleCellTR(ts.rowIndex, tp.colIndex, 'R')}
                                          className={`w-6 h-6 rounded text-[10px] font-black cursor-pointer transition-colors ${
                                            mark === 'R'
                                              ? 'bg-rose-600 text-white'
                                              : isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                                          }`}
                                          title={`Perlu Peningkatan (R) — ${tp.code}${scoreHint}: ${tp.text}`}
                                        >
                                          R
                                        </button>
                                      </div>
                                    </td>
                                  )
                                })
                              )}
                              <td className="px-2 py-1.5 text-center whitespace-nowrap align-top">
                                {valCheck.valid ? (
                                  <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-black">Valid</span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black" title={valCheck.reason}>
                                    {valCheck.reason}
                                  </span>
                                )}
                              </td>
                              {showDeskripsiCol && desc && (
                                <td className="px-2.5 py-1.5 text-[10.5px] leading-snug space-y-0.5 align-top">
                                  {desc.tertinggi && (
                                    <div className="text-emerald-700 dark:text-emerald-300">
                                      <strong>T:</strong> {desc.tertinggi}
                                    </div>
                                  )}
                                  {desc.terendah && (
                                    <div className="text-rose-700 dark:text-rose-300">
                                      <strong>R:</strong> {desc.terendah}
                                    </div>
                                  )}
                                </td>
                              )}
                            </tr>
                          )
                        })}
                        {filteredTemplateStudents.length === 0 && (
                          <tr>
                            <td colSpan={4 + (viewMode === 'checklist' ? 2 : parsedTemplate.tpCols.length) + (showDeskripsiCol ? 1 : 0)} className="px-4 py-8 text-center text-xs text-slate-400 font-bold">
                              Tidak ada siswa yang sesuai dengan filter saat ini.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`px-5 py-3 border-t flex flex-wrap items-center justify-between gap-2 shrink-0 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {step === 'tp'
              ? 'Setelah unduh, import file ini ke e-Rapor SMP → Tujuan Pembelajaran → Import TP.'
              : 'Setelah unduh, import file ini ke e-Rapor SMP → Input Nilai Rapor → Import Nilai Rapor.'}
          </div>
          <div className="flex items-center gap-2">
            {step === 'tp' ? (
              <>
                <button
                  type="button"
                  onClick={handleExportTp}
                  disabled={exportingTp || tpDrafts.filter(r => r.include && r.text.trim() !== '').length === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                >
                  {exportingTp ? 'Membuat Excel...' : '↓ Download Format Import TP (.xlsx)'}
                </button>
                <button
                  type="button"
                  onClick={() => setStep('nilai')}
                  disabled={filledDraftCount === 0}
                  className="px-4 py-2 rounded-xl bg-[#0F3460] hover:bg-[#16457A] disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
                >
                  Lanjut ke Langkah 2 →
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleExportNilai}
                disabled={exportingNilai || !parsedTemplate || validationStats.valid === 0}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer"
              >
                {exportingNilai ? 'Menyiapkan Excel...' : `↓ Download Nilai Siap Impor e-Rapor (${validationStats.valid}/${validationStats.total} Valid)`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
