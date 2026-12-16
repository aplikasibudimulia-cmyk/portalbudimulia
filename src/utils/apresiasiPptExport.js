import PptxGenJS from 'pptxgenjs'
import { supabase } from '../supabaseClient'
import { downloadFile } from './fileDownloader'
import { buildApresiasiVisualAssets } from './apresiasiVisualAssets'

// Palet warna Gala Hitam & Emas Mewah (Serasi dengan Background Video Hujan Emas)
const PALETTE = {
  obsidian: '050402',
  obsidianCard: '110D06',
  obsidianRowEven: '0E0B05',
  obsidianRowOdd: '161108',
  obsidianTop3Row: '291F09',
  goldDeep: 'A67314',
  gold: 'F0B932',
  goldBright: 'FFF4C2',
  goldSoft: 'FCE38A',
  champagne: 'FAF0D2',
  white: 'FFFFFF',
  muted: 'D6C49A',
  darkText: '120C03'
}

const TITLE_SHADOW = {
  type: 'outer',
  color: '000000',
  blur: 8,
  offset: 2.5,
  angle: 45,
  opacity: 0.78
}

const SUBTLE_SHADOW = {
  type: 'outer',
  color: '000000',
  blur: 5,
  offset: 1.5,
  angle: 45,
  opacity: 0.65
}

// Pairing Font Canva sesuai pilihan user (otomatis dikenali Canva saat import .pptx)
const FONTS = {
  display: 'HK Modular',
  number: 'Lilita One',
  body: 'Etna Sans Serif',
  kelas: 'Brick Sans',
  table: 'Fredoka',
  regal: 'Georgia'
}

const DEFAULT_EXCLUDED_KEYWORDS = [
  'mandarin',
  'bimbingan konseling',
  'bk',
  'psbm',
  'english plus'
]

export const isDefaultExcludedMapel = (mapel) => {
  const name = String(mapel?.nama || '').trim().toLowerCase()
  const short = String(mapel?.singkatan || '').trim().toLowerCase()
  if (!name && !short) return false
  return DEFAULT_EXCLUDED_KEYWORDS.some((kw) => {
    if (kw === 'bk') {
      return name === 'bk' || short === 'bk' || name.includes('bimbingan konseling') || /\bbk\b/.test(name)
    }
    return name.includes(kw) || short.includes(kw)
  })
}

const DEFAULT_RANK_CONFIG = {
  order: ['poin', 'presensi', 'ekskul'],
  enabled: { poin: true, presensi: true, ekskul: true },
  noTies: true
}

const parseEkskulGradeVal = (raw) => {
  if (raw === null || raw === undefined) return 0
  const s = String(raw).trim().toUpperCase()
  if (!s || s === '-' || s === '—') return 0
  const num = Number(s)
  if (!Number.isNaN(num)) {
    if (num >= 90) return 4
    if (num >= 80) return 3
    if (num >= 70) return 2
    if (num >= 60) return 1
    return num > 0 ? 0.5 : 0
  }
  if (s === 'A' || s === 'SB' || s.includes('SANGAT BAIK')) return 4
  if (s === 'B' || s === 'BAIK') return 3
  if (s === 'C' || s.includes('CUKUP')) return 2
  if (s === 'D' || s.includes('KURANG')) return 1
  return 0
}

const getEkskulRankScore = (r) => {
  const det = r?.ekskulDetail || {}
  return parseEkskulGradeVal(det.pramuka) + parseEkskulGradeVal(det.utamaNilai)
}

const getPresensiPenalty = (r) => {
  return (Number(r?.alpha) || 0) * 10000 + (Number(r?.izin) || 0) * 100 + (Number(r?.sakit) || 0)
}

const compareStudentsForAward = (a, b, rankConfig = DEFAULT_RANK_CONFIG) => {
  const avgDiff = (b.avgScore ?? -1) - (a.avgScore ?? -1)
  if (avgDiff !== 0) return avgDiff
  const totalDiff = (b.totalScore ?? -1) - (a.totalScore ?? -1)
  if (totalDiff !== 0) return totalDiff

  const order = Array.isArray(rankConfig?.order) ? rankConfig.order : DEFAULT_RANK_CONFIG.order
  const enabled = rankConfig?.enabled || DEFAULT_RANK_CONFIG.enabled
  for (const key of order) {
    if (!enabled[key]) continue
    if (key === 'poin') {
      const diff = (b.totalPoin ?? -9999) - (a.totalPoin ?? -9999)
      if (diff !== 0) return diff
    } else if (key === 'presensi') {
      const diff = getPresensiPenalty(a) - getPresensiPenalty(b)
      if (diff !== 0) return diff
    } else if (key === 'ekskul') {
      const diff = getEkskulRankScore(b) - getEkskulRankScore(a)
      if (diff !== 0) return diff
    }
  }
  return String(a.nama || '').localeCompare(String(b.nama || ''), 'id')
}

const fmtScore = (val, decimals = 2) => {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—'
  return Number(val).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })
}

const fmtTotal = (val) => {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—'
  const num = Number(val)
  const isInt = Math.abs(num - Math.round(num)) < 0.001
  return num.toLocaleString('id-ID', {
    minimumFractionDigits: isInt ? 0 : 2,
    maximumFractionDigits: isInt ? 0 : 2
  })
}

const getInitials = (name) => {
  const parts = String(name || 'S').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'S'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

const buildPortraitUrl = (url) => {
  if (!url) return ''
  if (url.includes('/upload/')) {
    return url.replace('/upload/', '/upload/w_600,h_600,c_fill,g_face,q_auto:good,f_jpg/')
  }
  return url
}

/**
 * Memotong foto siswa menjadi lingkaran sempurna (PNG transparan) dengan vignette emas halus
 * agar menyatu sempurna di dalam bingkai cincin emas 3D tanpa sudut kotak keluar.
 */
async function cropImageToCircleDataUri(dataUri, size = 540) {
  if (!dataUri) return null
  return await new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d')
        const r = size / 2

        ctx.save()
        ctx.beginPath()
        ctx.arc(r, r, r - 2, 0, Math.PI * 2)
        ctx.closePath()
        ctx.clip()

        // Studio warm gold backlight di belakang foto (kalau foto PNG transparan)
        const bg = ctx.createRadialGradient(r, r * 0.85, size * 0.08, r, r, r)
        bg.addColorStop(0, '#5A4014')
        bg.addColorStop(0.65, '#261A07')
        bg.addColorStop(1, '#0C0803')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, size, size)

        // Cover-crop agak condong ke atas (bias wajah)
        const iw = img.naturalWidth || img.width || size
        const ih = img.naturalHeight || img.height || size
        const scale = Math.max(size / iw, size / ih)
        const dw = iw * scale
        const dh = ih * scale
        const dx = (size - dw) / 2
        const dy = Math.min(0, (size - dh) * 0.22)
        ctx.drawImage(img, dx, dy, dw, dh)

        // Vignette tepi halus agar menyatu dengan cincin emas 3D
        const vig = ctx.createRadialGradient(r, r, r * 0.72, r, r, r)
        vig.addColorStop(0, 'rgba(0, 0, 0, 0)')
        vig.addColorStop(0.85, 'rgba(18, 12, 3, 0.28)')
        vig.addColorStop(1, 'rgba(10, 6, 1, 0.65)')
        ctx.fillStyle = vig
        ctx.fillRect(0, 0, size, size)

        ctx.restore()
        resolve(canvas.toDataURL('image/png'))
      } catch {
        resolve(dataUri)
      }
    }
    img.onerror = () => resolve(dataUri)
    img.src = dataUri
  })
}

async function fetchImageAsDataUri(url, timeoutMs = 12000) {
  if (!url) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, { mode: 'cors', signal: controller.signal })
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function fetchSchoolLogoDataUri() {
  const candidates = [
    '/logo_budimulia_transparent.png',
    '/logo_smp_budi_mulia.png',
    '/logo_budimulia.png',
    '/logo.png'
  ]
  for (const path of candidates) {
    const uri = await fetchImageAsDataUri(path, 6000)
    if (uri) return uri
  }
  return null
}

async function fetchStudentPhotosMap(students, activeTaId, onProgress) {
  const photoMap = {}
  const nisnSet = new Set()
  students.forEach((s) => {
    const raw = String(s.nisn || '').trim()
    if (!raw) return
    nisnSet.add(raw)
    const noZero = raw.replace(/^0+/, '')
    if (noZero) nisnSet.add(noZero)
  })
  const allNisns = Array.from(nisnSet)
  if (allNisns.length === 0) return photoMap

  if (onProgress) onProgress(`Mengambil daftar foto ${students.length} murid dari eBudimulia...`)

  const urlByNisn = {}
  for (let i = 0; i < allNisns.length; i += 80) {
    const chunk = allNisns.slice(i, i + 80)
    const { data } = await supabase
      .from('foto')
      .select('nisn, cloudinary_url, tahun_ajaran_id')
      .in('nisn', chunk)
    const grouped = {}
    ;(data || []).forEach((row) => {
      const key = String(row.nisn || '').trim()
      if (!key || !row.cloudinary_url) return
      if (!grouped[key]) grouped[key] = []
      grouped[key].push(row)
    })
    Object.entries(grouped).forEach(([key, rows]) => {
      const matchTa = activeTaId ? rows.find((r) => r.tahun_ajaran_id === activeTaId) : null
      const pick = matchTa || rows[0]
      if (pick?.cloudinary_url) {
        urlByNisn[key] = buildPortraitUrl(pick.cloudinary_url)
        const noZero = key.replace(/^0+/, '')
        if (noZero && !urlByNisn[noZero]) urlByNisn[noZero] = urlByNisn[key]
      }
    })
  }

  // Download foto secara paralel (konkurensi 8) menjadi base64 agar tertanam permanen di PPTX & Canva
  const uniqueTasks = []
  const seenUrl = new Set()
  students.forEach((s) => {
    const raw = String(s.nisn || '').trim()
    const noZero = raw.replace(/^0+/, '')
    const url = urlByNisn[raw] || urlByNisn[noZero]
    if (url && !seenUrl.has(url)) {
      seenUrl.add(url)
      uniqueTasks.push({ url, keys: [raw, noZero].filter(Boolean) })
    }
  })

  let doneCount = 0
  let cursor = 0
  const concurrency = Math.min(8, Math.max(1, uniqueTasks.length))
  const urlToDataUri = {}

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (cursor < uniqueTasks.length) {
        const task = uniqueTasks[cursor++]
        const rawUri = await fetchImageAsDataUri(task.url, 12000)
        if (rawUri) {
          const circularUri = await cropImageToCircleDataUri(rawUri, 540)
          urlToDataUri[task.url] = circularUri || rawUri
        }
        doneCount++
        if (onProgress && (doneCount % 5 === 0 || doneCount === uniqueTasks.length)) {
          onProgress(`Memuat foto murid (${doneCount}/${uniqueTasks.length})...`)
        }
      }
    })
  )

  students.forEach((s) => {
    const raw = String(s.nisn || '').trim()
    const noZero = raw.replace(/^0+/, '')
    const url = urlByNisn[raw] || urlByNisn[noZero]
    if (url && urlToDataUri[url]) {
      photoMap[raw] = urlToDataUri[url]
      if (noZero) photoMap[noZero] = urlToDataUri[url]
    }
  })

  return photoMap
}

function registerGalaSlideMasters(pptx, assets, backgroundMode = 'gold') {
  const isGreenscreen = backgroundMode === 'greenscreen'
  const bgs = assets.backgrounds
  const masters = [
    ['GALA_COVER', bgs.cover],
    ['GALA_DIVIDER_STD', bgs.dividerStandard],
    ['GALA_DIVIDER_TOP10', bgs.dividerTop10],
    ['GALA_SPOTLIGHT_STD', bgs.spotlightStandard],
    ['GALA_SPOTLIGHT_TOP3', bgs.spotlightTop3],
    ['GALA_RECAP', bgs.recap],
    ['GALA_FINALE', bgs.finale]
  ]
  masters.forEach(([title, data]) => {
    pptx.defineSlideMaster({
      title,
      background: isGreenscreen ? { color: '00FF00' } : { data }
    })
  })
}

function addGalaFooterAndLogo(slide, { logoDataUri = null, showCornerLogo = true, semesterLabel = '', schoolName = 'SMP BUDI MULIA JAKARTA' } = {}) {
  slide.addText(
    `${schoolName.toUpperCase()}   ✦   APRESIASI MURID BERPRESTASI${semesterLabel ? `   ✦   ${semesterLabel.toUpperCase()}` : ''}`,
    {
      x: 0.6,
      y: 7.08,
      w: 12.133,
      h: 0.32,
      fontFace: FONTS.body,
      fontSize: 9.5,
      bold: true,
      color: PALETTE.muted,
      align: 'center',
      valign: 'middle',
      charSpacing: 1.8
    }
  )

  if (showCornerLogo && logoDataUri) {
    slide.addImage({
      data: logoDataUri,
      x: 12.42,
      y: 0.24,
      w: 0.56,
      h: 0.72
    })
  }
}

/**
 * Helper: Menempatkan Potret Siswa Melingkar + Cincin Emas 3D + Daun Laurel + Pedestal Piala + Medali Peringkat.
 * 100% PNG transparan sehingga saat background diganti video MP4 hujan emas, video terlihat di belakangnya!
 */
function addCircularPedestalPortrait(slide, { x, y, w, h, photoDataUri, studentName, rank, isTop3, isGreenscreen = false, assets }) {
  // 1. Aura emas lembut di belakang cincin (dilewati pada mode greenscreen agar chroma-key bersih tanpa halo hijau)
  if (!isGreenscreen) {
    slide.addImage({
      data: assets.pedestalBack,
      x,
      y,
      w,
      h
    })
  }

  // Proporsi persis canvas 760x840: center cincin (380, 340), radius dalam ~234px -> diameter ~466px
  const ringCenterX = x + w * (380 / 760)
  const ringCenterY = y + h * (340 / 840)
  const photoD = w * (466 / 760)
  const photoX = ringCenterX - photoD / 2
  const photoY = ringCenterY - photoD / 2

  // 2. Foto siswa berbentuk lingkaran (PNG transparan) atau avatar inisial emas
  if (photoDataUri) {
    slide.addImage({
      data: photoDataUri,
      x: photoX,
      y: photoY,
      w: photoD,
      h: photoD
    })
  } else {
    slide.addShape('ellipse', {
      x: photoX,
      y: photoY,
      w: photoD,
      h: photoD,
      fill: { color: PALETTE.obsidianCard },
      line: { color: PALETTE.gold, pt: 1.5 }
    })
    slide.addText(getInitials(studentName), {
      x: photoX,
      y: photoY,
      w: photoD,
      h: photoD,
      fontFace: FONTS.display,
      fontSize: Math.round(photoD * 14),
      bold: true,
      color: PALETTE.goldBright,
      align: 'center',
      valign: 'middle'
    })
  }

  // 3. Bingkai cincin emas 3D + daun laurel + pedestal piala + medali pita (PNG transparan)
  slide.addImage({
    data: isTop3 ? assets.pedestalFrameTop3 : assets.pedestalFrameStandard,
    x,
    y,
    w,
    h
  })

  // 4. Nomor peringkat di tengah medali depan pedestal (380, 636)
  const medCenterX = x + w * (380 / 760)
  const medCenterY = y + h * (636 / 840)
  const medBox = w * 0.145
  slide.addText(`#${rank}`, {
    x: medCenterX - medBox / 2,
    y: medCenterY - medBox / 2,
    w: medBox,
    h: medBox,
    fontFace: FONTS.number,
    fontSize: rank >= 10 ? Math.max(12, Math.round(w * 3.5)) : Math.max(14, Math.round(w * 4.2)),
    bold: true,
    color: PALETTE.goldBright,
    align: 'center',
    valign: 'middle'
  })
}

function addCoverSlide(pptx, { eventTitle, semesterLabel, schoolName, logoDataUri, assets }) {
  const slide = pptx.addSlide({ masterName: 'GALA_COVER' })

  if (logoDataUri) {
    slide.addImage({
      data: logoDataUri,
      x: 5.916,
      y: 0.48,
      w: 1.5,
      h: 1.94
    })
  }

  // Mahkota & header laurel
  slide.addImage({
    data: assets.crownHeader,
    x: 3.166,
    y: 2.38,
    w: 7.0,
    h: 1.71
  })
  slide.addText(schoolName.toUpperCase(), {
    x: 3.9,
    y: 3.48,
    w: 5.533,
    h: 0.36,
    fontFace: FONTS.body,
    fontSize: 13.5,
    bold: true,
    color: PALETTE.goldBright,
    align: 'center',
    valign: 'middle',
    charSpacing: 3.5,
    shadow: SUBTLE_SHADOW
  })

  slide.addText('APRESIASI MURID\nBERPRESTASI', {
    x: 1.0,
    y: 3.92,
    w: 11.333,
    h: 1.48,
    fontFace: FONTS.display,
    fontSize: 44,
    bold: true,
    color: PALETTE.white,
    align: 'center',
    lineSpacingMultiple: 1.08,
    shadow: TITLE_SHADOW
  })

  slide.addImage({
    data: assets.goldStreakDivider,
    x: 3.866,
    y: 5.34,
    w: 5.6,
    h: 0.44
  })

  // Plakat hitam-emas untuk Semester
  slide.addImage({
    data: assets.bannerPlaque,
    x: 3.916,
    y: 5.76,
    w: 5.5,
    h: 0.88
  })
  slide.addText((semesterLabel || eventTitle).toUpperCase(), {
    x: 4.15,
    y: 5.88,
    w: 5.033,
    h: 0.64,
    fontFace: FONTS.body,
    fontSize: 15,
    bold: true,
    color: PALETTE.goldBright,
    align: 'center',
    valign: 'middle',
    charSpacing: 2,
    shadow: SUBTLE_SHADOW
  })

  slide.addText('"Meraih Prestasi, Membangun Karakter Mulia"', {
    x: 1.8,
    y: 6.72,
    w: 9.733,
    h: 0.4,
    fontFace: FONTS.regal,
    fontSize: 14,
    italic: true,
    color: PALETTE.muted,
    align: 'center',
    shadow: SUBTLE_SHADOW
  })
}

function addSectionDividerSlide(pptx, { gradeLabel, rangeTitle, subtitle, logoDataUri, semesterLabel, schoolName, isTop10 = false, assets }) {
  const slide = pptx.addSlide({ masterName: isTop10 ? 'GALA_DIVIDER_TOP10' : 'GALA_DIVIDER_STD' })
  addGalaFooterAndLogo(slide, { logoDataUri, showCornerLogo: true, semesterLabel, schoolName })

  slide.addImage({
    data: assets.crownHeader,
    x: 3.066,
    y: 0.72,
    w: 7.2,
    h: 1.76
  })
  slide.addText(
    isTop10 ? `10 BESAR TERBAIK  •  ${gradeLabel.toUpperCase()}` : `PENGHARGAAN PRESTASI  •  ${gradeLabel.toUpperCase()}`,
    {
      x: 3.8,
      y: 1.86,
      w: 5.733,
      h: 0.36,
      fontFace: FONTS.body,
      fontSize: 13,
      bold: true,
      color: PALETTE.goldBright,
      align: 'center',
      valign: 'middle',
      charSpacing: 2.4,
      shadow: SUBTLE_SHADOW
    }
  )

  slide.addText(`APRESIASI ${gradeLabel.toUpperCase()}`, {
    x: 0.8,
    y: 2.68,
    w: 11.733,
    h: 0.88,
    fontFace: FONTS.display,
    fontSize: 46,
    bold: true,
    color: PALETTE.white,
    align: 'center',
    shadow: TITLE_SHADOW
  })

  slide.addText(rangeTitle, {
    x: 1.0,
    y: 3.62,
    w: 11.333,
    h: 1.38,
    fontFace: FONTS.number,
    fontSize: 74,
    bold: true,
    color: PALETTE.goldBright,
    align: 'center',
    shadow: TITLE_SHADOW
  })

  slide.addImage({
    data: assets.goldStreakDivider,
    x: 3.666,
    y: 4.96,
    w: 6.0,
    h: 0.48
  })

  slide.addImage({
    data: assets.bannerPlaque,
    x: 3.416,
    y: 5.56,
    w: 6.5,
    h: 0.9
  })
  slide.addText(subtitle, {
    x: 3.65,
    y: 5.68,
    w: 6.033,
    h: 0.66,
    fontFace: FONTS.body,
    fontSize: 16,
    bold: true,
    color: PALETTE.champagne,
    align: 'center',
    valign: 'middle',
    shadow: SUBTLE_SHADOW
  })
}

function addStudentSpotlightSlide(pptx, { student, rank, gradeLabel, photoDataUri, logoDataUri, semesterLabel, schoolName, decimalPlaces, isGreenscreen = false, assets }) {
  const isTop3 = rank <= 3
  const slide = pptx.addSlide({ masterName: isTop3 ? 'GALA_SPOTLIGHT_TOP3' : 'GALA_SPOTLIGHT_STD' })
  addGalaFooterAndLogo(slide, { logoDataUri, showCornerLogo: true, semesterLabel, schoolName })

  // ── KIRI: Potret Melingkar + Cincin Emas 3D + Daun Laurel + Pedestal Piala ──
  addCircularPedestalPortrait(slide, {
    x: 0.45,
    y: 0.66,
    w: 5.15,
    h: 5.69,
    photoDataUri,
    studentName: student.nama,
    rank,
    isTop3,
    isGreenscreen,
    assets
  })

  // ── KANAN: Layout Editorial Gala Hitam & Emas (Persis Referensi) ──
  const rightX = 5.85
  const rightW = 6.95

  // 1. Mahkota Emas + Header "APRESIASI UNTUK PRESTASI LUAR BIASA" diapit daun laurel
  slide.addImage({
    data: assets.crownHeader,
    x: rightX + 0.15,
    y: 0.42,
    w: 6.65,
    h: 1.62
  })
  slide.addText('APRESIASI UNTUK PRESTASI LUAR BIASA', {
    x: rightX + 0.85,
    y: 1.46,
    w: 5.25,
    h: 0.36,
    fontFace: FONTS.body,
    fontSize: 12.5,
    bold: true,
    color: PALETTE.goldSoft,
    align: 'center',
    valign: 'middle',
    charSpacing: 1.6,
    shadow: SUBTLE_SHADOW
  })

  // 2. Label & Nama Murid Besar Bercahaya
  slide.addText('NAMA MURID:', {
    x: rightX,
    y: 1.96,
    w: rightW,
    h: 0.28,
    fontFace: FONTS.regal,
    fontSize: 12,
    bold: true,
    italic: true,
    color: PALETTE.muted,
    align: 'center',
    charSpacing: 2.2
  })

  const namaStr = String(student.nama || '-').toUpperCase()
  const nameFontSize = namaStr.length > 34 ? 21 : namaStr.length > 24 ? 25 : 29
  slide.addText(namaStr, {
    x: rightX,
    y: 2.24,
    w: rightW,
    h: 0.88,
    fontFace: FONTS.display,
    fontSize: nameFontSize,
    bold: true,
    color: PALETTE.champagne,
    align: 'center',
    valign: 'middle',
    shadow: TITLE_SHADOW
  })

  // 3. Garis Kilau Cahaya Emas Horizontal
  slide.addImage({
    data: assets.goldStreakDivider,
    x: rightX + 0.775,
    y: 3.06,
    w: 5.4,
    h: 0.44
  })

  // 4. Kelas & Capaian Nilai
  slide.addText('KELAS & CAPAIAN NILAI:', {
    x: rightX,
    y: 3.5,
    w: rightW,
    h: 0.28,
    fontFace: FONTS.body,
    fontSize: 11,
    bold: true,
    color: PALETTE.muted,
    align: 'center',
    charSpacing: 2
  })

  slide.addText(`KELAS ${student.kelas || '-'}`, {
    x: rightX,
    y: 3.76,
    w: rightW,
    h: 0.44,
    fontFace: FONTS.kelas,
    fontSize: 24,
    bold: true,
    color: PALETTE.white,
    align: 'center',
    valign: 'middle',
    charSpacing: 1.5,
    shadow: SUBTLE_SHADOW
  })

  slide.addText(
    `Total Nilai: ${fmtTotal(student.totalScore)}   ✦   Rata-Rata: ${fmtScore(student.avgScore, decimalPlaces)}`,
    {
      x: rightX,
      y: 4.2,
      w: rightW,
      h: 0.32,
      fontFace: FONTS.body,
      fontSize: 14,
      bold: true,
      color: PALETTE.goldSoft,
      align: 'center',
      valign: 'middle',
      charSpacing: 0.6,
      shadow: SUBTLE_SHADOW
    }
  )

  // 5. Plakat Oktagonal Hitam-Emas + Piala 3D + 5 Bintang Emas
  const plaqueX = rightX + 0.15
  const plaqueY = 4.58
  const plaqueW = 6.65
  const plaqueH = 2.385

  slide.addImage({
    data: assets.awardPlaqueWithTrophy,
    x: plaqueX,
    y: plaqueY,
    w: plaqueW,
    h: plaqueH
  })

  // Tab atas plakat: "KATEGORI PENGHARGAAN:"
  slide.addText(`KATEGORI PENGHARGAAN • ${gradeLabel.toUpperCase()}`, {
    x: plaqueX + 1.45,
    y: plaqueY + 0.2,
    w: plaqueW - 2.9,
    h: 0.34,
    fontFace: FONTS.body,
    fontSize: 10.5,
    bold: true,
    color: PALETTE.goldSoft,
    align: 'center',
    valign: 'middle',
    charSpacing: 1.4
  })

  // Judul Kategori Penghargaan di dalam plakat (sebelah kanan ikon piala)
  const awardLabel = isTop3 ? `Juara Terbaik ${rank}` : `Peringkat ${rank}`
  slide.addText(awardLabel, {
    x: plaqueX + 1.55,
    y: plaqueY + 0.66,
    w: plaqueW - 1.9,
    h: 0.9,
    fontFace: FONTS.regal,
    fontSize: isTop3 ? 37 : 35,
    bold: true,
    italic: true,
    color: PALETTE.goldBright,
    align: 'center',
    valign: 'middle',
    shadow: TITLE_SHADOW
  })
}

function addRecapTableSlide(pptx, { title, subtitle, rows, logoDataUri, semesterLabel, schoolName, decimalPlaces, highlightTop3 = false, assets }) {
  const slide = pptx.addSlide({ masterName: 'GALA_RECAP' })
  addGalaFooterAndLogo(slide, { logoDataUri, showCornerLogo: true, semesterLabel, schoolName })

  slide.addText(title.toUpperCase(), {
    x: 0.85,
    y: 0.3,
    w: 11.2,
    h: 0.56,
    fontFace: FONTS.display,
    fontSize: 25,
    bold: true,
    color: PALETTE.goldBright,
    align: 'center',
    shadow: TITLE_SHADOW
  })

  slide.addText(subtitle, {
    x: 0.85,
    y: 0.84,
    w: 11.2,
    h: 0.34,
    fontFace: FONTS.body,
    fontSize: 13.5,
    bold: true,
    color: PALETTE.muted,
    align: 'center',
    charSpacing: 1
  })

  slide.addImage({
    data: assets.goldStreakDivider,
    x: 4.166,
    y: 1.12,
    w: 5.0,
    h: 0.34
  })

  const tableRows = [
    [
      { text: 'PERINGKAT', options: { bold: true, color: PALETTE.darkText, fill: { color: PALETTE.gold }, align: 'center', fontFace: FONTS.table, fontSize: 12 } },
      { text: 'NAMA MURID', options: { bold: true, color: PALETTE.darkText, fill: { color: PALETTE.gold }, align: 'left', fontFace: FONTS.table, fontSize: 12 } },
      { text: 'KELAS', options: { bold: true, color: PALETTE.darkText, fill: { color: PALETTE.gold }, align: 'center', fontFace: FONTS.table, fontSize: 12 } },
      { text: 'TOTAL NILAI', options: { bold: true, color: PALETTE.darkText, fill: { color: PALETTE.gold }, align: 'center', fontFace: FONTS.table, fontSize: 12 } },
      { text: 'RATA-RATA', options: { bold: true, color: PALETTE.darkText, fill: { color: PALETTE.gold }, align: 'center', fontFace: FONTS.table, fontSize: 12 } }
    ]
  ]

  rows.forEach((r, idx) => {
    const isTop = highlightTop3 && r.computedRank <= 3
    const rowFill = isTop
      ? PALETTE.obsidianTop3Row
      : idx % 2 === 0
      ? PALETTE.obsidianRowEven
      : PALETTE.obsidianRowOdd
    const rankColor = isTop ? PALETTE.goldBright : PALETTE.champagne
    const scoreColor = isTop ? PALETTE.goldBright : PALETTE.white

    tableRows.push([
      {
        text: isTop ? `★ ${r.computedRank}` : String(r.computedRank),
        options: { bold: true, color: rankColor, fill: { color: rowFill }, align: 'center', fontFace: FONTS.table, fontSize: 13 }
      },
      {
        text: String(r.nama || '-'),
        options: { bold: isTop, color: PALETTE.white, fill: { color: rowFill }, align: 'left', fontFace: FONTS.table, fontSize: 13 }
      },
      {
        text: String(r.kelas || '-'),
        options: { bold: true, color: PALETTE.muted, fill: { color: rowFill }, align: 'center', fontFace: FONTS.table, fontSize: 12 }
      },
      {
        text: fmtTotal(r.totalScore),
        options: { bold: true, color: scoreColor, fill: { color: rowFill }, align: 'center', fontFace: FONTS.table, fontSize: 13 }
      },
      {
        text: fmtScore(r.avgScore, decimalPlaces),
        options: { bold: true, color: PALETTE.goldSoft, fill: { color: rowFill }, align: 'center', fontFace: FONTS.table, fontSize: 13 }
      }
    ])
  })

  slide.addTable(tableRows, {
    x: 0.8,
    y: 1.48,
    w: 11.733,
    colW: [1.45, 5.483, 1.4, 1.7, 1.7],
    rowH: 0.48,
    border: { type: 'solid', color: '5E4212', pt: 0.75 },
    valign: 'middle',
    margin: [4, 8, 4, 8]
  })
}

function addGrandChampionsSlide(pptx, { champions, photoMap, logoDataUri, semesterLabel, schoolName, decimalPlaces, isGreenscreen = false, assets }) {
  const slide = pptx.addSlide({ masterName: 'GALA_FINALE' })
  addGalaFooterAndLogo(slide, { logoDataUri, showCornerLogo: true, semesterLabel, schoolName })

  slide.addText('★  JUARA TERBAIK 1 SETIAP TINGKAT  ★', {
    x: 0.7,
    y: 0.28,
    w: 11.933,
    h: 0.58,
    fontFace: FONTS.display,
    fontSize: 28,
    bold: true,
    color: PALETTE.goldBright,
    align: 'center',
    shadow: TITLE_SHADOW
  })

  slide.addText(`Tiga Prestasi Tertinggi  •  ${schoolName}`, {
    x: 0.9,
    y: 0.84,
    w: 11.533,
    h: 0.34,
    fontFace: FONTS.body,
    fontSize: 14,
    color: PALETTE.muted,
    align: 'center',
    charSpacing: 1.2
  })

  const count = Math.max(1, champions.length)
  const colW = 3.9
  const gap = 0.34
  const totalW = count * colW + (count - 1) * gap
  const startX = (13.333 - totalW) / 2

  champions.forEach((item, idx) => {
    const cx = startX + idx * (colW + gap)
    const stu = item.student
    const rawNisn = String(stu.nisn || '').trim()
    const photo = photoMap[rawNisn] || photoMap[rawNisn.replace(/^0+/, '')] || null

    // Badge tingkat di atas pedestal
    slide.addImage({
      data: assets.bannerPlaque,
      x: cx + 0.55,
      y: 1.26,
      w: colW - 1.1,
      h: 0.52
    })
    slide.addText(`JUARA 1 • KELAS ${item.grade}`, {
      x: cx + 0.65,
      y: 1.32,
      w: colW - 1.3,
      h: 0.4,
      fontFace: FONTS.body,
      fontSize: 11.5,
      bold: true,
      color: PALETTE.goldBright,
      align: 'center',
      valign: 'middle',
      charSpacing: 1.2
    })

    // Potret melingkar + pedestal piala emas 3D
    const pedW = 3.16
    const pedH = 3.49
    addCircularPedestalPortrait(slide, {
      x: cx + (colW - pedW) / 2,
      y: 1.76,
      w: pedW,
      h: pedH,
      photoDataUri: photo,
      studentName: stu.nama,
      rank: 1,
      isTop3: true,
      isGreenscreen,
      assets
    })

    // Nama Juara
    const namaStr = String(stu.nama || '-').toUpperCase()
    slide.addText(namaStr, {
      x: cx + 0.08,
      y: 5.28,
      w: colW - 0.16,
      h: 0.66,
      fontFace: FONTS.display,
      fontSize: namaStr.length > 26 ? 12 : 14,
      bold: true,
      color: PALETTE.champagne,
      align: 'center',
      valign: 'middle',
      shadow: SUBTLE_SHADOW
    })

    // Kelas & Nilai
    slide.addText(`KELAS ${stu.kelas || '-'}`, {
      x: cx + 0.1,
      y: 5.94,
      w: colW - 0.2,
      h: 0.32,
      fontFace: FONTS.kelas,
      fontSize: 13.5,
      bold: true,
      color: PALETTE.goldSoft,
      align: 'center',
      charSpacing: 1.5
    })

    slide.addShape('roundRect', {
      x: cx + 0.2,
      y: 6.28,
      w: colW - 0.4,
      h: 0.56,
      rectRadius: 0.14,
      fill: { color: PALETTE.obsidianCard },
      line: { color: PALETTE.gold, pt: 1.1 }
    })
    slide.addText(
      `Total: ${fmtTotal(stu.totalScore)}  •  Rata-rata: ${fmtScore(stu.avgScore, decimalPlaces)}`,
      {
        x: cx + 0.24,
        y: 6.3,
        w: colW - 0.48,
        h: 0.52,
        fontFace: FONTS.body,
        fontSize: 11.5,
        bold: true,
        color: PALETTE.goldBright,
        align: 'center',
        valign: 'middle'
      }
    )
  })
}

function addClosingSlide(pptx, { schoolName, semesterLabel, logoDataUri, assets }) {
  const slide = pptx.addSlide({ masterName: 'GALA_COVER' })

  if (logoDataUri) {
    slide.addImage({
      data: logoDataUri,
      x: 5.916,
      y: 0.58,
      w: 1.5,
      h: 1.94
    })
  }

  slide.addImage({
    data: assets.crownHeader,
    x: 3.166,
    y: 2.52,
    w: 7.0,
    h: 1.71
  })
  slide.addText('TERIMA KASIH & APRESIASI SETINGGI-TINGGINYA', {
    x: 3.7,
    y: 3.62,
    w: 5.933,
    h: 0.34,
    fontFace: FONTS.body,
    fontSize: 12,
    bold: true,
    color: PALETTE.goldSoft,
    align: 'center',
    valign: 'middle',
    charSpacing: 2,
    shadow: SUBTLE_SHADOW
  })

  slide.addText('SELAMAT & SUKSES', {
    x: 1.2,
    y: 4.1,
    w: 10.933,
    h: 0.96,
    fontFace: FONTS.display,
    fontSize: 48,
    bold: true,
    color: PALETTE.goldBright,
    align: 'center',
    shadow: TITLE_SHADOW
  })

  slide.addImage({
    data: assets.goldStreakDivider,
    x: 3.866,
    y: 5.04,
    w: 5.6,
    h: 0.44
  })

  slide.addText('Teruslah bertumbuh, berkarya, berprestasi, dan menjadi teladan.', {
    x: 1.6,
    y: 5.56,
    w: 10.133,
    h: 0.5,
    fontFace: FONTS.regal,
    fontSize: 18,
    italic: true,
    color: PALETTE.champagne,
    align: 'center',
    shadow: SUBTLE_SHADOW
  })

  slide.addText(`${schoolName.toUpperCase()}${semesterLabel ? `   ✦   ${semesterLabel.toUpperCase()}` : ''}`, {
    x: 1.4,
    y: 6.28,
    w: 10.533,
    h: 0.42,
    fontFace: FONTS.body,
    fontSize: 13.5,
    bold: true,
    color: PALETTE.muted,
    align: 'center',
    charSpacing: 2.2
  })
}

/**
 * Mengekspor Presentasi PPTX Apresiasi Siswa Berprestasi (full ~72 slide lengkap dengan foto siswa asli dari eBudimulia).
 * Hasil file .pptx dapat langsung dibuka di PowerPoint maupun di-upload/import ke Canva agar semua elemen tetap editable.
 */
export async function exportApresiasiPptx({
  dataset,
  activeTa,
  selectedMapelIds = [],
  schoolName = 'SMP BUDI MULIA JAKARTA',
  semesterLabel = 'Semester Ganjil 2026/2027',
  includeTop10Recap = true,
  backgroundMode = 'gold',
  decimalPlaces = 2,
  rankConfig = DEFAULT_RANK_CONFIG,
  onProgress
}) {
  if (!dataset) throw new Error('Dataset Master Leger belum tersedia.')

  const isGreenscreen = backgroundMode === 'greenscreen'

  const safeDecimals = Math.max(0, Math.min(4, Number.isFinite(Number(decimalPlaces)) ? Number(decimalPlaces) : 2))
  const mapelPool = dataset.mapels || []
  const activeMapels = selectedMapelIds.length > 0
    ? mapelPool.filter((m) => selectedMapelIds.includes(m.id))
    : mapelPool.filter((m) => !isDefaultExcludedMapel(m))

  if (activeMapels.length === 0) {
    throw new Error('Pilih minimal 1 mata pelajaran untuk dihitung dalam peringkat.')
  }

  if (onProgress) onProgress('Menghitung peringkat 20 besar per tingkat (Kelas 7–9)...')

  // Hitung ulang Total Nilai & Rata-rata khusus dari mapel terpilih (tanpa Mandarin, BK, PSBM, English Plus)
  const recomputed = (dataset.studentRows || []).map((r) => {
    let totalScore = 0
    let scoredCount = 0
    for (const m of activeMapels) {
      const sc = r.mapelScores?.[m.id]
      if (sc !== null && sc !== undefined && !Number.isNaN(Number(sc))) {
        totalScore += Number(sc)
        scoredCount++
      }
    }
    const avgScoreRaw = scoredCount > 0 ? totalScore / scoredCount : null
    const avgScore = avgScoreRaw !== null ? +avgScoreRaw.toFixed(safeDecimals) : null
    return {
      ...r,
      totalScore: scoredCount > 0 ? +totalScore.toFixed(safeDecimals) : null,
      avgScore,
      scoredCount
    }
  })

  // Kelompokkan per tingkat (7, 8, 9) dan ambil Top 20 masing-masing
  const targetGrades = [...(dataset.grades || ['7', '8', '9'])]
    .map(String)
    .sort((a, b) => Number(a) - Number(b))

  const gradeBuckets = []
  const allAwardedStudents = []

  targetGrades.forEach((grade) => {
    const gradeRows = recomputed
      .filter((r) => String(r.grade || String(r.kelas || '').replace(/\D/g, '')) === grade && r.avgScore !== null)
      .sort((a, b) => compareStudentsForAward(a, b, rankConfig))
      .slice(0, 20)
      .map((r, idx) => ({ ...r, computedRank: idx + 1 }))

    if (gradeRows.length > 0) {
      gradeBuckets.push({ grade, rows: gradeRows })
      allAwardedStudents.push(...gradeRows)
    }
  })

  if (allAwardedStudents.length === 0) {
    throw new Error('Belum ada data nilai murid yang dapat dihitung untuk presentasi apresiasi.')
  }

  // Ambil logo sekolah & seluruh foto murid Top 20 dari tabel `foto` eBudimulia
  const [logoDataUri, photoMap] = await Promise.all([
    fetchSchoolLogoDataUri(),
    fetchStudentPhotosMap(allAwardedStudents, activeTa?.id || null, onProgress)
  ])

  if (onProgress) onProgress('Merender latar panggung & ornamen Gala Penganugerahan (HD)...')
  const assets = buildApresiasiVisualAssets()

  if (onProgress) onProgress('Menyusun slide presentasi Apresiasi Murid Berprestasi...')

  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE' // 13.333 x 7.5 in (16:9 Widescreen — pas untuk proyektor & Canva)
  pptx.author = 'Kurikulum SMP Budi Mulia Jakarta — eBudimulia'
  pptx.company = schoolName
  pptx.title = `Apresiasi Murid Berprestasi ${semesterLabel} – ${schoolName}`

  // Daftarkan Slide Master Gala (deduplikasi media otomatis — ringan, tajam, & tidak mudah bergeser di Canva)
  registerGalaSlideMasters(pptx, assets, backgroundMode)

  // 1. Cover Slide
  addCoverSlide(pptx, {
    eventTitle: `Apresiasi Murid Berprestasi ${semesterLabel}`,
    semesterLabel,
    schoolName,
    logoDataUri,
    assets
  })

  const grandChampions = []

  // 2. Untuk setiap tingkat: Kelas 7 -> Kelas 8 -> Kelas 9
  for (const bucket of gradeBuckets) {
    const gradeLabel = `Kelas ${bucket.grade}`
    if (onProgress) onProgress(`Menyusun slide ${gradeLabel} (Peringkat 20 → 1)...`)

    const rank11to20 = bucket.rows.filter((r) => r.computedRank >= 11 && r.computedRank <= 20)
    const rank1to10 = bucket.rows.filter((r) => r.computedRank >= 1 && r.computedRank <= 10)

    if (bucket.rows[0]) {
      grandChampions.push({ grade: bucket.grade, student: bucket.rows[0] })
    }

    // Bagian A: Peringkat 20 -> 11
    if (rank11to20.length > 0) {
      const startRank = rank11to20[rank11to20.length - 1].computedRank
      const endRank = rank11to20[0].computedRank
      addSectionDividerSlide(pptx, {
        gradeLabel,
        rangeTitle: `${startRank} → ${endRank}`,
        subtitle: `Apresiasi Peringkat ${startRank} sampai ${endRank} • ${semesterLabel}`,
        logoDataUri,
        semesterLabel,
        schoolName,
        isTop10: false,
        assets
      })

      // Tampilkan berurutan mundur: 20, 19, 18, ..., 11 (masing-masing 1 slide!)
      const countdown20to11 = [...rank11to20].sort((a, b) => b.computedRank - a.computedRank)
      for (const stu of countdown20to11) {
        const rawNisn = String(stu.nisn || '').trim()
        const photoDataUri = photoMap[rawNisn] || photoMap[rawNisn.replace(/^0+/, '')] || null
        addStudentSpotlightSlide(pptx, {
          student: stu,
          rank: stu.computedRank,
          gradeLabel,
          photoDataUri,
          logoDataUri,
          semesterLabel,
          schoolName,
          decimalPlaces: safeDecimals,
          isGreenscreen,
          assets
        })
      }

      // Slide Rekap Peringkat 11 - 20
      addRecapTableSlide(pptx, {
        title: `Rekap Murid Berprestasi ${gradeLabel}`,
        subtitle: `Peringkat ${endRank} – ${startRank}  •  ${activeMapels.length} Mata Pelajaran Utama`,
        rows: [...rank11to20].sort((a, b) => a.computedRank - b.computedRank),
        logoDataUri,
        semesterLabel,
        schoolName,
        decimalPlaces: safeDecimals,
        highlightTop3: false,
        assets
      })
    }

    // Bagian B: Peringkat 10 -> 1
    if (rank1to10.length > 0) {
      const startRank = rank1to10[rank1to10.length - 1].computedRank
      addSectionDividerSlide(pptx, {
        gradeLabel,
        rangeTitle: `${startRank} → 1`,
        subtitle: `10 Besar Terbaik ${gradeLabel} • Menuju Puncak Prestasi`,
        logoDataUri,
        semesterLabel,
        schoolName,
        isTop10: true,
        assets
      })

      // Tampilkan berurutan mundur: 10, 9, 8, ..., 1 (masing-masing 1 slide!)
      const countdown10to1 = [...rank1to10].sort((a, b) => b.computedRank - a.computedRank)
      for (const stu of countdown10to1) {
        const rawNisn = String(stu.nisn || '').trim()
        const photoDataUri = photoMap[rawNisn] || photoMap[rawNisn.replace(/^0+/, '')] || null
        addStudentSpotlightSlide(pptx, {
          student: stu,
          rank: stu.computedRank,
          gradeLabel,
          photoDataUri,
          logoDataUri,
          semesterLabel,
          schoolName,
          decimalPlaces: safeDecimals,
          isGreenscreen,
          assets
        })
      }

      if (includeTop10Recap) {
        addRecapTableSlide(pptx, {
          title: `Rekap 10 Besar ${gradeLabel}`,
          subtitle: `Peringkat 1 – ${startRank}  •  ${activeMapels.length} Mata Pelajaran Utama`,
          rows: [...rank1to10].sort((a, b) => a.computedRank - b.computedRank),
          logoDataUri,
          semesterLabel,
          schoolName,
          decimalPlaces: safeDecimals,
          highlightTop3: true,
          assets
        })
      }
    }
  }

  // 3. Grand Finale: Juara 1 dari Masing-Masing Tingkat (Kelas 7, 8, 9)
  if (grandChampions.length > 0) {
    if (onProgress) onProgress('Menyusun slide Juara 1 Setiap Tingkat...')
    addGrandChampionsSlide(pptx, {
      champions: grandChampions,
      photoMap,
      logoDataUri,
      semesterLabel,
      schoolName,
      decimalPlaces: safeDecimals,
      isGreenscreen,
      assets
    })
  }

  // 4. Closing Slide
  addClosingSlide(pptx, {
    schoolName,
    semesterLabel,
    logoDataUri,
    assets
  })

  if (onProgress) onProgress('Menyimpan file PowerPoint (.pptx)...')
  const blob = await pptx.write({ outputType: 'blob' })
  const safeSemSlug = String(semesterLabel || 'Semester').replace(/[^a-zA-Z0-9]+/g, '_')
  const bgSuffix = isGreenscreen ? '_Greenscreen' : ''
  const fileName = `Apresiasi_Murid_Berprestasi_${safeSemSlug}${bgSuffix}_SMP_Budi_Mulia.pptx`
  await downloadFile(blob, fileName, 'application/vnd.openxmlformats-officedocument.presentationml.presentation')

  return {
    fileName,
    totalStudents: allAwardedStudents.length,
    photosLoaded: Object.keys(photoMap).length > 0 ? allAwardedStudents.filter((s) => {
      const k = String(s.nisn || '').trim()
      return Boolean(photoMap[k] || photoMap[k.replace(/^0+/, '')])
    }).length : 0,
    totalSlides: pptx.slides.length
  }
}
