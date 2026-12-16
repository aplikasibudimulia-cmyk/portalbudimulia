import React, { useState, useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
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
import { roundNilaiAkhir, getNilaiByNisn } from '../utils/nilaiAkhirKomponen'

/**
 * EraporSmpModal
 * Wizard 2 Langkah untuk integrasi 100% kompatibel dengan e-Rapor SMP Versi 2025.2:
 * - Langkah 1: Export FORMAT IMPORT TP (1-klik langsung, auto huruf kecil & maks 100 karakter)
 * - Langkah 2: Auto-Isi FORMAT IMPORT NILAI RAPOR (Nilai bulat + maks 2 T & 2 R + preview deskripsi + cache template)
 */
export default function EraporSmpModal({
  kelas = '',
  availableKelas = [],
  onChangeKelas,
  mapelNama = '',
  mapelId = '',
  semesterId = '',
  semesterNomor = 1,
  students = [],
  tpKomponens = [], // Komponen TP non-sumatif & non-karakter milik guru di kelas aktif
  nilaiData = {},   // { [komponenId]: { [nisn]: nilai } }
  hitungNilaiAkhir, // (nisn) => number | string | null
  kelasDataReady = true,
  onTpUpdated,      // (updates: Array<{ id, deskripsi }>) => void
  guruId = '',
  guruNama = '',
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

  const tpSelectionStorageKey = `erapor_tp_selected_${semesterId || 'sem'}_${mapelId || mapelNama}_t${tingkatNum}`
  const trOverrideStorageKey = `erapor_tr_override_${semesterId || 'sem'}_${mapelId || mapelNama}_${kelas || 'kls'}`

  const readLocalTpSelection = (storageKey = tpSelectionStorageKey) => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return {
          ids: parsed.map(String),
          excludedIds: [],
          hasExplicitExcluded: false,
          updatedAt: 0,
          localOverride: false
        }
      }
      if (parsed && Array.isArray(parsed.ids)) {
        return {
          ids: parsed.ids.map(String),
          excludedIds: Array.isArray(parsed.excludedIds) ? parsed.excludedIds.map(String) : [],
          hasExplicitExcluded: Boolean(parsed.hasExplicitExcluded),
          updatedAt: Number(parsed.updatedAt) || 0,
          localOverride: Boolean(parsed.localOverride)
        }
      }
    } catch {}
    return null
  }

  const writeLocalTpSelection = (
    { ids, excludedIds = [], localOverride = false },
    storageKey = tpSelectionStorageKey
  ) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        ids: Array.from(new Set((ids || []).map(String))),
        excludedIds: Array.from(new Set((excludedIds || []).map(String))),
        hasExplicitExcluded: true,
        updatedAt: Date.now(),
        localOverride: Boolean(localOverride)
      }))
    } catch {}
  }

  const readLocalTrOverrides = (storageKey = trOverrideStorageKey) => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) return {}
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {}
    return {}
  }

  const [tpDrafts, setTpDrafts] = useState([])
  const tpDraftsRef = useRef([])
  tpDraftsRef.current = tpDrafts
  const studentsRef = useRef(students)
  studentsRef.current = students
  const nilaiDataRef = useRef(nilaiData)
  nilaiDataRef.current = nilaiData
  const hitungNilaiAkhirRef = useRef(hitungNilaiAkhir)
  hitungNilaiAkhirRef.current = hitungNilaiAkhir
  const prevSelectionKeyRef = useRef('')
  const tpKomponensKey = useMemo(
    () => (tpKomponens || []).map(k => `${k.id}:${k.deskripsi || ''}:${k.bab_nama || ''}:${k.nama || ''}`).join('|'),
    [tpKomponens]
  )
  useEffect(() => {
    const saved = readLocalTpSelection(tpSelectionStorageKey)
    const savedLocalIds = saved ? new Set(saved.ids) : null
    const excludedLocalIds = saved ? new Set(saved.excludedIds) : null
    const hasExplicitExcluded = Boolean(saved?.hasExplicitExcluded)
    const sameKey = prevSelectionKeyRef.current === tpSelectionStorageKey
    prevSelectionKeyRef.current = tpSelectionStorageKey

    setTpDrafts(prev => {
      const prevById = {}
      if (sameKey) {
        prev.forEach(r => { prevById[String(r.id)] = r })
      }
      return tpKomponens.map(k => {
        const norm = k.deskripsi ? normalizeTpForErapor(k.deskripsi) : ''
        const old = prevById[String(k.id)]
        // Pertahankan pilihan centang (include) & editan teks guru jika komponen yang sama sudah ada
        const sameOriginal = old && old.originalText === norm
        const kid = String(k.id)
        let defaultInclude = Boolean(norm)
        if (savedLocalIds !== null) {
          if (!norm) {
            defaultInclude = false
          } else if (excludedLocalIds && excludedLocalIds.has(kid)) {
            defaultInclude = false
          } else if (savedLocalIds.has(kid)) {
            defaultInclude = true
          } else {
            defaultInclude = hasExplicitExcluded ? true : false
          }
        }
        return {
          id: k.id,
          bab: k.bab_nama || 'Tanpa Bab',
          nama: k.nama || '',
          tingkat: tingkatNum,
          fase: 'D',
          semester: Number(semesterNomor) || 1,
          text: sameOriginal ? old.text : norm,
          originalText: norm,
          include: old ? (norm ? old.include : Boolean(old.text?.trim()) && old.include) : defaultInclude
        }
      })
    })
  }, [tpKomponensKey, tingkatNum, semesterNomor, tpSelectionStorageKey])

  // Set ID komponen TP yang sedang dicentang (include === true) di Tab 1
  const includedTpIdSet = useMemo(() => {
    const s = new Set()
    tpDrafts.forEach(r => {
      if (r.include && r.text.trim() !== '') s.add(String(r.id))
    })
    return s
  }, [tpDrafts])
  const includedTpKey = useMemo(() => Array.from(includedTpIdSet).sort().join(','), [includedTpIdSet])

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

  const handleSaveEditedTpsToDb = async (silent = false, draftsOverride = null) => {
    const sourceDrafts = Array.isArray(draftsOverride) ? draftsOverride : tpDrafts
    const toUpdate = sourceDrafts
      .map(r => ({ ...r, cleanedText: normalizeTpForErapor(r.text) }))
      .filter(r => r.cleanedText !== '' && r.cleanedText !== r.originalText.trim())
    if (toUpdate.length === 0) return true
    setSavingTpToDb(true)
    setTpSaveNotice('')
    try {
      await Promise.all(
        toUpdate.map(row =>
          supabase
            .from('nilai_komponen')
            .update({ deskripsi: row.cleanedText })
            .eq('id', row.id)
        )
      )
      setTpDrafts(prev => prev.map(r => {
        const matched = toUpdate.find(u => u.id === r.id)
        return matched ? { ...r, text: matched.cleanedText, originalText: matched.cleanedText } : r
      }))
      onTpUpdated?.(toUpdate.map(u => ({ id: u.id, deskripsi: u.cleanedText })))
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

  const [savingTpSettings, setSavingTpSettings] = useState(false)
  const [tpJustSaved, setTpJustSaved] = useState(false)
  const [feedbackDialog, setFeedbackDialog] = useState(null) // { variant: 'success'|'info'|'warning'|'error', title, subtitle, message, badges, showGoToStep2 }

  // Simpan perubahan teks TP & daftar centang TP agar tetap tersimpan saat guru login ulang
  const handleSaveTpSettings = async () => {
    const normalizedDrafts = tpDrafts.map(r => ({ ...r, text: normalizeTpForErapor(r.text) }))
    setTpDrafts(normalizedDrafts)
    const selected = normalizedDrafts.filter(r => r.include && r.text.trim() !== '')
    const overLimit = selected.filter(r => r.text.trim().length > 100)
    if (overLimit.length > 0) {
      alert(`Masih ada ${overLimit.length} TP yang lebih dari 100 karakter. Mohon perpendek terlebih dahulu sebelum menyimpan.`)
      return
    }
    setSavingTpSettings(true)
    setTpSaveNotice('')
    try {
      let updatedTextCount = 0
      if (syncEditedTpToDb && editedTpRows.length > 0) {
        updatedTextCount = editedTpRows.length
        const ok = await handleSaveEditedTpsToDb(true)
        if (!ok) {
          setSavingTpSettings(false)
          return
        }
      }

      const selectedIds = selected.map(r => String(r.id))
      const excludedIds = tpDrafts
        .filter(r => !r.include && r.text.trim() !== '')
        .map(r => String(r.id))

      let savedToCloud = false
      if (guruId && semesterId && mapelId && !konfirmasiLocked) {
        const tpSelectedPayload = selected.map((r, i) => ({
          komponen_id: r.id,
          urutan: i + 1,
          bab: r.bab || '',
          deskripsi: tpKomponens.find(k => k.id === r.id)?.deskripsi || r.text.trim(),
          deskripsi_erapor: normalizeTpForErapor(r.text)
        }))
        if (konfirmasi?.id) {
          const { data: upd, error: updErr } = await supabase
            .from('erapor_konfirmasi')
            .update({ tp_selected: tpSelectedPayload })
            .eq('id', konfirmasi.id)
            .select()
            .single()
          if (updErr) {
            console.warn('[eRapor] Gagal memperbarui tp_selected ke server:', updErr.message)
          } else if (upd) {
            setKonfirmasi(upd)
            setAllKonfirmasiByTingkat(prev => ({ ...prev, [Number(tingkatNum)]: upd }))
            savedToCloud = true
          }
        } else {
          const draftRow = {
            semester_id: semesterId,
            guru_id: String(guruId),
            guru_nama: guruNama || '',
            mapel_id: String(mapelId),
            mapel_nama: mapelNama || '',
            tingkat: tingkatNum,
            status: 'draft',
            tp_selected: tpSelectedPayload
          }
          const { data: ins, error: insErr } = await supabase
            .from('erapor_konfirmasi')
            .upsert(draftRow, { onConflict: 'semester_id,guru_id,mapel_id,tingkat' })
            .select()
            .single()
          if (insErr) {
            console.warn('[eRapor] Gagal upsert draft erapor_konfirmasi:', insErr.message)
          } else if (ins) {
            setKonfirmasi(ins)
            setAllKonfirmasiByTingkat(prev => ({ ...prev, [Number(tingkatNum)]: ins }))
            savedToCloud = true
          }
        }
      }

      writeLocalTpSelection({
        ids: selectedIds,
        excludedIds,
        localOverride: !savedToCloud
      })

      const textInfo = updatedTextCount > 0 ? `${updatedTextCount} teks TP & ` : ''
      const cloudInfo = savedToCloud
        ? 'Tersimpan di server & perangkat ini sehingga pilihan TP tetap aman saat login ulang atau pindah perangkat.'
        : konfirmasiLocked
          ? 'Pilihan TP tersimpan di perangkat ini (tidak akan terceklist ulang saat jendela ditutup/dibuka) dan Export Excel manual langsung mengikutinya. Untuk memperbarui data Bot Admin di server, klik "Buka Kunci" ke Draft di menu Admin → Konfirmasi e-Rapor terlebih dahulu.'
          : 'Tersimpan di perangkat ini.'
      setTpSaveNotice(`✓ ${textInfo}Pilihan ${selected.length} TP disimpan${savedToCloud ? ' (server & lokal)' : ' (lokal)'}.`)
      setTpJustSaved(true)
      setTimeout(() => setTpJustSaved(false), 3000)
      setFeedbackDialog({
        variant: 'success',
        title: `${textInfo}Pilihan TP Berhasil Disimpan`,
        subtitle: `${mapelNama} • Tingkat ${tingkatNum} (Kelas ${kelas})`,
        badges: [
          `${selected.length} TP Aktif Terpilih`,
          savedToCloud ? 'Tersimpan Server & Lokal' : 'Tersimpan Lokal'
        ],
        message: cloudInfo,
        showGoToStep2: step === 'tp' && selected.length > 0
      })
    } catch (err) {
      setFeedbackDialog({
        variant: 'error',
        title: 'Gagal Menyimpan Pengaturan TP',
        subtitle: `${mapelNama} • Kelas ${kelas}`,
        badges: [],
        message: err?.message || 'Terjadi kesalahan saat menyimpan pengaturan TP.'
      })
    } finally {
      setSavingTpSettings(false)
    }
  }

  const handleSaveMapelKode = (val) => {
    setMapelKode(val)
    try { localStorage.setItem(mapelCodeStorageKey, val) } catch {}
  }

  const handleExportTp = async () => {
    const normalizedDrafts = tpDrafts.map(r => ({ ...r, text: normalizeTpForErapor(r.text) }))
    setTpDrafts(normalizedDrafts)
    const selected = normalizedDrafts.filter(r => r.include && r.text.trim() !== '')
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

  // Bank UUID 12 Kelas & struktur template Excel e-Rapor (hanya untuk export .xlsx, TIDAK pernah mencampuri daftar TP UI!)
  const [rombelBank, setRombelBank] = useState(null)
  const [tpBank, setTpBank] = useState(null)
  const [excelParsed, setExcelParsed] = useState(null)
  const [excelTpMapping, setExcelTpMapping] = useState({})
  const [templateSourceMode, setTemplateSourceMode] = useState('') // 'preview' | 'bank' | 'upload'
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

  // Selalu pakai HANYA TP yang ada & aktif (dicentang + berdeskripsi) di eBudiMulia — JANGAN PERNAH ambil TP bawaan e-Rapor!
  const getEffectiveTpCols = (parsed, mapping, allowedIdSet = null) => {
    if (!parsed) return []
    const allowed = allowedIdSet || new Set(
      (tpDraftsRef.current || []).filter(r => r.include && r.text.trim() !== '').map(r => String(r.id))
    )
    return parsed.tpCols.filter(tp => {
      const mappedId = mapping?.[tp.colIndex]
      if (!mappedId) return false
      return allowed.size === 0 || allowed.has(String(mappedId))
    })
  }

  const computeAllRows = (parsed, mapping, mT, mR, modeOverride = trMode, useLocalOverrides = true) => {
    if (!parsed) return {}
    const effectiveTps = getEffectiveTpCols(parsed, mapping)
    const curNilaiData = nilaiDataRef.current || {}
    const curHitung = hitungNilaiAkhirRef.current
    const curStudents = studentsRef.current || []
    const byNisn = {}
    const byNisnNoZero = {}
    const byName = {}
    curStudents.forEach(s => {
      const n = String(s.nisn || '').trim()
      if (n) {
        byNisn[n] = s
        byNisnNoZero[n.replace(/^0+/, '')] = s
      }
      const nm = String(s.nama_lengkap || '').trim().toLowerCase()
      if (nm) byName[nm] = s
    })
    const resolveStu = (ts) => {
      const n = String(ts.nisn || '').trim()
      if (n && byNisn[n]) return byNisn[n]
      const nNoZero = n.replace(/^0+/, '')
      if (nNoZero && byNisnNoZero[nNoZero]) return byNisnNoZero[nNoZero]
      const nm = String(ts.nama || '').trim().toLowerCase()
      if (nm && byName[nm]) return byName[nm]
      return null
    }
    const manualOverrides = useLocalOverrides ? readLocalTrOverrides(trOverrideStorageKey) : {}
    const kompToCol = {}
    effectiveTps.forEach(tp => {
      const kid = mapping?.[tp.colIndex]
      if (kid) kompToCol[String(kid)] = tp.colIndex
    })
    const out = {}
    parsed.templateStudents.forEach(ts => {
      const matched = resolveStu(ts)
      const nisn = matched ? String(matched.nisn) : null
      const naRaw = nisn && curHitung ? curHitung(nisn) : null
      const nilaiBulat = roundNilaiAkhir(naRaw)

      const tpScoresByCol = {}
      if (nisn) {
        effectiveTps.forEach(tp => {
          const kompId = mapping[tp.colIndex]
          if (kompId && curNilaiData[kompId]) {
            tpScoresByCol[tp.colIndex] = getNilaiByNisn(curNilaiData[kompId], nisn)
          }
        })
      }

      const autoTrMap = computeAutoTR({
        nilaiBulat,
        tpCols: effectiveTps,
        tpScoresByCol,
        maxT: mT,
        maxR: mR,
        mode: modeOverride === 'adaptive' ? 'adaptive' : 'fixed'
      })

      let trMap = autoTrMap
      const stuOverride = nisn ? manualOverrides[nisn] : null
      if (stuOverride && typeof stuOverride === 'object') {
        const restored = {}
        let cntT = 0
        let cntR = 0
        Object.entries(stuOverride).forEach(([kid, mark]) => {
          const ci = kompToCol[String(kid)]
          if (!ci) return
          if (mark === 'T' && cntT < mT) {
            restored[ci] = 'T'
            cntT++
          } else if (mark === 'R' && Number(nilaiBulat) !== 100 && cntR < mR) {
            restored[ci] = 'R'
            cntR++
          }
        })
        if (Object.keys(restored).length > 0) {
          trMap = restored
        }
      }
      out[ts.rowIndex] = { nilaiBulat, trMap, matchedNisn: nisn }
    })
    return out
  }

  // Bangun objek parsedTemplate virtual langsung dari TP terpilih + daftar siswa eBudiMulia
  // agar guru bisa langsung review & edit ceklist T/R lalu Konfirmasi ke Admin tanpa menunggu Bank UUID e-Rapor!
  const applyFromLocalPreview = (rBank = null) => {
    const curDrafts = tpDraftsRef.current || []
    const curStudents = studentsRef.current || []
    const described = curDrafts.filter(r => r.text.trim() !== '')
    const checked = described.filter(r => r.include)
    const selectedTps = checked.length > 0 ? checked : described
    if (selectedTps.length === 0) return false
    const stuSource = (rBank && Array.isArray(rBank.students) && rBank.students.length > 0)
      ? rBank.students.map((s, idx) => ({
          rowIndex: 7 + idx,
          no: String(s.no || (idx + 1)),
          anggota_rombel_uuid: s.anggota_rombel_uuid || '',
          peserta_didik_uuid: s.peserta_didik_uuid || '',
          nisn: String(s.nisn || ''),
          nama: String(s.nama || '')
        }))
      : curStudents.map((s, idx) => ({
          rowIndex: 7 + idx,
          no: String(idx + 1),
          anggota_rombel_uuid: '',
          peserta_didik_uuid: '',
          nisn: String(s.nisn || ''),
          nama: String(s.nama_lengkap || '')
        }))

    if (stuSource.length === 0) return false

    const tpCols = selectedTps.map((r, idx) => ({
      colIndex: 8 + idx,
      colLetter: '',
      uuid: '',
      text: r.text.trim(),
      code: `TP.${idx + 1}`
    }))
    const directMap = {}
    selectedTps.forEach((r, idx) => { directMap[8 + idx] = r.id })

    const virtualParsed = {
      title: `PREVIEW CEKLIST E-RAPOR ${String(mapelNama || '').toUpperCase()}, KELAS ${String(kelas || '').toUpperCase()}`,
      rombelUuid: rBank?.rombel_uuid || '',
      mapelKode: mapelKode || '',
      eraporMapelLabel: mapelNama || '',
      eraporKelasLabel: rBank?.erapor_kelas_label || `KELAS ${kelas}`,
      kelasShort: kelas,
      tingkat: tingkatNum,
      tpCols,
      templateStudents: stuSource
    }
    const initialRows = computeAllRows(virtualParsed, directMap, maxTPick, maxRPick)

    setTemplateBuffer(null)
    setTemplateFileName(`Preview Ceklist Otomatis — Kelas ${kelas} (${selectedTps.length} TP terpilih)`)
    setParsedTemplate(virtualParsed)
    setTpMapping(directMap)
    setRowStates(initialRows)
    setTemplateSourceMode('preview')
    setBankNotice('✓ Ceklist T/R siswa dirakit otomatis dari TP pilihan Anda. Tinjau/edit jika perlu, lalu klik "Konfirmasi ke Admin" di atas.')
    return true
  }

  const getActiveMatchKomponens = () => {
    const draftMap = {}
    tpDrafts.forEach(d => { draftMap[String(d.id)] = d })
    return tpKomponens
      .map(k => {
        const d = draftMap[String(k.id)]
        if (d && !d.include) return null
        if (d && d.text.trim()) return { ...k, deskripsi: d.text.trim() }
        return k
      })
      .filter(Boolean)
  }

  // Bangun virtual parsed Excel object dari Bank UUID (hanya dipakai saat Export .xlsx, tidak ditampilkan ke UI!)
  const buildExcelParsedFromBank = (rBank, tBank) => {
    if (!rBank || !tBank || !Array.isArray(rBank.students) || !Array.isArray(tBank.tp_cols) || tBank.tp_cols.length === 0) {
      return null
    }
    return {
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
  }

  // Register struktur Excel e-Rapor secara diam-diam di background untuk keperluan Export .xlsx saja
  const registerExcelTemplateSource = (parsedExcel, sourceLabel = '') => {
    if (!parsedExcel) return 0
    const activeKomps = getActiveMatchKomponens()
    const autoMap = autoMatchTpColumns(parsedExcel.tpCols, activeKomps)
    setExcelParsed(parsedExcel)
    setExcelTpMapping(autoMap)
    if (sourceLabel) setTemplateFileName(sourceLabel)
    return Object.keys(autoMap).length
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
      const activeKomps = getActiveMatchKomponens()
      const autoMap = autoMatchTpColumns(parsed.tpCols, activeKomps)
      const hasSelectedTp = tpDrafts.some(r => r.include && r.text.trim() !== '')

      // Jika file cache lama tidak punya 1 pun TP yang cocok dengan TP aktif eBudiMulia -> buang cache usang
      if (!saveCache && Object.keys(autoMap).length === 0 && hasSelectedTp) {
        try { localStorage.removeItem(templateCacheKey) } catch {}
        return false
      }

      const uploadedSameClass = !parsed.kelasShort || parsed.kelasShort.toUpperCase() === String(kelas || '').toUpperCase()
      if (!uploadedSameClass && rombelBank && savedTp) {
        const bankExcel = buildExcelParsedFromBank(rombelBank, savedTp)
        const matchedCnt = registerExcelTemplateSource(bankExcel, fName)
        setTemplateBuffer(null)
        setBankNotice(`✓ UUID TP dari ${parsed.eraporKelasLabel || fName} tersimpan (${matchedCnt} TP eBudiMulia cocok untuk Export Excel). Daftar ceklist tetap memakai TP aktif eBudiMulia.`)
      } else {
        setTemplateBuffer(buf)
        const matchedCnt = registerExcelTemplateSource(parsed, fName)
        if (saveCache) {
          setBankNotice(`✓ Template Excel dimuat (${matchedCnt}/${activeKomps.length} TP aktif eBudiMulia cocok untuk Export .xlsx). Daftar ceklist tetap 100% mengikuti TP aktif eBudiMulia.`)
        }
      }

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
      }
      return true
    } catch (err) {
      if (saveCache) {
        setFeedbackDialog({
          variant: 'error',
          title: 'Gagal Membaca Template e-Rapor',
          subtitle: fName || `Kelas ${kelas}`,
          badges: [],
          message: err?.message || 'File Excel tidak valid.'
        })
      }
      setTemplateError(err?.message || 'Gagal membaca file template e-Rapor.')
      return false
    }
  }

  // Reset state spesifik kelas saat guru pindah kelas lewat dropdown di dalam modal
  useEffect(() => {
    setTemplateBuffer(null)
    setTemplateFileName('')
    setParsedTemplate(null)
    setExcelParsed(null)
    setExcelTpMapping({})
    setTemplateSourceMode('')
    setRowStates({})
    setTemplateError('')
    setBankNotice('')
    setSearchStudent('')
    setStatusFilter('all')
    setRombelBank(prev => (prev && String(prev.kelas).toUpperCase() === String(kelas || '').toUpperCase() ? prev : null))
    setTpBank(prev => (prev && Number(prev.tingkat) === Number(tingkatNum) ? prev : null))
  }, [kelas, tingkatNum])

  // Muat Bank UUID + selalu tampilkan HANYA TP aktif milik eBudiMulia di Langkah 2!
  useEffect(() => {
    if (step !== 'nilai') return
    let cancelled = false

    const initStep2 = async () => {
      setLoadingBank(true)
      let foundRombel = rombelBank && String(rombelBank.kelas).toUpperCase() === String(kelas || '').toUpperCase() ? rombelBank : null
      let foundTp = tpBank && Number(tpBank.tingkat) === Number(tingkatNum) ? tpBank : null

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

      // Sumber tunggal TP yang tampil ke guru & dikirim ke Admin = 100% TP aktif eBudiMulia!
      applyFromLocalPreview(foundRombel)

      // Muat template Excel e-Rapor diam-diam di background HANYA untuk Export .xlsx (tidak mengganti TP di layar)
      let loadedBgExcel = false
      try {
        const raw = localStorage.getItem(templateCacheKey)
        if (raw) {
          const cached = JSON.parse(raw)
          if (cached?.b64) {
            const buf = base64ToArrayBuffer(cached.b64)
            loadedBgExcel = await loadTemplateFromBuffer(buf, cached.fileName || 'template_erapor.xlsx', false)
          }
        }
      } catch {}
      if (!loadedBgExcel && foundRombel && foundTp) {
        const bankExcel = buildExcelParsedFromBank(foundRombel, foundTp)
        if (bankExcel) registerExcelTemplateSource(bankExcel, foundTp.source_file_name || '')
      }
    }

    initStep2()
    return () => { cancelled = true }
  }, [step, kelas, semesterId, mapelId, tingkatNum])

  // Pengaman anti-layar kosong & anti-stale TP IDs:
  // pastikan Langkah 2 selalu dirakit ulang dari TP aktif terbaru kelas ini begitu data siap!
  useEffect(() => {
    if (step !== 'nilai' || loadingBank) return
    const validRombel = rombelBank && String(rombelBank.kelas || '').toUpperCase() === String(kelas || '').toUpperCase() ? rombelBank : null
    const hasSelectedTp = tpDrafts.some(r => r.include && r.text.trim() !== '')
    const hasStudents = students.length > 0 || (validRombel?.students?.length > 0)
    if (hasSelectedTp && hasStudents) {
      applyFromLocalPreview(validRombel)
    }
    if (excelParsed) {
      setExcelTpMapping(autoMatchTpColumns(excelParsed.tpCols, getActiveMatchKomponens()))
    }
  }, [step, loadingBank, rombelBank, includedTpKey, tpKomponensKey, students, kelas, tingkatNum, kelasDataReady])

  // Segarkan otomatis nilai & pencocokan siswa saat `students` / `nilaiData` / `kelasDataReady` selesai dimuat
  useEffect(() => {
    if (step !== 'nilai' || !parsedTemplate) return
    setRowStates(computeAllRows(parsedTemplate, tpMapping, maxTPick, maxRPick, trMode))
  }, [students, nilaiData, kelasDataReady])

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
        try { localStorage.removeItem(templateCacheKey) } catch {}
        setRombelBank(currentRow)
        applyFromLocalPreview(currentRow)
        if (tpBank) {
          const bankExcel = buildExcelParsedFromBank(currentRow, tpBank)
          if (bankExcel) registerExcelTemplateSource(bankExcel, tpBank.source_file_name || '')
        }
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
    setExcelParsed(null)
    setExcelTpMapping({})
    setTpBank(null)
    setTemplateError('')
    setBankNotice('✓ Cache template e-Rapor dibersihkan. Tampilan tetap memakai 100% TP aktif dari eBudiMulia.')
    applyFromLocalPreview(rombelBank)
  }

  const matchedExcelCount = useMemo(() => {
    if (!excelParsed) return 0
    return excelParsed.tpCols.filter(tp => {
      const mappedId = excelTpMapping[tp.colIndex]
      if (!mappedId) return false
      return includedTpIdSet.size === 0 || includedTpIdSet.has(String(mappedId))
    }).length
  }, [excelParsed, excelTpMapping, includedTpIdSet])

  // Daftar TP yang tampil di Tab 2 100% SELALU hanya dari TP aktif eBudiMulia
  const activeTpCols = useMemo(() => {
    if (!parsedTemplate) return []
    const base = parsedTemplate.tpCols.filter(tp => {
      const mappedId = tpMapping[tp.colIndex]
      if (!mappedId) return false
      return includedTpIdSet.size === 0 || includedTpIdSet.has(String(mappedId))
    })
    const draftById = {}
    tpDrafts.forEach(d => { if (d.text && d.text.trim()) draftById[d.id] = d.text.trim() })
    return base.map(tp => {
      const mappedId = tpMapping[tp.colIndex]
      const latestText = mappedId ? draftById[mappedId] : ''
      return latestText ? { ...tp, text: latestText } : tp
    })
  }, [parsedTemplate, tpMapping, tpDrafts, includedTpIdSet])

  const handleRecalculateAll = (nextMapping = tpMapping, mT = maxTPick, mR = maxRPick, nextMode = trMode) => {
    if (!parsedTemplate) return
    try { localStorage.removeItem(trOverrideStorageKey) } catch {}
    setRowStates(computeAllRows(parsedTemplate, nextMapping, mT, mR, nextMode, false))
  }

  // Toggle klik 1x pada sel TP siswa (saling mengunci antar sisi T & R, batas maks 2 T & maks 2 R)
  const handleToggleCellTR = (rowIndex, colIndex, targetMark) => {
    if (!parsedTemplate) return
    let didChange = false
    setRowStates(prev => {
      const cur = prev[rowIndex] || { nilaiBulat: null, trMap: {} }
      const nextTr = { ...(cur.trMap || {}) }
      const currentVal = nextTr[colIndex] || ''

      // Jika TP sudah dipilih di sisi berlawanan, tidak boleh dipilih lagi sebelum di-uncheck di sisi asalnya
      if (currentVal && currentVal !== targetMark) {
        return prev
      }

      const nextVal = currentVal === targetMark ? '' : targetMark

      // Cek batas maks T dan maks R
      if (nextVal === 'T') {
        const cntT = activeTpCols.filter(tp => tp.colIndex !== colIndex && nextTr[tp.colIndex] === 'T').length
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
        const cntR = activeTpCols.filter(tp => tp.colIndex !== colIndex && nextTr[tp.colIndex] === 'R').length
        if (cntR >= maxRPick) {
          alert(`Maksimal hanya boleh memilih ${maxRPick} TP Perlu Peningkatan (R) per siswa.`)
          return prev
        }
      }

      if (nextVal) nextTr[colIndex] = nextVal
      else delete nextTr[colIndex]

      if (cur.matchedNisn) {
        try {
          const allOverrides = readLocalTrOverrides(trOverrideStorageKey)
          const perKomp = {}
          Object.entries(nextTr).forEach(([ci, mk]) => {
            const kid = tpMapping[ci]
            if (kid && (mk === 'T' || mk === 'R')) perKomp[String(kid)] = mk
          })
          allOverrides[String(cur.matchedNisn)] = perKomp
          localStorage.setItem(trOverrideStorageKey, JSON.stringify(allOverrides))
        } catch {}
      }

      didChange = true
      return { ...prev, [rowIndex]: { ...cur, trMap: nextTr } }
    })
    if (didChange) setHasUnsavedKonfirmasiChanges(true)
  }

  const validationStats = useMemo(() => {
    if (!parsedTemplate) return { total: 0, valid: 0, invalid: 0 }
    let valid = 0
    let invalid = 0
    let foreign = 0
    parsedTemplate.templateStudents.forEach(ts => {
      const st = rowStates[ts.rowIndex]
      // Siswa ada di template e-Rapor kelas ini tetapi di eBudiMulia terdaftar di kelas lain -> bukan tanggung jawab kelas ini
      if (st && !st.matchedNisn) { foreign++; return }
      const v = validateEraporRow(st?.nilaiBulat, st?.trMap, parsedTemplate.tpCols, maxTPick, maxRPick)
      if (v.valid) valid++
      else invalid++
    })
    return { total: parsedTemplate.templateStudents.length - foreign, valid, invalid, foreign }
  }, [parsedTemplate, rowStates, maxTPick, maxRPick])

  const handleExportNilai = async () => {
    if (!parsedTemplate || exportingNilai) return
    const targetExcel = excelParsed || (rombelBank && tpBank ? buildExcelParsedFromBank(rombelBank, tpBank) : null)
    if (!templateBuffer && !(rombelBank && tpBank && targetExcel)) {
      setFeedbackDialog({
        variant: 'info',
        title: 'Template Excel e-Rapor Belum Tersedia',
        subtitle: `${mapelNama} • Kelas ${kelas}`,
        badges: [`${activeTpCols.length} TP Aktif Siap Kirim Admin`],
        message: 'Data TP & ceklist T/R siswa sudah siap dikirim ke Admin lewat tombol "Konfirmasi ke Admin" agar Bot Admin Portal menyinkronkannya ke e-Rapor. Jika ingin unduh Excel manual sekarang, impor dulu TP dari Langkah 1 ke e-Rapor lalu unggah template kosong f_nilai_...xlsx lewat tombol "Ganti Template".'
      })
      return
    }
    if (tpStatus.described.length === 0) {
      setFeedbackDialog({
        variant: 'warning',
        title: 'Deskripsi TP Masih Kosong',
        subtitle: `${mapelNama} • Kelas ${kelas}`,
        badges: [],
        message: 'Lengkapi minimal 1 deskripsi TP terlebih dahulu di Langkah 1 sebelum mengekspor nilai.'
      })
      return
    }
    // Terjemahkan ceklist T/R dari TP aktif eBudiMulia -> kolom Excel e-Rapor yang cocok
    const kompIdToExcelCol = {}
    Object.entries(excelTpMapping || {}).forEach(([excelColIdx, kid]) => {
      if (kid && (!includedTpIdSet.size || includedTpIdSet.has(String(kid)))) {
        kompIdToExcelCol[String(kid)] = Number(excelColIdx)
      }
    })
    if (Object.keys(kompIdToExcelCol).length === 0) {
      setFeedbackDialog({
        variant: 'warning',
        title: 'TP di Template Excel Belum Cocok',
        subtitle: `${mapelNama} • Kelas ${kelas}`,
        badges: [`${activeTpCols.length} TP Aktif eBudiMulia`],
        message: 'Template Excel e-Rapor yang tersimpan belum memuat TP terbaru dari eBudiMulia. Kirim melalui "Konfirmasi ke Admin" agar Bot menyinkronkan TP terlebih dahulu, atau impor file TP Langkah 1 ke e-Rapor lalu unggah template terbaru lewat tombol "Ganti Template".'
      })
      return
    }
    setExportingNilai(true)
    try {
      // Kumpulkan pilihan siswa dari tabel aktif (by NISN & noZero)
      const stateByKey = {}
      parsedTemplate.templateStudents.forEach(ts => {
        const st = rowStates[ts.rowIndex] || {}
        const trByExcelCol = {}
        Object.entries(st.trMap || {}).forEach(([previewColIdx, mark]) => {
          const kid = tpMapping[previewColIdx]
          const excelCol = kid ? kompIdToExcelCol[String(kid)] : null
          if (excelCol && (mark === 'T' || mark === 'R')) {
            trByExcelCol[excelCol] = mark
          }
        })
        const payload = { nilaiBulat: st.nilaiBulat, trMap: trByExcelCol }
        const rawN = String(st.matchedNisn || ts.nisn || '').trim()
        if (rawN) {
          stateByKey[rawN] = payload
          stateByKey[rawN.replace(/^0+/, '')] = payload
        }
        const rawName = String(ts.nama || '').trim().toLowerCase()
        if (rawName) stateByKey[`name:${rawName}`] = payload
      })

      const rowOutputs = (targetExcel?.templateStudents || parsedTemplate.templateStudents).map(ets => {
        const n = String(ets.nisn || '').trim()
        const nm = String(ets.nama || '').trim().toLowerCase()
        const st = stateByKey[n] || stateByKey[n.replace(/^0+/, '')] || stateByKey[`name:${nm}`] || { nilaiBulat: null, trMap: {} }
        return {
          rowIndex: ets.rowIndex,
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
      setFeedbackDialog({
        variant: 'error',
        title: 'Gagal Mengekspor Excel Nilai e-Rapor',
        subtitle: `${mapelNama} • Kelas ${kelas}`,
        badges: [],
        message: err?.message || 'Terjadi kesalahan saat membuat file Excel.'
      })
    } finally {
      setExportingNilai(false)
    }
  }

  // ─── KONFIRMASI KE ADMIN (Guru -> Admin -> Bot Sinkron) ─────────────────────
  const [konfirmasi, setKonfirmasi] = useState(null) // baris erapor_konfirmasi tingkat aktif (jika ada)
  const [allKonfirmasiByTingkat, setAllKonfirmasiByTingkat] = useState({}) // { [tingkat]: row } semua tingkat mapel ini
  const [konfirmasiLoading, setKonfirmasiLoading] = useState(false)
  const [konfirmasiSaving, setKonfirmasiSaving] = useState(false)
  const [catatanGuru, setCatatanGuru] = useState('')
  const [hasUnsavedKonfirmasiChanges, setHasUnsavedKonfirmasiChanges] = useState(false)

  const konfirmasiLocked = Boolean(konfirmasi && ['disetujui_admin', 'tersinkron'].includes(konfirmasi.status))

  // Deteksi gabungan perubahan yang belum dikirim ke Admin (TP diedit, ceklist T/R diubah, atau catatan diubah)
  const isDirtyForAdmin = useMemo(() => {
    if (konfirmasiLocked) return false
    if (hasUnsavedKonfirmasiChanges) return true
    if (editedTpRows.length > 0) return true
    if (catatanGuru.trim() !== String(konfirmasi?.catatan_guru || '').trim()) return true
    return false
  }, [konfirmasiLocked, hasUnsavedKonfirmasiChanges, editedTpRows.length, catatanGuru, konfirmasi?.catatan_guru])

  // Peringatan browser saat menutup tab/refresh jika ada perubahan yang belum dikirim ke Admin
  useEffect(() => {
    if (!isDirtyForAdmin) return
    const handleBeforeUnload = (e) => {
      e.preventDefault()
      e.returnValue = 'Ada perubahan TP / ceklist yang belum dikirim ke Admin. Yakin ingin keluar?'
      return e.returnValue
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isDirtyForAdmin])

  const confirmLeaveIfDirty = (actionLabel = 'keluar') => {
    if (!isDirtyForAdmin) return true
    return window.confirm(
      `⚠ Perubahan pada Kelas ${kelas} belum dikirim ke Admin.\n\nJika Anda ${actionLabel} sekarang, perubahan TP / ceklist T-R tersebut tidak akan tersimpan di Konfirmasi Admin.\n\nTetap ${actionLabel} tanpa mengirim ke Admin?`
    )
  }

  const handleRequestClose = () => {
    if (!confirmLeaveIfDirty('menutup jendela ini')) return
    onClose?.()
  }

  const handleSwitchKelas = (nextKelas) => {
    if (!nextKelas || nextKelas === kelas) return
    if (!confirmLeaveIfDirty(`pindah ke Kelas ${nextKelas}`)) return
    setHasUnsavedKonfirmasiChanges(false)
    onChangeKelas?.(nextKelas)
  }

  const loadKonfirmasi = async () => {
    if (!guruId || !semesterId || !mapelId) return
    setKonfirmasiLoading(true)
    try {
      const { data: rows } = await supabase
        .from('erapor_konfirmasi')
        .select('*')
        .eq('semester_id', semesterId)
        .eq('guru_id', String(guruId))
        .eq('mapel_id', String(mapelId))
      const byTingkat = {}
      ;(rows || []).forEach(r => {
        byTingkat[Number(r.tingkat)] = r
      })
      setAllKonfirmasiByTingkat(byTingkat)
      const data = byTingkat[Number(tingkatNum)] || null
      setKonfirmasi(data)
      setCatatanGuru(data?.catatan_guru || '')
      const localSaved = readLocalTpSelection(tpSelectionStorageKey)
      const serverUpdatedMs = data?.updated_at ? new Date(data.updated_at).getTime() : 0
      const keepLocalTpSelection = Boolean(
        localSaved && (
          localSaved.localOverride ||
          (localSaved.updatedAt && (!serverUpdatedMs || localSaved.updatedAt >= serverUpdatedMs - 2000))
        )
      )

      if (!keepLocalTpSelection && Array.isArray(data?.tp_selected) && data.tp_selected.length > 0) {
        const savedIds = new Set(data.tp_selected.map(x => String(x.komponen_id)))
        const savedTexts = new Set(
          data.tp_selected
            .map(x => normalizeTpForErapor(x.deskripsi_erapor || x.deskripsi || '').toLowerCase())
            .filter(Boolean)
        )
        setTpDrafts(prev => {
          const anyIdMatch = prev.some(r => savedIds.has(String(r.id)))
          const anyTextMatch = !anyIdMatch && prev.some(r => savedTexts.has(String(r.text || '').trim().toLowerCase()))
          if (!anyIdMatch && !anyTextMatch) return prev
          const matchedIds = []
          const nextExcludedIds = []
          const next = prev.map(r => {
            const inc = anyIdMatch
              ? savedIds.has(String(r.id))
              : savedTexts.has(String(r.text || '').trim().toLowerCase())
            if (inc) matchedIds.push(String(r.id))
            else if (String(r.text || '').trim() !== '') nextExcludedIds.push(String(r.id))
            return { ...r, include: inc }
          })
          writeLocalTpSelection({ ids: matchedIds, excludedIds: nextExcludedIds, localOverride: false }, tpSelectionStorageKey)
          return next
        })
      }
    } catch (e) {
      console.warn('[eRapor] erapor_konfirmasi belum tersedia:', e?.message)
    } finally {
      setKonfirmasiLoading(false)
    }
  }

  useEffect(() => { loadKonfirmasi() }, [guruId, semesterId, mapelId, tingkatNum])

  // Status ceklist konfirmasi per kelas (termasuk lintas tingkat jika guru mengampu >1 tingkat)
  const kelasKonfirmasiSummary = useMemo(() => {
    const list = availableKelas.length > 0 ? availableKelas : (kelas ? [kelas] : [])
    const items = list.map(k => {
      const m = String(k || '').match(/(\d+)/)
      const tk = m ? Number(m[1]) : Number(tingkatNum)
      const row = allKonfirmasiByTingkat[tk] || (tk === Number(tingkatNum) ? konfirmasi : null)
      const isInSummary = Boolean(row?.nilai_summary?.kelas?.[String(k)])
      const rowStatus = row?.status || 'belum'
      const confirmed = isInSummary && ['dikonfirmasi_guru', 'disetujui_admin', 'tersinkron'].includes(rowStatus)
      const status = confirmed ? rowStatus : (rowStatus === 'ditolak' ? 'ditolak' : 'belum')
      return { kelas: String(k), confirmed, status }
    })
    const confirmedMap = {}
    items.forEach(it => { confirmedMap[it.kelas] = it })
    const confirmedList = items.filter(it => it.confirmed)
    const unconfirmedList = items.filter(it => !it.confirmed)
    return { items, confirmedMap, confirmedList, unconfirmedList }
  }, [availableKelas, kelas, allKonfirmasiByTingkat, konfirmasi, tingkatNum])

  // Susun ceklist T/R per siswa (kunci = id komponen TP eBudiMulia, BUKAN UUID e-Rapor,
  // supaya bisa dibuat sebelum TP diunggah ke e-Rapor). Jika guru sudah mengedit ceklist
  // di Langkah 2, hasil editan guru yang dipakai.
  const buildKonfirmasiPayload = () => {
    const selected = tpDrafts.filter(r => r.include && r.text.trim() !== '')
    const virtualCols = selected.map((r, i) => ({ colIndex: 8 + i, text: r.text.trim(), id: r.id }))
    const colToKomp = {}
    virtualCols.forEach(c => { colToKomp[c.colIndex] = c.id })

    // Override dari editan guru di Langkah 2 (rowStates by template) -> by NISN
    const manualByNisn = {}
    if (parsedTemplate && rowStates) {
      parsedTemplate.templateStudents.forEach(ts => {
        const st = rowStates[ts.rowIndex]
        if (!st) return
        const nisn = st.matchedNisn || (matchStudent(ts) ? String(matchStudent(ts).nisn) : null)
        if (!nisn) return
        const tr = {}
        Object.entries(st.trMap || {}).forEach(([colIdx, mark]) => {
          const kid = tpMapping[colIdx]
          if (kid && (mark === 'T' || mark === 'R') && selected.some(x => x.id === kid)) tr[kid] = mark
        })
        manualByNisn[nisn] = { nilai: st.nilaiBulat, tr }
      })
    }

    let terisi = 0
    let valid = 0
    const rows = []
    students.forEach(stu => {
      const nisn = String(stu.nisn || '')
      if (!nisn) return
      const naRaw = hitungNilaiAkhir ? hitungNilaiAkhir(nisn) : null
      const nilaiBulat = roundNilaiAkhir(naRaw)

      let tr = {}
      let nilai = nilaiBulat
      if (manualByNisn[nisn]) {
        tr = manualByNisn[nisn].tr
        if (manualByNisn[nisn].nilai !== null && manualByNisn[nisn].nilai !== undefined) nilai = manualByNisn[nisn].nilai
      } else {
        const scores = {}
        virtualCols.forEach(c => { scores[c.colIndex] = getNilaiByNisn(nilaiData?.[c.id], nisn) })
        const trMap = computeAutoTR({ nilaiBulat, tpCols: virtualCols, tpScoresByCol: scores, maxT: maxTPick, maxR: maxRPick, mode: trMode === 'adaptive' ? 'adaptive' : 'fixed' })
        Object.entries(trMap).forEach(([ci, mark]) => { if (colToKomp[ci]) tr[colToKomp[ci]] = mark })
      }

      const trByCol = {}
      Object.entries(tr).forEach(([kid, mark]) => {
        const c = virtualCols.find(x => x.id === kid)
        if (c) trByCol[c.colIndex] = mark
      })
      const v = validateEraporRow(nilai, trByCol, virtualCols, maxTPick, maxRPick)
      if (nilai !== null && nilai !== undefined) terisi++
      if (v.valid) valid++
      rows.push({
        kelas: String(kelas || ''),
        nisn,
        nama: stu.nama_lengkap || '',
        nilai: nilai ?? null,
        tr,
        valid: v.valid,
        alasan: v.valid ? '' : v.reason
      })
    })

    return {
      selected,
      rows,
      summary: {
        siswa: rows.length,
        terisi,
        kosong: rows.length - terisi,
        valid,
        invalid: rows.length - valid,
        updated_at: new Date().toISOString()
      }
    }
  }

  const handleKonfirmasiKeAdmin = async () => {
    if (!guruId) { alert('Sesi guru tidak terbaca. Silakan muat ulang halaman.'); return }
    if (!semesterId || !mapelId) { alert('Semester / mapel belum terpilih.'); return }
    if (!kelasDataReady) { alert(`Data siswa dan nilai untuk Kelas ${kelas} masih dimuat. Tunggu sebentar lalu coba lagi.`); return }
    if (konfirmasiLocked) { alert('Data sudah disetujui admin dan terkunci.'); return }

    const payload = buildKonfirmasiPayload()
    if (payload.selected.length === 0) { alert('Pilih minimal 1 TP (centang) yang akan dimasukkan ke e-Rapor.'); return }
    const over = payload.selected.filter(r => r.text.trim().length > 100)
    if (over.length > 0) { alert(`Ada ${over.length} TP lebih dari 100 karakter. Pendekkan dulu agar tidak ditolak e-Rapor.`); return }
    if (payload.summary.kosong > 0 && !window.confirm(`${payload.summary.kosong} siswa belum punya nilai akhir. Tetap konfirmasi ke admin?`)) return
    if (payload.summary.invalid > 0 && !window.confirm(`${payload.summary.invalid} siswa ceklist T/R-nya belum valid menurut aturan e-Rapor. Tetap konfirmasi?`)) return
    if (!window.confirm(`Konfirmasi ${payload.selected.length} TP untuk ${mapelNama} Tingkat ${tingkatNum} (kelas ${kelas}) ke Admin?\n\nSetelah disetujui admin, TP dikunci.`)) return

    setKonfirmasiSaving(true)
    try {
      // Jika guru mengedit teks TP di Tab 1 dan opsi sinkron aktif, simpan dulu ke TP asli di database
      if (syncEditedTpToDb && editedTpRows.length > 0) {
        await handleSaveEditedTpsToDb(true)
      }

      // Gabungkan ceklist kelas lain yang sudah pernah dikonfirmasi (tingkat sama)
      const prevRows = Array.isArray(konfirmasi?.ceklist_snapshot) ? konfirmasi.ceklist_snapshot : []
      const keepRows = prevRows.filter(r => String(r.kelas) !== String(kelas))
      const prevSummary = (konfirmasi?.nilai_summary && konfirmasi.nilai_summary.kelas) || {}

      const row = {
        semester_id: semesterId,
        guru_id: String(guruId),
        guru_nama: guruNama || '',
        mapel_id: String(mapelId),
        mapel_nama: mapelNama || '',
        tingkat: tingkatNum,
        status: 'dikonfirmasi_guru',
        tp_selected: payload.selected.map((r, i) => ({
          komponen_id: r.id,
          urutan: i + 1,
          bab: r.bab || '',
          deskripsi: tpKomponens.find(k => k.id === r.id)?.deskripsi || r.text,
          deskripsi_erapor: normalizeTpForErapor(r.text)
        })),
        nilai_summary: { kelas: { ...prevSummary, [String(kelas)]: payload.summary } },
        ceklist_snapshot: [...keepRows, ...payload.rows],
        catatan_guru: catatanGuru.trim() || null,
        catatan_admin: null
      }

      const { data, error } = await supabase
        .from('erapor_konfirmasi')
        .upsert(row, { onConflict: 'semester_id,guru_id,mapel_id,tingkat' })
        .select()
        .single()
      if (error) throw error
      setKonfirmasi(data)
      setAllKonfirmasiByTingkat(prev => ({ ...prev, [Number(tingkatNum)]: data }))
      const excludedIds = tpDrafts
        .filter(r => !r.include && r.text.trim() !== '')
        .map(r => String(r.id))
      writeLocalTpSelection({
        ids: payload.selected.map(r => String(r.id)),
        excludedIds,
        localOverride: false
      })
      setHasUnsavedKonfirmasiChanges(false)
      setFeedbackDialog({
        variant: 'success',
        title: 'Konfirmasi e-Rapor Terkirim ke Admin',
        subtitle: `${mapelNama} • Kelas ${kelas}`,
        badges: [
          `${payload.selected.length} TP Aktif`,
          `${payload.summary.valid}/${payload.summary.siswa} Siswa Valid`
        ],
        message: 'Data TP pilihan dan ceklist T/R siswa sudah masuk antrean review Admin untuk disetujui & disinkronkan ke e-Rapor.'
      })
    } catch (err) {
      setFeedbackDialog({
        variant: 'error',
        title: 'Gagal Mengirim Konfirmasi',
        subtitle: `${mapelNama} • Kelas ${kelas}`,
        badges: [],
        message: err?.message || 'Terjadi kesalahan saat mengirim konfirmasi.'
      })
    } finally {
      setKonfirmasiSaving(false)
    }
  }

  const handleBukaKembaliKonfirmasi = async () => {
    if (!konfirmasi || konfirmasiLocked) return
    if (!window.confirm('Tarik kembali konfirmasi dan ubah ke draft?')) return
    const { data, error } = await supabase
      .from('erapor_konfirmasi')
      .update({ status: 'draft' })
      .eq('id', konfirmasi.id)
      .select()
      .single()
    if (error) { alert('Gagal: ' + error.message); return }
    setKonfirmasi(data)
    setAllKonfirmasiByTingkat(prev => ({ ...prev, [Number(tingkatNum)]: data }))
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
        if (rowStates[ts.rowIndex] && !st.matchedNisn) return false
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
      onClick={handleRequestClose}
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
              Export Siap Impor e-Rapor — {mapelNama}
            </h3>
            {availableKelas.length > 1 && onChangeKelas ? (
              <select
                value={kelas}
                onChange={e => handleSwitchKelas(e.target.value)}
                className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black outline-none cursor-pointer"
                title="Pindah kelas langsung dari pop-up e-Rapor"
              >
                {availableKelas.map(k => {
                  const info = kelasKonfirmasiSummary.confirmedMap[String(k)]
                  const isSent = Boolean(info?.confirmed)
                  return (
                    <option key={k} value={k}>
                      Kelas {k}{isSent ? ' ✓' : ' (Belum)'}
                    </option>
                  )
                })}
              </select>
            ) : (
              <span className="px-2 py-0.5 rounded-lg bg-white/15 text-xs font-extrabold">
                Kelas {kelas}
              </span>
            )}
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
              onClick={handleRequestClose}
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

        {/* Status Konfirmasi ke Admin */}
        <div className={`px-4 py-2 border-b flex flex-col gap-2 shrink-0 ${
          isDirtyForAdmin
            ? (isDark ? 'bg-amber-950/40 border-amber-700' : 'bg-amber-50 border-amber-300')
            : (isDark ? 'bg-slate-900/70 border-slate-700' : 'bg-white border-slate-200')
        }`}>
          <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">Konfirmasi Admin</span>
          {(() => {
            const st = konfirmasi?.status || 'belum'
            const map = {
              belum: ['bg-slate-200 text-slate-700', 'Belum dikirim'],
              draft: ['bg-slate-200 text-slate-700', 'Draft'],
              dikonfirmasi_guru: ['bg-amber-100 text-amber-900 border border-amber-300', '⏳ Menunggu review admin'],
              disetujui_admin: ['bg-emerald-100 text-emerald-800 border border-emerald-300', '✅ Disetujui admin (terkunci)'],
              ditolak: ['bg-rose-100 text-rose-800 border border-rose-300', '❌ Ditolak admin'],
              tersinkron: ['bg-sky-100 text-sky-800 border border-sky-300', '🚀 Sudah tersinkron ke e-Rapor']
            }
            const [cls, label] = map[st] || map.belum
            return <span className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold ${cls}`}>{konfirmasiLoading ? 'Memuat…' : label}</span>
          })()}
          {isDirtyForAdmin && (
            <span className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-black animate-pulse">
              ⚠ Ada perubahan belum dikirim ke Admin!
            </span>
          )}
          {konfirmasi?.status === 'ditolak' && konfirmasi.catatan_admin && (
            <span className="text-[11px] font-bold text-rose-700">Catatan admin: {konfirmasi.catatan_admin}</span>
          )}
          <input
            type="text"
            value={catatanGuru}
            onChange={e => setCatatanGuru(e.target.value)}
            disabled={konfirmasiLocked}
            placeholder="Catatan untuk admin (opsional)"
            className={`flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border text-xs ${isDark ? 'bg-slate-800 border-slate-600 text-slate-100' : 'bg-white border-slate-300'}`}
          />
          {konfirmasi?.status === 'dikonfirmasi_guru' && (
            <button type="button" onClick={handleBukaKembaliKonfirmasi} className="px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer">
              ↩ Tarik kembali
            </button>
          )}
          <button
            type="button"
            onClick={handleKonfirmasiKeAdmin}
            disabled={konfirmasiSaving || konfirmasiLocked || tpKomponens.length === 0 || !kelasDataReady}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${
              isDirtyForAdmin
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                : 'bg-[#0F3460] hover:bg-[#0b2748] text-white'
            }`}
          >
            {!kelasDataReady ? `Memuat ${kelas}…` : konfirmasiSaving ? 'Mengirim…' : (konfirmasi?.status === 'dikonfirmasi_guru' || isDirtyForAdmin) ? '📤 Kirim Ulang ke Admin' : '📤 Konfirmasi ke Admin'}
          </button>
          </div>

          {/* Ceklist Status Konfirmasi per Kelas & Peringatan Kelas Belum Dikonfirmasi */}
          {kelasKonfirmasiSummary.items.length > 0 && (
            <div className={`pt-1.5 border-t flex flex-wrap items-center justify-between gap-2 ${isDark ? 'border-slate-700/80' : 'border-slate-200/80'}`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`text-[11px] font-extrabold ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                  Ceklist Kelas ({kelasKonfirmasiSummary.confirmedList.length}/{kelasKonfirmasiSummary.items.length}):
                </span>
                {kelasKonfirmasiSummary.items.map(it => {
                  const isActive = String(it.kelas) === String(kelas)
                  const canClick = Boolean(onChangeKelas) && !isActive
                  const chipStyle = it.confirmed
                    ? (it.status === 'tersinkron'
                        ? (isDark ? 'bg-sky-900/60 text-sky-200 border-sky-600' : 'bg-sky-100 text-sky-900 border-sky-300')
                        : (isDark ? 'bg-emerald-900/60 text-emerald-200 border-emerald-600' : 'bg-emerald-100 text-emerald-900 border-emerald-300'))
                    : (it.status === 'ditolak'
                        ? (isDark ? 'bg-rose-900/60 text-rose-200 border-rose-600' : 'bg-rose-100 text-rose-900 border-rose-300')
                        : (isDark ? 'bg-amber-950/60 text-amber-200 border-amber-600' : 'bg-amber-50 text-amber-900 border-amber-300'))
                  return (
                    <button
                      key={it.kelas}
                      type="button"
                      onClick={() => canClick && handleSwitchKelas(it.kelas)}
                      disabled={!canClick}
                      title={it.confirmed
                        ? `Kelas ${it.kelas}: Sudah dikonfirmasi${canClick ? ' (klik untuk buka)' : ''}`
                        : `Kelas ${it.kelas}: Belum dikonfirmasi ke Admin${canClick ? ' (klik untuk buka)' : ''}`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-extrabold transition-all ${chipStyle} ${
                        isActive ? 'ring-2 ring-[#0F3460] dark:ring-amber-400' : ''
                      } ${canClick ? 'cursor-pointer hover:brightness-95' : 'cursor-default'}`}
                    >
                      <span>{it.confirmed ? '✓' : (it.status === 'ditolak' ? '✕' : '○')}</span>
                      <span>{it.kelas}</span>
                    </button>
                  )
                })}
              </div>

              {kelasKonfirmasiSummary.unconfirmedList.length > 0 ? (
                <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-extrabold ${
                  isDark
                    ? 'bg-rose-950/70 text-rose-200 border-rose-700'
                    : 'bg-rose-50 text-rose-800 border-rose-300'
                }`}>
                  ⚠ {kelasKonfirmasiSummary.unconfirmedList.length} kelas belum dikonfirmasi: {kelasKonfirmasiSummary.unconfirmedList.map(x => x.kelas).join(', ')}
                </span>
              ) : (
                <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-extrabold ${
                  isDark
                    ? 'bg-emerald-950/70 text-emerald-200 border-emerald-700'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                }`}>
                  ✓ Semua {kelasKonfirmasiSummary.items.length} kelas sudah dikonfirmasi ke Admin
                </span>
              )}
            </div>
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
                              onChange={e => {
                                setTpDrafts(prev => prev.map((r, i) => i === idx ? { ...r, include: e.target.checked } : r))
                                setHasUnsavedKonfirmasiChanges(true)
                              }}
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
                                setHasUnsavedKonfirmasiChanges(true)
                              }}
                              onBlur={e => {
                                const cleaned = normalizeTpForErapor(e.target.value)
                                if (cleaned !== e.target.value) {
                                  setTpDrafts(prev => prev.map((r, i) => i === idx ? { ...r, text: cleaned, include: cleaned.trim() !== '' } : r))
                                  setHasUnsavedKonfirmasiChanges(true)
                                }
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
                          setHasUnsavedKonfirmasiChanges(true)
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

                      <span
                        className="px-2.5 py-1 rounded-lg border text-[11px] font-extrabold bg-emerald-600 border-emerald-600 text-white"
                        title="Sumber TP 100% hanya dari TP yang ada dan dicentang aktif di eBudiMulia"
                      >
                        ✓ TP Aktif eBudiMulia ({activeTpCols.length})
                      </span>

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

                      {excelParsed && (
                        <button
                          type="button"
                          onClick={() => setShowMappingBox(prev => !prev)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                            showMappingBox
                              ? 'bg-[#0F3460] border-[#0F3460] text-white'
                              : isDark ? 'bg-slate-800 border-slate-600 text-slate-200' : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          {showMappingBox ? 'Tutup Pemetaan Excel' : `Pemetaan Excel (${matchedExcelCount}/${activeTpCols.length})`}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-slate-950 text-[11px] font-extrabold cursor-pointer"
                      >
                        Ganti Template
                      </button>

                      <button
                        type="button"
                        onClick={() => bankUploadInputRef.current?.click()}
                        disabled={uploadingBank}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-extrabold cursor-pointer disabled:opacity-50 ${
                          isDark
                            ? 'bg-slate-800 border-slate-600 text-sky-300 hover:bg-slate-700'
                            : 'bg-sky-50 border-sky-200 text-sky-800 hover:bg-sky-100'
                        }`}
                        title="Unggah 1 atau beberapa file template f_nilai_...xlsx terbaru dari e-Rapor untuk memperbarui daftar siswa & UUID rombel bagi semua guru/mapel"
                      >
                        {uploadingBank ? 'Menyimpan Bank...' : 'Perbarui Bank UUID'}
                      </button>

                      {excelParsed && (
                        <button
                          type="button"
                          onClick={handleClearCachedTemplate}
                          className="px-2 py-1 rounded-lg border border-rose-300 text-rose-600 text-[11px] font-bold cursor-pointer hover:bg-rose-50"
                          title="Hapus cache template Excel ini"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Pemetaan Kolom Excel e-Rapor <-> TP eBudiMulia (khusus export Excel manual) */}
                  {showMappingBox && excelParsed && (
                    <div className={`p-3 rounded-xl border space-y-2 shrink-0 max-h-[28vh] overflow-y-auto ${bgCard}`}>
                      <div className="text-xs font-extrabold">Pemetaan Kolom Excel e-Rapor ↔ TP Aktif eBudiMulia (hanya untuk Download .xlsx)</div>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                        {excelParsed.tpCols.map(tp => (
                          <div key={tp.colIndex} className={`p-2 rounded-lg border flex flex-col gap-1 ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
                            <div className="text-[11px] font-extrabold text-indigo-600 dark:text-indigo-400">
                              {tp.code} (Kolom {tp.colLetter})
                            </div>
                            <div className="text-[11px] text-slate-500 line-clamp-2">{tp.text}</div>
                            <select
                              value={excelTpMapping[tp.colIndex] || ''}
                              onChange={e => setExcelTpMapping(prev => ({ ...prev, [tp.colIndex]: e.target.value }))}
                              className={`mt-1 px-2 py-1 rounded border text-[11px] font-bold outline-none ${isDark ? 'bg-slate-800 border-slate-600 text-white' : 'bg-slate-50 border-slate-300 text-slate-800'}`}
                            >
                              <option value="">-- Tidak Dipetakan --</option>
                              {getActiveMatchKomponens().map(k => (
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
                                  {ts.nisn} {!st.matchedNisn && <span className="text-amber-600 font-bold" title="Siswa ini ada di template e-Rapor kelas ini, tetapi di eBudiMulia terdaftar di kelas lain. Nilainya diunggah lewat kelas aslinya; di e-Rapor pindahkan rombelnya agar sesuai.">• Bukan siswa kelas ini di eBudiMulia</span>}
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
                                        const isLockedByR = st.trMap?.[tp.colIndex] === 'R'
                                        const mappedKompId = tpMapping[tp.colIndex]
                                        const tpScore = (mappedKompId && st.matchedNisn && nilaiData[mappedKompId])
                                          ? nilaiData[mappedKompId][st.matchedNisn]
                                          : null
                                        return (
                                          <button
                                            key={tp.colIndex}
                                            type="button"
                                            disabled={isLockedByR}
                                            onClick={() => handleToggleCellTR(ts.rowIndex, tp.colIndex, 'T')}
                                            className={`inline-flex items-start gap-1.5 px-2 py-1 rounded-lg border text-[11px] leading-snug text-left select-none transition-colors ${
                                              isT
                                                ? 'bg-emerald-600 border-emerald-600 text-white font-bold cursor-pointer'
                                                : isLockedByR
                                                  ? (isDark ? 'bg-slate-900 border-slate-800 text-slate-600 line-through opacity-45 cursor-not-allowed' : 'bg-slate-100 border-slate-200 text-slate-400 line-through opacity-55 cursor-not-allowed')
                                                  : isDark
                                                    ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-emerald-500 cursor-pointer'
                                                    : 'bg-white border-slate-200 text-slate-700 hover:border-emerald-400 cursor-pointer'
                                            }`}
                                            title={isLockedByR ? `Sudah dipilih di sisi Perlu Peningkatan (R) — hapus centang di kanan dulu untuk memindahkan` : `${tp.code}: ${tp.text}`}
                                          >
                                            <span className={`mt-0.5 w-3.5 h-3.5 rounded border flex items-center justify-center text-[9px] font-black shrink-0 ${
                                              isT
                                                ? 'bg-white text-emerald-700 border-white'
                                                : isLockedByR
                                                  ? (isDark ? 'border-slate-700 bg-slate-800 text-slate-600' : 'border-slate-300 bg-slate-200 text-slate-400')
                                                  : isDark ? 'border-slate-500 bg-slate-800' : 'border-slate-300 bg-white'
                                            }`}>
                                              {isT ? '✓' : isLockedByR ? '—' : ''}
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
                                        const isLockedByT = st.trMap?.[tp.colIndex] === 'T'
                                        const mappedKompId = tpMapping[tp.colIndex]
                                        const tpScore = (mappedKompId && st.matchedNisn && nilaiData[mappedKompId])
                                          ? nilaiData[mappedKompId][st.matchedNisn]
                                          : null
                                        return (
                                          <button
                                            key={tp.colIndex}
                                            type="button"
                                            disabled={isLockedByT}
                                            onClick={() => handleToggleCellTR(ts.rowIndex, tp.colIndex, 'R')}
                                            className={`inline-flex items-start gap-1.5 px-2 py-1 rounded-lg border text-[11px] leading-snug text-left select-none transition-colors ${
                                              isR
                                                ? 'bg-rose-600 border-rose-600 text-white font-bold cursor-pointer'
                                                : isLockedByT
                                                  ? (isDark ? 'bg-slate-900 border-slate-800 text-slate-600 line-through opacity-45 cursor-not-allowed' : 'bg-slate-100 border-slate-200 text-slate-400 line-through opacity-55 cursor-not-allowed')
                                                  : isDark
                                                    ? 'bg-slate-900 border-slate-700 text-slate-300 hover:border-rose-500 cursor-pointer'
                                                    : 'bg-white border-slate-200 text-slate-700 hover:border-rose-400 cursor-pointer'
                                            }`}
                                            title={isLockedByT ? `Sudah dipilih di sisi Tercapai Optimal (T) — hapus centang di kiri dulu untuk memindahkan` : `${tp.code}: ${tp.text}`}
                                          >
                                            <span className={`mt-0.5 w-3.5 h-3.5 rounded border flex items-center justify-center text-[9px] font-black shrink-0 ${
                                              isR
                                                ? 'bg-white text-rose-700 border-white'
                                                : isLockedByT
                                                  ? (isDark ? 'border-slate-700 bg-slate-800 text-slate-600' : 'border-slate-300 bg-slate-200 text-slate-400')
                                                  : isDark ? 'border-slate-500 bg-slate-800' : 'border-slate-300 bg-white'
                                            }`}>
                                              {isR ? '✓' : isLockedByT ? '—' : ''}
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
                                          disabled={mark === 'R'}
                                          onClick={() => handleToggleCellTR(ts.rowIndex, tp.colIndex, 'T')}
                                          className={`w-6 h-6 rounded text-[10px] font-black transition-colors ${
                                            mark === 'T'
                                              ? 'bg-emerald-600 text-white cursor-pointer'
                                              : mark === 'R'
                                                ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 opacity-40 cursor-not-allowed'
                                                : isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700 cursor-pointer' : 'bg-slate-100 text-slate-500 hover:bg-slate-200 cursor-pointer'
                                          }`}
                                          title={mark === 'R' ? 'Sudah dipilih R — hapus R dulu' : `Tercapai Optimal (T) — ${tp.code}${scoreHint}: ${tp.text}`}
                                        >
                                          T
                                        </button>
                                        <button
                                          type="button"
                                          disabled={mark === 'T'}
                                          onClick={() => handleToggleCellTR(ts.rowIndex, tp.colIndex, 'R')}
                                          className={`w-6 h-6 rounded text-[10px] font-black transition-colors ${
                                            mark === 'R'
                                              ? 'bg-rose-600 text-white cursor-pointer'
                                              : mark === 'T'
                                                ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 opacity-40 cursor-not-allowed'
                                                : isDark ? 'bg-slate-800 text-slate-400 hover:bg-slate-700 cursor-pointer' : 'bg-slate-100 text-slate-500 hover:bg-slate-200 cursor-pointer'
                                          }`}
                                          title={mark === 'T' ? 'Sudah dipilih T — hapus T dulu' : `Perlu Peningkatan (R) — ${tp.code}${scoreHint}: ${tp.text}`}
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
          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
            <span>
              {step === 'tp'
                ? 'Setelah unduh, import file ini ke e-Rapor SMP → Tujuan Pembelajaran → Import TP.'
                : 'Setelah unduh, import file ini ke e-Rapor SMP → Input Nilai Rapor → Import Nilai Rapor.'}
            </span>
            {step === 'tp' && tpSaveNotice && (
              <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300 font-extrabold">
                {tpSaveNotice}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {step === 'tp' ? (
              <>
                <button
                  type="button"
                  onClick={handleSaveTpSettings}
                  disabled={savingTpSettings || savingTpToDb || tpDrafts.length === 0}
                  className={`px-4 py-2 rounded-xl disabled:opacity-50 text-xs font-extrabold cursor-pointer transition-colors ${
                    tpJustSaved
                      ? 'bg-emerald-100 text-emerald-900 border border-emerald-400'
                      : 'bg-amber-500 hover:bg-amber-600 text-slate-950'
                  }`}
                  title="Simpan perubahan teks TP dan daftar centang TP agar tetap tersimpan saat login kembali"
                >
                  {savingTpSettings || savingTpToDb ? 'Menyimpan…' : tpJustSaved ? '✓ Tersimpan!' : '💾 Simpan TP & Pilihan'}
                </button>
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

      {/* Pop-up Konfirmasi Solid Pekat eBudiMulia (tanpa glossy/backdrop-blur) */}
      {feedbackDialog && createPortal(
        <div
          className="fixed inset-0 z-[10050] bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setFeedbackDialog(null)}
        >
          <div
            className={`w-full max-w-md rounded-2xl border shadow-xl overflow-hidden ${
              isDark ? 'bg-[#0F172A] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={e => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-[#0F3460] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded bg-emerald-400 text-slate-950 text-[10px] font-black uppercase tracking-wider shrink-0">
                  e-Rapor SMP
                </span>
                <span className="text-xs font-bold text-slate-200 truncate">{feedbackDialog.subtitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setFeedbackDialog(null)}
                className="w-7 h-7 rounded-lg bg-[#16213E] hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center cursor-pointer shrink-0"
                aria-label="Tutup"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div className="flex items-start gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg font-black shrink-0 ${
                  feedbackDialog.variant === 'success'
                    ? 'bg-emerald-600 text-white'
                    : feedbackDialog.variant === 'warning'
                      ? 'bg-amber-500 text-slate-950'
                      : feedbackDialog.variant === 'error'
                        ? 'bg-rose-600 text-white'
                        : 'bg-[#0F3460] text-white'
                }`}>
                  {feedbackDialog.variant === 'success' ? '✓' : feedbackDialog.variant === 'warning' ? '!' : feedbackDialog.variant === 'error' ? '✕' : 'i'}
                </div>
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-black leading-snug">{feedbackDialog.title}</h4>
                  <p className={`text-xs mt-1 leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {feedbackDialog.message}
                  </p>
                </div>
              </div>

              {Array.isArray(feedbackDialog.badges) && feedbackDialog.badges.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {feedbackDialog.badges.map((b, i) => (
                    <span
                      key={i}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-extrabold ${
                        isDark ? 'bg-[#1E293B] border-slate-600 text-emerald-300' : 'bg-slate-100 border-slate-200 text-slate-800'
                      }`}
                    >
                      ✓ {b}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className={`px-5 py-3 border-t flex items-center justify-end gap-2 ${
              isDark ? 'bg-[#1E293B] border-slate-700' : 'bg-slate-50 border-slate-200'
            }`}>
              {feedbackDialog.showGoToStep2 && (
                <button
                  type="button"
                  onClick={() => {
                    setFeedbackDialog(null)
                    setStep('nilai')
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer transition-colors"
                >
                  Lanjut ke Langkah 2 →
                </button>
              )}
              <button
                type="button"
                onClick={() => setFeedbackDialog(null)}
                className="px-4 py-2 rounded-xl bg-[#0F3460] hover:bg-[#16213E] text-white text-xs font-extrabold cursor-pointer transition-colors"
              >
                Oke, Mengerti
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
