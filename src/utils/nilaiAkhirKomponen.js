// Metode "Rata-rata BAB + Bobot Komponen" (bobot_komponen)
//   1) rata-rata tiap BAB reguler
//   2) Nilai Akhir Bab = rata-rata dari rata-rata BAB reguler
//   3) Nilai Akhir = (NilaiAkhirBab*Wbab + PSTS*Wpsts + PSAS*Wpsas) / total bobot komponen yang TERISI
// Bobot diatur Kurikulum di pengaturan_sekolah.

export const METODE_BOBOT_KOMPONEN = 'bobot_komponen'
export const DEFAULT_BOBOT_KOMPONEN = { bab: 2, psts: 1, psas: 1 }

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
 * @returns {{nilaiAkhirBab:number|null, psts:number|null, psas:number|null, akhir:number|null}}
 */
export function hitungBobotKomponen(babRata, bobot) {
  const w = { ...DEFAULT_BOBOT_KOMPONEN, ...(bobot || {}) }
  const valid = (babRata || []).filter(x => x && x.rata !== null && x.rata !== undefined && !isNaN(Number(x.rata)))
  const nilaiAkhirBab = avg(valid.filter(x => isRegularBab(x.bab)).map(x => Number(x.rata)))
  const psts = avg(valid.filter(x => isPstsBab(x.bab)).map(x => Number(x.rata)))
  const psas = avg(valid.filter(x => isPsasBab(x.bab)).map(x => Number(x.rata)))

  let total = 0, bobotTotal = 0
  if (nilaiAkhirBab !== null) { total += nilaiAkhirBab * w.bab; bobotTotal += w.bab }
  if (psts !== null) { total += psts * w.psts; bobotTotal += w.psts }
  if (psas !== null) { total += psas * w.psas; bobotTotal += w.psas }
  const akhir = bobotTotal > 0 ? total / bobotTotal : null

  const r1 = (v) => (v === null ? null : +v.toFixed(1))
  return { nilaiAkhirBab: r1(nilaiAkhirBab), psts: r1(psts), psas: r1(psas), akhir: r1(akhir), akhirRaw: akhir }
}

export const NILAI_AKHIR_BAB_INFO =
  'Nilai Akhir Bab = rata-rata dari rata-rata setiap BAB (tidak termasuk PSTS & PSAS).'

export const describeBobotKomponen = (b) =>
  `(Nilai Akhir Bab × ${b.bab} + PSTS × ${b.psts} + PSAS × ${b.psas}) ÷ total bobot komponen yang terisi`

/**
 * Pembulatan Nilai Akhir standar rapor: 0.5 dibulatkan ke atas (half-up), rentang 0..100.
 * Menggunakan toFixed(6) terlebih dahulu untuk menghindari floating-point drift (mis. 74.49999999999999).
 */
export function roundNilaiAkhir(val) {
  if (val === null || val === undefined || val === '' || Number.isNaN(Number(val))) return null
  return Math.max(0, Math.min(100, Math.floor(Number(Number(val).toFixed(6)) + 0.5)))
}
