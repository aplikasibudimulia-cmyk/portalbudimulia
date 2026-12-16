import { supabase } from '../supabaseClient'
import {
  parseBobotKomponen,
  parsePresisiDesimal,
  isPstsBab,
  isPsasBab,
  getNilaiByNisn,
  computeStudentMapelNilaiAkhir
} from './nilaiAkhirKomponen'
import { computeAutoTR, validateEraporRow } from './eraporSmpHelper'

const matchTargetKelas = (k, curClass) => {
  if (!k?.target_kelas || k.target_kelas.length === 0) {
    if (k?.kelas) return String(k.kelas).trim().toUpperCase() === curClass
    return true
  }
  if (Array.isArray(k.target_kelas)) {
    return k.target_kelas.some(c => String(c || '').trim().toUpperCase() === curClass)
  }
  if (typeof k.target_kelas === 'string') {
    return k.target_kelas.toUpperCase().includes(curClass)
  }
  return true
}

const rebuildSummaryFromSnap = (snapList = []) => {
  const kelasObj = {}
  ;(snapList || []).forEach(s => {
    const k = String(s.kelas || '')
    if (!k) return
    if (!kelasObj[k]) {
      kelasObj[k] = {
        siswa: 0,
        terisi: 0,
        kosong: 0,
        valid: 0,
        invalid: 0,
        updated_at: new Date().toISOString()
      }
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

const isSameTr = (a = {}, b = {}) => {
  const ka = Object.keys(a).sort()
  const kb = Object.keys(b).sort()
  if (ka.length !== kb.length) return false
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i] || a[ka[i]] !== b[kb[i]]) return false
  }
  return true
}

export function normalizeStudentName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function nameSimilarity(a, b) {
  const na = normalizeStudentName(a)
  const nb = normalizeStudentName(b)
  if (!na || !nb) return 0
  if (na === nb) return 1
  const m = na.length
  const n = nb.length
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const curr = [i]
    for (let j = 1; j <= n; j++) {
      const cost = na[i - 1] === nb[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    prev = curr
  }
  return 1 - prev[n] / Math.max(m, n)
}

/**
 * Rekonsiliasi snapshot `ceklist_snapshot` dengan daftar siswa aktif terbaru per kelas (`siswa_lengkap`).
 * Memperbarui NISN/nama yang berubah, mempertahankan ceklist T/R, menambah siswa baru, dan menghapus siswa pindah.
 */
export function reconcileSnapshotWithLiveRoster(origSnap = [], liveStudentsByClass = {}) {
  const rows = Array.isArray(origSnap) ? origSnap : []
  if (rows.length === 0) {
    return { snapshot: rows, rosterUpdatedCount: 0, rosterChanged: false }
  }

  const classOrder = []
  const origByClass = {}
  const noClassRows = []
  rows.forEach(item => {
    const klsUpper = String(item?.kelas || '').trim().toUpperCase()
    if (!klsUpper) {
      noClassRows.push(item)
      return
    }
    if (!origByClass[klsUpper]) {
      origByClass[klsUpper] = []
      classOrder.push(klsUpper)
    }
    origByClass[klsUpper].push(item)
  })

  const reconciledSnap = [...noClassRows]
  let rosterUpdatedCount = 0
  let rosterChanged = false

  for (const kelasUpper of classOrder) {
    const origClassRows = origByClass[kelasUpper]
    const liveList = liveStudentsByClass?.[kelasUpper]
    if (!Array.isArray(liveList) || liveList.length === 0) {
      reconciledSnap.push(...origClassRows)
      continue
    }

    const oldMatchForLive = new Array(liveList.length).fill(null)
    const usedOldIdx = new Set()

    // Pass 1: exact NISN / no-leading-zero NISN
    const nisnMap = new Map()
    const nisnNoZeroMap = new Map()
    origClassRows.forEach((old, idx) => {
      const n = String(old?.nisn || '').trim()
      if (!n) return
      if (!nisnMap.has(n)) nisnMap.set(n, idx)
      const nz = n.replace(/^0+/, '')
      if (nz && !nisnNoZeroMap.has(nz)) nisnNoZeroMap.set(nz, idx)
    })
    liveList.forEach((liveStu, lIdx) => {
      const ln = String(liveStu?.nisn || '').trim()
      const lnz = ln.replace(/^0+/, '')
      let idx = ln && nisnMap.has(ln) ? nisnMap.get(ln) : undefined
      if (idx === undefined && lnz && nisnNoZeroMap.has(lnz)) idx = nisnNoZeroMap.get(lnz)
      if (idx !== undefined && !usedOldIdx.has(idx)) {
        oldMatchForLive[lIdx] = idx
        usedOldIdx.add(idx)
      }
    })

    // Pass 2: exact normalized name
    const normMap = new Map()
    origClassRows.forEach((old, idx) => {
      if (usedOldIdx.has(idx)) return
      const nn = normalizeStudentName(old?.nama)
      if (nn && !normMap.has(nn)) normMap.set(nn, idx)
    })
    liveList.forEach((liveStu, lIdx) => {
      if (oldMatchForLive[lIdx] !== null) return
      const nn = normalizeStudentName(liveStu?.nama_lengkap || liveStu?.nama)
      const idx = nn ? normMap.get(nn) : undefined
      if (idx !== undefined && !usedOldIdx.has(idx)) {
        oldMatchForLive[lIdx] = idx
        usedOldIdx.add(idx)
      }
    })

    // Pass 3: greedy highest Levenshtein similarity >= 0.72
    const candidates = []
    liveList.forEach((liveStu, lIdx) => {
      if (oldMatchForLive[lIdx] !== null) return
      const liveNama = liveStu?.nama_lengkap || liveStu?.nama
      origClassRows.forEach((old, oIdx) => {
        if (usedOldIdx.has(oIdx)) return
        const sim = nameSimilarity(liveNama, old?.nama)
        if (sim >= 0.72) candidates.push({ lIdx, oIdx, sim })
      })
    })
    candidates.sort((a, b) => b.sim - a.sim)
    candidates.forEach(({ lIdx, oIdx }) => {
      if (oldMatchForLive[lIdx] !== null || usedOldIdx.has(oIdx)) return
      oldMatchForLive[lIdx] = oIdx
      usedOldIdx.add(oIdx)
    })

    let matchedCount = 0
    liveList.forEach((liveStu, lIdx) => {
      const liveNisn = String(liveStu?.nisn || '').trim()
      const liveNama = String(liveStu?.nama_lengkap || liveStu?.nama || '').trim()
      const liveKelas = String(liveStu?.kelas || kelasUpper).trim()
      const oIdx = oldMatchForLive[lIdx]
      if (oIdx !== null) {
        matchedCount++
        const old = origClassRows[oIdx]
        if (String(old?.nisn || '').trim() !== liveNisn || String(old?.nama || '').trim() !== liveNama) {
          rosterChanged = true
          rosterUpdatedCount++
        }
        reconciledSnap.push({
          ...old,
          kelas: liveKelas,
          nisn: liveNisn,
          nama: liveNama
        })
      } else {
        rosterChanged = true
        rosterUpdatedCount++
        reconciledSnap.push({
          kelas: liveKelas,
          nisn: liveNisn,
          nama: liveNama,
          nilai: null,
          tr: {},
          valid: false,
          alasan: ''
        })
      }
    })

    const droppedCount = origClassRows.length - matchedCount
    if (droppedCount > 0) {
      rosterChanged = true
      rosterUpdatedCount += droppedCount
    }
  }

  return { snapshot: reconciledSnap, rosterUpdatedCount, rosterChanged }
}

const runWithConcurrency = async (items = [], concurrency = 6, fn) => {
  if (!Array.isArray(items) || items.length === 0) return
  let idx = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const current = items[idx++]
      await fn(current)
    }
  })
  await Promise.all(workers)
}

/**
 * Menyinkronkan baris erapor_konfirmasi (selain status 'tersinkron') dengan nilai terbaru
 * di nilai_siswa + pengaturan_sekolah sehingga tampilan Admin Konfirmasi e-Rapor & Bot Portal
 * selalu identik dengan Input Nilai Guru dan Leger.
 */
export async function syncKonfirmasiRowsWithLiveGrades(rows = [], { activeTaId = null, persist = true } = {}) {
  const sourceRows = Array.isArray(rows) ? rows : []
  const targetRows = sourceRows.filter(
    r => r && r.status !== 'tersinkron' && Array.isArray(r.ceklist_snapshot) && r.ceklist_snapshot.length > 0
  )

  if (targetRows.length === 0) {
    return { rows: sourceRows, updatedRowCount: 0, updatedStudentCount: 0, lockedByTrigger: false }
  }

  const semIds = [...new Set(targetRows.map(r => r.semester_id).filter(Boolean).map(String))]
  const mapelIds = [...new Set(targetRows.map(r => r.mapel_id).filter(Boolean).map(String))]
  if (semIds.length === 0 || mapelIds.length === 0) {
    return { rows: sourceRows, updatedRowCount: 0, updatedStudentCount: 0, lockedByTrigger: false }
  }

  const allClasses = [...new Set(
    targetRows.flatMap(r => (Array.isArray(r.ceklist_snapshot) ? r.ceklist_snapshot : []).flatMap(item => {
      const k = String(item?.kelas || '').trim()
      return k ? [k, k.toUpperCase()] : []
    }))
  )]

  let effectiveTaId = activeTaId
  if (!effectiveTaId) {
    const { data: taRow } = await supabase
      .from('tahun_ajaran')
      .select('id')
      .eq('is_aktif', true)
      .maybeSingle()
    effectiveTaId = taRow?.id || null
  }

  const fetchLiveStudentsByClass = async () => {
    const byClass = {}
    if (allClasses.length === 0) return byClass
    const pSize = 1000
    let sFrom = 0
    while (true) {
      let sQ = supabase
        .from('siswa_lengkap')
        .select('nisn, nama_lengkap, kelas')
        .in('kelas', allClasses)
        .order('nama_lengkap', { ascending: true })
        .range(sFrom, sFrom + pSize - 1)
      if (effectiveTaId) sQ = sQ.eq('tahun_ajaran_id', effectiveTaId)
      const { data: sData, error: sErr } = await sQ
      if (sErr) {
        console.warn('[eRaporSync] Gagal memuat siswa_lengkap:', sErr.message)
        break
      }
      if (!sData || sData.length === 0) break
      sData.forEach(s => {
        const klsUpper = String(s.kelas || '').trim().toUpperCase()
        if (!klsUpper) return
        if (!byClass[klsUpper]) byClass[klsUpper] = []
        byClass[klsUpper].push(s)
      })
      if (sData.length < pSize) break
      sFrom += pSize
    }
    return byClass
  }

  // 1. Fetch pengaturan_sekolah, nilai_akhir_config, guru_mapel, dan siswa_lengkap secara paralel
  let cfgQ = supabase
    .from('nilai_akhir_config')
    .select('mata_pelajaran_id, kelas, semester_id, metode_hitung, bobot_detail')
    .in('semester_id', semIds)
    .in('mata_pelajaran_id', mapelIds)
  if (effectiveTaId) cfgQ = cfgQ.or(`tahun_ajaran_id.eq.${effectiveTaId},tahun_ajaran_id.is.null`)

  let gmQ = supabase
    .from('guru_mapel')
    .select('guru_id, kelas, mata_pelajaran_id')
    .in('mata_pelajaran_id', mapelIds)
  if (effectiveTaId) gmQ = gmQ.or(`tahun_ajaran_id.eq.${effectiveTaId},tahun_ajaran_id.is.null`)

  const [settingsRes, cfgRes, gmRes, liveStudentsByClass] = await Promise.all([
    supabase
      .from('pengaturan_sekolah')
      .select('setting_key, setting_value')
      .in('setting_key', [
        'metode_hitung_nilai_akhir',
        'include_karakter_nilai_akhir',
        'bobot_nilai_akhir_bab',
        'bobot_nilai_akhir_psts',
        'bobot_nilai_akhir_psas',
        'desimal_nilai_akhir_bab',
        'desimal_nilai_akhir',
        'show_kolom_psts',
        'show_kolom_psas'
      ]),
    cfgQ,
    gmQ,
    fetchLiveStudentsByClass()
  ])

  const setMap = {}
  ;(settingsRes?.data || []).forEach(s => { setMap[s.setting_key] = s.setting_value })
  const masterMetode = setMap.metode_hitung_nilai_akhir || 'rata_rata'
  const masterIncludeKar = setMap.include_karakter_nilai_akhir === 'true'
  const bobotKomponen = parseBobotKomponen(setMap)
  const presisiDesimal = { ...parsePresisiDesimal(setMap), akhir: 0 } // e-Rapor selalu bilangan bulat (0 desimal berantai)
  const showPsts = setMap.show_kolom_psts !== 'false'
  const showPsas = setMap.show_kolom_psas !== 'false'

  const cfgMap = {}
  ;(cfgRes?.data || []).forEach(c => {
    const kls = String(c.kelas || '').trim().toUpperCase()
    cfgMap[`${c.semester_id}_${c.mata_pelajaran_id}_${kls}`] = c
  })

  const gmMap = {}
  ;(gmRes?.data || []).forEach(g => {
    const kls = String(g.kelas || '').trim().toUpperCase()
    gmMap[`${g.mata_pelajaran_id}_${kls}`] = String(g.guru_id || '')
  })

  // 2. Fetch nilai_komponen (dengan paginasi agar tidak terpotong)
  const allKomps = []
  const pageSize = 1000
  let from = 0
  while (true) {
    let kQ = supabase
      .from('nilai_komponen')
      .select('id, guru_id, mata_pelajaran_id, semester_id, bab_nama, nama, deskripsi, bobot, urutan, kelas, target_kelas, metode_hitung, created_at')
      .in('semester_id', semIds)
      .in('mata_pelajaran_id', mapelIds)
      .order('urutan', { ascending: true })
      .range(from, from + pageSize - 1)
    if (effectiveTaId) kQ = kQ.or(`tahun_ajaran_id.eq.${effectiveTaId},tahun_ajaran_id.is.null`)
    const { data: kData, error: kErr } = await kQ
    if (kErr || !kData || kData.length === 0) break
    allKomps.push(...kData)
    if (kData.length < pageSize) break
    from += pageSize
  }

  // Pastikan komponen yang sudah dipilih di tp_selected selalu ikut ter-fetch jika TA berbeda
  const fetchedKompIdSet = new Set(allKomps.map(k => String(k.id)))
  const extraTpIds = [...new Set(
    targetRows.flatMap(r => (Array.isArray(r.tp_selected) ? r.tp_selected.map(t => String(t.komponen_id || '')) : []))
  )].filter(id => id && !fetchedKompIdSet.has(id))

  if (extraTpIds.length > 0) {
    for (let i = 0; i < extraTpIds.length; i += 100) {
      const chunk = extraTpIds.slice(i, i + 100)
      const { data: exKomp } = await supabase
        .from('nilai_komponen')
        .select('id, guru_id, mata_pelajaran_id, semester_id, bab_nama, nama, deskripsi, bobot, urutan, kelas, target_kelas, metode_hitung, created_at')
        .in('id', chunk)
      ;(exKomp || []).forEach(k => {
        if (!fetchedKompIdSet.has(String(k.id))) {
          fetchedKompIdSet.add(String(k.id))
          allKomps.push(k)
        }
      })
    }
  }

  // 3. Fetch seluruh nilai_siswa terkait (chunk komponen 45 + paginasi 1000 secara paralel)
  const allKompIds = allKomps.map(k => String(k.id))
  const nilaiMap = {} // { [kompId]: { [nisn]: number } }
  if (allKompIds.length > 0) {
    const chunkSize = 45
    const chunks = []
    for (let i = 0; i < allKompIds.length; i += chunkSize) {
      chunks.push(allKompIds.slice(i, i + chunkSize))
    }
    await runWithConcurrency(chunks, 6, async (chunkIds) => {
      let nFrom = 0
      while (true) {
        const { data: nData, error: nErr } = await supabase
          .from('nilai_siswa')
          .select('komponen_id, siswa_nisn, nilai')
          .in('komponen_id', chunkIds)
          .order('komponen_id', { ascending: true })
          .order('siswa_nisn', { ascending: true })
          .range(nFrom, nFrom + pageSize - 1)
        if (nErr) {
          console.warn('[eRaporSync] Gagal memuat nilai_siswa:', nErr.message)
          break
        }
        if (!nData || nData.length === 0) break
        for (let j = 0; j < nData.length; j++) {
          const n = nData[j]
          if (n.nilai === null || n.nilai === undefined || n.nilai === '') continue
          const kid = String(n.komponen_id)
          const sn = String(n.siswa_nisn || '').trim()
          const numVal = Number(n.nilai)
          if (!sn || Number.isNaN(numVal)) continue
          if (!nilaiMap[kid]) nilaiMap[kid] = {}
          nilaiMap[kid][sn] = numVal
          const noZero = sn.replace(/^0+/, '')
          if (noZero && noZero !== sn && nilaiMap[kid][noZero] === undefined) {
            nilaiMap[kid][noZero] = numVal
          }
        }
        if (nData.length < pageSize) break
        nFrom += pageSize
      }
    })
  }

  // Cache daftar komponen ter-deduplikasi per (semester_id, mapel_id, guru_id, kelas)
  const kompsCache = {}
  const getDedupedKompsForClass = (semId, mapelId, rowGuruId, kelasUpper, classNisns) => {
    const cacheKey = `${semId}_${mapelId}_${rowGuruId}_${kelasUpper}`
    if (kompsCache[cacheKey]) return kompsCache[cacheKey]

    const rawList = allKomps.filter(
      k => String(k.semester_id) === String(semId) && String(k.mata_pelajaran_id) === String(mapelId)
    )
    let matched = rawList.filter(k => matchTargetKelas(k, kelasUpper))
    const assignedGuruId = gmMap[`${mapelId}_${kelasUpper}`] || String(rowGuruId || '')

    const countScores = (kompId) => {
      const m = nilaiMap[String(kompId)]
      if (!m || !classNisns || classNisns.size === 0) return 0
      let c = 0
      for (const n of classNisns) {
        if (getNilaiByNisn(m, n) !== null) c++
      }
      return c
    }

    if (assignedGuruId) {
      const teacherKomps = matched.filter(k => !k.guru_id || String(k.guru_id || '') === assignedGuruId)
      if (teacherKomps.length > 0) {
        const teacherHasPsts = teacherKomps.some(k => isPstsBab(k.bab_nama) && countScores(k.id) > 0)
        const teacherHasPsas = teacherKomps.some(k => isPsasBab(k.bab_nama) && countScores(k.id) > 0)
        const extraSumatif = matched.filter(k => {
          if (!k.guru_id || String(k.guru_id || '') === assignedGuruId) return false
          if (isPstsBab(k.bab_nama) && !teacherHasPsts) return true
          if (isPsasBab(k.bab_nama) && !teacherHasPsas) return true
          return false
        })
        matched = [...teacherKomps, ...extraSumatif]
      }
    }

    const hasPsts12 = matched.some(k => k.bab_nama === 'PSTS 1' || k.bab_nama === 'PSTS 2')
    const hasPsasT = matched.some(k => k.bab_nama === 'PSAS' || k.bab_nama === 'PSAT')
    const sorted = [...matched].sort((a, b) => {
      const diff = countScores(b.id) - countScores(a.id)
      if (diff !== 0) return diff
      if (assignedGuruId) {
        const aOwn = String(a.guru_id || '') === assignedGuruId ? 1 : 0
        const bOwn = String(b.guru_id || '') === assignedGuruId ? 1 : 0
        if (aOwn !== bOwn) return bOwn - aOwn
      }
      const ca = a.created_at ? new Date(a.created_at).getTime() : 0
      const cb = b.created_at ? new Date(b.created_at).getTime() : 0
      if (ca !== cb) return ca - cb
      return (a.urutan || 0) - (b.urutan || 0)
    })

    const seenSumatif = new Set()
    const deduped = sorted.filter(k => {
      const isPsts = isPstsBab(k.bab_nama) || isPstsBab(k.nama)
      const isPsas = isPsasBab(k.bab_nama) || isPsasBab(k.nama)
      if (isPsts && !showPsts) return false
      if (isPsas && !showPsas) return false
      if (hasPsts12 && k.bab_nama === 'PSTS') return false
      if (hasPsasT && k.bab_nama === 'PSAS/PSAT') return false
      if (k.bab_nama === 'PSTS' && k.nama === 'Nilai PSTS') return false
      if (isPsts || isPsas) {
        const key = `${String(k.bab_nama || '').trim().toUpperCase()}_${String(k.nama || '').trim().toUpperCase()}`
        if (seenSumatif.has(key)) return false
        seenSumatif.add(key)
      }
      return true
    })

    const orderedDeduped = [...deduped].sort((a, b) => (a.urutan || 0) - (b.urutan || 0))
    kompsCache[cacheKey] = orderedDeduped
    return orderedDeduped
  }

  // 4. Hitung ulang & bandingkan tiap baris erapor_konfirmasi
  const syncedById = {}
  const changedEntries = []
  let updatedRowCount = 0
  let updatedStudentCount = 0
  let lockedByTrigger = false

  for (const row of targetRows) {
    const origSnap = Array.isArray(row.ceklist_snapshot) ? row.ceklist_snapshot : []
    const { snapshot: snap, rosterChanged } = reconcileSnapshotWithLiveRoster(origSnap, liveStudentsByClass)
    const tps = Array.isArray(row.tp_selected) ? row.tp_selected : []
    const tpCols = tps.map(tp => ({ colIndex: String(tp.komponen_id) }))
    const allowedTpSet = new Set(tpCols.map(c => c.colIndex))

    // Kumpulkan NISN per kelas agar deduplikasi sumatif akurat per rombel
    const nisnsByClass = {}
    snap.forEach(item => {
      const kls = String(item.kelas || '').trim().toUpperCase()
      if (!kls) return
      if (!nisnsByClass[kls]) nisnsByClass[kls] = new Set()
      if (item.nisn) nisnsByClass[kls].add(String(item.nisn).trim())
    })

    let rowChanged = rosterChanged
    let rowStudentChanges = 0

    const nextSnap = snap.map(item => {
      const kls = String(item.kelas || '').trim().toUpperCase()
      const nisn = String(item.nisn || '').trim()
      const komps = getDedupedKompsForClass(row.semester_id, row.mapel_id, row.guru_id, kls, nisnsByClass[kls])
      const cfg = cfgMap[`${row.semester_id}_${row.mapel_id}_${kls}`]

      // Jika belum ada komponen di DB sama sekali, pertahankan nilai snapshot lama agar tidak hilang
      let liveNilai = item.nilai ?? null
      if (komps.length > 0 && nisn) {
        const calc = computeStudentMapelNilaiAkhir({
          komps,
          nilaiMap,
          nisn,
          metode: masterMetode,
          includeKarakter: masterIncludeKar,
          bobotKomponen,
          bobotDetail: cfg?.bobot_detail || {},
          presisiDesimal
        })
        liveNilai = calc.score
      }

      const prevTr = item.tr || {}
      let nextTr = {}
      Object.entries(prevTr).forEach(([kid, v]) => {
        if (allowedTpSet.has(String(kid)) && (v === 'T' || v === 'R')) {
          if (liveNilai === 100 && v === 'R') return
          nextTr[String(kid)] = v
        }
      })

      let vCheck = validateEraporRow(liveNilai, nextTr, tpCols, 2, 2)
      if (liveNilai !== null && tpCols.length > 0 && (Object.keys(nextTr).length === 0 || !vCheck.valid)) {
        const tpScoresByCol = {}
        tpCols.forEach(c => {
          tpScoresByCol[c.colIndex] = getNilaiByNisn(nilaiMap[c.colIndex], nisn)
        })
        nextTr = computeAutoTR({
          nilaiBulat: liveNilai,
          tpCols,
          tpScoresByCol,
          maxT: 2,
          maxR: 2,
          mode: 'adaptive'
        })
        vCheck = validateEraporRow(liveNilai, nextTr, tpCols, 2, 2)
      }

      const nextAlasan = vCheck.valid ? '' : vCheck.reason
      const itemChanged =
        (item.nilai ?? null) !== (liveNilai ?? null) ||
        Boolean(item.valid) !== Boolean(vCheck.valid) ||
        String(item.alasan || '') !== String(nextAlasan || '') ||
        !isSameTr(prevTr, nextTr)

      if (itemChanged) {
        rowChanged = true
        rowStudentChanges += 1
      }

      return {
        ...item,
        nilai: liveNilai ?? null,
        tr: nextTr,
        valid: vCheck.valid,
        alasan: nextAlasan
      }
    })

    if (!rowChanged) continue

    const nextSummary = rebuildSummaryFromSnap(nextSnap)
    const liveRow = {
      ...row,
      ceklist_snapshot: nextSnap,
      nilai_summary: nextSummary
    }
    changedEntries.push({ row, nextSnap, nextSummary, liveRow, rowStudentChanges })
  }

  if (persist && changedEntries.length > 0) {
    await runWithConcurrency(changedEntries, 6, async ({ row, nextSnap, nextSummary, liveRow, rowStudentChanges }) => {
      try {
        const { data: savedRow, error: upErr } = await supabase
          .from('erapor_konfirmasi')
          .update({
            ceklist_snapshot: nextSnap,
            nilai_summary: nextSummary
          })
          .eq('id', row.id)
          .select()
          .maybeSingle()

        if (upErr) {
          const msg = String(upErr.message || '').toLowerCase()
          if (msg.includes('terkunci') || msg.includes('disetujui admin')) {
            lockedByTrigger = true
          } else {
            console.warn('[eRaporSync] Gagal update erapor_konfirmasi:', upErr.message)
          }
          syncedById[String(row.id)] = liveRow
        } else {
          syncedById[String(row.id)] = savedRow || liveRow
        }
      } catch (err) {
        console.warn('[eRaporSync] Exception update erapor_konfirmasi:', err?.message)
        syncedById[String(row.id)] = liveRow
      }
      updatedRowCount += 1
      updatedStudentCount += rowStudentChanges
    })
  } else {
    changedEntries.forEach(({ row, liveRow, rowStudentChanges }) => {
      syncedById[String(row.id)] = liveRow
      updatedRowCount += 1
      updatedStudentCount += rowStudentChanges
    })
  }

  const finalRows = sourceRows.map(r => syncedById[String(r?.id)] || r)
  return { rows: finalRows, updatedRowCount, updatedStudentCount, lockedByTrigger }
}

/**
 * Sinkronisasi ringan latar belakang saat guru menyimpan/mengubah nilai di NilaiGuruSection.
 * Aman (fire-and-forget): tidak melempar error ke UI input nilai guru.
 */
export async function syncEraporKonfirmasiForTeacher({ semesterId, guruId, mapelId, kelas, activeTaId = null }) {
  if (!semesterId || !mapelId) return { updatedRowCount: 0 }
  try {
    const tingkatMatch = String(kelas || '').match(/(\d+)/)
    const tingkatNum = tingkatMatch ? Number(tingkatMatch[1]) : null

    let q = supabase
      .from('erapor_konfirmasi')
      .select('*')
      .eq('semester_id', semesterId)
      .eq('mapel_id', String(mapelId))
    if (tingkatNum) q = q.eq('tingkat', tingkatNum)

    const { data, error } = await q
    if (error || !Array.isArray(data) || data.length === 0) {
      return { updatedRowCount: 0 }
    }

    const kelasUpper = String(kelas || '').trim().toUpperCase()
    const matched = data.filter(r => {
      if (r.status === 'tersinkron') return false
      if (guruId && String(r.guru_id) === String(guruId)) return true
      const snap = Array.isArray(r.ceklist_snapshot) ? r.ceklist_snapshot : []
      return kelasUpper && snap.some(s => String(s.kelas || '').trim().toUpperCase() === kelasUpper)
    })

    if (matched.length === 0) return { updatedRowCount: 0 }
    return await syncKonfirmasiRowsWithLiveGrades(matched, { activeTaId, persist: true })
  } catch (err) {
    console.warn('[eRaporSync] Teacher background sync skipped:', err?.message)
    return { updatedRowCount: 0 }
  }
}
