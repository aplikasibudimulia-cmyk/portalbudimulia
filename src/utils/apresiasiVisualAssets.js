/**
 * Generator Aset Visual Gala Hitam & Emas Mewah (Pure HTML5 Canvas 2D, Zero External Dependencies)
 * Dirancang serasi dengan background video hujan cahaya emas (golden rain / particles):
 * - Seluruh ornamen foreground (bingkai potret melingkar 3D emas + daun laurel + pedestal piala,
 *   mahkota + header laurel, garis kilau emas, plakat oktagonal hitam-emas + piala + 5 bintang)
 *   dirender sebagai PNG transparan 100%, sehingga user dapat langsung mengganti background slide
 *   dengan video MP4 hujan emas di PowerPoint maupun Canva tanpa kotak/pinggiran yang mengganggu.
 * - Menyediakan pula backdrop default bergaya hujan cahaya & partikel emas pada Slide Master.
 */

const W = 1600
const H = 900

function createPrng(seed = 2026) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  return { canvas, ctx }
}

function createLuxuryGoldGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1)
  g.addColorStop(0, '#6E4609')
  g.addColorStop(0.18, '#C89223')
  g.addColorStop(0.38, '#FFF5C4')
  g.addColorStop(0.54, '#F0B932')
  g.addColorStop(0.75, '#9A670E')
  g.addColorStop(0.9, '#FCE38A')
  g.addColorStop(1, '#7A4E0B')
  return g
}

function drawFourPointFlare(ctx, x, y, size, alpha = 0.95) {
  ctx.save()
  ctx.globalCompositeOperation = 'screen'

  // Soft golden halo
  const halo = ctx.createRadialGradient(x, y, 0, x, y, size * 1.45)
  halo.addColorStop(0, `rgba(255, 252, 232, ${alpha})`)
  halo.addColorStop(0.28, `rgba(248, 206, 94, ${alpha * 0.55})`)
  halo.addColorStop(1, 'rgba(245, 190, 40, 0)')
  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(x, y, size * 1.45, 0, Math.PI * 2)
  ctx.fill()

  // Crisp 4-point star flare
  ctx.translate(x, y)
  ctx.fillStyle = `rgba(255, 253, 238, ${alpha})`
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? size : size * 0.14
    const ang = (i * Math.PI) / 4
    const px = Math.cos(ang) * r
    const py = Math.sin(ang) * r
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function drawFivePointStar(ctx, cx, cy, outerR, innerR) {
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR
    const ang = -Math.PI / 2 + (i * Math.PI) / 5
    const x = cx + Math.cos(ang) * r
    const y = cy + Math.sin(ang) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

// ─── 1. BACKDROP HUJAN CAHAYA EMAS (SERASI DENGAN VIDEO REFERENSI) ──────────

function renderGoldenRainBackdrop({ seed = 202601, intensity = 1, swirlArc = false } = {}) {
  const { canvas, ctx } = makeCanvas(W, H)
  const rand = createPrng(seed)

  // Obsidian black base with warm top golden-amber glow (matching Image 1)
  ctx.fillStyle = '#040301'
  ctx.fillRect(0, 0, W, H)

  const topGlow = ctx.createRadialGradient(W * 0.5, -40, 40, W * 0.5, H * 0.16, W * 0.68)
  topGlow.addColorStop(0, `rgba(176, 124, 24, ${0.46 * intensity})`)
  topGlow.addColorStop(0.35, `rgba(102, 68, 12, ${0.28 * intensity})`)
  topGlow.addColorStop(0.7, 'rgba(34, 22, 4, 0.12)')
  topGlow.addColorStop(1, 'rgba(4, 3, 1, 0)')
  ctx.fillStyle = topGlow
  ctx.fillRect(0, 0, W, H)

  // Vertical falling golden light streaks (signature look of Image 1)
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  const streakCount = Math.round(92 * intensity)
  for (let i = 0; i < streakCount; i++) {
    const x = rand() * W
    const len = 130 + rand() * 440
    const yStart = -60 + rand() * (H + 40)
    const yEnd = yStart + len
    const lineW = 0.8 + rand() * 2.4
    const alpha = (0.14 + rand() * 0.45) * Math.min(1.15, intensity)

    const g = ctx.createLinearGradient(x, yStart, x, yEnd)
    g.addColorStop(0, 'rgba(245, 197, 66, 0)')
    g.addColorStop(0.35, `rgba(235, 182, 58, ${alpha * 0.6})`)
    g.addColorStop(0.85, `rgba(255, 244, 196, ${alpha})`)
    g.addColorStop(1, 'rgba(255, 250, 224, 0)')

    ctx.strokeStyle = g
    ctx.lineWidth = lineW
    ctx.beginPath()
    ctx.moveTo(x, yStart)
    ctx.lineTo(x, yEnd)
    ctx.stroke()

    // Glowing droplet head near bottom of bright streaks
    if (rand() > 0.52) {
      const tipY = yStart + len * 0.86
      const tipR = lineW * 2.1
      const tipG = ctx.createRadialGradient(x, tipY, 0, x, tipY, tipR * 2.6)
      tipG.addColorStop(0, `rgba(255, 252, 232, ${Math.min(0.95, alpha * 1.5)})`)
      tipG.addColorStop(0.45, `rgba(245, 197, 66, ${alpha * 0.65})`)
      tipG.addColorStop(1, 'rgba(245, 197, 66, 0)')
      ctx.fillStyle = tipG
      ctx.beginPath()
      ctx.arc(x, tipY, tipR * 2.6, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Optional sweeping golden stardust ribbon (subtle nod to Image 2)
  if (swirlArc) {
    for (let i = 0; i < 160; i++) {
      const t = i / 160
      const bx = t * W
      const by = H * 0.25 + Math.sin(t * Math.PI * 1.35) * 190 + (rand() - 0.5) * 130
      const r = 1.2 + rand() * 4.5
      const al = 0.1 + rand() * 0.35
      ctx.fillStyle = `rgba(255, 238, 178, ${al})`
      ctx.beginPath()
      ctx.arc(bx, by, r, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Floating golden confetti ellipses & glowing bokeh orbs
  const particleCount = Math.round(135 * intensity)
  for (let i = 0; i < particleCount; i++) {
    const x = rand() * W
    const y = rand() * H
    const rx = 2 + rand() * 6.5
    const ry = rx * (0.4 + rand() * 0.6)
    const rot = rand() * Math.PI
    const al = 0.18 + rand() * 0.62

    // Soft glow around larger particles
    if (rx > 4.5) {
      const orb = ctx.createRadialGradient(x, y, 0, x, y, rx * 3.5)
      orb.addColorStop(0, `rgba(255, 246, 200, ${al * 0.55})`)
      orb.addColorStop(1, 'rgba(245, 197, 24, 0)')
      ctx.fillStyle = orb
      ctx.beginPath()
      ctx.arc(x, y, rx * 3.5, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(rot)
    ctx.fillStyle = rand() > 0.35 ? `rgba(255, 245, 200, ${al})` : `rgba(232, 174, 48, ${al})`
    ctx.beginPath()
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  // Bottom vignette so footer text & pedestals pop dramatically
  ctx.globalCompositeOperation = 'source-over'
  const bottomVig = ctx.createLinearGradient(0, H * 0.72, 0, H)
  bottomVig.addColorStop(0, 'rgba(4, 3, 1, 0)')
  bottomVig.addColorStop(1, 'rgba(3, 2, 1, 0.86)')
  ctx.fillStyle = bottomVig
  ctx.fillRect(0, H * 0.72, W, H * 0.28)

  ctx.restore()
  return canvas.toDataURL('image/jpeg', 0.9)
}

// ─── 2. ORNAMEN BINGKAI POTRET MELINGKAR + LAUREL + PEDESTAL PIALA (PNG TRANSPARAN) ──

function drawSculptedLaurelLeaf(ctx, len, width) {
  // Rich 3D shaded metallic gold leaf (bright top half, bronze bottom half)
  const gTop = ctx.createLinearGradient(0, -width, len, 0)
  gTop.addColorStop(0, '#9A660F')
  gTop.addColorStop(0.45, '#F9D66B')
  gTop.addColorStop(0.8, '#FFF5C2')
  gTop.addColorStop(1, '#D49A24')

  ctx.fillStyle = gTop
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(len * 0.48, -width, len, 0)
  ctx.lineTo(0, 0)
  ctx.closePath()
  ctx.fill()

  const gBot = ctx.createLinearGradient(0, 0, len, width)
  gBot.addColorStop(0, '#6B4206')
  gBot.addColorStop(0.55, '#C88D1D')
  gBot.addColorStop(1, '#F2C14E')

  ctx.fillStyle = gBot
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(len * 0.48, width, len, 0)
  ctx.lineTo(0, 0)
  ctx.closePath()
  ctx.fill()

  // Fine bright vein down center
  ctx.strokeStyle = 'rgba(255, 250, 220, 0.65)'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(2, 0)
  ctx.lineTo(len * 0.85, 0)
  ctx.stroke()
}

function drawPedestalLaurelHalf(ctx, cx, cy, ringR, side = 1) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(side, 1)

  const stemR = ringR + 20
  // Curved metallic gold stem wrapping lower half of the circular frame
  ctx.beginPath()
  ctx.arc(0, 0, stemR, Math.PI * 0.04, Math.PI * 0.47)
  ctx.strokeStyle = createLuxuryGoldGradient(ctx, 0, 0, stemR, stemR)
  ctx.lineWidth = 6
  ctx.stroke()

  const leafCount = 9
  for (let i = 0; i < leafCount; i++) {
    const t = i / (leafCount - 1)
    const ang = Math.PI * 0.06 + t * (Math.PI * 0.39)
    const bx = Math.cos(ang) * stemR
    const by = Math.sin(ang) * stemR
    const len = 56 + (1 - Math.abs(t - 0.55)) * 22
    const wid = 14 + (1 - Math.abs(t - 0.55)) * 5

    // Outer leaf fanning upward/outward
    ctx.save()
    ctx.translate(bx, by)
    ctx.rotate(ang - Math.PI * 0.72)
    drawSculptedLaurelLeaf(ctx, len, wid)
    ctx.restore()

    // Inner overlapping leaf hugging the ring
    ctx.save()
    ctx.translate(bx, by)
    ctx.rotate(ang - Math.PI * 0.38)
    drawSculptedLaurelLeaf(ctx, len * 0.82, wid * 0.85)
    ctx.restore()
  }

  ctx.restore()
}

function renderCircularPedestalBack() {
  const cw = 760
  const ch = 840
  const { canvas, ctx } = makeCanvas(cw, ch)
  const cx = cw / 2
  const cy = 340

  // Warm radial golden studio aura behind the circular portrait
  const aura = ctx.createRadialGradient(cx, cy, 40, cx, cy, 315)
  aura.addColorStop(0, 'rgba(248, 206, 94, 0.55)')
  aura.addColorStop(0.55, 'rgba(180, 122, 20, 0.25)')
  aura.addColorStop(0.85, 'rgba(120, 76, 10, 0.08)')
  aura.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = aura
  ctx.beginPath()
  ctx.arc(cx, cy, 315, 0, Math.PI * 2)
  ctx.fill()

  return canvas.toDataURL('image/png')
}

function renderCircularPedestalFrame({ isTop3 = false } = {}) {
  const cw = 760
  const ch = 840
  const { canvas, ctx } = makeCanvas(cw, ch)

  const cx = cw / 2
  const cy = 340
  const ringR = 236

  // 1. Tiered Black-Lacquer & Gold Trophy Pedestal Base (bottom)
  const drawCylinderTier = (yTop, tierH, rx, ry) => {
    // Glossy black lacquer cylinder side with warm gold ambient reflection
    const sideGrad = ctx.createLinearGradient(cx - rx, yTop, cx + rx, yTop)
    sideGrad.addColorStop(0, '#090704')
    sideGrad.addColorStop(0.18, '#2B1F0E')
    sideGrad.addColorStop(0.34, '#4A3617')
    sideGrad.addColorStop(0.5, '#171108')
    sideGrad.addColorStop(0.75, '#30220E')
    sideGrad.addColorStop(1, '#080603')

    ctx.beginPath()
    ctx.moveTo(cx - rx, yTop)
    ctx.lineTo(cx - rx, yTop + tierH)
    ctx.ellipse(cx, yTop + tierH, rx, ry, 0, Math.PI, 0, true)
    ctx.lineTo(cx + rx, yTop)
    ctx.ellipse(cx, yTop, rx, ry, 0, 0, Math.PI, false)
    ctx.closePath()
    ctx.fillStyle = sideGrad
    ctx.fill()

    // Metallic gold bottom rim band
    ctx.beginPath()
    ctx.ellipse(cx, yTop + tierH, rx, ry, 0, 0, Math.PI, false)
    ctx.strokeStyle = createLuxuryGoldGradient(ctx, cx - rx, yTop, cx + rx, yTop)
    ctx.lineWidth = 6
    ctx.stroke()

    // Top metallic gold surface oval
    const topGrad = ctx.createLinearGradient(cx - rx, yTop - ry, cx + rx, yTop + ry)
    topGrad.addColorStop(0, '#5E3B08')
    topGrad.addColorStop(0.28, '#E0A82E')
    topGrad.addColorStop(0.5, '#FFF3BE')
    topGrad.addColorStop(0.72, '#C88D1D')
    topGrad.addColorStop(1, '#4E3006')

    ctx.beginPath()
    ctx.ellipse(cx, yTop, rx, ry, 0, 0, Math.PI * 2)
    ctx.fillStyle = topGrad
    ctx.fill()

    // Dark recessed lacquer center on top plate
    ctx.beginPath()
    ctx.ellipse(cx, yTop, rx - 10, ry - 4, 0, 0, Math.PI * 2)
    ctx.fillStyle = '#140E06'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 240, 180, 0.45)'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  // Soft shadow underneath pedestal
  const baseShadow = ctx.createRadialGradient(cx, 752, 20, cx, 752, 255)
  baseShadow.addColorStop(0, 'rgba(0, 0, 0, 0.85)')
  baseShadow.addColorStop(0.7, 'rgba(0, 0, 0, 0.35)')
  baseShadow.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = baseShadow
  ctx.beginPath()
  ctx.ellipse(cx, 752, 255, 42, 0, 0, Math.PI * 2)
  ctx.fill()

  // Lower wider tier + upper narrower tier (exactly like Image 2)
  drawCylinderTier(658, 66, 214, 34)
  drawCylinderTier(610, 50, 174, 28)

  // 2. Sculpted 3D Golden Laurel Branches cradling the lower ring
  drawPedestalLaurelHalf(ctx, cx, cy, ringR, 1)
  drawPedestalLaurelHalf(ctx, cx, cy, ringR, -1)

  // 3. Double Concentric 3D Metallic Gold Ring (CENTER STAYS 100% TRANSPARENT!)
  ctx.save()
  ctx.shadowColor = isTop3 ? 'rgba(248, 206, 94, 0.65)' : 'rgba(218, 165, 32, 0.45)'
  ctx.shadowBlur = isTop3 ? 28 : 20

  // Outer sculpted gold ring
  ctx.beginPath()
  ctx.arc(cx, cy, ringR + 10, 0, Math.PI * 2)
  ctx.strokeStyle = createLuxuryGoldGradient(ctx, cx - ringR, cy - ringR, cx + ringR, cy + ringR)
  ctx.lineWidth = 15
  ctx.stroke()
  ctx.restore()

  // Dark metallic bevel groove between outer & inner rings
  ctx.beginPath()
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2)
  ctx.strokeStyle = '#3E2705'
  ctx.lineWidth = 4
  ctx.stroke()

  // Inner bright champagne-gold ring
  ctx.beginPath()
  ctx.arc(cx, cy, ringR - 7, 0, Math.PI * 2)
  ctx.strokeStyle = createLuxuryGoldGradient(ctx, cx + ringR, cy - ringR, cx - ringR, cy + ringR)
  ctx.lineWidth = 7.5
  ctx.stroke()

  // Specular light flares on the gold ring rim (signature sparkle from Image 2!)
  drawFourPointFlare(ctx, cx - ringR * 0.72, cy - ringR * 0.72, 30, 0.95)
  drawFourPointFlare(ctx, cx + ringR * 0.88, cy - ringR * 0.42, 24, 0.9)
  drawFourPointFlare(ctx, cx - ringR * 0.92, cy + ringR * 0.25, 22, 0.85)

  // 4. Front Center Medallion Seal with Ribbon Tails on the Pedestal
  const medX = cx
  const medY = 636
  const medR = 64

  // Two golden notched ribbon tails hanging behind medallion
  const drawRibbonTail = (dir) => {
    ctx.save()
    ctx.translate(medX, medY + 46)
    ctx.rotate(dir * 0.16)
    ctx.fillStyle = createLuxuryGoldGradient(ctx, -28, 0, 28, 72)
    ctx.beginPath()
    ctx.moveTo(-22, 0)
    ctx.lineTo(22, 0)
    ctx.lineTo(26, 70)
    ctx.lineTo(0, 52)
    ctx.lineTo(-26, 70)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = '#FFF3BE'
    ctx.lineWidth = 1.6
    ctx.stroke()
    ctx.restore()
  }
  drawRibbonTail(-1)
  drawRibbonTail(1)

  // Medallion outer metallic gold disc
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.75)'
  ctx.shadowBlur = 16
  ctx.shadowOffsetY = 6
  ctx.beginPath()
  ctx.arc(medX, medY, medR, 0, Math.PI * 2)
  ctx.fillStyle = createLuxuryGoldGradient(ctx, medX - medR, medY - medR, medX + medR, medY + medR)
  ctx.fill()
  ctx.restore()

  // Inner black obsidian lacquer circle
  ctx.beginPath()
  ctx.arc(medX, medY, medR - 10, 0, Math.PI * 2)
  const medCore = ctx.createRadialGradient(medX, medY - 14, 4, medX, medY, medR - 8)
  medCore.addColorStop(0, '#2B200D')
  medCore.addColorStop(0.65, '#0B0804')
  medCore.addColorStop(1, '#050402')
  ctx.fillStyle = medCore
  ctx.fill()

  // Fine inner gold ring on medallion
  ctx.beginPath()
  ctx.arc(medX, medY, medR - 15, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(248, 206, 94, 0.75)'
  ctx.lineWidth = 2
  ctx.stroke()

  return canvas.toDataURL('image/png')
}

// ─── 3. MAHKOTA & HEADER LAUREL (PNG TRANSPARAN) ────────────────────────────

function renderCrownHeaderOrnament() {
  const cw = 900
  const ch = 220
  const { canvas, ctx } = makeCanvas(cw, ch)
  const cx = cw / 2

  // 3D Royal Crown centered at top
  const drawRoyalCrown = (x, y, s = 1.25) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(s, s)

    ctx.shadowColor = 'rgba(245, 197, 24, 0.55)'
    ctx.shadowBlur = 18

    const metal = createLuxuryGoldGradient(ctx, -44, -36, 44, 24)
    ctx.fillStyle = metal
    ctx.strokeStyle = '#FFF7D0'
    ctx.lineWidth = 1.6

    ctx.beginPath()
    ctx.moveTo(-36, 18)
    ctx.lineTo(-46, -16)
    ctx.lineTo(-20, -2)
    ctx.lineTo(-14, -26)
    ctx.lineTo(0, -34)
    ctx.lineTo(14, -26)
    ctx.lineTo(20, -2)
    ctx.lineTo(46, -16)
    ctx.lineTo(36, 18)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    // Crown base band
    ctx.fillStyle = createLuxuryGoldGradient(ctx, -38, 16, 38, 26)
    ctx.beginPath()
    ctx.roundRect(-37, 16, 74, 10, 4)
    ctx.fill()

    // Jewels on crown tips
    ;[
      [-46, -20],
      [-15, -30],
      [0, -39],
      [15, -30],
      [46, -20]
    ].forEach(([px, py]) => {
      ctx.beginPath()
      ctx.arc(px, py, 4.2, 0, Math.PI * 2)
      ctx.fillStyle = '#FFFDF0'
      ctx.fill()
    })

    ctx.restore()
  }

  drawRoyalCrown(cx, 72, 1.32)

  // Delicate ornamental filigree line under crown
  const lineGrad = ctx.createLinearGradient(cx - 210, 120, cx + 210, 120)
  lineGrad.addColorStop(0, 'rgba(245, 197, 66, 0)')
  lineGrad.addColorStop(0.25, 'rgba(245, 197, 66, 0.85)')
  lineGrad.addColorStop(0.5, '#FFF5C4')
  lineGrad.addColorStop(0.75, 'rgba(245, 197, 66, 0.85)')
  lineGrad.addColorStop(1, 'rgba(245, 197, 66, 0)')
  ctx.fillStyle = lineGrad
  ctx.fillRect(cx - 210, 118, 420, 2.5)

  // Center tiny diamond
  ctx.fillStyle = '#FFF5C4'
  ctx.beginPath()
  ctx.moveTo(cx, 111)
  ctx.lineTo(cx + 8, 119)
  ctx.lineTo(cx, 127)
  ctx.lineTo(cx - 8, 119)
  ctx.closePath()
  ctx.fill()

  // Flanking mini golden laurel sprigs (left & right of the subtitle text)
  const drawMiniSprig = (dir) => {
    ctx.save()
    ctx.translate(cx + dir * 355, 168)
    ctx.scale(dir, 1)
    for (let i = 0; i < 4; i++) {
      ctx.save()
      ctx.translate(i * 11, -i * 10)
      ctx.rotate(-0.65 - i * 0.14)
      drawSculptedLaurelLeaf(ctx, 26 - i * 2, 7.5 - i * 0.6)
      ctx.restore()
    }
    ctx.restore()
  }
  drawMiniSprig(-1)
  drawMiniSprig(1)

  return canvas.toDataURL('image/png')
}

// ─── 4. GARIS KILAU EMAS HORIZONTAL (PNG TRANSPARAN) ────────────────────────

function renderGoldLightStreakDivider() {
  const dw = 760
  const dh = 64
  const { canvas, ctx } = makeCanvas(dw, dh)
  const cy = dh / 2

  // Soft wide golden glow bar
  const glow = ctx.createRadialGradient(dw / 2, cy, 4, dw / 2, cy, dw * 0.44)
  glow.addColorStop(0, 'rgba(255, 248, 212, 0.85)')
  glow.addColorStop(0.35, 'rgba(245, 197, 66, 0.35)')
  glow.addColorStop(1, 'rgba(245, 197, 66, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, cy - 12, dw, 24)

  // Sharp metallic gold core streak
  const grad = ctx.createLinearGradient(0, cy, dw, cy)
  grad.addColorStop(0, 'rgba(245, 197, 66, 0)')
  grad.addColorStop(0.18, 'rgba(245, 197, 66, 0.78)')
  grad.addColorStop(0.5, '#FFFFFF')
  grad.addColorStop(0.82, 'rgba(245, 197, 66, 0.78)')
  grad.addColorStop(1, 'rgba(245, 197, 66, 0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, cy - 1.5, dw, 3)

  // Center star flare glint
  drawFourPointFlare(ctx, dw / 2, cy, 20, 0.95)

  return canvas.toDataURL('image/png')
}

// ─── 5. PLAKAT KATEGORI PENGHARGAAN OKTAGONAL HITAM-EMAS + PIALA + 5 BINTANG ──

function drawGoldenTrophyIcon(ctx, cx, cy, scale = 1) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(scale, scale)

  const metal = createLuxuryGoldGradient(ctx, -46, -54, 46, 54)
  ctx.strokeStyle = metal
  ctx.fillStyle = metal

  // Left & right handles
  ctx.lineWidth = 6.5
  ctx.beginPath()
  ctx.arc(-28, -22, 17, Math.PI * 0.45, Math.PI * 1.55)
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(28, -22, 17, -Math.PI * 0.55, Math.PI * 0.55)
  ctx.stroke()

  // Main chalice cup
  ctx.beginPath()
  ctx.moveTo(-30, -44)
  ctx.lineTo(30, -44)
  ctx.quadraticCurveTo(28, 4, 0, 14)
  ctx.quadraticCurveTo(-28, 4, -30, -44)
  ctx.closePath()
  ctx.fill()

  // Specular highlight stripe on chalice
  ctx.fillStyle = 'rgba(255, 253, 236, 0.48)'
  ctx.beginPath()
  ctx.moveTo(-14, -40)
  ctx.lineTo(-4, -40)
  ctx.quadraticCurveTo(-6, -4, -10, 4)
  ctx.quadraticCurveTo(-18, -4, -14, -40)
  ctx.closePath()
  ctx.fill()

  // Stem + pedestal base
  ctx.fillStyle = metal
  ctx.fillRect(-6, 12, 12, 22)
  ctx.beginPath()
  ctx.roundRect(-22, 32, 44, 9, 3)
  ctx.fill()
  ctx.beginPath()
  ctx.roundRect(-30, 41, 60, 11, 3)
  ctx.fill()

  ctx.restore()
}

function renderAwardCategoryPlaque({ showTrophy = true } = {}) {
  const pw = 920
  const ph = 330
  const { canvas, ctx } = makeCanvas(pw, ph)

  const drawOctagonPath = (x, y, w, h, cut) => {
    ctx.beginPath()
    ctx.moveTo(x + cut, y)
    ctx.lineTo(x + w - cut, y)
    ctx.lineTo(x + w, y + cut)
    ctx.lineTo(x + w, y + h - cut)
    ctx.lineTo(x + w - cut, y + h)
    ctx.lineTo(x + cut, y + h)
    ctx.lineTo(x, y + h - cut)
    ctx.lineTo(x, y + cut)
    ctx.closePath()
  }

  // Main octagonal plaque body (semi-opaque obsidian black lacquer so video peeks gently around edges)
  const bx = 28
  const by = 62
  const bw = pw - 56
  const bh = 232
  const cut = 36

  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.82)'
  ctx.shadowBlur = 24
  ctx.shadowOffsetY = 10
  drawOctagonPath(bx, by, bw, bh, cut)
  const bodyGrad = ctx.createLinearGradient(bx, by, bx, by + bh)
  bodyGrad.addColorStop(0, 'rgba(18, 14, 7, 0.94)')
  bodyGrad.addColorStop(0.5, 'rgba(8, 6, 3, 0.96)')
  bodyGrad.addColorStop(1, 'rgba(20, 14, 6, 0.94)')
  ctx.fillStyle = bodyGrad
  ctx.fill()
  ctx.restore()

  // Double metallic 3D gold rim
  drawOctagonPath(bx, by, bw, bh, cut)
  ctx.strokeStyle = createLuxuryGoldGradient(ctx, bx, by, bx + bw, by + bh)
  ctx.lineWidth = 6
  ctx.stroke()

  drawOctagonPath(bx + 11, by + 11, bw - 22, bh - 22, cut - 6)
  ctx.strokeStyle = 'rgba(248, 206, 94, 0.5)'
  ctx.lineWidth = 1.8
  ctx.stroke()

  // Top beveled header tab ("KATEGORI PENGHARGAAN:")
  const tw = 480
  const th = 54
  const tx = (pw - tw) / 2
  const ty = 26
  const tCut = 18

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(tx + tCut, ty)
  ctx.lineTo(tx + tw - tCut, ty)
  ctx.lineTo(tx + tw, ty + th)
  ctx.lineTo(tx, ty + th)
  ctx.closePath()
  ctx.fillStyle = '#0D0A05'
  ctx.fill()
  ctx.strokeStyle = createLuxuryGoldGradient(ctx, tx, ty, tx + tw, ty + th)
  ctx.lineWidth = 3.5
  ctx.stroke()
  ctx.restore()

  // 3D Golden Trophy Icon on the left inside plaque
  if (showTrophy) {
    drawGoldenTrophyIcon(ctx, bx + 112, by + 108, 1.05)
  }

  // 5 Gleaming Golden Stars centered near the bottom of plaque (just like Image 2!)
  const starY = by + bh - 40
  const starGap = 44
  const startStarX = pw / 2 - starGap * 2
  for (let i = 0; i < 5; i++) {
    const sx = startStarX + i * starGap
    const outerR = i === 2 ? 17 : 13.5
    const innerR = outerR * 0.44
    ctx.save()
    ctx.shadowColor = 'rgba(248, 206, 94, 0.7)'
    ctx.shadowBlur = 10
    drawFivePointStar(ctx, sx, starY, outerR, innerR)
    ctx.fillStyle = createLuxuryGoldGradient(ctx, sx - outerR, starY - outerR, sx + outerR, starY + outerR)
    ctx.fill()
    ctx.restore()
  }

  // Specular corner light glints on the gold rim
  drawFourPointFlare(ctx, bx + bw - cut + 6, by + 10, 22, 0.9)
  drawFourPointFlare(ctx, bx + cut - 6, by + bh - 10, 20, 0.85)

  return canvas.toDataURL('image/png')
}

function renderBlackGoldBannerPlaque() {
  const pw = 680
  const ph = 110
  const { canvas, ctx } = makeCanvas(pw, ph)
  const bx = 18
  const by = 18
  const bw = pw - 36
  const bh = ph - 36
  const cut = 20

  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.75)'
  ctx.shadowBlur = 16
  ctx.beginPath()
  ctx.moveTo(bx + cut, by)
  ctx.lineTo(bx + bw - cut, by)
  ctx.lineTo(bx + bw, by + bh / 2)
  ctx.lineTo(bx + bw - cut, by + bh)
  ctx.lineTo(bx + cut, by + bh)
  ctx.lineTo(bx, by + bh / 2)
  ctx.closePath()
  ctx.fillStyle = 'rgba(12, 9, 4, 0.92)'
  ctx.fill()
  ctx.strokeStyle = createLuxuryGoldGradient(ctx, bx, by, bx + bw, by + bh)
  ctx.lineWidth = 4
  ctx.stroke()
  ctx.restore()

  drawFourPointFlare(ctx, bx + bw - cut, by + 6, 16, 0.9)
  return canvas.toDataURL('image/png')
}

let _cachedAssets = null

/**
 * Menghasilkan & men-cache seluruh aset visual Gala Hitam-Emas Mewah (sekali per sesi browser).
 */
export function buildApresiasiVisualAssets() {
  if (_cachedAssets) return _cachedAssets

  _cachedAssets = {
    backgrounds: {
      cover: renderGoldenRainBackdrop({ seed: 202601, intensity: 1.15, swirlArc: true }),
      dividerStandard: renderGoldenRainBackdrop({ seed: 202602, intensity: 1.0, swirlArc: false }),
      dividerTop10: renderGoldenRainBackdrop({ seed: 202603, intensity: 1.2, swirlArc: true }),
      spotlightStandard: renderGoldenRainBackdrop({ seed: 202604, intensity: 0.95, swirlArc: false }),
      spotlightTop3: renderGoldenRainBackdrop({ seed: 202605, intensity: 1.18, swirlArc: true }),
      recap: renderGoldenRainBackdrop({ seed: 202606, intensity: 0.8, swirlArc: false }),
      finale: renderGoldenRainBackdrop({ seed: 202607, intensity: 1.22, swirlArc: true })
    },
    pedestalBack: renderCircularPedestalBack(),
    pedestalFrameStandard: renderCircularPedestalFrame({ isTop3: false }),
    pedestalFrameTop3: renderCircularPedestalFrame({ isTop3: true }),
    crownHeader: renderCrownHeaderOrnament(),
    goldStreakDivider: renderGoldLightStreakDivider(),
    awardPlaqueWithTrophy: renderAwardCategoryPlaque({ showTrophy: true }),
    awardPlaqueClean: renderAwardCategoryPlaque({ showTrophy: false }),
    bannerPlaque: renderBlackGoldBannerPlaque()
  }

  return _cachedAssets
}
