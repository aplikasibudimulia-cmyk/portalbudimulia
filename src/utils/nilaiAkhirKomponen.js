// Metode "Rata-rata BAB + Bobot Komponen" (bobot_komponen)
//   1) rata-rata tiap BAB reguler
//   2) Nilai Akhir Bab = rata-rata dari rata-rata BAB reguler
//   3) Nilai Akhir = (NilaiAkhirBab*Wbab + PSTS*Wpsts + PSAS*Wpsas) / total bobot komponen yang TERISI
// Bobot diatur Kurikulum di pengaturan_sekolah.

export const METODE_BOBOT_KOMPONEN = 'bobot_komponen'
export const DEFAULT_BOBOT_KOMPONEN = { bab: 2, psts: 1, psas: 1 }
export const DEFAULT_PRESISI_DESIMAL = { bab: 'raw', akhir: 0 }

export function parsePresisiDesimal(src = {}) {
  const rawBab = src?.desimal_nilai_akhir_bab ?? src?.bab
  let bab = DEFAULT_PRESISI_DESIMAL.bab
  if (rawBab === '0' || rawBab === 0) bab = 0
  else if (rawBab === '1' || rawBab === 1) bab = 1
  else if (rawBab === '2' || rawBab === 2) bab = 2
  else if (rawBab === 'raw' || rawBab === '' || rawBab === null || rawBab === undefined) bab = 'raw'

  const rawAkhir = src?.desimal_nilai_akhir ?? src?.akhir
  let akhir = DEFAULT_PRESISI_DESIMAL.akhir
  if (rawAkhir === '1' || rawAkhir === 1) akhir = 1
  else if (rawAkhir === '2' || rawAkhir === 2) akhir = 2
  else if (rawAkhir === '0' || rawAkhir === 0) akhir = 0

  return { bab, akhir }
}

export const isPstsBab = (name) => String(name || '').toUpperCase().includes('PSTS')
export const isPsasBab = (name) => {
  const u = String(name || '').toUpperCase()
  return u.includes('PSAS') || u.includes('PSAT')
}
export const isRegularBab = (name) => !isPstsBab(name) && !isPsasBab(name)

const num = (v, fallback) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

// Ambil bobot dari map pengaturan_sekolah (setting_key -> value) atau dari bobot_detail
export function parseBobotKomponen(src = {}) {
  return {
    bab: num(src.bobot_nilai_akhir_bab ?? src.kk_bobot_bab, DEFAULT_BOBOT_KOMPONEN.bab),
    psts: num(src.bobot_nilai_akhir_psts ?? src.kk_bobot_psts, DEFAULT_BOBOT_KOMPONEN.psts),
    psas: num(src.bobot_nilai_akhir_psas ?? src.kk_bobot_psas, DEFAULT_BOBOT_KOMPONEN.psas)
  }
}

export function bobotToBobotDetail(b) {
  return { kk_bobot_bab: b.bab, kk_bobot_psts: b.psts, kk_bobot_psas: b.psas }
}

const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null)

/**
 * @param {Array<{bab:string, rata:number|null}>} babRata rata-rata per BAB (null jika kosong)
 * @param {{bab:number, psts:number, psas:number}} bobot
 * @param {{bab:'raw'|0|1|2, akhir:0|1|2}} [presisi]
 * @returns {{nilaiAkhirBab:number|null, nilaiAkhirBabRaw:number|null, nilaiAkhirBabUsed:number|null, psts:number|null, pstsRaw:number|null, psas:number|null, psasRaw:number|null, akhir:number|null, akhirRaw:number|null}}
 */
export function hitungBobotKomponen(babRata, bobot, presisi = DEFAULT_PRESISI_DESIMAL) {
  const w = { ...DEFAULT_BOBOT_KOMPONEN, ...(bobot || {}) }
  const p = parsePresisiDesimal(presisi)
  const valid = (babRata || []).filter(x => x && x.rata !== null && x.rata !== undefined && !isNaN(Number(x.rata)))
  const nilaiAkhirBabRaw = avg(valid.filter(x => isRegularBab(x.bab)).map(x => Number(x.rata)))
  const pstsRaw = avg(valid.filter(x => isPstsBab(x.bab)).map(x => Number(x.rata)))
  const psasRaw = avg(valid.filter(x => isPsasBab(x.bab)).map(x => Number(x.rata)))

  const nilaiAkhirBabUsed =
    nilaiAkhirBabRaw === null
      ? null
      : (p.bab === 'raw' ? nilaiAkhirBabRaw : roundCascade(nilaiAkhirBabRaw, p.bab))

  let total = 0, bobotTotal = 0
  if (nilaiAkhirBabUsed !== null) { total += nilaiAkhirBabUsed * w.bab; bobotTotal += w.bab }
  if (pstsRaw !== null) { total += pstsRaw * w.psts; bobotTotal += w.psts }
  if (psasRaw !== null) { total += psasRaw * w.psas; bobotTotal += w.psas }
  const akhirRaw = bobotTotal > 0 ? total / bobotTotal : null

  const r1 = (v) => (v === null ? null : +v.toFixed(1))
  const nilaiAkhirBabDisplay =
    nilaiAkhirBabRaw === null
      ? null
      : (p.bab === 'raw' ? r1(nilaiAkhirBabRaw) : nilaiAkhirBabUsed)

  return {
    nilaiAkhirBab: nilaiAkhirBabDisplay,
    nilaiAkhirBabRaw,
    nilaiAkhirBabUsed,
    psts: r1(pstsRaw),
    pstsRaw,
    psas: r1(psasRaw),
    psasRaw,
    akhir: r1(akhirRaw),
    akhirRaw
  }
}

export const NILAI_AKHIR_BAB_INFO =
  'Nilai Akhir Bab = rata-rata dari rata-rata setiap BAB (tidak termasuk PSTS & PSAS).'

export const describeBobotKomponen = (b) =>
  `(Nilai Akhir Bab × ${b.bab} + PSTS × ${b.psts} + PSAS × ${b.psas}) ÷ total bobot komponen yang terisi`

/**
 * Pembulatan berantai (cascading half-up dari desimal ke-10 ke `decimals` angka di belakang koma), rentang 0..100.
 * Contoh (decimals = 0): 95.45 -> 95.5 -> 96; 95.4444444445 -> 96; 95.44 -> 95; 95 + 4/9 -> 95.
 * Contoh (decimals = 1): 92.055556 -> 92.1; 95.445 -> 95.5; 95.444 -> 95.4.
 */
export function roundCascade(val, decimals = 0) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return null
  const numVal = Number(val)
  if (!Number.isFinite(numVal)) return null
  if (numVal <= 0) return 0
  if (numVal >= 100) return 100
  const d = Math.max(0, Math.min(4, Math.floor(Number(decimals) || 0)))
  const [intStr, fracStr = ''] = numVal.toFixed(10).split('.')
  let carry = 0
  for (let i = fracStr.length - 1; i >= d; i--) {
    carry = (Number(fracStr[i]) + carry) >= 5 ? 1 : 0
  }
  const scaled = Number(intStr + fracStr.slice(0, d)) + carry
  const factor = Math.pow(10, d)
  return Math.max(0, Math.min(100, scaled / factor))
}

export function roundNilaiAkhir(val, decimals = 0) {
  return roundCascade(val, decimals)
}

/**
 * Formula Excel ekuivalen dengan roundCascade (pembulatan berantai hingga 10 angka di belakang koma).
 */
export function excelCascadeRoundFormula(expr, decimals = 0) {
  const d = Math.max(0, Math.min(4, Math.floor(Number(decimals) || 0)))
  if (d === 0) {
    return `IFERROR(INT(ROUND(${expr},10))+IF(ROUND(${expr},10)-INT(ROUND(${expr},10))>4/9,1,0),"")`
  }
  const p = Math.pow(10, d)
  return `IFERROR((INT(ROUND((${expr})*${p},10))+IF(ROUND((${expr})*${p},10)-INT(ROUND((${expr})*${p},10))>4/9,1,0))/${p},"")`
}

/**
 * Deteksi terpusat komponen Penilaian Karakter / Sikap (NK, NIK, N. Karakter, dll.)
 * agar tidak ikut masuk perhitungan nilai akademik kecuali includeKarakter aktif.
 */
export function isKarakterKomponen(nama = '', deskripsi = '') {
  const n = String(nama || '').toUpperCase().trim()
  const d = String(deskripsi || '').toUpperCase().trim()
  return (
    n.includes('KARAKTER') ||
    n.includes('SIKAP') ||
    n === 'NK' ||
    n.startsWith('NK ') ||
    n.startsWith('NK-') ||
    n.startsWith('NK.') ||
    n.startsWith('NK_') ||
    n.includes('N. KARAKTER') ||
    n.includes('N.KARAKTER') ||
    n === 'NIK' ||
    n.startsWith('NIK ') ||
    n.startsWith('NIK-') ||
    n.startsWith('NIK.') ||
    n.startsWith('NIK_') ||
    n.includes('N. INDIKATOR') ||
    n.includes('INDIKATOR KARAKTER') ||
    d.includes('INDIKATOR_KARAKTER')
  )
}

/**
 * Ambil nilai numerik siswa dari map komponen dengan toleransi angka 0 di depan NISN
 * (prioritas kecocokan persis NISN, lalu tanpa nol di depan, lalu prefix '0').
 */
export function getNilaiByNisn(mapForKomp, nisn) {
  if (!mapForKomp || nisn === null || nisn === undefined) return null
  const raw = String(nisn).trim()
  if (!raw) return null
  const noZero = raw.replace(/^0+/, '')
  const candidates = [raw]
  if (noZero && noZero !== raw) candidates.push(noZero)
  if (noZero && ('0' + noZero) !== raw) candidates.push('0' + noZero)
  for (let i = 0; i < candidates.length; i++) {
    const val = mapForKomp[candidates[i]]
    if (val !== undefined && val !== null && val !== '' && String(val).trim() !== '-') {
      const n = Number(val)
      if (!Number.isNaN(n)) return n
    }
  }
  return null
}

/**
 * Mesin hitung tunggal Nilai Akhir satu siswa untuk satu mata pelajaran.
 * Seluruh halaman (NilaiGuru, LegerKurikulum, MasterLeger, Sinkron e-Rapor) menggunakan rumus yang identik:
 * - Tanpa pembulatan bertingkat pada rata-rata BAB sebelum pembulatan akhir.
 * - Penanganan komponen karakter & bobot BAB konsisten.
 */
export function computeStudentMapelNilaiAkhir({
  komps = [],
  nilaiMap = {},
  nisn,
  metode = 'rata_rata',
  includeKarakter = false,
  bobotKomponen = DEFAULT_BOBOT_KOMPONEN,
  bobotDetail = {},
  presisiDesimal = DEFAULT_PRESISI_DESIMAL
}) {
  if (!komps || komps.length === 0 || !nisn) {
    return { score: null, raw: null, detail: null }
  }
  const presisi = parsePresisiDesimal(presisiDesimal)

  const byBab = {}
  const babs = []
  for (let i = 0; i < komps.length; i++) {
    const k = komps[i]
    const bab = k.bab_nama || 'Lainnya'
    if (!byBab[bab]) {
      byBab[bab] = []
      babs.push(bab)
    }
    byBab[bab].push(k)
  }

  const hitungRataBABRaw = (bab) => {
    const bKomps = byBab[bab] || []
    if (bKomps.length === 0) return null
    const babMetode = bKomps[0]?.metode_hitung || 'rata_rata'
    let totalBobot = 0
    let totalNilai = 0
    let hasVal = false
    for (let i = 0; i < bKomps.length; i++) {
      const k = bKomps[i]
      if (!includeKarakter && isKarakterKomponen(k.nama, k.deskripsi)) continue
      const val = getNilaiByNisn(nilaiMap[k.id], nisn)
      if (val !== null) {
        const w = babMetode === 'bobot_manual' ? (Number(k.bobot) || 1) : 1
        totalNilai += val * w
        totalBobot += w
        hasVal = true
      }
    }
    if (!hasVal || totalBobot === 0) return null
    return totalNilai / totalBobot
  }

  if (metode === METODE_BOBOT_KOMPONEN) {
    const babRata = babs.map(bab => ({ bab, rata: hitungRataBABRaw(bab) }))
    const res = hitungBobotKomponen(babRata, bobotKomponen, presisi)
    return {
      score: roundNilaiAkhir(res.akhirRaw, presisi.akhir),
      raw: res.akhirRaw,
      detail: { babRata, ...res }
    }
  }

  if (metode === 'rata_rata_langsung') {
    let total = 0
    let count = 0
    for (let i = 0; i < komps.length; i++) {
      const k = komps[i]
      if (!includeKarakter && isKarakterKomponen(k.nama, k.deskripsi)) continue
      const val = getNilaiByNisn(nilaiMap[k.id], nisn)
      if (val !== null) {
        total += val
        count++
      }
    }
    const raw = count > 0 ? total / count : null
    return { score: roundNilaiAkhir(raw, presisi.akhir), raw, detail: null }
  }

  if (metode === 'bobot_manual') {
    let total = 0
    let totalBobot = 0
    for (let i = 0; i < babs.length; i++) {
      const rBab = hitungRataBABRaw(babs[i])
      if (rBab !== null) {
        const b = Number(bobotDetail?.[babs[i]] || 0)
        total += rBab * b
        totalBobot += b
      }
    }
    const raw = totalBobot > 0 ? total / totalBobot : null
    return { score: roundNilaiAkhir(raw, presisi.akhir), raw, detail: null }
  }

  // Default: rata_rata bertingkat per BAB
  const vals = babs.map(hitungRataBABRaw).filter(v => v !== null)
  const raw = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null
  return { score: roundNilaiAkhir(raw, presisi.akhir), raw, detail: null }
}
