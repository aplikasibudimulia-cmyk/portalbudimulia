import ExcelJS from 'exceljs'
import { downloadFile } from './fileDownloader'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/**
 * Standar kode mata pelajaran e-Rapor SMP (Kemendikdasmen / Dapodik).
 * Dapat diedit bebas oleh guru di modal Export TP jika sekolah memakai kode berbeda.
 */
export const DEFAULT_ERAPOR_MAPEL_CODES = [
  { keywords: ['agama katolik', 'pakbp'], kode: '100020000' },
  { keywords: ['agama islam', 'pai'], kode: '100010000' },
  { keywords: ['agama kristen', 'protestan'], kode: '100030000' },
  { keywords: ['agama hindu'], kode: '100040000' },
  { keywords: ['agama buddha', 'budha'], kode: '100050000' },
  { keywords: ['agama khonghucu', 'konghucu'], kode: '100060000' },
  { keywords: ['pancasila', 'ppkn', 'pkn'], kode: '200010300' },
  { keywords: ['bahasa indonesia', 'b.indo', 'bindo'], kode: '301000000' },
  { keywords: ['matematika', 'mtk', 'mat'], kode: '401000000' },
  { keywords: ['bahasa inggris', 'b.ingg', 'bing'], kode: '402000000' },
  { keywords: ['ilmu pengetahuan alam', 'ipa'], kode: '403000000' },
  { keywords: ['ilmu pengetahuan sosial', 'ips'], kode: '404000000' },
  { keywords: ['informatika', 'tik'], kode: '406000000' },
  { keywords: ['seni musik', 'musik'], kode: '700109000' },
  { keywords: ['seni', 'rupa', 'tari', 'teater'], kode: '500010000' },
  { keywords: ['jasmani', 'pjok', 'penjas', 'olahraga'], kode: '601000000' },
  { keywords: ['prakarya'], kode: '500020000' },
  { keywords: ['mandarin'], kode: '701000000' }
]

export function guessEraporMapelCode(mapelNama = '') {
  const lower = String(mapelNama || '').toLowerCase().trim()
  for (const item of DEFAULT_ERAPOR_MAPEL_CODES) {
    if (item.keywords.some(k => lower.includes(k))) return item.kode
  }
  return ''
}

/**
 * Normalisasi teks TP ke aturan e-Rapor SMP:
 * - Hapus klausa pembuka & subjek ("Murid...", "Siswa dapat...", "Peserta didik mampu...", "Diharapkan...", dll.)
 *   agar langsung dimulai dari kata kerja operasional (KKO)
 * - Huruf pertama huruf kecil (karena e-Rapor menyambungnya dengan kalimat pembuka)
 * - Hapus titik/titik-koma di akhir
 */
export function normalizeTpForErapor(rawText = '') {
  let txt = String(rawText || '').replace(/\s+/g, ' ').trim()
  if (!txt) return ''

  // Hapus penomoran / pelabelan awal jika ada (mis. "1. ", "- ", "TP 1: ")
  txt = txt.replace(/^(?:tp\s*\d+\s*[:.-]\s*|\d+\s*[.)]\s*|[-•]\s*)/i, '').trim()

  // Hapus klausa pembuka kurikulum yang diikuti tanda baca (mis. "Pada akhir fase D, ...", "Setelah mengikuti pembelajaran, ...")
  const introClauses = [
    /^(?:di\s+|pada\s+)?akhir\s+(?:fase\s+[a-f]\s*,?\s*|pembelajaran\s*,?\s*|pertemuan\s*,?\s*|bab\s*\d*\s*,?\s*)/i,
    /^setelah\s+(?:mengikuti|mempelajari|melaksanakan|melakukan)\s+[^,.:;]{2,60}[,.:;]\s*/i,
    /^melalui\s+[^,.:;]{2,60}[,.:;]\s*/i,
    /^dengan\s+(?:menggunakan|melakukan|mempelajari)\s+[^,.:;]{2,60}[,.:;]\s*/i
  ]
  for (const rx of introClauses) {
    const next = txt.replace(rx, '').trim()
    if (next) txt = next
  }

  // Hapus subjek ("peserta didik", "siswa", "murid", "anak didik", "pelajar")
  // beserta kata bantu ("diharapkan", "mampu", "dapat", "bisa", "harus", "akan", "telah", "sudah", "untuk")
  // secara berulang agar langsung dimulai dari kata kerja utama.
  const subjectPattern = '(?:para\\s+)?(?:peserta\\s+didik(?:\\s*\\/\\s*siswa)?|siswa(?:-siswi|\\s*\\/\\s*i)?|murid(?:-murid)?|anak\\s+didik|pelajar)'
  const auxPattern = '(?:diharapkan|diarahkan|dituntut|harus|wajib|akan|telah|sudah|mampu|dapat|bisa|berhasil|untuk)'

  const leadingPatterns = [
    new RegExp(`^(?:diharapkan\\s+)?${subjectPattern}\\s+(?:(?:${auxPattern})(?:\\s+(?:dan|serta)\\s+${auxPattern})?\\s+)*`, 'i'),
    new RegExp(`^(?:${auxPattern}\\s+)+`, 'i')
  ]

  let changed = true
  let guard = 0
  while (changed && guard < 5) {
    changed = false
    guard += 1
    for (const rx of leadingPatterns) {
      const next = txt.replace(rx, '').trim()
      if (next && next !== txt) {
        txt = next
        changed = true
      }
    }
  }

  txt = txt.replace(/[.;:\s]+$/, '').trim()
  if (!txt) return ''

  // Pastikan huruf depan huruf kecil (kecuali singkatan 2+ huruf kapital di awal seperti "UUD", "NKRI")
  if (txt.length >= 2 && txt[0] === txt[0].toUpperCase() && txt[1] === txt[1].toLowerCase()) {
    txt = txt[0].toLowerCase() + txt.slice(1)
  } else if (txt.length === 1) {
    txt = txt.toLowerCase()
  }
  return txt
}

/**
 * Export file FORMAT IMPORT TP yang 100% identik dengan e-Rapor SMP Versi 2025.2.
 */
export async function exportEraporTpExcel({ mapelNama = '', mapelKode = '', tpRows = [] }) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Worksheet')

  ws.columns = [
    { width: 6 },   // A: NO
    { width: 10 },  // B: TINGKAT
    { width: 8 },   // C: FASE
    { width: 11 },  // D: SEMESTER
    { width: 88 }   // E: TUJUAN PEMBELAJARAN
  ]

  ws.getCell('A1').value = `FORMAT IMPORT TP  ${String(mapelNama || 'MAPEL').toUpperCase()} , JENJANG SMP`
  ws.getCell('A1').font = { name: 'Calibri', size: 11, bold: true }

  const numericKode = /^\d+$/.test(String(mapelKode || '').trim()) ? Number(mapelKode) : String(mapelKode || '').trim()
  ws.getCell('C2').value = numericKode || ''
  ws.getCell('D2').value = 'SMP'

  const headers = ['NO', 'TINGKAT', 'FASE', 'SEMESTER', 'TUJUAN PEMBELAJARAN (Maximal 100 Karakter)']
  const headerRow = ws.getRow(3)
  headerRow.height = 22
  headers.forEach((h, i) => {
    const c = headerRow.getCell(i + 1)
    c.value = h
    c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F81BD' } }
    c.alignment = { horizontal: i === 4 ? 'left' : 'center', vertical: 'middle' }
    c.border = {
      top: { style: 'thin' }, bottom: { style: 'thin' },
      left: { style: 'thin' }, right: { style: 'thin' }
    }
  })

  const totalRows = Math.max(100, tpRows.length)
  for (let i = 0; i < totalRows; i++) {
    const r = ws.getRow(4 + i)
    const item = tpRows[i] || null
    r.getCell(1).value = i + 1
    r.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' }
    if (item) {
      r.getCell(2).value = Number(item.tingkat) || item.tingkat || ''
      r.getCell(3).value = String(item.fase || 'D').toUpperCase()
      r.getCell(4).value = Number(item.semester) || item.semester || 1
      r.getCell(5).value = normalizeTpForErapor(item.text || '').slice(0, 100)
      r.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' }
      r.getCell(3).alignment = { horizontal: 'center', vertical: 'middle' }
      r.getCell(4).alignment = { horizontal: 'center', vertical: 'middle' }
      r.getCell(5).alignment = { horizontal: 'left', vertical: 'middle' }
    }
  }

  const safeMapel = String(mapelNama || 'Mapel').replace(/[^a-zA-Z0-9_-]+/g, '_')
  const buf = await wb.xlsx.writeBuffer()
  await downloadFile(buf, `f_tp_${safeMapel}_eRaporSMP.xlsx`, XLSX_MIME)
}

/**
 * Helper konversi cell ExcelJS menjadi teks bersih.
 */
function cellText(cell) {
  if (!cell || cell.value === null || cell.value === undefined) return ''
  if (typeof cell.value === 'object') {
    if (cell.value.richText) return cell.value.richText.map(r => r.text || '').join('').trim()
    if (cell.value.result !== undefined) return String(cell.value.result).trim()
    if (cell.value.text !== undefined) return String(cell.value.text).trim()
  }
  return String(cell.value).trim()
}

function colNumberToLetter(colNum) {
  let n = colNum
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

/**
 * Parse file template kosong `f_nilai_...xlsx` yang diunduh dari e-Rapor SMP 2025.2.
 * Membaca daftar TP (UUID + teks + kode di baris 4-6 mulai kolom H) dan daftar siswa (baris 7..lastRow).
 */
export async function parseEraporNilaiTemplate(arrayBuffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(arrayBuffer)
  const ws = wb.worksheets[0]
  if (!ws) throw new Error('File Excel tidak memiliki worksheet.')

  const title = cellText(ws.getCell('A1'))
  const totalCols = Number(cellText(ws.getCell('B1'))) || ws.columnCount || 14
  const lastRowFromB2 = Number(cellText(ws.getCell('B2'))) || ws.rowCount
  const rombelUuid = cellText(ws.getCell('C2'))
  const mapelKode = cellText(ws.getCell('D2'))

  // Validasi bahwa ini memang file FORMAT IMPORT NILAI RAPOR dari e-Rapor SMP
  const e3 = cellText(ws.getCell('E3')).toUpperCase()
  const g3 = cellText(ws.getCell('G3')).toUpperCase()
  if (!e3.includes('NISN') && !g3.includes('NILAI')) {
    throw new Error('File ini bukan Format Import Nilai Rapor dari e-Rapor SMP. Pastikan mengunduh dari menu "Import Nilai Rapor → Download Format Nilai Kelas ini".')
  }

  // Baca kolom TP mulai dari kolom H (8) hingga sebelum kolom VALIDASI (kolom dengan baris 6 = 'TR')
  const tpCols = []
  for (let c = 8; c <= Math.max(totalCols, 30); c++) {
    const r6 = cellText(ws.getRow(6).getCell(c)).toUpperCase()
    const r3 = cellText(ws.getRow(3).getCell(c)).toUpperCase()
    if (r6 === 'TR' || r3.includes('VALIDASI')) break
    const uuid = cellText(ws.getRow(4).getCell(c))
    const text = cellText(ws.getRow(5).getCell(c))
    const code = cellText(ws.getRow(6).getCell(c))
    if (uuid || text || code) {
      tpCols.push({
        colIndex: c,
        colLetter: colNumberToLetter(c),
        uuid,
        text: text || code,
        code: code || `TP.${c - 7}`
      })
    }
  }

  if (tpCols.length === 0) {
    throw new Error('Template e-Rapor ini belum memiliki kolom TP! Selesaikan Langkah 1 (Import TP ke e-Rapor) terlebih dahulu, lalu unduh ulang Format Nilai dari e-Rapor SMP.')
  }

  // Ekstrak label mapel & kelas dari A1: "FORMAT IMPORT NILAI RAPOR MATEMATIKA (UMUM), KELAS  KELAS VIII B"
  const mapelMatch = title.match(/FORMAT\s+IMPORT\s+NILAI\s+RAPOR\s+(.+?)\s*,\s*KELAS/i)
  const eraporMapelLabel = mapelMatch ? mapelMatch[1].trim() : ''
  const kelasMatch = title.match(/KELAS\s+(VII|VIII|IX)\s+([A-Z])/i)
  const romanToNum = { VII: 7, VIII: 8, IX: 9 }
  const tingkat = kelasMatch ? romanToNum[kelasMatch[1].toUpperCase()] : null
  const kelasShort = kelasMatch ? `${tingkat}${kelasMatch[2].toUpperCase()}` : ''
  const eraporKelasLabel = kelasMatch ? `KELAS ${kelasMatch[1].toUpperCase()} ${kelasMatch[2].toUpperCase()}` : ''

  // Baca baris siswa mulai baris 7 sampai lastRowFromB2
  const templateStudents = []
  const maxScan = Math.max(lastRowFromB2, 7)
  for (let r = 7; r <= maxScan; r++) {
    const noVal = cellText(ws.getRow(r).getCell(1))
    const anggotaRombelUuid = cellText(ws.getRow(r).getCell(2))
    const pesertaDidikUuid = cellText(ws.getRow(r).getCell(3))
    const nisn = cellText(ws.getRow(r).getCell(5))
    const nama = cellText(ws.getRow(r).getCell(6))
    if (!nisn && !nama) continue
    if (noVal.toUpperCase().startsWith('KETERANGAN')) break
    templateStudents.push({
      rowIndex: r,
      no: noVal || String(templateStudents.length + 1),
      anggota_rombel_uuid: anggotaRombelUuid,
      peserta_didik_uuid: pesertaDidikUuid,
      nisn,
      nama
    })
  }

  return {
    title,
    rombelUuid,
    mapelKode,
    eraporMapelLabel,
    eraporKelasLabel,
    kelasShort,
    tingkat,
    tpCols,
    templateStudents
  }
}

/**
 * Pencocokan otomatis antara kolom TP di template e-Rapor dengan komponen TP di eBudiMulia.
 */
function tokenize(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3)
}

export function autoMatchTpColumns(tpCols = [], guruTpKomponens = []) {
  const mapping = {} // { [colIndex]: komponenId }
  const usedKompIds = new Set()

  // Hanya komponen yang sudah punya deskripsi yang boleh dicocokkan sebagai TP buatan guru
  const describedKomps = guruTpKomponens.filter(k => Boolean(k.deskripsi && String(k.deskripsi).trim() !== ''))

  tpCols.forEach(tp => {
    const tpNorm = normalizeTpForErapor(tp.text).toLowerCase()
    const tpTokens = new Set(tokenize(tpNorm))

    let bestId = ''
    let bestScore = 0

    describedKomps.forEach(k => {
      if (usedKompIds.has(k.id)) return // hindari duplikat kolom TP e-Rapor memetakan ke TP guru yang sama
      const kNorm = normalizeTpForErapor(k.deskripsi).toLowerCase()
      if (!kNorm) return

      if (kNorm === tpNorm) {
        bestScore = 100
        bestId = k.id
        return
      }

      // Cek substring kuat (mis. guru memotong sedikit di 100 karakter)
      if (kNorm.length >= 10 && tpNorm.length >= 10 && (tpNorm.includes(kNorm) || kNorm.includes(tpNorm))) {
        if (88 > bestScore) {
          bestScore = 88
          bestId = k.id
        }
        return
      }

      const kTokens = new Set(tokenize(kNorm))
      if (tpTokens.size === 0 || kTokens.size === 0) return
      let inter = 0
      tpTokens.forEach(t => { if (kTokens.has(t)) inter++ })
      const minLen = Math.min(tpTokens.size, kTokens.size)
      const union = new Set([...tpTokens, ...kTokens]).size
      const jaccard = union > 0 ? (inter / union) * 100 : 0

      // Wajib cocok minimal 38% Jaccard (dan minimal 2 kata sama jika TP punya >= 2 kata)
      const passesMinTokens = minLen <= 1 ? inter >= 1 : inter >= 2
      if (passesMinTokens && jaccard >= 38 && jaccard > bestScore) {
        bestScore = jaccard
        bestId = k.id
      }
    })

    if (bestId && bestScore >= 38) {
      mapping[tp.colIndex] = bestId
      usedKompIds.add(bestId)
    } else {
      mapping[tp.colIndex] = ''
    }
  })

  return mapping
}

/**
 * Hitung batas target T (kiri / Tercapai Optimal) & R (kanan / Perlu Peningkatan)
 * secara adaptif berdasarkan Nilai Akhir (Nilai Rapor):
 * - 90 - 100 -> 2 T (kiri), 0 R (kanan) — semua ke kiri
 * - 83 - 89  -> 2 T (kiri), 1 R (kanan) — 1 terbaik kiri, 1 terendah kanan, +1 kiri
 * - 0  - 82  -> 1 T (kiri), 2 R (kanan) — 1 terbaik kiri, 1 terendah kanan, +1 kanan
 */
export function getAdaptiveTRCounts(nilaiBulat) {
  const n = Number(nilaiBulat)
  if (n >= 90) return { targetT: 2, targetR: 0 }
  if (n >= 83) return { targetT: 2, targetR: 1 }
  return { targetT: 1, targetR: 2 }
}

/**
 * Hitung otomatis tanda "T" (kiri / Tercapai Optimal) dan "R" (kanan / Perlu Peningkatan):
 * - Mode 'adaptive' (default):
 *   - 90-100: 2 T, 0 R (semua ke kiri)
 *   - 83-89 : 2 T, 1 R (1 TP terbaik kiri, 1 TP terendah kanan, +1 TP terbaik ke-2 kiri)
 *   - 0-82  : 1 T, 2 R (1 TP terbaik kiri, 1 TP terendah kanan, +1 TP terendah ke-2 kanan)
 * - Mode fixed ('2_2' / '1_1'): maks `maxT` TP tertinggi -> T, maks `maxR` TP terendah -> R.
 * - Khusus Nilai Rapor === 100: WAJIB 0 "R" dan minimal 1 "T".
 */
export function computeAutoTR({ nilaiBulat, tpCols = [], tpScoresByCol = {}, maxT = 2, maxR = 2, mode = 'adaptive' }) {
  const trMap = {}
  if (nilaiBulat === null || nilaiBulat === undefined || tpCols.length === 0) return trMap

  const scored = tpCols.map((tp, idx) => {
    const raw = tpScoresByCol[tp.colIndex]
    const num = (raw !== null && raw !== undefined && raw !== '' && !Number.isNaN(Number(raw))) ? Number(raw) : null
    return { colIndex: tp.colIndex, score: num, idx }
  })

  const validScored = scored.filter(x => x.score !== null)
  const working = validScored.length > 0 ? validScored : scored

  // Urutkan tertinggi -> terendah (tie-breaker urutan TP awal untuk T)
  const desc = [...working].sort((a, b) => ((b.score ?? 0) - (a.score ?? 0)) || (a.idx - b.idx))

  const n = Number(nilaiBulat)
  const eff = mode === 'adaptive'
    ? getAdaptiveTRCounts(n)
    : { targetT: maxT, targetR: n === 100 ? 0 : maxR }

  // Jika targetR === 0 (mis. nilai 90-100 pada mode adaptif atau nilai 100), hanya isi T (kiri)
  if (eff.targetR <= 0) {
    const takeT = Math.min(Math.max(1, eff.targetT), desc.length)
    for (let i = 0; i < takeT; i++) {
      trMap[desc[i].colIndex] = 'T'
    }
    return trMap
  }

  // Jika targetT === 0, hanya isi R (kanan) dari TP skor terendah
  if (eff.targetT <= 0) {
    const lowestFirst = [...desc].reverse()
    const takeR = Math.min(eff.targetR, lowestFirst.length)
    for (let i = 0; i < takeR; i++) {
      trMap[lowestFirst[i].colIndex] = 'R'
    }
    return trMap
  }

  // Edge case hanya 1 TP tersedia: >= 83 masuk T (kiri), <= 82 masuk R (kanan)
  if (desc.length === 1) {
    trMap[desc[0].colIndex] = n >= 83 ? 'T' : 'R'
    return trMap
  }

  // Campuran T & R:
  // - Jika hanya 2 TP tersedia -> 1 terbaik ke T, 1 terendah ke R
  // - Jika >= 3 TP tersedia -> targetT ke T (terbaik), targetR ke R (terendah dari sisanya)
  const maxAllowedT = Math.min(eff.targetT, desc.length - 1)
  const chosenT = maxAllowedT > 0 ? desc.slice(0, maxAllowedT) : []
  const chosenTSet = new Set(chosenT.map(x => x.colIndex))
  chosenT.forEach(x => { trMap[x.colIndex] = 'T' })

  const remaining = desc.filter(x => !chosenTSet.has(x.colIndex))
  const lowestFirst = [...remaining].reverse()
  const takeR = Math.min(eff.targetR, lowestFirst.length)
  const chosenR = lowestFirst.slice(0, takeR)
  chosenR.forEach(x => { trMap[x.colIndex] = 'R' })

  return trMap
}

/**
 * Validasi baris nilai & ceklist T/R sesuai aturan sekolah:
 * - Nilai 100 tidak boleh ada R
 * - Maksimal maxT untuk T dan maxR untuk R
 * - Minimal 1 TP tercentang (T atau R)
 */
export function validateEraporRow(nilaiBulat, trMap = {}, tpCols = [], maxT = 2, maxR = 2) {
  if (nilaiBulat === null || nilaiBulat === undefined || nilaiBulat === '') {
    return { valid: false, countT: 0, countR: 0, reason: 'Nilai kosong' }
  }
  const n = Number(nilaiBulat)
  let countT = 0
  let countR = 0
  tpCols.forEach(tp => {
    const v = trMap[tp.colIndex]
    if (v === 'T') countT++
    else if (v === 'R') countR++
  })

  if (countT > maxT) return { valid: false, countT, countR, reason: `Maks. ${maxT} TP Tuntas (T)` }
  if (countR > maxR) return { valid: false, countT, countR, reason: `Maks. ${maxR} TP Perlu Peningkatan (R)` }

  if (n === 100 && countR > 0) {
    return { valid: false, countT, countR, reason: 'Nilai 100 tidak boleh ada R' }
  }

  if (countT + countR === 0) return { valid: false, countT, countR, reason: 'Pilih minimal 1 TP (T atau R)' }
  return { valid: true, countT, countR, reason: 'Valid' }
}

/**
 * Simulasi deskripsi capaian yang akan dihasilkan otomatis oleh e-Rapor SMP.
 */
export function buildDeskripsiPreview(trMap = {}, tpCols = []) {
  const tList = tpCols.filter(tp => trMap[tp.colIndex] === 'T').map(tp => tp.text)
  const rList = tpCols.filter(tp => trMap[tp.colIndex] === 'R').map(tp => tp.text)

  const joinId = (arr) => {
    if (arr.length === 0) return ''
    if (arr.length === 1) return arr[0]
    return `${arr.slice(0, -1).join(', ')} dan ${arr[arr.length - 1]}`
  }

  return {
    tertinggi: tList.length > 0 ? `Menunjukkan penguasaan yang baik dalam ${joinId(tList)}.` : '',
    terendah: rList.length > 0 ? `Perlu bimbingan dalam ${joinId(rList)}.` : ''
  }
}

/**
 * Tulis nilai bulat (kolom G) & kode T/R (kolom H..) langsung ke template asli e-Rapor SMP
 * tanpa merusak UUID internal, formatting, maupun rumus validasi di kolom L, M, N.
 */
export async function fillAndExportEraporNilaiExcel({ arrayBuffer, fileName, rowOutputs = [] }) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(arrayBuffer)
  const ws = wb.worksheets[0]
  if (!ws) throw new Error('Worksheet tidak ditemukan.')

  rowOutputs.forEach(item => {
    const row = ws.getRow(item.rowIndex)
    // Kolom G (7): Nilai Rapor (angka bulat murni, BUKAN formula)
    if (item.nilaiBulat !== null && item.nilaiBulat !== undefined && item.nilaiBulat !== '') {
      row.getCell(7).value = Math.max(0, Math.min(100, Math.round(Number(item.nilaiBulat))))
    }
    // Kolom H.. (TP): huruf murni "T" / "R" / null
    Object.entries(item.trMap || {}).forEach(([colIdxStr, mark]) => {
      const colIdx = Number(colIdxStr)
      if (!Number.isNaN(colIdx) && colIdx >= 8) {
        row.getCell(colIdx).value = mark === 'T' || mark === 'R' ? mark : null
      }
    })
  })

  const buf = await wb.xlsx.writeBuffer()
  await downloadFile(buf, fileName || 'f_nilai_TERISI_eRaporSMP.xlsx', XLSX_MIME)
}

/**
 * Rakit file FORMAT IMPORT NILAI RAPOR e-Rapor SMP 2025.2 secara utuh
 * dari Bank UUID Rombel/Siswa (`erapor_rombel_bank`) + Bank UUID TP (`erapor_tp_bank`).
 * Struktur sel, merge, kolom tersembunyi (width 0), rumus validasi, dan footer
 * 100% identik dengan file resmi yang diunduh dari e-Rapor SMP.
 */
export async function buildAndExportEraporNilaiFromBank({
  rombelBank,
  tpBank,
  mapelNama = '',
  semesterNomor = 1,
  fileName,
  rowOutputs = []
}) {
  if (!rombelBank || !Array.isArray(rombelBank.students) || rombelBank.students.length === 0) {
    throw new Error('Data Bank UUID Rombel/Siswa tidak ditemukan untuk kelas ini.')
  }
  const tpCols = Array.isArray(tpBank?.tp_cols) ? tpBank.tp_cols : []
  if (tpCols.length === 0) {
    throw new Error('Data UUID TP e-Rapor belum tersedia untuk tingkat & mapel ini.')
  }

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Worksheet')

  const tpCount = tpCols.length
  const totalCols = 10 + tpCount // A..G (7) + tpCount + TR, OP, NILAI (3)
  const trColIdx = 8 + tpCount
  const opColIdx = 9 + tpCount
  const valColIdx = 10 + tpCount
  const lastTpLetter = colNumberToLetter(7 + tpCount)
  const trLetter = colNumberToLetter(trColIdx)
  const opLetter = colNumberToLetter(opColIdx)
  const valLetter = colNumberToLetter(valColIdx)

  const students = rombelBank.students
  const lastStudentRow = 6 + students.length
  const mapelLabel = (tpBank.erapor_mapel_label || mapelNama || 'MAPEL').toUpperCase()
  const kelasLabel = (rombelBank.erapor_kelas_label || `KELAS ${rombelBank.kelas || ''}`).toUpperCase()
  const mapelKodeRaw = String(tpBank.mapel_kode || '').trim()
  const mapelKodeVal = /^\d+$/.test(mapelKodeRaw) ? Number(mapelKodeRaw) : mapelKodeRaw
  const semNum = Number(semesterNomor) || 1

  // Column widths persis seperti e-Rapor SMP (B, C, D, TR, OP width = 0)
  const colDefs = [
    { width: 5 },     // A: NO
    { width: 0 },     // B: anggota_rombel_uuid
    { width: 0 },     // C: peserta_didik_uuid
    { width: 0 },     // D: semester_flag
    { width: 13 },    // E: NISN
    { width: 36.42 }, // F: NAMA SISWA
    { width: 17.71 }  // G: NILAI RAPOR
  ]
  for (let i = 0; i < tpCount; i++) colDefs.push({ width: 10 })
  colDefs.push({ width: 0 })  // TR
  colDefs.push({ width: 0 })  // OP
  colDefs.push({ width: 15 }) // NILAI (VALIDASI)
  ws.columns = colDefs

  // Row 1 & Row 2 metadata persis e-Rapor SMP
  ws.getCell('A1').value = `FORMAT IMPORT NILAI RAPOR ${mapelLabel}, KELAS  ${kelasLabel} `
  ws.getCell('A1').font = { name: 'Calibri', size: 11, bold: true }
  ws.getCell('B1').value = totalCols
  ws.getCell('B2').value = lastStudentRow
  ws.getCell('C2').value = String(rombelBank.rombel_uuid || '')
  ws.getCell('D2').value = mapelKodeVal

  // Header rows 3..6
  const headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F81BD' } }
  const headerFont = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
  const thinBorder = {
    top: { style: 'thin' }, bottom: { style: 'thin' },
    left: { style: 'thin' }, right: { style: 'thin' }
  }

  ws.getRow(3).height = 25
  const baseHeaders = ['NO', 'NILRPT', 'NILRPT', 'NILRPT', 'NISN', 'NAMA SISWA', 'NILAI RAPOR']
  baseHeaders.forEach((txt, i) => {
    const col = i + 1
    const c = ws.getRow(3).getCell(col)
    c.value = txt
    c.fill = headerFill
    c.font = headerFont
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    c.border = thinBorder
    const colLet = colNumberToLetter(col)
    ws.mergeCells(`${colLet}3:${colLet}6`)
  })

  // TP Header merge H3:lastTp3
  const h3 = ws.getCell('H3')
  h3.value = 'TINGKAT KETERCAPAIAN TP'
  h3.fill = headerFill
  h3.font = headerFont
  h3.alignment = { horizontal: 'center', vertical: 'middle' }
  h3.border = thinBorder
  if (tpCount > 1) ws.mergeCells(`H3:${lastTpLetter}3`)

  // VALIDASI Header merge trCol3:valCol3
  const v3 = ws.getCell(`${trLetter}3`)
  v3.value = 'VALIDASI'
  v3.fill = headerFill
  v3.font = headerFont
  v3.alignment = { horizontal: 'center', vertical: 'middle' }
  v3.border = thinBorder
  ws.mergeCells(`${trLetter}3:${valLetter}3`)

  // Row 4 (UUID TP), Row 5 (Teks TP), Row 6 (Kode TP + TR/OP/NILAI)
  tpCols.forEach((tp, idx) => {
    const col = 8 + idx
    const c4 = ws.getRow(4).getCell(col)
    c4.value = String(tp.uuid || '')
    c4.fill = headerFill
    c4.font = headerFont

    const c5 = ws.getRow(5).getCell(col)
    c5.value = String(tp.text || '')
    c5.fill = headerFill
    c5.font = headerFont

    const c6 = ws.getRow(6).getCell(col)
    c6.value = String(tp.code || `TP.${idx + 1}`)
    c6.fill = headerFill
    c6.font = headerFont
    c6.alignment = { horizontal: 'center', vertical: 'middle' }
    c6.border = thinBorder
  })

  ;[
    { col: trColIdx, label: 'TR' },
    { col: opColIdx, label: 'OP' },
    { col: valColIdx, label: 'NILAI' }
  ].forEach(item => {
    const c6 = ws.getRow(6).getCell(item.col)
    c6.value = item.label
    c6.fill = headerFill
    c6.font = headerFont
    c6.alignment = { horizontal: 'center', vertical: 'middle' }
    c6.border = thinBorder
  })

  // Index output by rowIndex (7 + idx)
  const outputByRow = {}
  rowOutputs.forEach(item => { outputByRow[item.rowIndex] = item })

  // Rows 7..lastStudentRow
  students.forEach((stu, idx) => {
    const rIdx = 7 + idx
    const row = ws.getRow(rIdx)
    row.height = 20
    const out = outputByRow[rIdx] || {}

    row.getCell(1).value = Number(stu.no) || (idx + 1)
    row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' }
    row.getCell(2).value = String(stu.anggota_rombel_uuid || '')
    row.getCell(3).value = String(stu.peserta_didik_uuid || '')
    row.getCell(4).value = semNum
    row.getCell(5).value = String(stu.nisn || '')
    row.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' }
    row.getCell(6).value = String(stu.nama || '')
    row.getCell(6).alignment = { horizontal: 'left', vertical: 'middle' }

    const nilaiInt = (out.nilaiBulat !== null && out.nilaiBulat !== undefined && out.nilaiBulat !== '')
      ? Math.max(0, Math.min(100, Math.round(Number(out.nilaiBulat))))
      : null
    if (nilaiInt !== null) {
      row.getCell(7).value = nilaiInt
    }
    row.getCell(7).alignment = { horizontal: 'center', vertical: 'middle' }

    let countR = 0
    let countT = 0
    tpCols.forEach((tp, tpIdx) => {
      const col = 8 + tpIdx
      const mark = out.trMap?.[tp.colIndex] || out.trMap?.[col] || ''
      if (mark === 'T' || mark === 'R') {
        row.getCell(col).value = mark
        if (mark === 'T') countT++
        else countR++
      }
      row.getCell(col).alignment = { horizontal: 'center', vertical: 'middle' }
    })

    // Rumus validasi identik e-Rapor SMP
    const rangeTp = `H${rIdx}:${lastTpLetter}${rIdx}`
    row.getCell(trColIdx).value = { formula: `COUNTIF(${rangeTp},"R")`, result: countR }
    row.getCell(opColIdx).value = { formula: `COUNTIF(${rangeTp},"T")`, result: countT }
    const isValid = nilaiInt === null
      ? ''
      : (nilaiInt === 100
          ? (countR === 0 && countT > 0 ? 'Valid' : 'Tidak Valid')
          : (countR > 0 && (countR + countT) > 0 ? 'Valid' : 'Tidak Valid'))
    row.getCell(valColIdx).value = {
      formula: `IF(G${rIdx}="","",IF(G${rIdx}=100,IF(${trLetter}${rIdx}>0,"Tidak Valid",IF((${trLetter}${rIdx}+${opLetter}${rIdx})>0,"Valid","Tidak Valid")),IF(${trLetter}${rIdx}=0,"Tidak Valid",IF((${trLetter}${rIdx}+${opLetter}${rIdx})>0,"Valid","Tidak Valid"))))`,
      result: isValid
    }
    row.getCell(valColIdx).alignment = { horizontal: 'center', vertical: 'middle' }

    for (let c = 1; c <= totalCols; c++) {
      row.getCell(c).border = thinBorder
      row.getCell(c).font = { name: 'Calibri', size: 10 }
    }
  })

  // Footer KETERANGAN persis e-Rapor SMP
  let footRow = lastStudentRow + 2
  ws.getCell(`A${footRow}`).value = 'KETERANGAN :'
  ws.getCell(`A${footRow}`).font = { name: 'Calibri', size: 10, bold: true }
  footRow++
  tpCols.forEach(tp => {
    ws.getCell(`A${footRow}`).value = ` > ${tp.code} : ${tp.text}`
    footRow++
  })

  const safeMapel = String(mapelNama || mapelLabel || 'Mapel').replace(/[^a-zA-Z0-9_-]+/g, '_')
  const safeKelas = String(rombelBank.kelas || 'Kelas').replace(/[^a-zA-Z0-9_-]+/g, '_')
  const buf = await wb.xlsx.writeBuffer()
  await downloadFile(buf, fileName || `f_nilai_Kelas_${safeKelas}_${safeMapel}_SIAP_IMPORT.xlsx`, XLSX_MIME)
}

// Helper cache template base64 di localStorage agar guru cukup upload 1x per kelas+mapel
export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize))
  }
  return window.btoa(binary)
}

export function base64ToArrayBuffer(b64) {
  const binary = window.atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}
