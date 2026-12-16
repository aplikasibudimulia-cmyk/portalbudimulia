import { downloadFile } from './fileDownloader'
import { loadMasterLegerDataset, sortKelasNatural } from './masterLegerEngine'
import { injectNativeExcelCharts } from './excelChartInjector'

// 11 Mata Pelajaran Resmi (Mandarin digabung menjadi mapel ke-11 di kolom R)
export const OFFICIAL_SUBJECTS = [
  { key: 'pak', classHeader: 'PAK', gradeHeader: 'PAK', sem12Header: 'PAK', fullName: 'Pendidikan Agama Katolik (PAK)', keywords: ['agama', 'pak'] },
  { key: 'ppan', classHeader: 'PPAN', gradeHeader: 'PANCASILA', sem12Header: 'P. PANCASILA', fullName: 'Pendidikan Pancasila (PPAN)', keywords: ['pancasila', 'ppkn', 'pkn', 'ppan'] },
  { key: 'bind', classHeader: 'BHS. INDO', gradeHeader: 'BHS. INDO', sem12Header: 'BHS. INDO', fullName: 'Bahasa Indonesia (BIND)', keywords: ['bahasa indonesia', 'b. indo', 'bind'] },
  { key: 'mat', classHeader: 'MATEMATIKA', gradeHeader: 'MATEMATIKA', sem12Header: 'MATEMATIKA', fullName: 'Matematika (MAT)', keywords: ['matematika', 'mtk', 'mat'] },
  { key: 'ipa', classHeader: 'IPA', gradeHeader: 'IPA', sem12Header: 'IPA', fullName: 'Ilmu Pengetahuan Alam (IPA)', keywords: ['ilmu pengetahuan alam', 'ipa'] },
  { key: 'ips', classHeader: 'IPS', gradeHeader: 'IPS', sem12Header: 'IPS', fullName: 'Ilmu Pengetahuan Sosial (IPS)', keywords: ['ilmu pengetahuan sosial', 'ips'] },
  { key: 'bing', classHeader: 'BHS. INGGRIS', gradeHeader: 'BHS. INGGRIS', sem12Header: 'BHS. INGGRIS', fullName: 'Bahasa Inggris', keywords: ['bahasa inggris', 'b. inggris', 'bing'] },
  { key: 'pjok', classHeader: 'PJOK', gradeHeader: 'PJOK', sem12Header: 'PJOK', fullName: 'Pendidikan Jasmani Olahraga dan Kesehatan (PJOK)', keywords: ['jasmani', 'pjok', 'penjas'] },
  { key: 'infor', classHeader: 'INFORMATIKA', gradeHeader: 'INFORMATIKA', sem12Header: 'INFORMATIKA', fullName: 'Informatika (INFOR)', keywords: ['informatika', 'infor'] },
  { key: 'seni', classHeader: 'SENI MUSIK', gradeHeader: 'SENI MUSIK', sem12Header: 'SENI MUSIK', fullName: 'Seni Musik', keywords: ['seni musik', 'seni budaya', 'seni'] },
  { key: 'mandarin', classHeader: 'MANDARIN', gradeHeader: 'MANDARIN', sem12Header: 'MANDARIN', fullName: 'Bahasa Mandarin (MANDARIN)', keywords: ['mandarin'] }
]

// 15 Ekstrakurikuler standar resmi sekolah
export const OFFICIAL_EKSKUL_COLS = [
  { label: 'Band', keywords: ['band'] },
  { label: 'Bina Iman', keywords: ['bina iman'] },
  { label: 'Ansambel', keywords: ['ansambel'] },
  { label: 'Karate', keywords: ['karate'] },
  { label: 'MD', keywords: ['modern dance', 'md', 'tari', 'dance'] },
  { label: 'Futsal', keywords: ['futsal'] },
  { label: 'Teater', keywords: ['teater', 'drama'] },
  { label: 'Bultang', keywords: ['bultang', 'bulutangkis', 'bulu tangkis', 'badminton'] },
  { label: 'Padus', keywords: ['padus', 'paduan suara', 'vocal', 'vokal'] },
  { label: 'Jurnalistik', keywords: ['jurnalistik', 'mading'] },
  { label: 'Basket', keywords: ['basket'] },
  { label: 'PMR', keywords: ['pmr', 'palang merah'] },
  { label: 'Voli', keywords: ['voli', 'volley'] },
  { label: 'TIK', keywords: ['tik', 'komputer'] },
  { label: 'Coding', keywords: ['coding', 'robotik', 'robotika', 'programming'] }
]

const GRADE_TAB_COLORS = {
  '7': 'FFFF0000',
  '8': 'FF00FF99',
  '9': 'FFFFFF00'
}

const GRADE_DISPLAY_META = [
  { grade: '7', title: 'KELAS VII', headerFill: 'FFFFFF00' },
  { grade: '8', title: 'KELAS VIII', headerFill: 'FFB8CCE4' },
  { grade: '9', title: 'KELAS IX', headerFill: 'FFCCC0DA' }
]

const THIN_BLACK_BORDER = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } }
}

const FILL_YELLOW = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }
const FILL_GREEN = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF92D050' } }
const FILL_PEACH = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE9D9' } }
const FILL_SEP_BEIGE = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDD9C4' } }
const FILL_CHART_ORANGE = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF9933' } }

const colLetter = (n) => {
  let s = ''
  let num = n
  while (num > 0) {
    const m = (num - 1) % 26
    s = String.fromCharCode(65 + m) + s
    num = Math.floor((num - 1) / 26)
  }
  return s
}

const matchesKeyword = (namaLower, singkatanLower, kw) => {
  const k = kw.toLowerCase()
  if (singkatanLower && singkatanLower === k) return true
  if (k.length <= 4) {
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`\\b${escaped}\\b`, 'i').test(namaLower) || new RegExp(`\\b${escaped}\\b`, 'i').test(singkatanLower)
  }
  return namaLower.includes(k) || singkatanLower.includes(k)
}

const resolveOfficialSubjects = (mapelPool = []) => {
  const usedIds = new Set()
  const resolved = OFFICIAL_SUBJECTS.map((spec) => {
    let matched = null
    for (const kw of spec.keywords) {
      matched = mapelPool.find((m) => {
        if (!m || usedIds.has(m.id)) return false
        const nl = String(m.nama || '').trim().toLowerCase()
        const sl = String(m.singkatan || '').trim().toLowerCase()
        return matchesKeyword(nl, sl, kw)
      })
      if (matched) break
    }
    if (matched) usedIds.add(matched.id)
    return { ...spec, mapelId: matched?.id || null, dbNama: matched?.nama || null }
  })

  const englishPlusMapel =
    mapelPool.find((m) => !usedIds.has(m?.id) && String(m?.nama || '').toLowerCase().includes('english plus')) || null

  return { subjects: resolved, englishPlusMapel }
}

const buildEkskulColumns = (students = []) => {
  const cols = OFFICIAL_EKSKUL_COLS.map((c) => ({ ...c }))
  const extraSeen = new Set()

  const matchColIdx = (rawName) => {
    const low = String(rawName || '').trim().toLowerCase()
    if (!low) return -1
    for (const colIdx in cols) {
      const idx = Number(colIdx)
      if (cols[idx].keywords.some((kw) => matchesKeyword(low, low, kw))) {
        return idx
      }
    }
    return -1
  }

  for (const s of students) {
    const candidates = [s?.ekskulDetail?.utamaNama, s?.ekskulDetail?.pilihanNama]
    for (const rawName of candidates) {
      const clean = String(rawName || '').trim()
      if (!clean || clean === '-') continue
      if (matchColIdx(clean) === -1) {
        const key = clean.toLowerCase()
        if (!extraSeen.has(key)) {
          extraSeen.add(key)
          cols.push({ label: clean.slice(0, 14), keywords: [key] })
        }
      }
    }
  }

  return cols
}

const getStudentEkskulValues = (student, ekskulCols) => {
  const out = new Array(ekskulCols.length).fill(null)
  const detail = student?.ekskulDetail || {}
  const entries = [
    { nama: detail.utamaNama, nilai: detail.utamaNilai },
    { nama: detail.pilihanNama, nilai: detail.pilihanNilai }
  ]

  for (const ent of entries) {
    const nama = String(ent.nama || '').trim()
    const nilai = String(ent.nilai || '').trim()
    if (!nama || !nilai || nilai === '-' || nilai === '—') continue
    const low = nama.toLowerCase()
    const idx = ekskulCols.findIndex((c) => c.keywords.some((kw) => matchesKeyword(low, low, kw)))
    if (idx !== -1 && !out[idx]) {
      out[idx] = nilai
    }
  }
  return out
}

const applyRangeStyle = (ws, r1, c1, r2, c2, { border, fill, font, alignment, numFmt } = {}) => {
  for (let r = r1; r <= r2; r++) {
    const row = ws.getRow(r)
    for (let c = c1; c <= c2; c++) {
      const cell = row.getCell(c)
      if (border) cell.border = border
      if (fill) cell.fill = fill
      if (font) cell.font = font
      if (alignment) cell.alignment = alignment
      if (numFmt) cell.numFmt = numFmt
    }
  }
}

const addKopAndLogo = (ws, wb, logoImageId, { subtitle, sekolah = 'SMP Budi Mulia Jakarta', tpDisplay, titleCol = 8 }) => {
  ws.getRow(1).height = 15
  ws.getRow(2).height = 21.6
  ws.getRow(3).height = 21.6
  ws.getRow(4).height = 21.6
  ws.getRow(5).height = 9
  ws.getRow(6).height = 21.75

  const tColL = colLetter(titleCol)
  const titles = [
    { row: 2, text: subtitle },
    { row: 3, text: sekolah },
    { row: 4, text: `TP: ${tpDisplay}` }
  ]
  for (const t of titles) {
    const cell = ws.getCell(`${tColL}${t.row}`)
    cell.value = t.text
    cell.font = { name: 'Times New Roman', size: 15, bold: true }
    cell.alignment = { vertical: 'middle' }
  }

  if (logoImageId !== null && logoImageId !== undefined) {
    const logoColOffset = Math.max(0, titleCol - 2)
    ws.addImage(logoImageId, {
      tl: { col: logoColOffset + 0.15, row: 0.15 },
      br: { col: logoColOffset + 1.05, row: 4.85 },
      editAs: 'oneCell'
    })
  }
}

const formatNisValue = (nipd) => {
  const s = String(nipd || '').trim()
  if (!s || s === '-') return '-'
  if (/^\d+$/.test(s)) return Number(s)
  return s
}

const formatTpDisplay = (ta) => {
  const s = String(ta || '-').trim()
  return s.replace(/\s*\/\s*/g, ' - ')
}

const addLessThanKkmConditionalFormatting = (ws, ref, kkm) => {
  ws.addConditionalFormatting({
    ref,
    rules: [
      {
        type: 'cellIs',
        operator: 'lessThan',
        priority: 1,
        formulae: [String(kkm)],
        style: {
          fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } },
          font: { color: { argb: 'FF9C0006' } }
        }
      }
    ]
  })
}

const writeFooterStatsBlock = (ws, { firstDataRow, lastDataRow, totalStudents, kkm, startMapelCol = 8, endMapelCol = 18, totalCol = 19, avgCol = 20 }) => {
  const sep1Row = lastDataRow + 1
  const jumlahRow = sep1Row + 1
  const maxRow = jumlahRow + 1
  const minRow = maxRow + 1
  const avgRow = minRow + 1
  const sep2Row = avgRow + 1
  const tuntasCntRow = sep2Row + 1
  const tuntasPctRow = tuntasCntRow + 1
  const tidakCntRow = tuntasPctRow + 1
  const tidakPctRow = tidakCntRow + 1

  ws.getRow(sep1Row).height = 9.95
  applyRangeStyle(ws, sep1Row, 3, sep1Row, avgCol, {
    border: THIN_BLACK_BORDER,
    fill: FILL_YELLOW
  })

  // Compute column stats from actual data rows
  const colValuesMap = {}
  for (let c = startMapelCol; c <= avgCol; c++) {
    const vals = []
    for (let r = firstDataRow; r <= lastDataRow; r++) {
      const raw = ws.getRow(r).getCell(c).value
      const num = typeof raw === 'object' && raw !== null ? raw.result : raw
      if (typeof num === 'number' && !Number.isNaN(num)) vals.push(num)
    }
    colValuesMap[c] = vals
  }

  const statSpecs = [
    {
      row: jumlahRow,
      label: 'JUMLAH',
      fontSize: 9,
      numFmt: '_(* #,##0_);_(* (#,##0);_(* "-"??_);_(@_)',
      formulaFn: (L) => `SUM(${L}${firstDataRow}:${L}${lastDataRow})`,
      resultFn: (vals) => (vals.length > 0 ? vals.reduce((a, b) => a + b, 0) : 0)
    },
    {
      row: maxRow,
      label: 'TERTINGGI',
      fontSize: 9,
      numFmt: '_(* #,##0_);_(* (#,##0);_(* "-"??_);_(@_)',
      formulaFn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",MAX(${L}${firstDataRow}:${L}${lastDataRow}))`,
      resultFn: (vals) => (vals.length > 0 ? Math.max(...vals) : '')
    },
    {
      row: minRow,
      label: 'TERENDAH',
      fontSize: 9,
      numFmt: '_(* #,##0_);_(* (#,##0);_(* "-"??_);_(@_)',
      formulaFn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",MIN(${L}${firstDataRow}:${L}${lastDataRow}))`,
      resultFn: (vals) => (vals.length > 0 ? Math.min(...vals) : '')
    },
    {
      row: avgRow,
      label: 'RATA - RATA',
      fontSize: 11,
      numFmt: '0.00',
      formulaFn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",AVERAGE(${L}${firstDataRow}:${L}${lastDataRow}))`,
      resultFn: (vals) => (vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : '')
    }
  ]

  for (const sp of statSpecs) {
    ws.getRow(sp.row).height = 21
    ws.mergeCells(`C${sp.row}:G${sp.row}`)
    ws.getCell(`C${sp.row}`).value = sp.label
    applyRangeStyle(ws, sp.row, 3, sp.row, 7, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 11 },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })
    for (let c = startMapelCol; c <= avgCol; c++) {
      const L = colLetter(c)
      const cell = ws.getRow(sp.row).getCell(c)
      cell.value = { formula: sp.formulaFn(L), result: sp.resultFn(colValuesMap[c]) }
      cell.font = { name: 'Times New Roman', size: sp.fontSize }
      cell.alignment = { horizontal: 'center', vertical: 'middle' }
      cell.border = THIN_BLACK_BORDER
      cell.numFmt = c === avgCol && sp.row === avgRow ? '0.00' : sp.numFmt
    }
  }

  ws.getRow(sep2Row).height = 9
  ws.mergeCells(`C${sep2Row}:G${sep2Row}`)
  applyRangeStyle(ws, sep2Row, 3, sep2Row, avgCol, {
    border: THIN_BLACK_BORDER,
    fill: FILL_SEP_BEIGE
  })

  // TUNTAS (%) & TIDAK TUNTAS (%)
  ws.getRow(tuntasCntRow).height = 21
  ws.getRow(tuntasPctRow).height = 21
  ws.mergeCells(`C${tuntasCntRow}:G${tuntasPctRow}`)
  ws.getCell(`C${tuntasCntRow}`).value = 'TUNTAS (%)'
  applyRangeStyle(ws, tuntasCntRow, 3, tuntasPctRow, 7, {
    border: THIN_BLACK_BORDER,
    font: { name: 'Times New Roman', size: 11 },
    alignment: { horizontal: 'center', vertical: 'middle' }
  })

  ws.getRow(tidakCntRow).height = 21
  ws.getRow(tidakPctRow).height = 21
  ws.mergeCells(`C${tidakCntRow}:G${tidakPctRow}`)
  ws.getCell(`C${tidakCntRow}`).value = 'TIDAK TUNTAS (%)'
  applyRangeStyle(ws, tidakCntRow, 3, tidakPctRow, 7, {
    border: THIN_BLACK_BORDER,
    font: { name: 'Times New Roman', size: 11 },
    alignment: { horizontal: 'center', vertical: 'middle' }
  })

  const subjectTuntasPct = []
  const subjectAvgs = []
  const subjectMax = []
  const subjectMin = []

  for (let c = startMapelCol; c <= endMapelCol; c++) {
    const L = colLetter(c)
    const vals = colValuesMap[c]
    const nFilled = vals.length
    const tuntasCnt = vals.filter((v) => v >= kkm).length
    const tidakCnt = nFilled - tuntasCnt
    const tuntasPct = nFilled > 0 ? (tuntasCnt / nFilled) * 100 : 0
    const tidakPct = nFilled > 0 ? (tidakCnt / nFilled) * 100 : 0

    subjectTuntasPct.push(tuntasPct)
    subjectAvgs.push(nFilled > 0 ? vals.reduce((a, b) => a + b, 0) / nFilled : 0)
    subjectMax.push(nFilled > 0 ? Math.max(...vals) : 0)
    subjectMin.push(nFilled > 0 ? Math.min(...vals) : 0)

    const cTCnt = ws.getRow(tuntasCntRow).getCell(c)
    cTCnt.value = { formula: `COUNTIF(${L}${firstDataRow}:${L}${lastDataRow},">="&${L}$10)`, result: tuntasCnt }
    cTCnt.font = { name: 'Times New Roman', size: 11 }
    cTCnt.alignment = { horizontal: 'center', vertical: 'middle' }
    cTCnt.border = THIN_BLACK_BORDER
    cTCnt.numFmt = '0'

    const cTPct = ws.getRow(tuntasPctRow).getCell(c)
    cTPct.value = {
      formula: `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,0,(${L}${tuntasCntRow}/COUNT(${L}${firstDataRow}:${L}${lastDataRow}))*100)`,
      result: tuntasPct
    }
    cTPct.font = { name: 'Times New Roman', size: 14, bold: true }
    cTPct.alignment = { horizontal: 'center', vertical: 'middle' }
    cTPct.border = THIN_BLACK_BORDER
    cTPct.numFmt = '0.00'

    const cNCnt = ws.getRow(tidakCntRow).getCell(c)
    cNCnt.value = {
      formula: `COUNT(${L}${firstDataRow}:${L}${lastDataRow})-${L}${tuntasCntRow}`,
      result: tidakCnt
    }
    cNCnt.font = { name: 'Times New Roman', size: 11 }
    cNCnt.alignment = { horizontal: 'center', vertical: 'middle' }
    cNCnt.border = THIN_BLACK_BORDER
    cNCnt.numFmt = '0'

    const cNPct = ws.getRow(tidakPctRow).getCell(c)
    cNPct.value = {
      formula: `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,0,(${L}${tidakCntRow}/COUNT(${L}${firstDataRow}:${L}${lastDataRow}))*100)`,
      result: tidakPct
    }
    cNPct.font = { name: 'Times New Roman', size: 11 }
    cNPct.alignment = { horizontal: 'center', vertical: 'middle' }
    cNPct.border = THIN_BLACK_BORDER
    cNPct.numFmt = '0.00'
  }

  for (const r of [tuntasCntRow, tuntasPctRow, tidakCntRow, tidakPctRow]) {
    applyRangeStyle(ws, r, totalCol, r, avgCol, {
      border: THIN_BLACK_BORDER,
      alignment: { horizontal: 'center', vertical: 'middle' }
    })
  }

  // Mini chart data source table below summary
  const rowChartHead = tidakPctRow + 4
  const rowChartVal = rowChartHead + 1
  ws.getRow(rowChartHead).height = 67.5
  ws.getRow(rowChartVal).height = 23.45

  const gHead = ws.getCell(`G${rowChartHead}`)
  gHead.value = 'Mata Pelajaran'
  gHead.font = { name: 'Calibri', size: 11, bold: true }
  gHead.alignment = { vertical: 'middle' }
  gHead.border = THIN_BLACK_BORDER

  const gVal = ws.getCell(`G${rowChartVal}`)
  gVal.value = 'RATA-RATA NILAI RAPOR'
  gVal.font = { name: 'Calibri', size: 11, bold: true }
  gVal.alignment = { horizontal: 'left', vertical: 'middle' }
  gVal.border = THIN_BLACK_BORDER

  for (let c = startMapelCol; c <= endMapelCol; c++) {
    const L = colLetter(c)
    const idx = c - startMapelCol
    const hVal = ws.getCell(`${L}7`).value

    const ch = ws.getCell(`${L}${rowChartHead}`)
    ch.value = { formula: `${L}7`, result: hVal }
    ch.font = { name: 'Calibri', size: 10, bold: true }
    ch.alignment = { horizontal: 'center', vertical: 'middle', textRotation: 90 }
    ch.border = THIN_BLACK_BORDER

    const cv = ws.getCell(`${L}${rowChartVal}`)
    cv.value = { formula: `${L}${avgRow}`, result: subjectAvgs[idx] }
    cv.font = { name: 'Calibri', size: 10 }
    cv.alignment = { horizontal: 'center', vertical: 'middle' }
    cv.border = THIN_BLACK_BORDER
    cv.numFmt = '0.00'
  }

  return {
    studentCount: totalStudents,
    lastDataRow,
    rowJumlah: jumlahRow,
    rowMax: maxRow,
    rowMin: minRow,
    rowAvg: avgRow,
    rowTuntasPct: tuntasPctRow,
    rowChartHead,
    rowChartVal,
    subjectAvgs,
    subjectMax,
    subjectMin,
    subjectTuntasPct
  }
}

/**
 * Membangun buffer Excel (.xlsx) Leger Resmi Sekolah yang sama persis dengan template resmi
 * (Mandarin sudah digabung sebagai Mata Pelajaran ke-11 di kolom R).
 */
export async function buildOfficialSchoolLegerBuffer({
  dataset,
  otherSemDataset = null,
  logoBuffer = null,
  decimalPlaces = 2,
  onProgress
}) {
  if (!dataset || !dataset.studentRows || dataset.studentRows.length === 0) {
    throw new Error('Data Master Leger belum tersedia.')
  }

  if (onProgress) onProgress('Menyiapkan workbook Leger Resmi Sekolah...', 15)
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'eBudiMulia - Kurikulum SMP Budi Mulia Jakarta'
  wb.created = new Date()

  const safeDecimals = Math.max(0, Math.min(4, Number.isFinite(Number(decimalPlaces)) ? Number(decimalPlaces) : 2))
  const excelDecFmt = safeDecimals === 0 ? '0' : `0.${'0'.repeat(safeDecimals)}`

  const semNo = Number(dataset.semester?.nomor) === 2 ? 2 : 1
  const tahunAjaran = dataset.tahunAjaran || '-'
  const tpDisplay = formatTpDisplay(tahunAjaran)
  const kkm = Number(dataset.kkm) || 75
  const kepalaSekolah = dataset.kepalaSekolah || 'Kepala Sekolah'
  const wakaNama = dataset.wakaKurikulum || 'Wakil Kurikulum'
  const todayStr = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })

  const mapelPool = dataset.allMapels || dataset.mapels || []
  const { subjects: officialSubjects, englishPlusMapel } = resolveOfficialSubjects(mapelPool)

  // Map other semester student scores by NISN + subject key if available
  const otherOtherMapelLookup = resolveOfficialSubjects(otherSemDataset?.allMapels || otherSemDataset?.mapels || []).subjects
  const otherSemByNisn = {}
  if (otherSemDataset?.studentRows) {
    for (const s of otherSemDataset.studentRows) {
      otherSemByNisn[String(s.nisn || '').trim()] = s
    }
  }

  let logoImageId = null
  if (logoBuffer) {
    logoImageId = wb.addImage({ buffer: logoBuffer, extension: 'png' })
  }

  const ekskulCols = buildEkskulColumns(dataset.studentRows)
  const sortedGrades = [...(dataset.grades || [])].sort((a, b) => Number(a) - Number(b))
  const chartSpecs = []
  const classRowMeta = {} // { [kelas]: { sheetName, rowByNisn } }
  const gradeMeta = {} // { [grade]: { sheetName, ...stats, orderedStudents, rowByNisn } }

  const totalSteps = Math.max(1, dataset.classes.length + sortedGrades.length * 2 + 2)
  let stepDone = 0
  const bumpProgress = (txt) => {
    stepDone++
    if (onProgress) {
      const pct = Math.min(92, Math.round(18 + (stepDone / totalSteps) * 72))
      onProgress(txt, pct)
    }
  }

  // ── 1 & 2. CLASS SHEETS (${kelas}-${semNo}) + GRADE SHEETS (${g}-${semNo}) ─
  for (const grade of sortedGrades) {
    const tabColor = GRADE_TAB_COLORS[grade] || 'FF92D050'
    const gradeClasses = (dataset.classes || [])
      .filter((k) => k.replace(/\D/g, '') === grade)
      .sort(sortKelasNatural)

    const gradeStudents = []

    // 1. Class Sheets
    for (const kelas of gradeClasses) {
      const students = dataset.rowsByClass[kelas] || []
      if (students.length === 0) continue

      const sheetName = `${kelas}-${semNo}`.slice(0, 31)
      bumpProgress(`Menyusun sheet kelas ${sheetName}...`)

      const totalCols = 25 + ekskulCols.length // A..Y (25) + ekskuls starting Z (26)
      const lastColLetter = colLetter(totalCols)
      const ws = wb.addWorksheet(sheetName, {
        properties: { tabColor: { argb: tabColor }, defaultRowHeight: 15 },
        views: [{ state: 'frozen', xSplit: 6, ySplit: 11, showGridLines: true, zoomScale: 85 }],
        pageSetup: {
          paperSize: 9,
          orientation: 'landscape',
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 1,
          printTitlesRow: '7:11'
        }
      })

      // Column widths
      ws.getColumn(1).width = 1.43
      ws.getColumn(2).width = 3.57
      ws.getColumn(3).width = 3.71
      ws.getColumn(4).width = 12.71
      ws.getColumn(5).width = 9.5
      ws.getColumn(6).width = 28
      ws.getColumn(7).width = 8
      for (let c = 8; c <= 18; c++) ws.getColumn(c).width = 10
      ws.getColumn(19).width = 9.5
      ws.getColumn(20).width = 9.5
      ws.getColumn(21).width = 6.8
      ws.getColumn(22).width = 6.8
      for (let c = 23; c <= totalCols; c++) ws.getColumn(c).width = 5.4

      addKopAndLogo(ws, wb, logoImageId, {
        subtitle: `Nilai Rapor Semester ${semNo}`,
        tpDisplay,
        titleCol: 8
      })

      // Header Rows 7..11
      for (let r = 7; r <= 11; r++) ws.getRow(r).height = 15.75

      const idHeaders = [
        { col: 3, text: 'No' },
        { col: 4, text: 'NISN' },
        { col: 5, text: 'NIS' },
        { col: 6, text: `Nama Peserta Didik\n(${kelas})` },
        { col: 7, text: 'Kelas' }
      ]
      for (const h of idHeaders) {
        const L = colLetter(h.col)
        ws.mergeCells(`${L}7:${L}11`)
        ws.getCell(`${L}7`).value = h.text
        applyRangeStyle(ws, 7, h.col, 11, h.col, {
          border: THIN_BLACK_BORDER,
          font: { name: 'Times New Roman', size: 11 },
          alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
        })
      }

      // 11 Mata Pelajaran Headers (Cols H..R / 8..18)
      officialSubjects.forEach((subj, si) => {
        const c = 8 + si
        const L = colLetter(c)
        ws.mergeCells(`${L}7:${L}8`)
        ws.getCell(`${L}7`).value = subj.classHeader
        applyRangeStyle(ws, 7, c, 8, c, {
          border: THIN_BLACK_BORDER,
          font: { name: 'Times New Roman', size: 9, bold: true },
          alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
        })

        const c9 = ws.getCell(`${L}9`)
        c9.value = 'Ketuntasan'
        c9.font = { name: 'Times New Roman', size: 8, bold: true }
        c9.alignment = { horizontal: 'center', vertical: 'middle' }
        c9.border = THIN_BLACK_BORDER

        const c10 = ws.getCell(`${L}10`)
        c10.value = kkm
        c10.font = { name: 'Times New Roman', size: 11, bold: true }
        c10.fill = FILL_YELLOW
        c10.alignment = { horizontal: 'center', vertical: 'middle' }
        c10.border = THIN_BLACK_BORDER

        const c11 = ws.getCell(`${L}11`)
        c11.value = 'NR'
        c11.font = { name: 'Times New Roman', size: 11, bold: true }
        c11.fill = FILL_GREEN
        c11.alignment = { horizontal: 'center', vertical: 'middle' }
        c11.border = THIN_BLACK_BORDER
      })

      // Jumlah Nilai (S), RATA-RATA (T), English Plus (U), Pramuka (V)
      ws.mergeCells('S7:S10')
      ws.getCell('S7').value = 'Jumlah Nilai'
      applyRangeStyle(ws, 7, 19, 10, 19, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 9, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
      })

      ws.mergeCells('T7:T10')
      ws.getCell('T7').value = 'RATA-RATA'
      applyRangeStyle(ws, 7, 20, 10, 20, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 9, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true, textRotation: 90 }
      })

      ws.mergeCells('U7:U10')
      ws.getCell('U7').value = 'English Plus'
      applyRangeStyle(ws, 7, 21, 10, 21, {
        border: THIN_BLACK_BORDER,
        fill: FILL_PEACH,
        font: { name: 'Times New Roman', size: 9, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true, textRotation: 90 }
      })

      ws.mergeCells('V7:V10')
      ws.getCell('V7').value = 'Pramuka'
      applyRangeStyle(ws, 7, 22, 10, 22, {
        border: THIN_BLACK_BORDER,
        fill: FILL_PEACH,
        font: { name: 'Times New Roman', size: 9, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true, textRotation: 90 }
      })

      // Ketidakhadiran W..Y
      ws.mergeCells('W7:Y8')
      ws.getCell('W7').value = 'KETIDAKHADIRAN'
      applyRangeStyle(ws, 7, 23, 8, 25, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 11 },
        alignment: { horizontal: 'center', vertical: 'middle' }
      })
      ;['S', 'I', 'A'].forEach((lbl, idx) => {
        const c = 23 + idx
        const L = colLetter(c)
        ws.mergeCells(`${L}9:${L}10`)
        ws.getCell(`${L}9`).value = lbl
        applyRangeStyle(ws, 9, c, 10, c, {
          border: THIN_BLACK_BORDER,
          font: { name: 'Times New Roman', size: 11 },
          alignment: { horizontal: 'center', vertical: 'middle' }
        })
      })

      // Ekstrakurikuler Z..last
      ws.mergeCells(`Z7:${lastColLetter}7`)
      ws.getCell('Z7').value = 'EKSTRAKURIKULER'
      applyRangeStyle(ws, 7, 26, 7, totalCols, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 11 },
        alignment: { horizontal: 'center', vertical: 'middle' }
      })
      ekskulCols.forEach((ek, ei) => {
        const c = 26 + ei
        const L = colLetter(c)
        ws.mergeCells(`${L}8:${L}10`)
        ws.getCell(`${L}8`).value = ek.label
        applyRangeStyle(ws, 8, c, 10, c, {
          border: THIN_BLACK_BORDER,
          font: { name: 'Times New Roman', size: 10 },
          alignment: { horizontal: 'center', vertical: 'middle', textRotation: 90 }
        })
      })

      // Green bar on row 11 across S..lastColLetter
      applyRangeStyle(ws, 11, 19, 11, totalCols, {
        border: THIN_BLACK_BORDER,
        fill: FILL_GREEN,
        font: { name: 'Times New Roman', size: 11, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle' }
      })

      // Student Data Rows (12..)
      const firstDataRow = 12
      const rowByNisn = {}
      students.forEach((s, idx) => {
        const r = firstDataRow + idx
        const row = ws.getRow(r)
        row.height = 20.25
        rowByNisn[s.nisn] = r
        gradeStudents.push({ student: s, srcSheet: sheetName, srcRow: r })

        row.getCell(3).value = idx + 1
        row.getCell(4).value = String(s.nisn || '')
        row.getCell(5).value = formatNisValue(s.nipd)
        row.getCell(6).value = s.nama || '-'
        row.getCell(7).value = s.kelas || kelas

        for (let c = 3; c <= 7; c++) {
          const cell = row.getCell(c)
          cell.font = { name: 'Times New Roman', size: 11 }
          cell.alignment = { horizontal: c === 6 ? 'left' : 'center', vertical: 'middle' }
          cell.border = THIN_BLACK_BORDER
          if (c === 4) cell.numFmt = '@'
        }

        let rowSum = 0
        let rowCnt = 0
        officialSubjects.forEach((subj, si) => {
          const c = 8 + si
          const cell = row.getCell(c)
          const raw = subj.mapelId ? s.mapelScores?.[subj.mapelId] : null
          const val = raw !== null && raw !== undefined && !Number.isNaN(Number(raw)) ? Number(raw) : null
          cell.value = val
          cell.font = { name: 'Times New Roman', size: 14 }
          cell.alignment = { horizontal: 'center', vertical: 'middle' }
          cell.border = THIN_BLACK_BORDER
          cell.numFmt = '0'
          if (val !== null) {
            rowSum += val
            rowCnt++
          }
        })

        const cSum = row.getCell(19)
        cSum.value = { formula: `IF(COUNT(H${r}:R${r})=0,"",SUM(H${r}:R${r}))`, result: rowCnt > 0 ? rowSum : '' }
        cSum.font = { name: 'Times New Roman', size: 11 }
        cSum.alignment = { horizontal: 'center', vertical: 'middle' }
        cSum.border = THIN_BLACK_BORDER
        cSum.numFmt = '#,##0'

        const cAvg = row.getCell(20)
        cAvg.value = { formula: `IF(COUNT(H${r}:R${r})=0,"",AVERAGE(H${r}:R${r}))`, result: rowCnt > 0 ? rowSum / rowCnt : '' }
        cAvg.font = { name: 'Times New Roman', size: 11 }
        cAvg.alignment = { horizontal: 'center', vertical: 'middle' }
        cAvg.border = THIN_BLACK_BORDER
        cAvg.numFmt = excelDecFmt

        const epPredikat = s.ekskulDetail?.englishPlus || ''
        const epRaw = englishPlusMapel?.id ? s.mapelScores?.[englishPlusMapel.id] : null
        const cEp = row.getCell(21)
        cEp.value = epPredikat
          ? String(epPredikat)
          : (epRaw !== null && epRaw !== undefined && !Number.isNaN(Number(epRaw)) ? Number(epRaw) : '')
        cEp.font = { name: 'Times New Roman', size: 11 }
        cEp.alignment = { horizontal: 'center', vertical: 'middle' }
        cEp.border = THIN_BLACK_BORDER

        const prm = s.ekskulDetail?.pramuka
        const cPrm = row.getCell(22)
        cPrm.value = prm && prm !== '-' ? prm : ''
        cPrm.font = { name: 'Calibri', size: 11 }
        cPrm.alignment = { horizontal: 'center', vertical: 'middle' }
        cPrm.border = THIN_BLACK_BORDER

        ;[s.sakit ?? 0, s.izin ?? 0, s.alpha ?? 0].forEach((attVal, ai) => {
          const cell = row.getCell(23 + ai)
          cell.value = Number(attVal) || 0
          cell.font = { name: 'Calibri', size: 11 }
          cell.alignment = { horizontal: 'center', vertical: 'middle' }
          cell.border = THIN_BLACK_BORDER
          cell.numFmt = '0'
        })

        const ekVals = getStudentEkskulValues(s, ekskulCols)
        ekVals.forEach((ev, ei) => {
          const cell = row.getCell(26 + ei)
          cell.value = ev || null
          cell.font = { name: 'Calibri', size: 11 }
          cell.alignment = { horizontal: 'center', vertical: 'middle' }
          cell.border = THIN_BLACK_BORDER
        })
      })

      const lastDataRow = firstDataRow + students.length - 1
      ws.autoFilter = `C7:${lastColLetter}${lastDataRow}`
      addLessThanKkmConditionalFormatting(ws, `H${firstDataRow}:R${lastDataRow}`, kkm)

      const stats = writeFooterStatsBlock(ws, {
        firstDataRow,
        lastDataRow,
        totalStudents: students.length,
        kkm,
        startMapelCol: 8,
        endMapelCol: 18,
        totalCol: 19,
        avgCol: 20
      })

      chartSpecs.push({
        sheetName,
        title: `RATA-RATA NILAI RAPOR KELAS ${kelas} (SEMESTER ${semNo})`,
        catFormula: `'${sheetName}'!$H$${stats.rowChartHead}:$R$${stats.rowChartHead}`,
        valFormula: `'${sheetName}'!$H$${stats.rowChartVal}:$R$${stats.rowChartVal}`,
        categories: officialSubjects.map((s) => s.classHeader),
        values: stats.subjectAvgs,
        fromCol: 6,
        fromRow: stats.rowChartVal + 2,
        toCol: 17,
        toRow: stats.rowChartVal + 16,
        barColorHex: 'C0504D'
      })

      classRowMeta[kelas] = { sheetName, rowByNisn }
    }

    // 2. Grade Combined Sheet (${grade}-${semNo})
    if (gradeStudents.length > 0) {
      const gSheetName = `${grade}-${semNo}`.slice(0, 31)
      bumpProgress(`Menyusun rekap tingkat ${gSheetName}...`)

      const wsG = wb.addWorksheet(gSheetName, {
        properties: { tabColor: { argb: tabColor }, defaultRowHeight: 15 },
        views: [{ state: 'frozen', xSplit: 6, ySplit: 11, showGridLines: true, zoomScale: 85 }],
        pageSetup: {
          paperSize: 9,
          orientation: 'landscape',
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 1,
          printTitlesRow: '7:11'
        }
      })

      wsG.getColumn(1).width = 1.43
      wsG.getColumn(2).width = 3.57
      wsG.getColumn(3).width = 4.2
      wsG.getColumn(4).width = 12.71
      wsG.getColumn(5).width = 9.5
      wsG.getColumn(6).width = 28
      wsG.getColumn(7).width = 8
      for (let c = 8; c <= 18; c++) wsG.getColumn(c).width = 10
      wsG.getColumn(19).width = 9.5
      wsG.getColumn(20).width = 9.5

      addKopAndLogo(wsG, wb, logoImageId, {
        subtitle: `Nilai Rapor Semester ${semNo}`,
        tpDisplay,
        titleCol: 8
      })

      for (let r = 7; r <= 11; r++) wsG.getRow(r).height = 15.75
      ;[
        { col: 3, text: 'No' },
        { col: 4, text: 'NISN' },
        { col: 5, text: 'NIS' },
        { col: 6, text: `Nama Peserta Didik\nKelas ${grade}` },
        { col: 7, text: 'Kelas' }
      ].forEach((h) => {
        const L = colLetter(h.col)
        wsG.mergeCells(`${L}7:${L}11`)
        wsG.getCell(`${L}7`).value = h.text
        applyRangeStyle(wsG, 7, h.col, 11, h.col, {
          border: THIN_BLACK_BORDER,
          font: { name: 'Times New Roman', size: 11 },
          alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
        })
      })

      officialSubjects.forEach((subj, si) => {
        const c = 8 + si
        const L = colLetter(c)
        wsG.mergeCells(`${L}7:${L}8`)
        wsG.getCell(`${L}7`).value = subj.gradeHeader
        applyRangeStyle(wsG, 7, c, 8, c, {
          border: THIN_BLACK_BORDER,
          font: { name: 'Times New Roman', size: 9, bold: true },
          alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
        })
        wsG.getCell(`${L}9`).value = 'Ketuntasan'
        wsG.getCell(`${L}9`).font = { name: 'Times New Roman', size: 8, bold: true }
        wsG.getCell(`${L}9`).alignment = { horizontal: 'center', vertical: 'middle' }
        wsG.getCell(`${L}9`).border = THIN_BLACK_BORDER

        wsG.getCell(`${L}10`).value = kkm
        wsG.getCell(`${L}10`).font = { name: 'Times New Roman', size: 11, bold: true }
        wsG.getCell(`${L}10`).fill = FILL_YELLOW
        wsG.getCell(`${L}10`).alignment = { horizontal: 'center', vertical: 'middle' }
        wsG.getCell(`${L}10`).border = THIN_BLACK_BORDER

        wsG.getCell(`${L}11`).value = 'NR'
        wsG.getCell(`${L}11`).font = { name: 'Times New Roman', size: 11, bold: true }
        wsG.getCell(`${L}11`).fill = FILL_GREEN
        wsG.getCell(`${L}11`).alignment = { horizontal: 'center', vertical: 'middle' }
        wsG.getCell(`${L}11`).border = THIN_BLACK_BORDER
      })

      wsG.mergeCells('S7:S10')
      wsG.getCell('S7').value = 'Jumlah Nilai'
      applyRangeStyle(wsG, 7, 19, 10, 19, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 9, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
      })
      wsG.mergeCells('T7:T10')
      wsG.getCell('T7').value = 'RATA-RATA'
      applyRangeStyle(wsG, 7, 20, 10, 20, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 9, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true, textRotation: 90 }
      })
      applyRangeStyle(wsG, 11, 19, 11, 20, {
        border: THIN_BLACK_BORDER,
        fill: FILL_GREEN,
        font: { name: 'Times New Roman', size: 11, bold: true }
      })

      const firstDataRow = 12
      const rowByNisn = {}
      gradeStudents.forEach((item, idx) => {
        const r = firstDataRow + idx
        const row = wsG.getRow(r)
        row.height = 20.25
        const { student: s, srcSheet, srcRow } = item
        rowByNisn[s.nisn] = r

        row.getCell(3).value = idx + 1
        row.getCell(4).value = { formula: `'${srcSheet}'!D${srcRow}`, result: String(s.nisn || '') }
        row.getCell(5).value = { formula: `'${srcSheet}'!E${srcRow}`, result: formatNisValue(s.nipd) }
        row.getCell(6).value = { formula: `'${srcSheet}'!F${srcRow}`, result: s.nama || '-' }
        row.getCell(7).value = s.kelas || ''

        for (let c = 3; c <= 7; c++) {
          const cell = row.getCell(c)
          cell.font = { name: 'Times New Roman', size: 11 }
          cell.alignment = { horizontal: c === 6 ? 'left' : 'center', vertical: 'middle' }
          cell.border = THIN_BLACK_BORDER
          if (c === 4) cell.numFmt = '@'
        }

        let rowSum = 0
        let rowCnt = 0
        officialSubjects.forEach((subj, si) => {
          const c = 8 + si
          const L = colLetter(c)
          const raw = subj.mapelId ? s.mapelScores?.[subj.mapelId] : null
          const val = raw !== null && raw !== undefined && !Number.isNaN(Number(raw)) ? Number(raw) : null
          const cell = row.getCell(c)
          cell.value = val !== null ? { formula: `'${srcSheet}'!${L}${srcRow}`, result: val } : null
          cell.font = { name: 'Times New Roman', size: 14 }
          cell.alignment = { horizontal: 'center', vertical: 'middle' }
          cell.border = THIN_BLACK_BORDER
          cell.numFmt = '0'
          if (val !== null) {
            rowSum += val
            rowCnt++
          }
        })

        const cSum = row.getCell(19)
        cSum.value = { formula: `IF(COUNT(H${r}:R${r})=0,"",SUM(H${r}:R${r}))`, result: rowCnt > 0 ? rowSum : '' }
        cSum.font = { name: 'Times New Roman', size: 11 }
        cSum.alignment = { horizontal: 'center', vertical: 'middle' }
        cSum.border = THIN_BLACK_BORDER
        cSum.numFmt = '#,##0'

        const cAvg = row.getCell(20)
        cAvg.value = { formula: `IF(COUNT(H${r}:R${r})=0,"",AVERAGE(H${r}:R${r}))`, result: rowCnt > 0 ? rowSum / rowCnt : '' }
        cAvg.font = { name: 'Times New Roman', size: 11 }
        cAvg.alignment = { horizontal: 'center', vertical: 'middle' }
        cAvg.border = THIN_BLACK_BORDER
        cAvg.numFmt = excelDecFmt
      })

      const lastDataRow = firstDataRow + gradeStudents.length - 1
      wsG.autoFilter = `C7:T${lastDataRow}`
      addLessThanKkmConditionalFormatting(wsG, `H${firstDataRow}:R${lastDataRow}`, kkm)

      const stats = writeFooterStatsBlock(wsG, {
        firstDataRow,
        lastDataRow,
        totalStudents: gradeStudents.length,
        kkm,
        startMapelCol: 8,
        endMapelCol: 18,
        totalCol: 19,
        avgCol: 20
      })

      chartSpecs.push({
        sheetName: gSheetName,
        title: `RATA-RATA NILAI RAPOR KELAS ${grade} (SEMESTER ${semNo})`,
        catFormula: `'${gSheetName}'!$H$${stats.rowChartHead}:$R$${stats.rowChartHead}`,
        valFormula: `'${gSheetName}'!$H$${stats.rowChartVal}:$R$${stats.rowChartVal}`,
        categories: officialSubjects.map((s) => s.gradeHeader),
        values: stats.subjectAvgs,
        fromCol: 6,
        fromRow: stats.rowChartVal + 2,
        toCol: 17,
        toRow: stats.rowChartVal + 16,
        barColorHex: 'C0504D'
      })

      gradeMeta[grade] = {
        sheetName: gSheetName,
        ...stats,
        orderedStudents: gradeStudents.map((g) => g.student),
        rowByNisn
      }
    }
  }

  // ── 3. SHEET CHART S${semNo} ───────────────────────────────────────────────
  const chartSheetName = `CHART S${semNo}`
  bumpProgress(`Menyusun sheet ${chartSheetName}...`)
  const wsChart = wb.addWorksheet(chartSheetName, {
    properties: { tabColor: { argb: 'FFFF7C80' }, defaultRowHeight: 15 },
    views: [{ showGridLines: true, zoomScale: 85 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      horizontalCentered: true,
      verticalCentered: false
    }
  })

  wsChart.getColumn(1).width = 2
  wsChart.getColumn(2).width = 6.4
  wsChart.getColumn(3).width = 28.3
  for (let c = 4; c <= 14; c++) wsChart.getColumn(c).width = 10.2
  wsChart.getColumn(15).width = 12.7

  sortedGrades.forEach((grade, gIdx) => {
    const meta = gradeMeta[grade]
    if (!meta) return
    const baseRow = 3 + gIdx * 32

    wsChart.mergeCells(`C${baseRow}:O${baseRow}`)
    wsChart.getCell(`C${baseRow}`).value = `GRAFIK CAPAIAN HASIL BELAJAR SEMESTER ${semNo}`
    wsChart.getCell(`C${baseRow}`).font = { name: 'Calibri', size: 12, bold: true }
    wsChart.getCell(`C${baseRow}`).alignment = { horizontal: 'center', vertical: 'middle' }
    wsChart.getRow(baseRow).height = 18

    wsChart.mergeCells(`C${baseRow + 1}:O${baseRow + 1}`)
    wsChart.getCell(`C${baseRow + 1}`).value = `SMP BUDI MULIA JAKARTA TAHUN AJARAN ${tahunAjaran}`
    wsChart.getCell(`C${baseRow + 1}`).font = { name: 'Calibri', size: 12, bold: true }
    wsChart.getCell(`C${baseRow + 1}`).alignment = { horizontal: 'center', vertical: 'middle' }
    wsChart.getRow(baseRow + 1).height = 18

    const rBadge = baseRow + 3
    wsChart.getRow(rBadge).height = 28
    const cBadge = wsChart.getCell(`C${rBadge}`)
    cBadge.value = `KELAS ${grade}`
    cBadge.font = { name: 'Calibri', size: 12, bold: true }
    cBadge.fill = FILL_CHART_ORANGE
    cBadge.alignment = { horizontal: 'center', vertical: 'middle' }
    cBadge.border = THIN_BLACK_BORDER

    const rHead = baseRow + 4
    const rVal = baseRow + 5
    wsChart.getRow(rHead).height = 30.75
    wsChart.getRow(rVal).height = 36.75

    const hLeft = wsChart.getCell(`C${rHead}`)
    hLeft.value = 'Mata Pelajaran'
    hLeft.font = { name: 'Calibri', size: 11, bold: true }
    hLeft.alignment = { vertical: 'middle' }
    hLeft.border = THIN_BLACK_BORDER

    const vLeft = wsChart.getCell(`C${rVal}`)
    vLeft.value = 'HASIL CAPAIAN PEMBELAJARAN'
    vLeft.font = { name: 'Calibri', size: 11, bold: true }
    vLeft.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true }
    vLeft.border = THIN_BLACK_BORDER

    officialSubjects.forEach((subj, si) => {
      const targetCol = 4 + si
      const srcColL = colLetter(8 + si)
      const avgVal = meta.subjectAvgs[si] ?? 0

      const hc = wsChart.getRow(rHead).getCell(targetCol)
      hc.value = { formula: `'${meta.sheetName}'!${srcColL}${meta.rowChartHead}`, result: subj.gradeHeader }
      hc.font = { name: 'Calibri', size: 10, bold: true }
      hc.alignment = { horizontal: 'center', vertical: 'top', wrapText: true }
      hc.border = THIN_BLACK_BORDER

      const vc = wsChart.getRow(rVal).getCell(targetCol)
      vc.value = { formula: `'${meta.sheetName}'!${srcColL}${meta.rowChartVal}`, result: avgVal }
      vc.font = { name: 'Calibri', size: 11, bold: true }
      vc.alignment = { horizontal: 'center', vertical: 'middle' }
      vc.border = THIN_BLACK_BORDER
      vc.numFmt = '0.00'
    })

    const rTotalHead = wsChart.getCell(`O${rHead}`)
    rTotalHead.value = 'RERATA\nRAPOR'
    rTotalHead.font = { name: 'Calibri', size: 11, bold: true }
    rTotalHead.alignment = { horizontal: 'center', vertical: 'top', wrapText: true }
    rTotalHead.border = THIN_BLACK_BORDER

    const overallAvg = meta.subjectAvgs.length > 0 ? meta.subjectAvgs.reduce((a, b) => a + b, 0) / meta.subjectAvgs.length : 0
    const rTotalVal = wsChart.getCell(`O${rVal}`)
    rTotalVal.value = { formula: `IF(COUNT(D${rVal}:N${rVal})=0,"",AVERAGE(D${rVal}:N${rVal}))`, result: overallAvg }
    rTotalVal.font = { name: 'Calibri', size: 12, bold: true }
    rTotalVal.alignment = { horizontal: 'center', vertical: 'middle' }
    rTotalVal.border = THIN_BLACK_BORDER
    rTotalVal.numFmt = '0.00'

    chartSpecs.push({
      sheetName: chartSheetName,
      title: `GRAFIK CAPAIAN HASIL BELAJAR KELAS ${grade} SEMESTER ${semNo}`,
      catFormula: `'${chartSheetName}'!$D$${rHead}:$N$${rHead}`,
      valFormula: `'${chartSheetName}'!$D$${rVal}:$N$${rVal}`,
      categories: officialSubjects.map((s) => s.gradeHeader),
      values: meta.subjectAvgs,
      fromCol: 2,
      fromRow: rVal + 1,
      toCol: 14,
      toRow: rVal + 17,
      barColorHex: '4BACC6'
    })

    wsChart.getCell(`K${baseRow + 23}`).value = `Jakarta, ${todayStr}`
    wsChart.getCell(`K${baseRow + 24}`).value = 'Waka Kurikulum'
    wsChart.getCell(`K${baseRow + 27}`).value = wakaNama
    wsChart.getCell(`K${baseRow + 27}`).font = { name: 'Calibri', size: 11, bold: true }
  })

  // ── 4. SHEET Rekap Rapor ───────────────────────────────────────────────────
  bumpProgress('Menyusun sheet Rekap Rapor...')
  const wsRekap = wb.addWorksheet('Rekap Rapor', {
    properties: { defaultRowHeight: 15 },
    views: [{ showGridLines: true, zoomScale: 90 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 1
    }
  })

  wsRekap.getColumn(1).width = 1.5
  wsRekap.getColumn(2).width = 3.9
  wsRekap.getColumn(3).width = 4.9
  wsRekap.getColumn(4).width = 27
  ;[5, 10, 15].forEach((c) => { wsRekap.getColumn(c).width = 8.6 })
  for (const c of [6, 7, 8, 9, 11, 12, 13, 14, 16, 17, 18, 19]) {
    wsRekap.getColumn(c).width = 6.9
  }

  wsRekap.getRow(3).height = 18.75
  wsRekap.getRow(4).height = 18.75
  wsRekap.getRow(5).height = 18.75

  wsRekap.mergeCells('C3:S3')
  wsRekap.getCell('C3').value = `LAPORAN REKAPITULASI NILAI RAPOR SEMESTER ${semNo}`
  wsRekap.mergeCells('C4:S4')
  wsRekap.getCell('C4').value = `TAHUN AJARAN ${tahunAjaran}`
  wsRekap.mergeCells('C5:S5')
  wsRekap.getCell('C5').value = 'SMP BUDI MULIA'
  for (const r of [3, 4, 5]) {
    wsRekap.getCell(`C${r}`).font = { name: 'Times New Roman', size: 14, bold: true }
    wsRekap.getCell(`C${r}`).alignment = { horizontal: 'center', vertical: 'middle' }
  }

  ;[
    { row: 7, label: 'SEMESTER', val: `: ${semNo}` },
    { row: 8, label: 'KELAS', val: ': VII, VIII, & IX' },
    { row: 9, label: 'KURIKULUM', val: ': KURIKULUM MERDEKA' },
    { row: 10, label: 'KKTP', val: `: ${kkm}` }
  ].forEach((inf) => {
    wsRekap.getCell(`C${inf.row}`).value = inf.label
    wsRekap.getCell(`C${inf.row}`).font = { name: 'Times New Roman', size: 11, bold: true }
    wsRekap.getCell(`E${inf.row}`).value = inf.val
    wsRekap.getCell(`E${inf.row}`).font = { name: 'Times New Roman', size: 11, bold: true }
  })

  wsRekap.getRow(13).height = 36
  wsRekap.mergeCells('C12:C14')
  wsRekap.getCell('C12').value = 'NO'
  applyRangeStyle(wsRekap, 12, 3, 14, 3, {
    border: THIN_BLACK_BORDER,
    font: { name: 'Times New Roman', size: 11, bold: true },
    alignment: { horizontal: 'center', vertical: 'middle' }
  })

  wsRekap.mergeCells('D12:D14')
  wsRekap.getCell('D12').value = 'BIDANG STUDI'
  applyRangeStyle(wsRekap, 12, 4, 14, 4, {
    border: THIN_BLACK_BORDER,
    font: { name: 'Times New Roman', size: 11, bold: true },
    alignment: { horizontal: 'center', vertical: 'middle' }
  })

  GRADE_DISPLAY_META.forEach((gm, gi) => {
    const cStart = 5 + gi * 5
    const cEnd = cStart + 4
    const fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: gm.headerFill } }

    wsRekap.mergeCells(`${colLetter(cStart)}12:${colLetter(cEnd)}12`)
    wsRekap.getCell(`${colLetter(cStart)}12`).value = gm.title
    applyRangeStyle(wsRekap, 12, cStart, 12, cEnd, {
      border: THIN_BLACK_BORDER,
      fill,
      font: { name: 'Times New Roman', size: 10, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })

    wsRekap.getCell(`${colLetter(cStart)}13`).value = 'JUMLAH PESERTA'
    wsRekap.getCell(`${colLetter(cStart)}13`).font = { name: 'Times New Roman', size: 9, bold: true, italic: true }
    wsRekap.getCell(`${colLetter(cStart)}13`).fill = fill
    wsRekap.getCell(`${colLetter(cStart)}13`).alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    wsRekap.getCell(`${colLetter(cStart)}13`).border = THIN_BLACK_BORDER

    wsRekap.mergeCells(`${colLetter(cStart + 1)}13:${colLetter(cStart + 3)}13`)
    wsRekap.getCell(`${colLetter(cStart + 1)}13`).value = 'NILAI'
    applyRangeStyle(wsRekap, 13, cStart + 1, 13, cStart + 3, {
      border: THIN_BLACK_BORDER,
      fill,
      font: { name: 'Times New Roman', size: 10, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })

    wsRekap.getCell(`${colLetter(cStart + 4)}13`).value = 'KTT'
    wsRekap.getCell(`${colLetter(cStart + 4)}13`).font = { name: 'Times New Roman', size: 10, bold: true }
    wsRekap.getCell(`${colLetter(cStart + 4)}13`).fill = fill
    wsRekap.getCell(`${colLetter(cStart + 4)}13`).alignment = { horizontal: 'center', vertical: 'middle' }
    wsRekap.getCell(`${colLetter(cStart + 4)}13`).border = THIN_BLACK_BORDER

    ;[gm.title, 'TT', 'TR', 'RR', '(%)'].forEach((subLbl, idx) => {
      const cell = wsRekap.getRow(14).getCell(cStart + idx)
      cell.value = subLbl
      cell.fill = fill
      cell.font = { name: 'Times New Roman', size: idx === 0 ? 9 : 10, bold: true, italic: idx === 0 }
      cell.alignment = { horizontal: 'center', vertical: 'middle' }
      cell.border = THIN_BLACK_BORDER
    })
  })

  officialSubjects.forEach((subj, si) => {
    const r = 15 + si
    wsRekap.getRow(r).height = 36

    const cNo = wsRekap.getCell(`C${r}`)
    cNo.value = si + 1
    cNo.font = { name: 'Times New Roman', size: 11 }
    cNo.alignment = { horizontal: 'center', vertical: 'middle' }
    cNo.border = THIN_BLACK_BORDER

    const cName = wsRekap.getCell(`D${r}`)
    cName.value = subj.fullName
    cName.font = { name: 'Times New Roman', size: 11 }
    cName.alignment = { vertical: 'middle', wrapText: true }
    cName.border = THIN_BLACK_BORDER

    const srcColL = colLetter(8 + si)
    GRADE_DISPLAY_META.forEach((gm, gi) => {
      const cBase = 5 + gi * 5
      const meta = gradeMeta[gm.grade]
      if (!meta) {
        for (let k = 0; k < 5; k++) {
          const cell = wsRekap.getRow(r).getCell(cBase + k)
          cell.value = '-'
          cell.font = { name: 'Times New Roman', size: 10 }
          cell.alignment = { horizontal: 'center', vertical: 'middle' }
          cell.border = THIN_BLACK_BORDER
        }
        return
      }

      const cells = [
        { val: meta.studentCount, fmt: '0', bold: false },
        { val: { formula: `'${meta.sheetName}'!${srcColL}${meta.rowMax}`, result: meta.subjectMax[si] ?? 0 }, fmt: '0', bold: false },
        { val: { formula: `'${meta.sheetName}'!${srcColL}${meta.rowMin}`, result: meta.subjectMin[si] ?? 0 }, fmt: '0', bold: false },
        { val: { formula: `'${meta.sheetName}'!${srcColL}${meta.rowAvg}`, result: meta.subjectAvgs[si] ?? 0 }, fmt: '0.00', bold: false },
        { val: { formula: `'${meta.sheetName}'!${srcColL}${meta.rowTuntasPct}`, result: meta.subjectTuntasPct[si] ?? 0 }, fmt: '0.00', bold: true }
      ]
      cells.forEach((spec, k) => {
        const cell = wsRekap.getRow(r).getCell(cBase + k)
        cell.value = spec.val
        cell.numFmt = spec.fmt
        cell.font = { name: 'Times New Roman', size: 10, bold: spec.bold }
        cell.alignment = { horizontal: 'center', vertical: 'middle' }
        cell.border = THIN_BLACK_BORDER
      })
    })
  })

  // Footer Keterangan + Signature Block
  const rKet = 28
  wsRekap.getCell(`C${rKet}`).value = 'Keterangan'
  wsRekap.getCell(`C${rKet}`).font = { name: 'Times New Roman', size: 11 }
  ;[
    ['TT', ': Tertinggi'],
    ['TR', ': Terendah'],
    ['RR', ': Rerata'],
    ['KTT', ': Ketuntasan (diisi persentase)']
  ].forEach(([code, desc], idx) => {
    const r = rKet + 2 + idx
    wsRekap.getCell(`C${r}`).value = code
    wsRekap.getCell(`C${r}`).font = { name: 'Times New Roman', size: 11 }
    wsRekap.getCell(`D${r}`).value = desc
    wsRekap.getCell(`D${r}`).font = { name: 'Times New Roman', size: 11 }
  })

  wsRekap.getCell(`L${rKet}`).value = 'Mengetahui,'
  wsRekap.getCell(`L${rKet + 1}`).value = 'Kepala SMP Budi Mulia,'
  wsRekap.getCell(`L${rKet + 5}`).value = kepalaSekolah
  wsRekap.getCell(`L${rKet + 5}`).font = { name: 'Times New Roman', size: 11, bold: true }

  wsRekap.getCell(`P${rKet}`).value = `Jakarta, ${todayStr}`
  wsRekap.getCell(`P${rKet + 1}`).value = 'Wakil Kurikulum'
  wsRekap.getCell(`P${rKet + 5}`).value = wakaNama
  wsRekap.getCell(`P${rKet + 5}`).font = { name: 'Times New Roman', size: 11, bold: true }

  // ── 5. SHEETS SEM 1-2 KLS${grade} ──────────────────────────────────────────
  for (const grade of sortedGrades) {
    const meta = gradeMeta[grade]
    if (!meta || meta.orderedStudents.length === 0) continue

    const tabColor = GRADE_TAB_COLORS[grade] || 'FF92D050'
    const sem12SheetName = `SEM 1-2 KLS${grade}`.slice(0, 31)
    bumpProgress(`Menyusun sheet ${sem12SheetName}...`)

    const wsS = wb.addWorksheet(sem12SheetName, {
      properties: { tabColor: { argb: tabColor }, defaultRowHeight: 15 },
      views: [{ state: 'frozen', xSplit: 6, ySplit: 11, showGridLines: true, zoomScale: 85 }],
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        printTitlesRow: '7:11'
      }
    })

    wsS.getColumn(1).width = 1.43
    wsS.getColumn(2).width = 3.57
    wsS.getColumn(3).width = 4.4
    wsS.getColumn(4).width = 13.1
    wsS.getColumn(5).width = 11.5
    wsS.getColumn(6).width = 25
    wsS.getColumn(7).width = 10
    for (let c = 8; c <= 40; c++) wsS.getColumn(c).width = 6.1
    for (let c = 41; c <= 47; c++) wsS.getColumn(c).width = 8.4

    addKopAndLogo(wsS, wb, logoImageId, {
      subtitle: 'Nilai Rapor Semester 1 & 2',
      tpDisplay,
      titleCol: 9
    })

    for (let r = 7; r <= 11; r++) wsS.getRow(r).height = 18
    ;[
      { col: 3, text: 'No' },
      { col: 4, text: 'NISN' },
      { col: 5, text: 'NIS' },
      { col: 6, text: `Nama Peserta Didik\nKelas ${grade}` },
      { col: 7, text: 'Kelas' }
    ].forEach((h) => {
      const L = colLetter(h.col)
      wsS.mergeCells(`${L}7:${L}11`)
      wsS.getCell(`${L}7`).value = h.text
      applyRangeStyle(wsS, 7, h.col, 11, h.col, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 11 },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
      })
    })

    // 11 subjects x 3 cols: H..AN (cols 8..40)
    const subjectColInfos = []
    officialSubjects.forEach((subj, si) => {
      const c1 = 8 + si * 3
      const c2 = c1 + 1
      const c3 = c1 + 2
      const L1 = colLetter(c1)
      const L2 = colLetter(c2)
      const L3 = colLetter(c3)
      subjectColInfos.push({ subj, si, c1, c2, c3, L1, L2, L3, srcColL: colLetter(8 + si) })

      wsS.mergeCells(`${L1}7:${L3}8`)
      wsS.getCell(`${L1}7`).value = subj.sem12Header
      applyRangeStyle(wsS, 7, c1, 8, c3, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 9, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
      })

      wsS.mergeCells(`${L1}9:${L2}9`)
      wsS.getCell(`${L1}9`).value = 'SEMESTER'
      applyRangeStyle(wsS, 9, c1, 9, c2, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 8, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle' }
      })

      wsS.mergeCells(`${L3}9:${L3}10`)
      wsS.getCell(`${L3}9`).value = 'RTRT'
      applyRangeStyle(wsS, 9, c3, 10, c3, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 8, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle' }
      })

      ;[1, 2].forEach((sn, k) => {
        const cell = wsS.getRow(10).getCell(c1 + k)
        cell.value = sn
        cell.fill = FILL_YELLOW
        cell.font = { name: 'Times New Roman', size: 11, bold: true }
        cell.alignment = { horizontal: 'center', vertical: 'middle' }
        cell.border = THIN_BLACK_BORDER
      })

      wsS.getRow(11).getCell(c1).value = 'NR'
      wsS.getRow(11).getCell(c2).value = 'NR'
      wsS.getRow(11).getCell(c3).value = kkm
      applyRangeStyle(wsS, 11, c1, 11, c3, {
        border: THIN_BLACK_BORDER,
        fill: FILL_GREEN,
        font: { name: 'Times New Roman', size: 11, bold: true },
        alignment: { horizontal: 'center', vertical: 'middle' }
      })
    })

    // Summary cols AO..AU (41..47)
    wsS.mergeCells('AO7:AP8')
    wsS.getCell('AO7').value = 'JUMLAH NILAI'
    applyRangeStyle(wsS, 7, 41, 8, 42, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 9, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
    })
    wsS.mergeCells('AO9:AP9')
    wsS.getCell('AO9').value = 'SEMESTER'
    applyRangeStyle(wsS, 9, 41, 9, 42, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 8, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })
    wsS.getCell('AO10').value = 1
    wsS.getCell('AP10').value = 2
    applyRangeStyle(wsS, 10, 41, 10, 42, {
      border: THIN_BLACK_BORDER,
      fill: FILL_YELLOW,
      font: { name: 'Times New Roman', size: 11, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })

    wsS.mergeCells('AQ7:AQ10')
    wsS.getCell('AQ7').value = 'Jumlah Nilai SEM 1&2'
    applyRangeStyle(wsS, 7, 43, 10, 43, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 9, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
    })

    wsS.mergeCells('AR7:AS8')
    wsS.getCell('AR7').value = 'RERATA NILAI'
    applyRangeStyle(wsS, 7, 44, 8, 45, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 9, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true }
    })
    wsS.mergeCells('AR9:AS9')
    wsS.getCell('AR9').value = 'SEMESTER'
    applyRangeStyle(wsS, 9, 44, 9, 45, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 8, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })
    wsS.getCell('AR10').value = 1
    wsS.getCell('AS10').value = 2
    applyRangeStyle(wsS, 10, 44, 10, 45, {
      border: THIN_BLACK_BORDER,
      fill: FILL_YELLOW,
      font: { name: 'Times New Roman', size: 11, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })

    wsS.mergeCells('AT7:AT10')
    wsS.getCell('AT7').value = 'RATA-RATA SEM 1&2'
    applyRangeStyle(wsS, 7, 46, 10, 46, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 9, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true, textRotation: 90 }
    })

    wsS.mergeCells('AU7:AU10')
    wsS.getCell('AU7').value = 'SELISIH SM2-SM1'
    applyRangeStyle(wsS, 7, 47, 10, 47, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 9, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true, textRotation: 90 }
    })

    applyRangeStyle(wsS, 11, 41, 11, 47, {
      border: THIN_BLACK_BORDER,
      fill: FILL_GREEN,
      font: { name: 'Times New Roman', size: 11, bold: true }
    })

    // Student rows on SEM 1-2
    const firstDataRow = 12
    meta.orderedStudents.forEach((s, idx) => {
      const r = firstDataRow + idx
      const row = wsS.getRow(r)
      row.height = 20.25
      const nisn = String(s.nisn || '').trim()
      const otherStudent = otherSemByNisn[nisn] || null

      row.getCell(3).value = idx + 1
      row.getCell(4).value = { formula: `'${meta.sheetName}'!D${r}`, result: nisn }
      row.getCell(5).value = { formula: `'${meta.sheetName}'!E${r}`, result: formatNisValue(s.nipd) }
      row.getCell(6).value = { formula: `'${meta.sheetName}'!F${r}`, result: s.nama || '-' }
      row.getCell(7).value = { formula: `'${meta.sheetName}'!G${r}`, result: s.kelas || '' }

      for (let c = 3; c <= 7; c++) {
        const cell = row.getCell(c)
        cell.font = { name: 'Times New Roman', size: 11 }
        cell.alignment = { horizontal: c === 6 ? 'left' : 'center', vertical: 'middle' }
        cell.border = THIN_BLACK_BORDER
        if (c === 4) cell.numFmt = '@'
      }

      let sum1 = 0, cnt1 = 0
      let sum2 = 0, cnt2 = 0

      subjectColInfos.forEach(({ subj, si, c1, c2, c3, L1, L2, srcColL }) => {
        const curRaw = subj.mapelId ? s.mapelScores?.[subj.mapelId] : null
        const curVal = curRaw !== null && curRaw !== undefined && !Number.isNaN(Number(curRaw)) ? Number(curRaw) : null

        const otherSubjId = otherOtherMapelLookup[si]?.mapelId
        const otherRaw = otherStudent && otherSubjId ? otherStudent.mapelScores?.[otherSubjId] : null
        const otherVal = otherRaw !== null && otherRaw !== undefined && !Number.isNaN(Number(otherRaw)) ? Number(otherRaw) : null

        const val1 = semNo === 1 ? curVal : otherVal
        const val2 = semNo === 2 ? curVal : otherVal

        const cell1 = row.getCell(c1)
        const cell2 = row.getCell(c2)
        if (semNo === 1) {
          cell1.value = val1 !== null ? { formula: `'${meta.sheetName}'!${srcColL}${r}`, result: val1 } : null
          cell2.value = val2
        } else {
          cell1.value = val1
          cell2.value = val2 !== null ? { formula: `'${meta.sheetName}'!${srcColL}${r}`, result: val2 } : null
        }

        const rtrtVals = [val1, val2].filter((v) => v !== null)
        const rtrtRes = rtrtVals.length > 0 ? rtrtVals.reduce((a, b) => a + b, 0) / rtrtVals.length : ''
        const cell3 = row.getCell(c3)
        cell3.value = { formula: `IF(COUNT(${L1}${r}:${L2}${r})=0,"",AVERAGE(${L1}${r}:${L2}${r}))`, result: rtrtRes }

        ;[cell1, cell2, cell3].forEach((cell) => {
          cell.font = { name: 'Times New Roman', size: 12 }
          cell.alignment = { horizontal: 'center', vertical: 'middle' }
          cell.border = THIN_BLACK_BORDER
          cell.numFmt = '0'
        })

        if (val1 !== null) { sum1 += val1; cnt1++ }
        if (val2 !== null) { sum2 += val2; cnt2++ }
      })

      const sem1Refs = subjectColInfos.map((sc) => `${sc.L1}${r}`).join(',')
      const sem2Refs = subjectColInfos.map((sc) => `${sc.L2}${r}`).join(',')

      const cAO = row.getCell(41)
      cAO.value = { formula: `IF(COUNT(${sem1Refs})=0,"",SUM(${sem1Refs}))`, result: cnt1 > 0 ? sum1 : '' }
      cAO.numFmt = '#,##0'

      const cAP = row.getCell(42)
      cAP.value = { formula: `IF(COUNT(${sem2Refs})=0,"",SUM(${sem2Refs}))`, result: cnt2 > 0 ? sum2 : '' }
      cAP.numFmt = '#,##0'

      const totalBoth = (cnt1 > 0 ? sum1 : 0) + (cnt2 > 0 ? sum2 : 0)
      const cAQ = row.getCell(43)
      cAQ.value = { formula: `IF(COUNT(AO${r}:AP${r})=0,"",SUM(AO${r}:AP${r}))`, result: (cnt1 > 0 || cnt2 > 0) ? totalBoth : '' }
      cAQ.numFmt = '#,##0'

      const avg1 = cnt1 > 0 ? sum1 / cnt1 : ''
      const avg2 = cnt2 > 0 ? sum2 / cnt2 : ''
      const cAR = row.getCell(44)
      cAR.value = { formula: `IF(COUNT(${sem1Refs})=0,"",AVERAGE(${sem1Refs}))`, result: avg1 }
      cAR.numFmt = excelDecFmt

      const cAS = row.getCell(45)
      cAS.value = { formula: `IF(COUNT(${sem2Refs})=0,"",AVERAGE(${sem2Refs}))`, result: avg2 }
      cAS.numFmt = excelDecFmt

      const bothAvgs = [avg1, avg2].filter((v) => v !== '')
      const avgBoth = bothAvgs.length > 0 ? bothAvgs.reduce((a, b) => a + b, 0) / bothAvgs.length : ''
      const cAT = row.getCell(46)
      cAT.value = { formula: `IF(COUNT(AR${r}:AS${r})=0,"",AVERAGE(AR${r}:AS${r}))`, result: avgBoth }
      cAT.numFmt = excelDecFmt

      const diffRes = cnt1 > 0 && cnt2 > 0 ? sum2 - sum1 : ''
      const cAU = row.getCell(47)
      cAU.value = { formula: `IF(OR(AO${r}="",AP${r}=""),"",AP${r}-AO${r})`, result: diffRes }
      cAU.numFmt = '#,##0'

      for (let c = 41; c <= 47; c++) {
        const cell = row.getCell(c)
        cell.font = { name: 'Times New Roman', size: 11 }
        cell.alignment = { horizontal: 'center', vertical: 'middle' }
        cell.border = THIN_BLACK_BORDER
      }
    })

    const lastDataRow = firstDataRow + meta.orderedStudents.length - 1
    wsS.autoFilter = `C7:AU${lastDataRow}`
    addLessThanKkmConditionalFormatting(wsS, `H${firstDataRow}:AN${lastDataRow}`, kkm)

    // Footer rows for SEM 1-2 KLS${grade} across H..AU (8..47)
    const sep1Row = lastDataRow + 1
    const jumlahRow = sep1Row + 1
    const maxRow = jumlahRow + 1
    const minRow = maxRow + 1
    const avgRow = minRow + 1
    const sep2Row = avgRow + 1
    const tuntasCntRow = sep2Row + 1
    const tuntasPctRow = tuntasCntRow + 1
    const tidakCntRow = tuntasPctRow + 1
    const tidakPctRow = tidakCntRow + 1

    wsS.getRow(sep1Row).height = 9.95
    applyRangeStyle(wsS, sep1Row, 3, sep1Row, 47, { border: THIN_BLACK_BORDER, fill: FILL_YELLOW })

    ;[
      { row: jumlahRow, label: 'JUMLAH', fmt: '#,##0', fn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",SUM(${L}${firstDataRow}:${L}${lastDataRow}))` },
      { row: maxRow, label: 'TERTINGGI', fmt: '0', fn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",MAX(${L}${firstDataRow}:${L}${lastDataRow}))` },
      { row: minRow, label: 'TERENDAH', fmt: '0', fn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",MIN(${L}${firstDataRow}:${L}${lastDataRow}))` },
      { row: avgRow, label: 'RATA - RATA', fmt: '0.00', fn: (L) => `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",AVERAGE(${L}${firstDataRow}:${L}${lastDataRow}))` }
    ].forEach((sp) => {
      wsS.getRow(sp.row).height = 21
      wsS.mergeCells(`C${sp.row}:G${sp.row}`)
      wsS.getCell(`C${sp.row}`).value = sp.label
      applyRangeStyle(wsS, sp.row, 3, sp.row, 7, {
        border: THIN_BLACK_BORDER,
        font: { name: 'Times New Roman', size: 11 },
        alignment: { horizontal: 'center', vertical: 'middle' }
      })
      for (let c = 8; c <= 47; c++) {
        const L = colLetter(c)
        const vals = []
        for (let rr = firstDataRow; rr <= lastDataRow; rr++) {
          const raw = wsS.getRow(rr).getCell(c).value
          const num = typeof raw === 'object' && raw !== null ? raw.result : raw
          if (typeof num === 'number' && !Number.isNaN(num)) vals.push(num)
        }
        let res = ''
        if (vals.length > 0) {
          if (sp.row === jumlahRow) res = vals.reduce((a, b) => a + b, 0)
          else if (sp.row === maxRow) res = Math.max(...vals)
          else if (sp.row === minRow) res = Math.min(...vals)
          else res = vals.reduce((a, b) => a + b, 0) / vals.length
        }
        const cell = wsS.getRow(sp.row).getCell(c)
        cell.value = { formula: sp.fn(L), result: res }
        cell.font = { name: 'Times New Roman', size: 10 }
        cell.alignment = { horizontal: 'center', vertical: 'middle' }
        cell.border = THIN_BLACK_BORDER
        cell.numFmt = sp.fmt
      }
    })

    wsS.getRow(sep2Row).height = 9
    wsS.mergeCells(`C${sep2Row}:G${sep2Row}`)
    applyRangeStyle(wsS, sep2Row, 3, sep2Row, 47, { border: THIN_BLACK_BORDER, fill: FILL_SEP_BEIGE })

    wsS.getRow(tuntasCntRow).height = 21
    wsS.getRow(tuntasPctRow).height = 21
    wsS.mergeCells(`C${tuntasCntRow}:G${tuntasPctRow}`)
    wsS.getCell(`C${tuntasCntRow}`).value = 'TUNTAS (%)'
    applyRangeStyle(wsS, tuntasCntRow, 3, tuntasPctRow, 7, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 11 },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })

    wsS.getRow(tidakCntRow).height = 21
    wsS.getRow(tidakPctRow).height = 21
    wsS.mergeCells(`C${tidakCntRow}:G${tidakPctRow}`)
    wsS.getCell(`C${tidakCntRow}`).value = 'TIDAK TUNTAS (%)'
    applyRangeStyle(wsS, tidakCntRow, 3, tidakPctRow, 7, {
      border: THIN_BLACK_BORDER,
      font: { name: 'Times New Roman', size: 11 },
      alignment: { horizontal: 'center', vertical: 'middle' }
    })

    for (let c = 8; c <= 40; c++) {
      const L = colLetter(c)
      const vals = []
      for (let rr = firstDataRow; rr <= lastDataRow; rr++) {
        const raw = wsS.getRow(rr).getCell(c).value
        const num = typeof raw === 'object' && raw !== null ? raw.result : raw
        if (typeof num === 'number' && !Number.isNaN(num)) vals.push(num)
      }
      const nFilled = vals.length
      const tuntasCnt = vals.filter((v) => v >= kkm).length
      const tidakCnt = nFilled - tuntasCnt
      const tuntasPct = nFilled > 0 ? (tuntasCnt / nFilled) * 100 : 0
      const tidakPct = nFilled > 0 ? (tidakCnt / nFilled) * 100 : 0

      const cTC = wsS.getRow(tuntasCntRow).getCell(c)
      cTC.value = { formula: `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",COUNTIF(${L}${firstDataRow}:${L}${lastDataRow},">=${kkm}"))`, result: nFilled > 0 ? tuntasCnt : '' }
      cTC.font = { name: 'Times New Roman', size: 10 }
      cTC.alignment = { horizontal: 'center', vertical: 'middle' }
      cTC.border = THIN_BLACK_BORDER
      cTC.numFmt = '0'

      const cTP = wsS.getRow(tuntasPctRow).getCell(c)
      cTP.value = { formula: `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",(${L}${tuntasCntRow}/COUNT(${L}${firstDataRow}:${L}${lastDataRow}))*100)`, result: nFilled > 0 ? tuntasPct : '' }
      cTP.font = { name: 'Times New Roman', size: 11, bold: true }
      cTP.alignment = { horizontal: 'center', vertical: 'middle' }
      cTP.border = THIN_BLACK_BORDER
      cTP.numFmt = '0.00'

      const cNC = wsS.getRow(tidakCntRow).getCell(c)
      cNC.value = { formula: `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",COUNT(${L}${firstDataRow}:${L}${lastDataRow})-${L}${tuntasCntRow})`, result: nFilled > 0 ? tidakCnt : '' }
      cNC.font = { name: 'Times New Roman', size: 10 }
      cNC.alignment = { horizontal: 'center', vertical: 'middle' }
      cNC.border = THIN_BLACK_BORDER
      cNC.numFmt = '0'

      const cNP = wsS.getRow(tidakPctRow).getCell(c)
      cNP.value = { formula: `IF(COUNT(${L}${firstDataRow}:${L}${lastDataRow})=0,"",(${L}${tidakCntRow}/COUNT(${L}${firstDataRow}:${L}${lastDataRow}))*100)`, result: nFilled > 0 ? tidakPct : '' }
      cNP.font = { name: 'Times New Roman', size: 10 }
      cNP.alignment = { horizontal: 'center', vertical: 'middle' }
      cNP.border = THIN_BLACK_BORDER
      cNP.numFmt = '0.00'
    }

    for (const r of [tuntasCntRow, tuntasPctRow, tidakCntRow, tidakPctRow]) {
      applyRangeStyle(wsS, r, 41, r, 47, {
        border: THIN_BLACK_BORDER,
        alignment: { horizontal: 'center', vertical: 'middle' }
      })
    }
  }

  if (onProgress) onProgress('Menambahkan grafik capaian ke file Excel...', 94)
  const rawBuffer = await wb.xlsx.writeBuffer()
  const finalBytes = await injectNativeExcelCharts(rawBuffer, chartSpecs)
  return finalBytes
}

/**
 * Wrapper browser untuk mengunduh file Leger Resmi Sekolah (format identik template resmi, Mandarin digabung ke mapel).
 */
export async function exportOfficialSchoolLegerExcel({ dataset, activeTa, decimalPlaces = 2, onProgress }) {
  if (!dataset || !dataset.studentRows || dataset.studentRows.length === 0) {
    throw new Error('Data Master Leger belum tersedia.')
  }

  let logoBuffer = null
  try {
    if (typeof fetch === 'function') {
      const res = await fetch('/logo_smp_budi_mulia.png')
      if (res.ok) logoBuffer = await res.arrayBuffer()
    }
  } catch (e) {
    console.warn('[OfficialLeger] Logo tidak ditemukan, lanjut tanpa logo:', e)
  }

  let otherSemDataset = null
  if (dataset.compareSemesterId) {
    try {
      if (onProgress) onProgress('Memuat data semester pembanding untuk sheet SEM 1-2...', 10)
      otherSemDataset = await loadMasterLegerDataset({
        semesterId: dataset.compareSemesterId,
        activeTa: activeTa || (dataset.tahunAjaranId ? { id: dataset.tahunAjaranId, nama: dataset.tahunAjaran } : null),
        kkm: dataset.kkm || 75
      })
    } catch (e) {
      console.warn('[OfficialLeger] Data semester pembanding tidak tersedia:', e)
    }
  }

  const finalBytes = await buildOfficialSchoolLegerBuffer({
    dataset,
    otherSemDataset,
    logoBuffer,
    decimalPlaces,
    onProgress
  })

  if (onProgress) onProgress('Menyimpan file Excel...', 98)
  const semNo = Number(dataset.semester?.nomor) === 2 ? 2 : 1
  const taSafe = String(dataset.tahunAjaran || 'TA').replace(/[\/\s]+/g, '-').replace(/^-+|-+$/g, '')
  const filename = `Leger_-_RAPOR_SMT_${semNo}_${taSafe}.xlsx`
  await downloadFile(finalBytes, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  if (onProgress) onProgress('Berhasil diunduh!', 100)
}
