// ==============================================================================
// wrappedArt — Mesin visual eBudiMulia Wrapped (100% client-side, 0 AI API, 0 server)
// ------------------------------------------------------------------------------
// - drawWrappedPoster : poster Story 1080x1920 bergaya kolase tile warna solid pekat
// - renderWrappedReel : video reel vertikal 720x1280 beranimasi (hitung naik, wipe,
//                       polaroid pop, reveal julukan) direkam lewat MediaRecorder
// Semua flat solid (tanpa gradient / blur) sesuai identitas eBudiMulia.
// ==============================================================================

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

export const PAL = {
  ink: '#0D1326',
  ink2: '#1A1A2E',
  navy: '#0F3460',
  lime: '#7AE582',
  coral: '#E94560',
  sky: '#7CD4FD',
  orange: '#FF9248',
  violet: '#B79CFF',
  yellow: '#FFD84D',
  cream: '#F9F7F7',
}

const STICKER_COLORS = [PAL.lime, PAL.sky, PAL.orange, PAL.yellow, PAL.violet, PAL.cream]

// ───────────────────────── Matematika & easing ─────────────────────────
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const lerp = (a, b, t) => a + (b - a) * t
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t), 3)
export const easeInOutCubic = (t) => {
  const x = clamp(t)
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}
export const easeOutBack = (t) => {
  const x = clamp(t)
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}

// ───────────────────────── Helper gambar & teks ─────────────────────────
export function setFont(ctx, weight, size) {
  ctx.font = `${weight} ${size}px ${FONT}`
}

export function rr(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

export function drawCover(ctx, img, dx, dy, dw, dh) {
  const sRatio = img.width / img.height
  const dRatio = dw / dh
  let sx = 0
  let sy = 0
  let sw = img.width
  let sh = img.height
  if (sRatio > dRatio) {
    sw = img.height * dRatio
    sx = (img.width - sw) / 2
  } else {
    sh = img.width / dRatio
    sy = (img.height - sh) / 2
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh)
}

/** Bungkus teks per kata (tidak pernah memotong kata di tengah). */
export function wrapWords(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines = []
  let current = words[0]
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate
    } else {
      lines.push(current)
      current = words[i]
      if (lines.length === maxLines - 1) {
        let rest = words.slice(i).join(' ')
        const original = rest
        while (rest.length > 3 && ctx.measureText(`${rest}…`).width > maxWidth) {
          rest = rest.slice(0, -1).trimEnd()
        }
        lines.push(rest === original ? rest : `${rest}…`)
        return lines
      }
    }
  }
  lines.push(current)
  return lines
}

function fitSize(ctx, text, weight, maxSize, maxWidth, minSize = 24) {
  let size = maxSize
  setFont(ctx, weight, size)
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size -= 2
    setFont(ctx, weight, size)
  }
  return size
}

export function optimizeSelfiePreviewUrl(url) {
  if (!url) return ''
  const s = String(url)
  if (/res\.cloudinary\.com\/.+\/image\/upload\//i.test(s) && !/\/image\/upload\/[^/]*w_\d+/i.test(s)) {
    return s.replace('/image/upload/', '/image/upload/w_480,h_480,c_fill,q_auto:good,f_auto/')
  }
  return s
}

export async function loadImage(url) {
  if (!url) return null
  const finalUrl = optimizeSelfiePreviewUrl(url)
  try {
    const res = await fetch(finalUrl, { mode: 'cors' })
    if (!res.ok) return null
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    const img = await new Promise((resolve) => {
      const el = new Image()
      el.onload = () => {
        URL.revokeObjectURL(objUrl)
        resolve(el)
      }
      el.onerror = () => {
        URL.revokeObjectURL(objUrl)
        resolve(null)
      }
      el.src = objUrl
    })
    if (img && typeof img.decode === 'function') {
      await img.decode().catch(() => {})
    }
    return img
  } catch {
    const img = await new Promise((resolve) => {
      const el = new Image()
      el.crossOrigin = 'anonymous'
      el.onload = () => resolve(el)
      el.onerror = () => resolve(null)
      el.src = finalUrl
    })
    if (img && typeof img.decode === 'function') {
      await img.decode().catch(() => {})
    }
    return img
  }
}

/** Muat foto-foto selfie secara paralel (re-use cache preloader agar hemat egress & 5x lebih cepat). */
export async function loadSelfieFrames(
  selfies,
  { max = 90, concurrency = 6, preloadedMap = null, onProgress, shouldCancel } = {}
) {
  const list = selfies || []
  const sampled = list.length <= max
    ? list
    : Array.from({ length: max }, (_, i) => list[Math.floor((i * list.length) / max)])
  if (sampled.length === 0) return []

  const results = new Array(sampled.length).fill(null)
  let doneCount = 0
  let cursor = 0

  const workerCount = Math.min(Math.max(1, concurrency), sampled.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < sampled.length) {
      if (shouldCancel && shouldCancel()) return
      const idx = cursor++
      const item = sampled[idx]
      let img = preloadedMap && item?.url ? preloadedMap.get(item.url) : null
      if (!img) {
        img = await loadImage(item?.url)
        if (img && preloadedMap && item?.url) {
          preloadedMap.set(item.url, img)
        }
      }
      if (img) results[idx] = { ...item, img }
      doneCount += 1
      if (onProgress) onProgress(doneCount, sampled.length)
    }
  })

  await Promise.all(workers)
  return results.filter(Boolean)
}

export function pickSupportedVideoMime() {
  const Recorder = typeof window !== 'undefined' ? window.MediaRecorder : null
  if (!Recorder) return ''
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  for (const mime of candidates) {
    if (Recorder.isTypeSupported(mime)) return mime
  }
  return ''
}

// ───────────────────────── Julukan (persona) siswa ─────────────────────────
export function computePersona({ streakStats, totalPositifPoin, nilai100Count, approvedMotivasiCount }) {
  const longest = streakStats?.longestStreak || 0
  const early = streakStats?.earlyBirdCount || 0
  const totalHadir = streakStats?.totalHadir || 0
  const pctTepat = totalHadir > 0 ? Math.round(((streakStats?.totalTepatWaktu || 0) / totalHadir) * 100) : 0

  if (longest >= 30 && early >= 5) {
    return { title: 'LEGENDA SUBUH', tag: 'ULTRA DISIPLIN', sub: 'Selalu datang lebih pagi dari bel sekolah!', color: PAL.lime, fg: PAL.ink }
  }
  if (nilai100Count >= 5) {
    return { title: 'MESIN NILAI 100', tag: 'OTAK ENCER', sub: 'Koleksi nilai sempurna yang bikin kagum!', color: PAL.orange, fg: PAL.ink }
  }
  if (totalPositifPoin >= 40) {
    return { title: 'BINTANG PRESTASI', tag: 'PANUTAN SEKOLAH', sub: 'Aktif berprestasi dan bawa nama baik sekolah!', color: PAL.sky, fg: PAL.ink }
  }
  if (longest >= 15 || (totalHadir >= 10 && pctTepat >= 95)) {
    return { title: 'PEJUANG PAGI', tag: 'ANTI TELAT', sub: 'Konsisten hadir tepat waktu setiap hari!', color: PAL.lime, fg: PAL.ink }
  }
  if (approvedMotivasiCount >= 1) {
    return { title: 'SANG INSPIRATOR', tag: 'PENULIS KEREN', sub: 'Kata-katamu menyemangati satu sekolah!', color: PAL.coral, fg: PAL.cream }
  }
  return { title: 'BINTANG BUDI MULIA', tag: 'CERDAS BERKUALITAS', sub: 'Terus melangkah & cetak rekor terbaikmu!', color: PAL.yellow, fg: PAL.ink }
}

function formatShortDate(dateStr) {
  if (!dateStr) return '-'
  try {
    return new Date(`${dateStr}T00:00:00`).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return dateStr
  }
}

// ───────────────────────── Bentuk dekoratif flat ─────────────────────────
function drawStar(ctx, cx, cy, ro, ri, points, rot, color) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(rot)
  ctx.fillStyle = color
  ctx.beginPath()
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? ro : ri
    const a = (Math.PI * i) / points - Math.PI / 2
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawZigzag(ctx, x, y, w, amp, segs, lineW, color, rot = 0) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(rot)
  ctx.strokeStyle = color
  ctx.lineWidth = lineW
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  const step = w / segs
  for (let i = 0; i <= segs; i++) {
    const px = i * step
    const py = i % 2 === 0 ? 0 : amp
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()
  ctx.restore()
}

function drawDots(ctx, W, H, color, gap = 52, r = 2.4) {
  ctx.fillStyle = color
  for (let gx = gap; gx < W; gx += gap) {
    for (let gy = gap; gy < H; gy += gap) {
      ctx.beginPath()
      ctx.arc(gx, gy, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

/** Stiker pill miring. anchor: 'left' | 'center' | 'right'. Mengembalikan lebar stiker. */
function drawSticker(ctx, text, x, y, bg, fg, rot = 0, size = 28, opts = {}) {
  const { anchor = 'center', scale = 1, alpha = 1, padX = 26, weight = 900 } = opts
  ctx.save()
  setFont(ctx, weight, size)
  const tw = ctx.measureText(text).width
  const w = tw + padX * 2
  const h = size * 1.9
  const offsetX = anchor === 'left' ? w / 2 : anchor === 'right' ? -w / 2 : 0
  ctx.translate(x + offsetX, y)
  ctx.rotate(rot)
  ctx.scale(scale, scale)
  ctx.globalAlpha = alpha
  ctx.fillStyle = bg
  rr(ctx, -w / 2, -h / 2, w, h, h / 2)
  ctx.fill()
  ctx.fillStyle = fg
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 0, 2)
  ctx.restore()
  return w
}

function drawPolaroid(ctx, img, cx, cy, size, rot, caption, scale = 1) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(rot)
  ctx.scale(scale, scale)
  const pad = Math.max(10, size * 0.05)
  const extraBottom = caption ? size * 0.2 : pad
  const fw = size + pad * 2
  const fh = size + pad + extraBottom
  ctx.fillStyle = PAL.cream
  rr(ctx, -fw / 2, -size / 2 - pad, fw, fh, size * 0.05)
  ctx.fill()
  ctx.save()
  rr(ctx, -size / 2, -size / 2, size, size, size * 0.03)
  ctx.clip()
  if (img) drawCover(ctx, img, -size / 2, -size / 2, size, size)
  ctx.restore()
  if (caption) {
    ctx.fillStyle = PAL.ink
    setFont(ctx, 900, Math.round(size * 0.075))
    ctx.textAlign = 'center'
    ctx.fillText(caption, 0, size / 2 + extraBottom * 0.62)
  }
  ctx.restore()
}

function drawFlatTile(ctx, x, y, w, h, color, r = 40) {
  ctx.fillStyle = color
  rr(ctx, x, y, w, h, r)
  ctx.fill()
}

// ═══════════════════════════ POSTER STORY PNG ═══════════════════════════
/**
 * Poster 1080x1920 bergaya kolase tile warna solid pekat.
 * data: lihat buildArtData di modal (nama, kelas, taNama, streakStats, dst.)
 */
export async function drawWrappedPoster({ data, selfieImgs = [], logo = null }) {
  const W = 1080
  const H = 1920
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')

  const { nama, kelas, taNama, streakStats, totalPositifPoin, nilai100Count, topMapel, unlockedBadges, topMood, persona } = data
  const onTimePct = data.onTimePct

  // Latar + dekorasi
  ctx.fillStyle = PAL.ink
  ctx.fillRect(0, 0, W, H)
  drawDots(ctx, W, H, 'rgba(255,255,255,0.05)')
  ctx.strokeStyle = 'rgba(124,212,253,0.18)'
  ctx.lineWidth = 38
  ctx.beginPath()
  ctx.arc(W - 10, 250, 270, 0, Math.PI * 2)
  ctx.stroke()
  drawStar(ctx, 96, H - 120, 70, 32, 8, 0.3, 'rgba(255,216,77,0.22)')

  // Brand row
  let bx = 64
  if (logo) {
    ctx.fillStyle = PAL.cream
    rr(ctx, 64, 56, 76, 76, 22)
    ctx.fill()
    ctx.drawImage(logo, 74, 66, 56, 56)
    bx = 160
  }
  drawSticker(ctx, 'eBUDIMULIA WRAPPED', bx, 94, PAL.lime, PAL.ink, -0.03, 26, { anchor: 'left' })
  ctx.fillStyle = PAL.sky
  setFont(ctx, 900, 28)
  ctx.textAlign = 'right'
  ctx.fillText(taNama, W - 64, 104)

  // Nama (otomatis rapi 1–2 baris, tidak pernah terpotong di tengah kata)
  ctx.textAlign = 'left'
  ctx.fillStyle = PAL.cream
  const baseNameSize = nama.length > 22 ? 68 : 76
  setFont(ctx, 900, baseNameSize)
  const nameLines = wrapWords(ctx, nama, W - 128, 2)
  const nameStep = baseNameSize + 10
  let ny = 218
  nameLines.forEach((ln) => {
    ctx.fillText(ln, 64, ny)
    ny += nameStep
  })
  const nameBottom = ny - nameStep
  const pillY = nameBottom + 56
  const kw = drawSticker(ctx, `KELAS ${kelas}`, 64, pillY, PAL.cream, PAL.ink, 0, 26, { anchor: 'left', padX: 24 })
  const maxPersonaW = W - 64 - (64 + kw + 18)
  const personaLabel = `★ ${persona.title}`
  const personaStickerSize = fitSize(ctx, personaLabel, 900, 26, Math.max(220, maxPersonaW - 48), 18)
  drawSticker(ctx, personaLabel, 64 + kw + 18, pillY, persona.color, persona.fg, -0.025, personaStickerSize, { anchor: 'left', padX: 22 })

  // ── Tile A: total kehadiran (lime) ──
  const tA = pillY + 58
  const hA = 304
  drawFlatTile(ctx, 64, tA, 952, hA, PAL.lime)
  ctx.fillStyle = PAL.ink
  ctx.textAlign = 'left'
  setFont(ctx, 900, 24)
  ctx.fillText('TOTAL KEHADIRAN', 102, tA + 58)
  const hadirStr = String(streakStats.totalHadir)
  const numSize = fitSize(ctx, hadirStr, 900, 194, 410, 112)
  ctx.fillText(hadirStr, 96, tA + 234)
  setFont(ctx, 900, numSize)
  const numW = ctx.measureText(hadirStr).width
  setFont(ctx, 900, 46)
  ctx.fillText('HARI', 116 + numW, tA + 194)
  setFont(ctx, 800, 28)
  ctx.fillText(`${onTimePct}% tepat waktu`, 102, tA + 278)
  if (selfieImgs.length > 0) {
    const shots = selfieImgs.slice(-2)
    shots.forEach((img, i) => {
      drawPolaroid(
        ctx,
        img,
        W - 196 - (shots.length - 1 - i) * 124 + (i === 0 ? 0 : 18),
        tA + 160 + (i % 2 === 0 ? -6 : 12),
        166,
        i === 0 ? -0.1 : 0.09
      )
    })
  } else {
    drawStar(ctx, W - 170, tA + 154, 102, 46, 8, 0.2, PAL.ink)
  }

  // ── Tile B (Rekor Streak) & C (Poin Positif / Pejuang Pagi) ──
  const tBC = tA + hA + 26
  const hBC = 274
  drawFlatTile(ctx, 64, tBC, 464, hBC, PAL.coral)
  ctx.fillStyle = PAL.cream
  setFont(ctx, 900, 24)
  ctx.fillText('REKOR STREAK', 100, tBC + 56)
  setFont(ctx, 400, 72)
  ctx.textAlign = 'right'
  ctx.fillText('🔥', 498, tBC + 88)
  ctx.textAlign = 'left'
  const streakStr = String(streakStats.longestStreak)
  fitSize(ctx, streakStr, 900, 148, 330, 86)
  ctx.fillText(streakStr, 96, tBC + 198)
  setFont(ctx, 800, 26)
  ctx.fillText('hari tepat waktu beruntun', 100, tBC + 244)

  const hasPointsFocus = totalPositifPoin > 0 || nilai100Count > 0
  drawFlatTile(ctx, 552, tBC, 464, hBC, PAL.sky)
  ctx.fillStyle = PAL.ink
  setFont(ctx, 900, 24)
  ctx.fillText(hasPointsFocus ? 'POIN POSITIF' : 'PEJUANG PAGI', 588, tBC + 56)
  const tileCStr = hasPointsFocus ? `+${totalPositifPoin}` : `${streakStats.earlyBirdCount}×`
  fitSize(ctx, tileCStr, 900, 148, 392, 86)
  ctx.fillText(tileCStr, 584, tBC + 198)
  setFont(ctx, 800, 26)
  ctx.fillText(
    hasPointsFocus ? `${nilai100Count}× nilai 100 asesmen` : 'datang sebelum 06:40 WIB',
    588,
    tBC + 244
  )

  // ── Tile D (Mapel Terkuat / Streak Aktif) & E (Datang Terpagi) ──
  const tDE = tBC + hBC + 26
  const hDE = 232
  drawFlatTile(ctx, 64, tDE, 600, hDE, PAL.yellow)
  ctx.fillStyle = PAL.ink
  setFont(ctx, 900, 24)
  if (topMapel) {
    ctx.fillText('MAPEL TERKUAT', 100, tDE + 54)
    setFont(ctx, 900, 58)
    const mapelLines = wrapWords(ctx, topMapel.nama, 528, 2)
    mapelLines.forEach((ln, i) => ctx.fillText(ln, 100, tDE + 122 + i * 62))
    setFont(ctx, 800, 25)
    ctx.fillText(`Rata-rata ${topMapel.avg}`, 100, tDE + 208)
  } else {
    ctx.fillText('STREAK AKTIF', 100, tDE + 54)
    const curStr = `${streakStats.currentStreak} HARI`
    fitSize(ctx, curStr, 900, 92, 528, 54)
    ctx.fillText(curStr, 100, tDE + 154)
    setFont(ctx, 800, 25)
    ctx.fillText('Konsisten tepat waktu tanpa putus!', 100, tDE + 208)
  }

  drawFlatTile(ctx, 688, tDE, 328, hDE, PAL.violet)
  ctx.fillStyle = PAL.ink
  setFont(ctx, 900, 24)
  ctx.fillText('DATANG TERPAGI', 720, tDE + 54)
  const earliest = streakStats.earliestCheckin
  setFont(ctx, 900, earliest ? 90 : 62)
  ctx.fillText(earliest ? earliest.waktu : '—', 716, tDE + 148)
  setFont(ctx, 800, 24)
  ctx.fillText(earliest ? `WIB • ${formatShortDate(earliest.tanggal)}` : 'Belum tercatat', 720, tDE + 204)

  // ── Lencana (stiker miring) ──
  const bY = tDE + hDE + 44
  ctx.fillStyle = PAL.cream
  setFont(ctx, 900, 24)
  ctx.textAlign = 'left'
  ctx.fillText(`LENCANA TERBUKA  ${unlockedBadges.length}/6`, 64, bY)
  let px = 64
  let py = bY + 50
  const chips = unlockedBadges.map((b) => `${b.icon} ${b.name}`)
  if (topMood) chips.push(`${topMood.emoji} Mood ${topMood.label}`)
  if (chips.length === 0) chips.push('Ayo buka lencana pertamamu!')
  let chipRow = 0
  chips.forEach((label, idx) => {
    setFont(ctx, 900, 24)
    const wEst = ctx.measureText(label).width + 44
    if (px + wEst > W - 64) {
      if (chipRow >= 2) return
      px = 64
      py += 68
      chipRow += 1
    }
    const w = drawSticker(ctx, label, px, py, STICKER_COLORS[idx % STICKER_COLORS.length], PAL.ink, idx % 2 === 0 ? -0.028 : 0.028, 24, { anchor: 'left', padX: 22 })
    px += w + 14
  })

  // ── Banner julukan (proporsional, dijamin tidak pernah bertabrakan dengan stiker atau footer) ──
  const pY = Math.min(Math.max(py + 56, 1528), 1592)
  const pH = Math.max(198, 1796 - pY)
  ctx.fillStyle = PAL.ink2
  rr(ctx, 64, pY, 952, pH, 38)
  ctx.fill()
  ctx.strokeStyle = persona.color
  ctx.lineWidth = 6
  rr(ctx, 64, pY, 952, pH, 38)
  ctx.stroke()
  ctx.textAlign = 'left'
  ctx.fillStyle = PAL.cream
  setFont(ctx, 900, 22)
  ctx.fillText('JULUKANMU TAHUN INI', 102, pY + 48)
  ctx.fillStyle = persona.color
  fitSize(ctx, persona.title, 900, 86, 750, 48)
  ctx.fillText(persona.title, 100, pY + Math.round(pH * 0.59))
  ctx.fillStyle = PAL.cream
  setFont(ctx, 700, 25)
  ctx.fillText(wrapWords(ctx, persona.sub, 760, 1)[0], 102, pY + pH - 30)
  drawStar(ctx, W - 128, pY + pH / 2, 66, 30, 8, 0.2, persona.color)

  // ── Footer ──
  ctx.textAlign = 'center'
  if (data.schoolMessage && data.schoolMessage.trim()) {
    ctx.fillStyle = PAL.lime
    setFont(ctx, 800, 26)
    ctx.fillText(wrapWords(ctx, `“${data.schoolMessage.trim()}”`, W - 140, 1)[0], W / 2, H - 78)
    ctx.fillStyle = PAL.cream
    setFont(ctx, 700, 22)
    ctx.fillText(`— ${data.schoolSigner || 'SMP Budi Mulia Jakarta'}  •  eBudiMulia`, W / 2, H - 40)
  } else {
    ctx.fillStyle = PAL.cream
    setFont(ctx, 800, 26)
    ctx.fillText('eBudiMulia  •  Budi Mulia Space', W / 2, H - 78)
    ctx.fillStyle = 'rgba(249,247,247,0.65)'
    setFont(ctx, 600, 22)
    ctx.fillText('SMP Budi Mulia Jakarta — Cerdas Berkualitas', W / 2, H - 40)
  }

  return await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

// ═══════════════════════════ VIDEO REEL BERANIMASI ═══════════════════════════
const RW = 720
const RH = 1280

function bg(ctx, color, dotColor) {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, RW, RH)
  if (dotColor) drawDots(ctx, RW, RH, dotColor)
}

function textAt(ctx, text, x, y, color, weight, size, align = 'left', alpha = 1) {
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.fillStyle = color
  ctx.textAlign = align
  setFont(ctx, weight, size)
  ctx.fillText(text, x, y)
  ctx.restore()
}

function sceneIntro(ctx, lt, d, logo) {
  bg(ctx, PAL.violet, 'rgba(13,19,38,0.10)')
  const p = easeOutCubic(lt / 900)
  ctx.fillStyle = PAL.sky
  ctx.beginPath()
  ctx.arc(RW - 40, 190, 60 + 380 * p, 0, Math.PI * 2)
  ctx.fill()
  drawStar(ctx, 120, RH - 300, 112, 52, 8, lt / 520, PAL.yellow)
  drawZigzag(ctx, RW - 380, RH - 210, 320, 24, 8, 14, PAL.coral)

  const a = clamp(lt / 400)
  ctx.save()
  ctx.globalAlpha = a
  let bx = 64
  if (logo) {
    ctx.fillStyle = PAL.cream
    rr(ctx, 64, 84, 84, 84, 24)
    ctx.fill()
    ctx.drawImage(logo, 74, 94, 64, 64)
    bx = 170
  }
  ctx.restore()
  textAt(ctx, 'eBUDIMULIA', bx, 138, PAL.ink, 900, 30, 'left', a)

  const s = easeOutBack((lt - 250) / 700)
  ctx.save()
  ctx.translate(60, 650)
  ctx.scale(Math.max(0.001, s), Math.max(0.001, s))
  fitSize(ctx, 'WRAPPED', 900, 200, RW - 120)
  ctx.fillStyle = PAL.ink
  ctx.textAlign = 'left'
  ctx.fillText('WRAPPED', 0, 0)
  ctx.restore()

  const a2 = clamp((lt - 800) / 500)
  ctx.save()
  ctx.translate(0, (1 - a2) * 40)
  drawSticker(ctx, d.taNama, 64, 730, PAL.ink, PAL.cream, -0.03, 28, { anchor: 'left', alpha: a2 })
  textAt(ctx, `Halo, ${d.firstName}!`, 64, 850, PAL.ink, 900, 62, 'left', a2)
  setFont(ctx, 700, 30)
  const lines = wrapWords(ctx, `${d.nama} • Kelas ${d.kelas}`, RW - 128, 2)
  lines.forEach((ln, i) => textAt(ctx, ln, 64, 912 + i * 40, PAL.ink, 700, 30, 'left', a2))
  ctx.restore()
}

function sceneHadir(ctx, lt, d) {
  bg(ctx, PAL.lime, 'rgba(13,19,38,0.08)')
  drawStar(ctx, RW - 100, 230, 96, 44, 6, -lt / 700, PAL.ink)
  drawSticker(ctx, 'KEHADIRANMU', 64, 170, PAL.ink, PAL.lime, -0.04, 30, { anchor: 'left', scale: easeOutBack(lt / 450) })

  const n = Math.round(d.streakStats.totalHadir * easeOutCubic(lt / 1700))
  const txt = String(n)
  const size = fitSize(ctx, String(d.streakStats.totalHadir), 900, 340, RW - 128, 160)
  setFont(ctx, 900, size)
  ctx.fillStyle = PAL.ink
  ctx.textAlign = 'left'
  ctx.fillText(txt, 56, 640)
  textAt(ctx, 'HARI', 64, 740, PAL.ink, 900, 84)
  textAt(ctx, 'kamu hadir ke sekolah', 64, 806, PAL.ink, 700, 38, 'left', clamp((lt - 500) / 400))

  const barP = easeOutCubic((lt - 600) / 1300)
  ctx.fillStyle = 'rgba(13,19,38,0.18)'
  rr(ctx, 64, 900, RW - 128, 40, 20)
  ctx.fill()
  ctx.fillStyle = PAL.ink
  rr(ctx, 64, 900, Math.max(40, (RW - 128) * (d.onTimePct / 100) * barP), 40, 20)
  ctx.fill()
  drawSticker(ctx, `${d.onTimePct}% TEPAT WAKTU`, RW / 2, 1010, PAL.cream, PAL.ink, 0.04, 34, { scale: easeOutBack((lt - 1100) / 450) })
  drawSticker(ctx, `KELAS ${d.kelas}`, RW / 2 + 60, 1100, PAL.coral, PAL.cream, -0.05, 28, { scale: easeOutBack((lt - 1400) / 450) })
}

function sceneStreak(ctx, lt, d) {
  bg(ctx, PAL.coral, 'rgba(13,19,38,0.10)')
  drawStar(ctx, 110, 260, 90, 42, 8, lt / 600, PAL.yellow)
  drawZigzag(ctx, RW - 330, 150, 270, 22, 8, 14, PAL.ink)
  drawSticker(ctx, 'REKOR STREAK', 64, 170, PAL.ink, PAL.cream, -0.04, 30, { anchor: 'left', scale: easeOutBack(lt / 450) })

  ctx.save()
  ctx.translate(RW / 2, 500 + Math.sin(lt / 170) * 14)
  const s = 1 + Math.sin(lt / 150) * 0.06
  ctx.scale(s, s)
  setFont(ctx, 400, 230)
  ctx.textAlign = 'center'
  ctx.fillText('🔥', 0, 0)
  ctx.restore()

  const n = Math.round(d.streakStats.longestStreak * easeOutCubic(lt / 1500))
  const size = fitSize(ctx, String(d.streakStats.longestStreak), 900, 300, RW - 128, 140)
  setFont(ctx, 900, size)
  ctx.fillStyle = PAL.cream
  ctx.textAlign = 'center'
  ctx.fillText(String(n), RW / 2, 820)
  textAt(ctx, 'HARI TEPAT WAKTU BERUNTUN', RW / 2, 884, PAL.cream, 800, 30, 'center')

  const earliest = d.streakStats.earliestCheckin
  drawSticker(ctx, earliest ? `TERPAGI ${earliest.waktu} WIB` : 'TERPAGI --:--', RW / 2 - 50, 1000, PAL.sky, PAL.ink, -0.04, 32, { scale: easeOutBack((lt - 900) / 450) })
  drawSticker(ctx, `EARLY BIRD ${d.streakStats.earlyBirdCount}×`, RW / 2 + 50, 1090, PAL.yellow, PAL.ink, 0.05, 32, { scale: easeOutBack((lt - 1200) / 450) })
  drawSticker(ctx, `STREAK AKTIF ${d.streakStats.currentStreak}`, RW / 2 - 30, 1180, PAL.ink, PAL.lime, -0.03, 30, { scale: easeOutBack((lt - 1500) / 450) })
}

function sceneSelfie(ctx, lt, d, frames, per) {
  const i = Math.min(frames.length - 1, Math.floor(lt / per))
  const f = frames[i]
  const month = Number(String(f.tanggal || '').slice(5, 7)) || 1
  const palette = [PAL.lime, PAL.sky, PAL.orange, PAL.violet, PAL.yellow, PAL.coral]
  bg(ctx, palette[month % palette.length], 'rgba(13,19,38,0.08)')

  drawSticker(ctx, 'JEJAK PRESENSIKU', 64, 120, PAL.ink, PAL.cream, -0.03, 28, { anchor: 'left' })
  drawSticker(ctx, `${i + 1} / ${frames.length}`, RW - 64, 120, PAL.cream, PAL.ink, 0.04, 28, { anchor: 'right' })

  const local = (lt - i * per) / per
  const pop = easeOutBack(clamp(local / 0.4))
  const rot = i % 2 === 0 ? -0.045 : 0.045
  drawPolaroid(ctx, f.img, RW / 2, 560, 520, rot, formatShortDate(f.tanggal), 0.92 + 0.08 * pop)

  const isLate = String(f.status || '').toUpperCase() === 'T'
  drawSticker(ctx, f.waktu ? `${f.waktu} WIB` : 'HADIR', RW / 2 - 110, 1000, PAL.ink, PAL.cream, -0.04, 34)
  drawSticker(ctx, isLate ? 'TERLAMBAT' : 'TEPAT WAKTU', RW / 2 + 110, 1000, isLate ? PAL.orange : PAL.lime, PAL.ink, 0.04, 34)

  ctx.fillStyle = 'rgba(13,19,38,0.2)'
  rr(ctx, 64, 1130, RW - 128, 22, 11)
  ctx.fill()
  ctx.fillStyle = PAL.ink
  rr(ctx, 64, 1130, Math.max(22, (RW - 128) * ((i + 1) / frames.length)), 22, 11)
  ctx.fill()
  textAt(ctx, d.nama, RW / 2, 1210, PAL.ink, 800, 28, 'center')
}

function scenePrestasi(ctx, lt, d) {
  bg(ctx, PAL.sky, 'rgba(13,19,38,0.08)')
  drawStar(ctx, RW - 90, 130, 70, 32, 8, lt / 650, PAL.coral)
  drawSticker(ctx, 'PRESTASI & AKADEMIK', 64, 140, PAL.ink, PAL.sky, -0.03, 28, { anchor: 'left', scale: easeOutBack(lt / 450) })

  const hasPointsFocus = d.totalPositifPoin > 0 || d.nilai100Count > 0
  const tile3Label = d.topMapel ? 'MAPEL TERKUAT' : (d.topMood ? 'MOOD TERBANYAK' : 'STREAK AKTIF')
  const tile3Value = d.topMapel
    ? d.topMapel.nama
    : d.topMood
      ? `${d.topMood.emoji} ${d.topMood.label}`
      : `${d.streakStats.currentStreak} Hari`
  const tile3Sub = d.topMapel
    ? `Rata-rata ${d.topMapel.avg}`
    : d.topMood
      ? `${d.moodCount || 1}× check-in mood pagi`
      : 'Konsisten hadir tepat waktu'

  const tiles = [
    {
      y: 250,
      color: PAL.cream,
      fg: PAL.ink,
      label: hasPointsFocus ? 'POIN POSITIF' : 'PEJUANG PAGI',
      value: hasPointsFocus
        ? `+${Math.round(d.totalPositifPoin * easeOutCubic((lt - 200) / 1400))}`
        : `${Math.round(d.streakStats.earlyBirdCount * easeOutCubic((lt - 200) / 1400))}×`,
      big: true,
    },
    {
      y: 540,
      color: PAL.coral,
      fg: PAL.cream,
      label: hasPointsFocus ? 'NILAI 100' : 'DISIPLIN TEPAT WAKTU',
      value: hasPointsFocus
        ? `${Math.round(d.nilai100Count * easeOutCubic((lt - 450) / 1400))}×`
        : `${Math.round(d.onTimePct * easeOutCubic((lt - 450) / 1400))}%`,
      big: true,
    },
    {
      y: 830,
      color: PAL.ink,
      fg: PAL.cream,
      label: tile3Label,
      value: tile3Value,
      sub: tile3Sub,
      big: false,
    },
  ]
  tiles.forEach((t, idx) => {
    const p = easeOutCubic((lt - idx * 250) / 600)
    ctx.save()
    ctx.translate((1 - p) * RW, 0)
    drawFlatTile(ctx, 64, t.y, RW - 128, 250, t.color, 40)
    textAt(ctx, t.label, 104, t.y + 62, idx === 2 ? PAL.lime : t.fg, 900, 26)
    if (t.big) {
      fitSize(ctx, t.value, 900, 170, RW - 208, 90)
      ctx.fillStyle = t.fg
      ctx.textAlign = 'left'
      ctx.fillText(t.value, 100, t.y + 214)
    } else {
      setFont(ctx, 900, 68)
      const lines = wrapWords(ctx, t.value, RW - 208, 2)
      lines.forEach((ln, i) => textAt(ctx, ln, 104, t.y + 136 + i * 72, PAL.cream, 900, 68))
      if (t.sub) textAt(ctx, t.sub, 104, t.y + 226, PAL.sky, 800, 26)
    }
    ctx.restore()
  })
  textAt(ctx, `${d.unlockedBadges.length}/6 lencana terbuka`, RW / 2, 1170, PAL.ink, 800, 32, 'center', clamp((lt - 1100) / 400))
}

function scenePersona(ctx, lt, d) {
  const pr = d.persona
  bg(ctx, PAL.ink)
  const p = easeInOutCubic(lt / 800)
  ctx.fillStyle = pr.color
  ctx.beginPath()
  ctx.arc(RW / 2, RH / 2, p * 1100, 0, Math.PI * 2)
  ctx.fill()
  const covered = p > 0.7
  const fg = covered ? pr.fg : PAL.cream
  if (covered) drawDots(ctx, RW, RH, 'rgba(13,19,38,0.08)')

  textAt(ctx, 'JULUKANMU TAHUN INI', RW / 2, 330, fg, 900, 30, 'center', clamp((lt - 800) / 400))

  const t = easeOutBack((lt - 1000) / 700)
  const words = pr.title.split(' ')
  const lineH = 190
  ctx.save()
  ctx.translate(RW / 2, 560)
  ctx.scale(Math.max(0.001, t), Math.max(0.001, t))
  words.forEach((w, i) => {
    fitSize(ctx, w, 900, 170, RW - 110, 70)
    ctx.fillStyle = fg
    ctx.textAlign = 'center'
    ctx.fillText(w, 0, i * lineH - ((words.length - 1) * lineH) / 2 + 60)
  })
  ctx.restore()

  drawStar(ctx, 100, RH - 200, 70, 32, 8, lt / 500, fg)
  drawStar(ctx, RW - 100, 160, 56, 26, 8, -lt / 500, fg)

  setFont(ctx, 800, 34)
  const sub = wrapWords(ctx, pr.sub, RW - 140, 2)
  sub.forEach((ln, i) => textAt(ctx, ln, RW / 2, 870 + i * 44, fg, 800, 34, 'center', clamp((lt - 1700) / 500)))

  d.unlockedBadges.slice(0, 6).forEach((b, i) => {
    const col = i % 2
    const row = Math.floor(i / 2)
    drawSticker(
      ctx,
      `${b.icon} ${b.name}`,
      RW / 2 + (col === 0 ? -156 : 156),
      1020 + row * 78,
      STICKER_COLORS[(i + 1) % STICKER_COLORS.length],
      PAL.ink,
      col === 0 ? -0.035 : 0.035,
      24,
      { scale: easeOutBack((lt - 2000 - i * 160) / 450), padX: 20 }
    )
  })
}

function sceneOutro(ctx, lt, d, logo) {
  bg(ctx, PAL.lime, 'rgba(13,19,38,0.08)')
  drawStar(ctx, 110, 180, 80, 36, 8, lt / 600, PAL.ink)
  drawStar(ctx, RW - 100, RH - 220, 90, 40, 6, -lt / 600, PAL.coral)
  const s = easeOutBack(lt / 600)
  if (logo) {
    ctx.save()
    ctx.translate(RW / 2, 300)
    ctx.scale(Math.max(0.001, s), Math.max(0.001, s))
    ctx.fillStyle = PAL.cream
    rr(ctx, -80, -80, 160, 160, 44)
    ctx.fill()
    ctx.drawImage(logo, -56, -56, 112, 112)
    ctx.restore()
  }
  const a = clamp((lt - 400) / 500)
  fitSize(ctx, 'TERIMA KASIH!', 900, 110, RW - 120, 60)
  ctx.save()
  ctx.globalAlpha = a
  ctx.fillStyle = PAL.ink
  ctx.textAlign = 'center'
  ctx.fillText('TERIMA KASIH!', RW / 2, 520)
  ctx.restore()
  setFont(ctx, 800, 40)
  const nameLines = wrapWords(ctx, d.nama, RW - 120, 2)
  nameLines.forEach((ln, i) => textAt(ctx, ln, RW / 2, 600 + i * 50, PAL.ink, 800, 40, 'center', a))

  const msg = d.schoolMessage && d.schoolMessage.trim()
    ? `“${d.schoolMessage.trim()}”`
    : 'Terus melangkah, cetak rekor terbaikmu semester depan!'
  setFont(ctx, 700, 32)
  const msgLines = wrapWords(ctx, msg, RW - 150, 4)
  msgLines.forEach((ln, i) => textAt(ctx, ln, RW / 2, 748 + i * 44, PAL.ink, 700, 32, 'center', clamp((lt - 900) / 500)))
  const signerY = Math.min(1060, Math.max(950, 748 + msgLines.length * 44 + 62))
  drawSticker(ctx, `— ${d.schoolSigner || 'SMP Budi Mulia Jakarta'}`, RW / 2, signerY, PAL.ink, PAL.lime, -0.03, 28, { scale: easeOutBack((lt - 1300) / 450) })
  textAt(ctx, `SMP Budi Mulia Jakarta  •  ${d.taNama}`, RW / 2, 1180, PAL.ink, 800, 24, 'center', clamp((lt - 1500) / 400))
  textAt(ctx, 'eBudiMulia • Budi Mulia Space', RW / 2, 1220, PAL.ink, 700, 22, 'center', clamp((lt - 1600) / 400))
}

/**
 * Merekam reel beranimasi (±20–30 detik) ke Blob video.
 * frames: hasil loadSelfieFrames. Mengembalikan { blob, ext } atau null jika dibatalkan.
 */
// Basis durasi 1 foto timelapse (ms) — dipakai sama persis oleh pratinjau & export video agar 1:1
export const TIMELAPSE_BASE_MS = 260

export async function renderWrappedReel({
  data,
  frames,
  logo,
  mimeType,
  timelapseSpeed = 1,
  onProgress,
  shouldCancel,
}) {
  const Recorder = window.MediaRecorder
  const canvas = document.createElement('canvas')
  canvas.width = RW
  canvas.height = RH
  const ctx = canvas.getContext('2d')

  const speedMult = clamp(Number(timelapseSpeed) || 1, 0.5, 2)
  // Samakan persis kecepatan video dengan pratinjau live (tidak dipercepat paksa oleh 7200/frames.length)
  const per = clamp(TIMELAPSE_BASE_MS / speedMult, 120, 560)
  const defs = [
    { dur: 2800, draw: (c, lt) => sceneIntro(c, lt, data, logo) },
    { dur: 3200, draw: (c, lt) => sceneHadir(c, lt, data) },
    { dur: 3300, draw: (c, lt) => sceneStreak(c, lt, data) },
  ]
  if (frames.length > 0) {
    defs.push({ dur: Math.round(per * frames.length) + 400, draw: (c, lt) => sceneSelfie(c, lt, data, frames, per) })
  }
  defs.push({ dur: 3300, draw: (c, lt) => scenePrestasi(c, lt, data) })
  defs.push({ dur: 4000, draw: (c, lt) => scenePersona(c, lt, data) })
  defs.push({ dur: 3200, draw: (c, lt) => sceneOutro(c, lt, data, logo) })

  let acc = 0
  const scenes = defs.map((s) => {
    const withStart = { ...s, start: acc }
    acc += s.dur
    return withStart
  })
  const total = acc
  const TRANSITION = 380

  const drawAt = (t) => {
    let idx = scenes.length - 1
    for (let i = 0; i < scenes.length; i++) {
      if (t < scenes[i].start + scenes[i].dur) {
        idx = i
        break
      }
    }
    const sc = scenes[idx]
    const lt = Math.min(sc.dur, t - sc.start)
    if (idx > 0 && lt < TRANSITION) {
      const prev = scenes[idx - 1]
      prev.draw(ctx, prev.dur)
      const p = easeInOutCubic(lt / TRANSITION)
      ctx.save()
      ctx.translate(0, (1 - p) * RH)
      ctx.beginPath()
      ctx.rect(0, 0, RW, RH)
      ctx.clip()
      sc.draw(ctx, lt)
      ctx.restore()
    } else {
      sc.draw(ctx, lt)
    }
  }

  drawAt(0)
  const stream = canvas.captureStream(30)
  const recorder = new Recorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 })
  const chunks = []
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data)
  }
  const stopped = new Promise((resolve) => {
    recorder.onstop = () => resolve()
  })
  recorder.start(100)

  const startedAt = Date.now()
  let cancelled = false
  await new Promise((resolve) => {
    const tick = () => {
      if (shouldCancel && shouldCancel()) {
        cancelled = true
        resolve()
        return
      }
      const t = Date.now() - startedAt
      if (t >= total) {
        drawAt(total - 1)
        resolve()
        return
      }
      drawAt(t)
      if (onProgress) onProgress(clamp(t / total))
      window.setTimeout(tick, 1000 / 30)
    }
    tick()
  })

  if (recorder.state !== 'inactive') recorder.stop()
  await stopped
  stream.getTracks().forEach((tr) => tr.stop())
  if (cancelled) return null

  const ext = mimeType.includes('mp4') ? 'mp4' : 'webm'
  return { blob: new Blob(chunks, { type: mimeType }), ext }
}
