import { useEffect, useMemo, useRef, useState } from 'react'
import { buildApresiasiVisualAssets } from '../utils/apresiasiVisualAssets'

export const STAGE_FONT_OPTIONS = [
  { id: '', label: 'Default Tema' },
  { id: "'Chakra Petch', sans-serif", label: 'Chakra Petch (Modern Gala)' },
  { id: "'Lilita One', sans-serif", label: 'Lilita One (Tebal Panggung)' },
  { id: "'Plus Jakarta Sans', sans-serif", label: 'Plus Jakarta Sans (Bersih)' },
  { id: "'Playfair Display', Georgia, serif", label: 'Playfair Display (Elegan Serif)' },
  { id: "'Fredoka', sans-serif", label: 'Fredoka (Bulat / Ramah)' },
  { id: 'Georgia, serif', label: 'Georgia (Klasik Formal)' }
]

function StageVideoElement({ src, autoPlay, loop, muted, style }) {
  const vidRef = useRef(null)
  useEffect(() => {
    const el = vidRef.current
    if (!el) return
    el.muted = Boolean(muted)
    if (autoPlay) {
      el.currentTime = 0
      el.play().catch(() => {})
    }
  }, [src, autoPlay, muted])

  return (
    <video
      ref={vidRef}
      src={src}
      autoPlay={autoPlay}
      loop={loop}
      muted={muted}
      playsInline
      style={style}
    />
  )
}

export const STAGE_THEMES = {
  'gala-gold': {
    id: 'gala-gold',
    label: 'Gala Hitam & Emas',
    swatch: 'linear-gradient(135deg, #120D05 0%, #D49A24 100%)',
    isLight: false,
    useGalaOrnaments: true,
    canvasBg: '#030201',
    titleColor: '#FFFFFF',
    accentColor: '#FFF4C2',
    eyebrowColor: '#FCE38A',
    mutedColor: '#D6C49A',
    nameColor: '#FAF0D2',
    cardBg: 'rgba(14, 11, 5, 0.92)',
    cardBorder: 'rgba(240, 185, 50, 0.72)',
    badgeBg: 'linear-gradient(90deg, #C89223 0%, #F5C518 50%, #C89223 100%)',
    badgeText: '#120C03',
    tableHeaderBg: 'linear-gradient(90deg, #C89223 0%, #F5C518 50%, #C89223 100%)',
    tableHeaderText: '#120C03',
    tableRowEven: 'rgba(14, 11, 5, 0.92)',
    tableRowOdd: 'rgba(22, 17, 8, 0.92)',
    tableTop3Row: 'rgba(41, 31, 9, 0.94)',
    tableBorder: 'rgba(94, 66, 18, 0.6)',
    ringGlow: 'rgba(245, 197, 24, 0.45)',
    ringBorder: '#F5C518',
    confettiColors: ['#FFF5C4', '#F5C518', '#E0A82E', '#FCE38A', '#FFFFFF', '#D49A24']
  },
  'royal-bm': {
    id: 'royal-bm',
    label: 'Royal Budi Mulia (Navy)',
    swatch: 'linear-gradient(135deg, #0B1E75 0%, #C81422 65%, #F5C518 100%)',
    isLight: false,
    useGalaOrnaments: false,
    canvasBg: '#050E36',
    titleColor: '#FFFFFF',
    accentColor: '#F5C518',
    eyebrowColor: '#FCE588',
    mutedColor: '#C7D2FE',
    nameColor: '#FFFFFF',
    cardBg: 'rgba(11, 28, 102, 0.86)',
    cardBorder: 'rgba(245, 197, 24, 0.75)',
    badgeBg: 'linear-gradient(90deg, #9E1117 0%, #D61A21 50%, #9E1117 100%)',
    badgeText: '#FFFFFF',
    tableHeaderBg: 'linear-gradient(90deg, #0B1E75 0%, #1D3AB5 50%, #0B1E75 100%)',
    tableHeaderText: '#FCE588',
    tableRowEven: 'rgba(8, 20, 74, 0.92)',
    tableRowOdd: 'rgba(14, 33, 114, 0.92)',
    tableTop3Row: 'rgba(158, 17, 23, 0.48)',
    tableBorder: 'rgba(129, 140, 248, 0.25)',
    ringGlow: 'rgba(245, 197, 24, 0.4)',
    ringBorder: '#F5C518',
    confettiColors: ['#F5C518', '#FFFFFF', '#D61A21', '#60A5FA', '#FCE588']
  },
  'modern-clean': {
    id: 'modern-clean',
    label: 'Modern Terang (Editorial)',
    swatch: 'linear-gradient(135deg, #F8FAFC 0%, #E2E8F0 55%, #1E3A8A 100%)',
    isLight: true,
    useGalaOrnaments: false,
    canvasBg: '#F4F6FA',
    titleColor: '#0F172A',
    accentColor: '#1E3A8A',
    eyebrowColor: '#B45309',
    mutedColor: '#475569',
    nameColor: '#0F172A',
    cardBg: 'rgba(255, 255, 255, 0.94)',
    cardBorder: 'rgba(30, 58, 138, 0.22)',
    badgeBg: 'linear-gradient(90deg, #0F172A 0%, #1E3A8A 100%)',
    badgeText: '#FFFFFF',
    tableHeaderBg: 'linear-gradient(90deg, #0F172A 0%, #1E3A8A 100%)',
    tableHeaderText: '#FFFFFF',
    tableRowEven: 'rgba(255, 255, 255, 0.95)',
    tableRowOdd: 'rgba(241, 245, 249, 0.95)',
    tableTop3Row: 'rgba(254, 243, 199, 0.92)',
    tableBorder: 'rgba(148, 163, 184, 0.35)',
    ringGlow: 'rgba(30, 58, 138, 0.16)',
    ringBorder: '#1E3A8A',
    confettiColors: ['#1E3A8A', '#F59E0B', '#DC2626', '#0EA5E9', '#10B981']
  },
  'emerald-aurora': {
    id: 'emerald-aurora',
    label: 'Aurora Zamrud (Modern)',
    swatch: 'linear-gradient(135deg, #041C18 0%, #0D9488 65%, #FDE68A 100%)',
    isLight: false,
    useGalaOrnaments: false,
    canvasBg: '#031210',
    titleColor: '#FFFFFF',
    accentColor: '#FDE68A',
    eyebrowColor: '#5EEAD4',
    mutedColor: '#A7F3D0',
    nameColor: '#F0FDFA',
    cardBg: 'rgba(6, 36, 31, 0.86)',
    cardBorder: 'rgba(94, 234, 212, 0.45)',
    badgeBg: 'linear-gradient(90deg, #0F766E 0%, #14B8A6 100%)',
    badgeText: '#FFFFFF',
    tableHeaderBg: 'linear-gradient(90deg, #065F46 0%, #0F766E 100%)',
    tableHeaderText: '#FDE68A',
    tableRowEven: 'rgba(4, 26, 22, 0.92)',
    tableRowOdd: 'rgba(8, 39, 34, 0.92)',
    tableTop3Row: 'rgba(15, 118, 110, 0.45)',
    tableBorder: 'rgba(94, 234, 212, 0.22)',
    ringGlow: 'rgba(45, 212, 191, 0.36)',
    ringBorder: '#5EEAD4',
    confettiColors: ['#5EEAD4', '#FDE68A', '#FFFFFF', '#34D399', '#F59E0B']
  }
}

/**
 * Animasi latar 60 FPS yang menyesuaikan Tema (Gala Emas / Royal Navy / Modern Terang / Aurora Zamrud).
 */
function AnimatedStageBackdrop({ active = true, themeId = 'gala-gold' }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    if (!active) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    let rafId = 0
    let tick = 0

    const W = 1280
    const H = 720
    canvas.width = W
    canvas.height = H

    const streaks = Array.from({ length: 68 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      len: 80 + Math.random() * 260,
      speed: 0.9 + Math.random() * 2.4,
      width: 0.9 + Math.random() * 1.9,
      alpha: 0.16 + Math.random() * 0.45,
      hasHead: Math.random() > 0.45
    }))

    const particles = Array.from({ length: 90 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 1.5 + Math.random() * 4.5,
      vy: 0.3 + Math.random() * 1.0,
      vx: (Math.random() - 0.5) * 0.35,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.04,
      alpha: 0.18 + Math.random() * 0.55
    }))

    const render = () => {
      tick += 0.012

      if (themeId === 'modern-clean') {
        // Bright Apple Keynote / Editorial Alabaster Canvas with drifting soft waves
        const bg = ctx.createLinearGradient(0, 0, W, H)
        bg.addColorStop(0, '#FFFFFF')
        bg.addColorStop(0.55, '#F3F6FB')
        bg.addColorStop(1, '#E6EDF8')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, W, H)

        // Soft drifting architectural ambient blobs
        const b1x = W * 0.18 + Math.sin(tick * 0.7) * 80
        const b1y = H * 0.22 + Math.cos(tick * 0.5) * 40
        const g1 = ctx.createRadialGradient(b1x, b1y, 20, b1x, b1y, 440)
        g1.addColorStop(0, 'rgba(30, 58, 138, 0.09)')
        g1.addColorStop(1, 'rgba(30, 58, 138, 0)')
        ctx.fillStyle = g1
        ctx.fillRect(0, 0, W, H)

        const b2x = W * 0.82 + Math.cos(tick * 0.6) * 90
        const b2y = H * 0.78 + Math.sin(tick * 0.5) * 45
        const g2 = ctx.createRadialGradient(b2x, b2y, 20, b2x, b2y, 460)
        g2.addColorStop(0, 'rgba(217, 119, 6, 0.09)')
        g2.addColorStop(1, 'rgba(217, 119, 6, 0)')
        ctx.fillStyle = g2
        ctx.fillRect(0, 0, W, H)

        // Subtle geometric diagonal lines
        ctx.strokeStyle = 'rgba(30, 58, 138, 0.04)'
        ctx.lineWidth = 1.2
        for (let i = -H; i < W + H; i += 90) {
          ctx.beginPath()
          ctx.moveTo(i, 0)
          ctx.lineTo(i + H * 0.6, H)
          ctx.stroke()
        }

        // Top accent hairline bar
        const topBar = ctx.createLinearGradient(0, 0, W, 0)
        topBar.addColorStop(0, '#1E3A8A')
        topBar.addColorStop(0.5, '#D97706')
        topBar.addColorStop(1, '#1E3A8A')
        ctx.fillStyle = topBar
        ctx.fillRect(0, 0, W, 6)
      } else if (themeId === 'royal-bm') {
        // Official SMP Budi Mulia Royal Navy + Sweeping Golden & Crimson Spotlights
        const bg = ctx.createRadialGradient(W * 0.5, H * 0.25, 40, W * 0.5, H * 0.5, W * 0.8)
        bg.addColorStop(0, '#142D96')
        bg.addColorStop(0.5, '#09185C')
        bg.addColorStop(1, '#040924')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, W, H)

        ctx.save()
        ctx.globalCompositeOperation = 'screen'
        const sway1 = Math.sin(tick * 0.7) * 140
        const sway2 = Math.cos(tick * 0.6) * 140

        const drawBeam = (ox, tx, rgb, al) => {
          const g = ctx.createLinearGradient(ox, 0, tx, H)
          g.addColorStop(0, `rgba(${rgb}, ${al})`)
          g.addColorStop(0.6, `rgba(${rgb}, ${al * 0.25})`)
          g.addColorStop(1, `rgba(${rgb}, 0)`)
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.moveTo(ox - 24, 0)
          ctx.lineTo(ox + 24, 0)
          ctx.lineTo(tx + 280, H)
          ctx.lineTo(tx - 280, H)
          ctx.closePath()
          ctx.fill()
        }
        drawBeam(W * 0.18, W * 0.35 + sway1, '245, 197, 24', 0.2)
        drawBeam(W * 0.82, W * 0.65 + sway2, '214, 26, 33', 0.16)
        drawBeam(W * 0.5, W * 0.5 - sway1 * 0.5, '96, 165, 250', 0.14)

        for (const p of particles) {
          p.y -= p.vy * 0.65
          p.x += p.vx
          if (p.y < -12) { p.y = H + 12; p.x = Math.random() * W }
          ctx.fillStyle = `rgba(252, 229, 136, ${p.alpha * 0.7})`
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.r * 0.7, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()

        // Official top crimson & gold bar
        ctx.fillStyle = '#C81422'
        ctx.fillRect(0, 0, W, 8)
        ctx.fillStyle = '#F5C518'
        ctx.fillRect(0, 8, W, 3)
      } else if (themeId === 'emerald-aurora') {
        // Deep Nocturnal Emerald with flowing Aurora Borealis Waves
        const bg = ctx.createLinearGradient(0, 0, 0, H)
        bg.addColorStop(0, '#02120F')
        bg.addColorStop(0.55, '#052923')
        bg.addColorStop(1, '#020E0C')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, W, H)

        ctx.save()
        ctx.globalCompositeOperation = 'screen'
        for (let band = 0; band < 3; band++) {
          ctx.beginPath()
          const baseY = H * (0.24 + band * 0.18)
          ctx.moveTo(0, H)
          for (let x = 0; x <= W; x += 40) {
            const y = baseY + Math.sin(x * 0.004 + tick * (0.9 + band * 0.3) + band * 2) * 58
            ctx.lineTo(x, y)
          }
          ctx.lineTo(W, H)
          ctx.closePath()
          const ag = ctx.createLinearGradient(0, baseY - 70, 0, baseY + 180)
          ag.addColorStop(0, band === 1 ? 'rgba(253, 230, 138, 0.14)' : 'rgba(20, 184, 166, 0.18)')
          ag.addColorStop(0.5, 'rgba(13, 148, 136, 0.06)')
          ag.addColorStop(1, 'rgba(2, 18, 15, 0)')
          ctx.fillStyle = ag
          ctx.fill()
        }

        for (const p of particles) {
          p.y -= p.vy * 0.55
          p.x += Math.sin(tick + p.rot) * 0.35
          if (p.y < -12) { p.y = H + 12; p.x = Math.random() * W }
          ctx.fillStyle = `rgba(253, 230, 138, ${p.alpha * 0.65})`
          ctx.beginPath()
          ctx.arc(p.x, p.y, p.r * 0.65, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      } else {
        // Default: Gala Hitam & Emas (Falling Golden Rain 60 FPS)
        ctx.fillStyle = '#040301'
        ctx.fillRect(0, 0, W, H)

        const glow = ctx.createRadialGradient(W * 0.5, -30, 30, W * 0.5, H * 0.14, W * 0.65)
        glow.addColorStop(0, 'rgba(182, 128, 26, 0.46)')
        glow.addColorStop(0.38, 'rgba(104, 70, 12, 0.26)')
        glow.addColorStop(0.75, 'rgba(32, 20, 4, 0.1)')
        glow.addColorStop(1, 'rgba(4, 3, 1, 0)')
        ctx.fillStyle = glow
        ctx.fillRect(0, 0, W, H)

        ctx.save()
        ctx.globalCompositeOperation = 'screen'

        for (const s of streaks) {
          s.y += s.speed
          if (s.y - s.len > H) {
            s.y = -20 - Math.random() * 120
            s.x = Math.random() * W
          }
          const g = ctx.createLinearGradient(s.x, s.y - s.len, s.x, s.y)
          g.addColorStop(0, 'rgba(245, 197, 66, 0)')
          g.addColorStop(0.4, `rgba(235, 182, 58, ${s.alpha * 0.55})`)
          g.addColorStop(0.88, `rgba(255, 245, 200, ${s.alpha})`)
          g.addColorStop(1, 'rgba(255, 250, 224, 0)')

          ctx.strokeStyle = g
          ctx.lineWidth = s.width
          ctx.beginPath()
          ctx.moveTo(s.x, s.y - s.len)
          ctx.lineTo(s.x, s.y)
          ctx.stroke()

          if (s.hasHead) {
            const tipG = ctx.createRadialGradient(s.x, s.y - 4, 0, s.x, s.y - 4, s.width * 4.2)
            tipG.addColorStop(0, `rgba(255, 253, 236, ${Math.min(0.95, s.alpha * 1.6)})`)
            tipG.addColorStop(0.5, `rgba(245, 197, 66, ${s.alpha * 0.5})`)
            tipG.addColorStop(1, 'rgba(245, 197, 66, 0)')
            ctx.fillStyle = tipG
            ctx.beginPath()
            ctx.arc(s.x, s.y - 4, s.width * 4.2, 0, Math.PI * 2)
            ctx.fill()
          }
        }

        for (const p of particles) {
          p.y += p.vy
          p.x += p.vx
          p.rot += p.vrot
          if (p.y > H + 12) { p.y = -12; p.x = Math.random() * W }
          if (p.x < -12) p.x = W + 12
          if (p.x > W + 12) p.x = -12

          ctx.save()
          ctx.translate(p.x, p.y)
          ctx.rotate(p.rot)
          ctx.fillStyle = `rgba(255, 242, 186, ${p.alpha})`
          ctx.beginPath()
          ctx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        }

        ctx.restore()

        const vig = ctx.createLinearGradient(0, H * 0.72, 0, H)
        vig.addColorStop(0, 'rgba(4, 3, 1, 0)')
        vig.addColorStop(1, 'rgba(3, 2, 1, 0.82)')
        ctx.fillStyle = vig
        ctx.fillRect(0, H * 0.72, W, H * 0.28)
      }

      rafId = window.requestAnimationFrame(render)
    }

    rafId = window.requestAnimationFrame(render)
    return () => window.cancelAnimationFrame(rafId)
  }, [active, themeId])

  return (
    <canvas
      ref={canvasRef}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
    />
  )
}

function GoldenConfettiBurst({ burstKey, colors }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    if (!burstKey) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const W = 1600
    const H = 900
    canvas.width = W
    canvas.height = H

    const palette = colors || ['#FFF5C4', '#F5C518', '#E0A82E', '#FCE38A', '#FFFFFF', '#D49A24']
    const pieces = Array.from({ length: 130 }, (_, i) => {
      const fromLeft = i % 2 === 0
      return {
        x: fromLeft ? W * 0.12 + Math.random() * 140 : W * 0.88 - Math.random() * 140,
        y: H * 0.82 + Math.random() * 60,
        vx: (fromLeft ? 1 : -1) * (4 + Math.random() * 11),
        vy: -(12 + Math.random() * 14),
        w: 8 + Math.random() * 12,
        h: 5 + Math.random() * 7,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.25,
        color: palette[i % palette.length],
        life: 1
      }
    })

    let rafId = 0
    let frame = 0
    const tick = () => {
      frame++
      ctx.clearRect(0, 0, W, H)
      let alive = 0
      for (const p of pieces) {
        p.x += p.vx
        p.y += p.vy
        p.vy += 0.32
        p.vx *= 0.992
        p.rot += p.vrot
        if (frame > 95) p.life = Math.max(0, p.life - 0.018)
        if (p.life > 0 && p.y < H + 40) {
          alive++
          ctx.save()
          ctx.globalAlpha = p.life
          ctx.translate(p.x, p.y)
          ctx.rotate(p.rot)
          ctx.fillStyle = p.color
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
          ctx.restore()
        }
      }
      if (alive > 0 && frame < 220) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        ctx.clearRect(0, 0, W, H)
      }
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [burstKey, colors])

  return (
    <canvas
      ref={canvasRef}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 40 }}
    />
  )
}

const getInitials = (name) => {
  const parts = String(name || 'M').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'M'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

const STAGE_KEYFRAMES = `
@import url('https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@600;700&family=Fredoka:wght@500;600;700&family=Lilita+One&family=Playfair+Display:ital,wght@0,700;1,700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap');

@keyframes ebmGalaRise {
  0% { opacity: 0; transform: translateY(28px) scale(0.96); filter: blur(4px); }
  100% { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
}
@keyframes ebmGalaDrop {
  0% { opacity: 0; transform: translateY(-24px) scale(0.95); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes ebmGalaPedestalIn {
  0% { opacity: 0; transform: scale(0.84) translateY(34px); filter: blur(5px); }
  100% { opacity: 1; transform: scale(1) translateY(0); filter: blur(0); }
}
@keyframes ebmGalaStreakExpand {
  0% { opacity: 0; transform: scaleX(0.08); }
  100% { opacity: 1; transform: scaleX(1); }
}
@keyframes ebmGalaPlaquePop {
  0% { opacity: 0; transform: translateY(32px) scale(0.88); }
  75% { opacity: 1; transform: translateY(-3px) scale(1.015); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes ebmGalaFadeIn {
  0% { opacity: 0; }
  100% { opacity: 1; }
}
@keyframes ebmGalaZoomIn {
  0% { opacity: 0; transform: scale(1.06); filter: blur(6px); }
  100% { opacity: 1; transform: scale(1); filter: blur(0); }
}
@keyframes ebmGalaSlideUp {
  0% { opacity: 0; transform: translateY(54px); }
  100% { opacity: 1; transform: translateY(0); }
}
`

function PortraitBlock({ x, y, w, h, photoUrl, name, rankLabel, isTop3, isGreenscreen, assets, theme, animate }) {
  if (theme.useGalaOrnaments) {
    const ringCx = w * (380 / 760)
    const ringCy = h * (340 / 840)
    const photoD = w * (466 / 760)
    const medCx = w * (380 / 760)
    const medCy = h * (636 / 840)
    const medBox = w * 0.148

    return (
      <div
        style={{
          position: 'absolute',
          left: x,
          top: y,
          width: w,
          height: h,
          animation: animate ? 'ebmGalaPedestalIn 700ms cubic-bezier(0.22, 1, 0.36, 1) both' : 'none'
        }}
      >
        {!isGreenscreen && (
          <img src={assets.pedestalBack} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
        )}
        <div
          style={{
            position: 'absolute',
            left: ringCx - photoD / 2,
            top: ringCy - photoD / 2,
            width: photoD,
            height: photoD,
            borderRadius: '50%',
            overflow: 'hidden',
            background: 'radial-gradient(circle at 50% 40%, #5A4014 0%, #261A07 65%, #0C0803 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          {photoUrl ? (
            <img src={photoUrl} alt={name || ''} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 20%' }} />
          ) : (
            <span style={{ fontFamily: "'Chakra Petch', sans-serif", fontWeight: 700, fontSize: Math.round(photoD * 0.32), color: '#FFF4C2', textShadow: '0 6px 20px rgba(0,0,0,0.8)' }}>
              {getInitials(name)}
            </span>
          )}
        </div>
        <img
          src={isTop3 ? assets.pedestalFrameTop3 : assets.pedestalFrameStandard}
          alt=""
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
        />
        <div
          style={{
            position: 'absolute',
            left: medCx - medBox / 2,
            top: medCy - medBox / 2,
            width: medBox,
            height: medBox,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: "'Lilita One', sans-serif",
            fontSize: Math.max(20, Math.round(w * (String(rankLabel).length >= 3 ? 0.056 : 0.068))),
            color: '#FFF4C2',
            textShadow: '0 3px 8px rgba(0,0,0,0.9)'
          }}
        >
          {rankLabel}
        </div>
      </div>
    )
  }

  // Modern / Royal / Aurora sleek circular framed portrait + bottom rank pill
  const circleD = Math.min(w * 0.82, h * 0.76)
  const cx = w / 2
  const cy = h * 0.45

  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: w,
        height: h,
        animation: animate ? 'ebmGalaPedestalIn 700ms cubic-bezier(0.22, 1, 0.36, 1) both' : 'none'
      }}
    >
      {/* Outer sleek double ring */}
      <div
        style={{
          position: 'absolute',
          left: cx - circleD / 2 - 14,
          top: cy - circleD / 2 - 14,
          width: circleD + 28,
          height: circleD + 28,
          borderRadius: '50%',
          border: `3px solid ${theme.ringBorder}`,
          boxShadow: isGreenscreen ? 'none' : `0 24px 60px ${theme.ringGlow}, 0 0 0 10px ${theme.isLight ? 'rgba(30,58,138,0.06)' : 'rgba(255,255,255,0.06)'}`
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: cx - circleD / 2,
          top: cy - circleD / 2,
          width: circleD,
          height: circleD,
          borderRadius: '50%',
          overflow: 'hidden',
          border: `5px solid ${theme.isLight ? '#FFFFFF' : theme.ringBorder}`,
          background: theme.isLight ? '#E2E8F0' : '#0B132B',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: '0 14px 36px rgba(0,0,0,0.35)'
        }}
      >
        {photoUrl ? (
          <img src={photoUrl} alt={name || ''} style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'center 20%' }} />
        ) : (
          <span style={{ fontFamily: "'Chakra Petch', sans-serif", fontWeight: 700, fontSize: Math.round(circleD * 0.3), color: theme.accentColor }}>
            {getInitials(name)}
          </span>
        )}
      </div>

      {/* Rank Badge Pill overlapping bottom of circle */}
      <div
        style={{
          position: 'absolute',
          left: cx - Math.max(54, circleD * 0.19),
          top: cy + circleD / 2 - 26,
          width: Math.max(108, circleD * 0.38),
          height: Math.max(48, circleD * 0.14),
          borderRadius: 999,
          background: theme.badgeBg,
          color: theme.badgeText,
          border: `3px solid ${theme.isLight ? '#FFFFFF' : theme.ringBorder}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: "'Lilita One', sans-serif",
          fontSize: Math.max(22, Math.round(circleD * 0.08)),
          boxShadow: '0 10px 24px rgba(0,0,0,0.4)'
        }}
      >
        {rankLabel}
      </div>
    </div>
  )
}

function ThemeDividerLine({ theme, assets, width = 640, style = {} }) {
  if (theme.useGalaOrnaments) {
    return <img src={assets.goldStreakDivider} alt="" style={{ width, height: 50, objectFit: 'contain', ...style }} />
  }
  return (
    <div
      style={{
        width,
        height: 4,
        borderRadius: 99,
        margin: '14px auto',
        background: `linear-gradient(90deg, transparent 0%, ${theme.accentColor} 50%, transparent 100%)`,
        ...style
      }}
    />
  )
}

function SlideContent({
  slide,
  schoolName,
  semesterLabel,
  logoUrl,
  isGreenscreen,
  assets,
  theme,
  animate,
  allowMediaAudio = false,
  liveKey = 0,
  interactiveEdit = false,
  onLayoutChange = null,
  stageScale = 0.5
}) {
  if (!slide) {
    return (
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: theme.mutedColor, fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 26, fontWeight: 700 }}>
        Pilih slide dari panel kiri untuk mulai
      </div>
    )
  }

  const ls = slide.layoutStyle || {}
  const customFont = ls.fontFamily || ''
  const titleRatio = Math.max(0.5, Math.min(2.0, (Number(ls.titleSize) || 100) / 100))
  const subRatio = Math.max(0.5, Math.min(2.0, (Number(ls.subtitleSize) || 100) / 100))
  const titleX = Number(ls.titleX) || 0
  const titleY = Number(ls.titleY) || 0
  const subX = Number(ls.subX) || 0
  const subY = Number(ls.subY) || 0
  const mediaScale = Math.max(0.3, Math.min(2.0, (Number(ls.mediaScale) || 100) / 100))
  const mediaX = Number(ls.mediaX) || 0
  const mediaY = Number(ls.mediaY) || 0

  const startDrag = (e, xKey, yKey) => {
    if (!interactiveEdit || !onLayoutChange) return
    e.preventDefault()
    e.stopPropagation()
    const startClientX = e.clientX
    const startClientY = e.clientY
    const origX = Number(ls[xKey]) || 0
    const origY = Number(ls[yKey]) || 0
    const safeScale = Math.max(0.15, stageScale || 0.5)

    const onMove = (ev) => {
      const dx = Math.round((ev.clientX - startClientX) / safeScale)
      const dy = Math.round((ev.clientY - startClientY) / safeScale)
      onLayoutChange({ [xKey]: origX + dx, [yKey]: origY + dy })
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const dragStyle = interactiveEdit
    ? {
        cursor: 'grab',
        outline: '2px dashed rgba(52, 211, 153, 0.55)',
        outlineOffset: 6,
        borderRadius: 10
      }
    : {}

  const anim = (name, delayMs = 0, durMs = 620) =>
    animate ? `${name} ${durMs}ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms both` : 'none'

  const titleShadow = theme.isLight ? 'none' : '0 8px 26px rgba(0,0,0,0.82)'
  const showFooter = slide.type !== 'cover' && slide.type !== 'closing' && slide.type !== 'media'
  const showCornerLogo = showFooter && Boolean(logoUrl)

  return (
    <div style={{ position: 'absolute', inset: 0, width: 1600, height: 900 }}>
      {showCornerLogo && (
        <img
          src={logoUrl}
          alt="Logo"
          style={{ position: 'absolute', right: 34, top: 26, width: 68, height: 88, objectFit: 'contain', filter: theme.isLight ? 'drop-shadow(0 4px 10px rgba(15,23,42,0.18))' : 'drop-shadow(0 4px 12px rgba(0,0,0,0.75))', zIndex: 10 }}
        />
      )}

      {/* ─── COVER SLIDE ─── */}
      {slide.type === 'cover' && (
        <>
          {logoUrl && (
            <img
              src={logoUrl}
              alt="Logo"
              style={{
                position: 'absolute',
                left: 710,
                top: 66,
                width: 180,
                height: 232,
                objectFit: 'contain',
                filter: theme.isLight ? 'drop-shadow(0 10px 24px rgba(15,23,42,0.18))' : 'drop-shadow(0 10px 24px rgba(0,0,0,0.8))',
                animation: anim('ebmGalaDrop', 0, 700)
              }}
            />
          )}

          {theme.useGalaOrnaments ? (
            <div style={{ position: 'absolute', left: 380, top: 285, width: 840, height: 205, animation: anim('ebmGalaDrop', 100, 650) }}>
              <img src={assets.crownHeader} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <div style={{ position: 'absolute', left: 90, right: 90, top: 132, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 20, letterSpacing: 5, color: theme.accentColor, textShadow: titleShadow }}>
                {(slide.schoolName || schoolName).toUpperCase()}
              </div>
            </div>
          ) : (
            <div style={{ position: 'absolute', left: 160, right: 160, top: 340, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 22, letterSpacing: 6, color: theme.eyebrowColor, animation: anim('ebmGalaDrop', 100, 650) }}>
              {(slide.schoolName || schoolName).toUpperCase()}
            </div>
          )}

          <div
            onMouseDown={(e) => startDrag(e, 'titleX', 'titleY')}
            title={interactiveEdit ? 'Seret untuk menggeser Judul Utama' : undefined}
            style={{
              position: 'absolute',
              left: 100 + titleX,
              width: 1400,
              top: (theme.useGalaOrnaments ? 472 : 400) + titleY,
              textAlign: 'center',
              fontFamily: customFont || "'Chakra Petch', sans-serif",
              fontWeight: 700,
              fontSize: Math.round(74 * titleRatio),
              lineHeight: 1.06,
              letterSpacing: 3,
              color: theme.titleColor,
              whiteSpace: 'pre-line',
              textShadow: titleShadow,
              animation: anim('ebmGalaRise', 200, 700),
              ...dragStyle
            }}
          >
            {slide.title || 'APRESIASI MURID\nBERPRESTASI'}
          </div>

          <div style={{ position: 'absolute', left: 460, top: theme.useGalaOrnaments ? 638 : 596, width: 680, animation: anim('ebmGalaStreakExpand', 320, 650) }}>
            <ThemeDividerLine theme={theme} assets={assets} width={680} />
          </div>

          {theme.useGalaOrnaments ? (
            <div
              onMouseDown={(e) => startDrag(e, 'subX', 'subY')}
              title={interactiveEdit ? 'Seret untuk menggeser Subjudul' : undefined}
              style={{ position: 'absolute', left: 465 + subX, top: 690 + subY, width: 670, height: 106, animation: anim('ebmGalaPlaquePop', 400, 650), ...dragStyle }}
            >
              <img src={assets.bannerPlaque} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: customFont || "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: Math.round(24 * subRatio), letterSpacing: 3, color: theme.accentColor }}>
                {(slide.subtitle || semesterLabel).toUpperCase()}
              </div>
            </div>
          ) : (
            <div
              onMouseDown={(e) => startDrag(e, 'subX', 'subY')}
              title={interactiveEdit ? 'Seret untuk menggeser Subjudul' : undefined}
              style={{ position: 'absolute', left: 500 + subX, top: 654 + subY, width: 600, height: 74, borderRadius: 999, background: theme.badgeBg, color: theme.badgeText, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: customFont || "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: Math.round(23 * subRatio), letterSpacing: 3, boxShadow: '0 14px 32px rgba(0,0,0,0.25)', animation: anim('ebmGalaPlaquePop', 400, 650), ...dragStyle }}
            >
              {(slide.subtitle || semesterLabel).toUpperCase()}
            </div>
          )}

          <div style={{ position: 'absolute', left: 200, right: 200, top: theme.useGalaOrnaments ? 808 : 760, textAlign: 'center', fontFamily: "'Playfair Display', Georgia, serif", fontStyle: 'italic', fontSize: 23, color: theme.mutedColor, animation: anim('ebmGalaFadeIn', 520, 700) }}>
            {slide.motto || '"Meraih Prestasi, Membangun Karakter Mulia"'}
          </div>
        </>
      )}

      {/* ─── SPEAKER / SAMBUTAN SLIDE ─── */}
      {slide.type === 'speaker' && (
        <>
          <PortraitBlock
            x={72}
            y={82}
            w={610}
            h={674}
            photoUrl={slide.photoUrl}
            name={slide.name}
            rankLabel="★"
            isTop3={true}
            isGreenscreen={isGreenscreen}
            assets={assets}
            theme={theme}
            animate={animate}
          />

          <div style={{ position: 'absolute', left: 720, top: 76, width: 810, height: 720, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            {theme.useGalaOrnaments ? (
              <div style={{ position: 'relative', width: 780, height: 192, animation: anim('ebmGalaDrop', 100, 600) }}>
                <img src={assets.crownHeader} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                <div style={{ position: 'absolute', left: 95, right: 95, top: 125, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 18, letterSpacing: 3, color: theme.eyebrowColor }}>
                  {(slide.eyebrow || `SAMBUTAN • ${schoolName}`).toUpperCase()}
                </div>
              </div>
            ) : (
              <div style={{ padding: '10px 26px', borderRadius: 999, background: theme.badgeBg, color: theme.badgeText, fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 16, letterSpacing: 2.8, animation: anim('ebmGalaDrop', 100, 600) }}>
                {(slide.eyebrow || `SAMBUTAN • ${schoolName}`).toUpperCase()}
              </div>
            )}

            <div style={{ marginTop: 22, fontFamily: "'Playfair Display', Georgia, serif", fontStyle: 'italic', fontSize: 20, letterSpacing: 3.5, color: theme.mutedColor, animation: anim('ebmGalaRise', 180, 550) }}>
              {slide.roleLabel || 'SAMBUTAN'}
            </div>

            <div
              onMouseDown={(e) => startDrag(e, 'titleX', 'titleY')}
              title={interactiveEdit ? 'Seret untuk menggeser Nama Pembicara' : undefined}
              style={{
                marginTop: 14,
                transform: `translate(${titleX}px, ${titleY}px)`,
                textAlign: 'center',
                fontFamily: customFont || "'Chakra Petch', sans-serif",
                fontWeight: 700,
                fontSize: Math.round((String(slide.name || '').length > 26 ? 44 : 54) * titleRatio),
                lineHeight: 1.12,
                color: theme.nameColor,
                textShadow: titleShadow,
                animation: anim('ebmGalaRise', 250, 650),
                ...dragStyle
              }}
            >
              {String(slide.name || '-').toUpperCase()}
            </div>

            <div style={{ animation: anim('ebmGalaStreakExpand', 330, 600) }}>
              <ThemeDividerLine theme={theme} assets={assets} width={600} />
            </div>

            {theme.useGalaOrnaments ? (
              <div style={{ position: 'relative', width: 760, height: 274, marginTop: 18, animation: anim('ebmGalaPlaquePop', 410, 680) }}>
                <img src={assets.awardPlaqueClean} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                <div style={{ position: 'absolute', left: 170, right: 170, top: 24, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 16, letterSpacing: 2.5, color: theme.eyebrowColor }}>
                  JABATAN / PERAN
                </div>
                <div style={{ position: 'absolute', left: 60, right: 60, top: 82, height: 108, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', fontFamily: "'Playfair Display', Georgia, serif", fontStyle: 'italic', fontWeight: 700, fontSize: 42, color: theme.accentColor }}>
                  {slide.jabatan || 'Kepala Sekolah'}
                </div>
              </div>
            ) : (
              <div style={{ width: 720, marginTop: 18, padding: '26px 36px', borderRadius: 20, background: theme.cardBg, border: `2px solid ${theme.cardBorder}`, textAlign: 'center', boxShadow: '0 20px 44px rgba(0,0,0,0.16)', animation: anim('ebmGalaPlaquePop', 410, 680) }}>
                <div style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 15, letterSpacing: 3, color: theme.eyebrowColor }}>
                  JABATAN / PERAN
                </div>
                <div style={{ marginTop: 10, fontFamily: "'Playfair Display', Georgia, serif", fontStyle: 'italic', fontWeight: 700, fontSize: 40, color: theme.accentColor }}>
                  {slide.jabatan || 'Kepala Sekolah'}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ─── SECTION DIVIDER SLIDE ─── */}
      {slide.type === 'divider' && (
        <>
          {theme.useGalaOrnaments ? (
            <div style={{ position: 'absolute', left: 368, top: 86, width: 864, height: 212, animation: anim('ebmGalaDrop', 0, 650) }}>
              <img src={assets.crownHeader} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <div style={{ position: 'absolute', left: 95, right: 95, top: 138, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 19, letterSpacing: 3.8, color: theme.accentColor }}>
                {(slide.eyebrow || 'PENGHARGAAN PRESTASI').toUpperCase()}
              </div>
            </div>
          ) : (
            <div style={{ position: 'absolute', left: 200, right: 200, top: 175, display: 'flex', justifyContent: 'center', animation: anim('ebmGalaDrop', 0, 650) }}>
              <span style={{ padding: '12px 32px', borderRadius: 999, background: theme.badgeBg, color: theme.badgeText, fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 18, letterSpacing: 3.5 }}>
                {(slide.eyebrow || 'PENGHARGAAN PRESTASI').toUpperCase()}
              </span>
            </div>
          )}

          <div
            onMouseDown={(e) => startDrag(e, 'titleX', 'titleY')}
            title={interactiveEdit ? 'Seret untuk menggeser Judul Utama' : undefined}
            style={{
              position: 'absolute',
              left: 100 + titleX,
              width: 1400,
              top: 315 + titleY,
              textAlign: 'center',
              fontFamily: customFont || "'Chakra Petch', sans-serif",
              fontWeight: 700,
              fontSize: Math.round(72 * titleRatio),
              letterSpacing: 4,
              color: theme.titleColor,
              textShadow: titleShadow,
              whiteSpace: 'pre-line',
              animation: anim('ebmGalaRise', 150, 650),
              ...dragStyle
            }}
          >
            {slide.title}
          </div>

          {slide.rangeTitle && (
            <div
              onMouseDown={(e) => startDrag(e, 'subX', 'subY')}
              title={interactiveEdit ? 'Seret untuk menggeser Teks Besar Tengah' : undefined}
              style={{
                position: 'absolute',
                left: 100 + subX,
                width: 1400,
                top: 430 + subY,
                textAlign: 'center',
                fontFamily: customFont || "'Lilita One', sans-serif",
                fontSize: Math.round(112 * subRatio),
                letterSpacing: 4,
                color: theme.accentColor,
                textShadow: titleShadow,
                animation: anim('ebmGalaPlaquePop', 260, 680),
                ...dragStyle
              }}
            >
              {slide.rangeTitle}
            </div>
          )}

          <div style={{ position: 'absolute', left: 440, top: 590, width: 720, animation: anim('ebmGalaStreakExpand', 360, 600) }}>
            <ThemeDividerLine theme={theme} assets={assets} width={720} />
          </div>

          {theme.useGalaOrnaments ? (
            <div style={{ position: 'absolute', left: 410, top: 662, width: 780, height: 108, animation: anim('ebmGalaPlaquePop', 430, 650) }}>
              <img src={assets.bannerPlaque} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 24, color: theme.nameColor }}>
                {slide.subtitle}
              </div>
            </div>
          ) : (
            <div style={{ position: 'absolute', left: 450, top: 672, width: 700, height: 74, borderRadius: 16, background: theme.cardBg, border: `2px solid ${theme.cardBorder}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 23, color: theme.nameColor, animation: anim('ebmGalaPlaquePop', 430, 650) }}>
              {slide.subtitle}
            </div>
          )}
        </>
      )}

      {/* ─── STUDENT SPOTLIGHT SLIDE ─── */}
      {slide.type === 'spotlight' && (
        <>
          <PortraitBlock
            x={54}
            y={76}
            w={618}
            h={682}
            photoUrl={slide.photoUrl}
            name={slide.name}
            rankLabel={slide.medalText || `#${slide.rank}`}
            isTop3={Boolean(slide.isTop3)}
            isGreenscreen={isGreenscreen}
            assets={assets}
            theme={theme}
            animate={animate}
          />

          <div style={{ position: 'absolute', left: 702, top: 52, width: 836, height: 774, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
            {theme.useGalaOrnaments ? (
              <div style={{ position: 'relative', width: 798, height: 194, animation: anim('ebmGalaDrop', 90, 600) }}>
                <img src={assets.crownHeader} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                <div style={{ position: 'absolute', left: 95, right: 95, top: 126, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 18, letterSpacing: 2.6, color: theme.eyebrowColor }}>
                  {slide.eyebrow || 'APRESIASI UNTUK PRESTASI LUAR BIASA'}
                </div>
              </div>
            ) : (
              <div style={{ padding: '10px 26px', borderRadius: 999, background: theme.badgeBg, color: theme.badgeText, fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 15, letterSpacing: 2.5, marginBottom: 18, animation: anim('ebmGalaDrop', 90, 600) }}>
                {slide.eyebrow || 'APRESIASI UNTUK PRESTASI LUAR BIASA'}
              </div>
            )}

            <div style={{ marginTop: 4, fontFamily: "'Playfair Display', Georgia, serif", fontStyle: 'italic', fontWeight: 700, fontSize: 19, letterSpacing: 3.5, color: theme.mutedColor, animation: anim('ebmGalaRise', 160, 520) }}>
              NAMA MURID:
            </div>

            <div
              onMouseDown={(e) => startDrag(e, 'titleX', 'titleY')}
              title={interactiveEdit ? 'Seret untuk menggeser Nama Murid' : undefined}
              style={{
                marginTop: 8,
                minHeight: 88,
                transform: `translate(${titleX}px, ${titleY}px)`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                fontFamily: customFont || "'Chakra Petch', sans-serif",
                fontWeight: 700,
                fontSize: Math.round((String(slide.name || '').length > 32 ? 36 : String(slide.name || '').length > 22 ? 44 : 50) * titleRatio),
                lineHeight: 1.08,
                color: theme.nameColor,
                textShadow: titleShadow,
                animation: anim('ebmGalaRise', 230, 620),
                ...dragStyle
              }}
            >
              {String(slide.name || '-').toUpperCase()}
            </div>

            <div style={{ animation: anim('ebmGalaStreakExpand', 300, 580) }}>
              <ThemeDividerLine theme={theme} assets={assets} width={620} />
            </div>

            <div style={{ marginTop: 4, fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 15, letterSpacing: 3, color: theme.mutedColor, animation: anim('ebmGalaRise', 340, 520) }}>
              {slide.metaLabel || 'KELAS & CAPAIAN NILAI:'}
            </div>

            <div style={{ marginTop: 6, fontFamily: "'Lilita One', sans-serif", fontSize: 38, letterSpacing: 2.5, color: theme.titleColor, textShadow: titleShadow, animation: anim('ebmGalaRise', 380, 550) }}>
              {slide.kelasLabel || `KELAS ${slide.kelas || '-'}`}
            </div>

            {slide.statsLine && (
              <div style={{ marginTop: 4, fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 700, fontSize: 21, color: theme.eyebrowColor, animation: anim('ebmGalaRise', 420, 550) }}>
                {slide.statsLine}
              </div>
            )}

            {theme.useGalaOrnaments ? (
              <div style={{ position: 'relative', width: 798, height: 286, marginTop: 12, animation: anim('ebmGalaPlaquePop', 460, 680) }}>
                <img src={assets.awardPlaqueWithTrophy} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                <div style={{ position: 'absolute', left: 175, right: 175, top: 26, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 15, letterSpacing: 2, color: theme.eyebrowColor }}>
                  {slide.categoryTab || 'KATEGORI PENGHARGAAN'}
                </div>
                <div
                  style={{
                    position: 'absolute',
                    left: 188,
                    right: 46,
                    top: 78,
                    height: 112,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    fontFamily: "'Playfair Display', Georgia, serif",
                    fontStyle: 'italic',
                    fontWeight: 700,
                    fontSize: String(slide.awardLabel || '').length > 18 ? 42 : 54,
                    color: theme.accentColor,
                    textShadow: '0 6px 20px rgba(0,0,0,0.95)'
                  }}
                >
                  {slide.awardLabel}
                </div>
              </div>
            ) : (
              <div style={{ width: 740, marginTop: 22, padding: '24px 36px', borderRadius: 22, background: theme.cardBg, border: `2px solid ${theme.cardBorder}`, textAlign: 'center', boxShadow: '0 22px 48px rgba(0,0,0,0.18)', animation: anim('ebmGalaPlaquePop', 460, 680) }}>
                <div style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 14, letterSpacing: 2.8, color: theme.eyebrowColor }}>
                  {slide.categoryTab || 'KATEGORI PENGHARGAAN'}
                </div>
                <div style={{ marginTop: 8, fontFamily: "'Playfair Display', Georgia, serif", fontStyle: 'italic', fontWeight: 700, fontSize: String(slide.awardLabel || '').length > 18 ? 42 : 52, color: theme.accentColor }}>
                  {slide.awardLabel}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ─── RECAP TABLE SLIDE ─── */}
      {slide.type === 'recap' && (
        <div style={{ position: 'absolute', left: 90, right: 90, top: 36, bottom: 72, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ fontFamily: "'Chakra Petch', sans-serif", fontWeight: 700, fontSize: 42, letterSpacing: 2.5, color: theme.accentColor, textShadow: titleShadow, animation: anim('ebmGalaDrop', 0, 550) }}>
            {(slide.title || '').toUpperCase()}
          </div>
          <div style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 700, fontSize: 20, color: theme.mutedColor, marginTop: 4, animation: anim('ebmGalaFadeIn', 100, 550) }}>
            {slide.subtitle}
          </div>
          <div style={{ animation: anim('ebmGalaStreakExpand', 160, 550) }}>
            <ThemeDividerLine theme={theme} assets={assets} width={560} />
          </div>

          <div
            style={{
              width: '100%',
              marginTop: 10,
              borderRadius: 16,
              overflow: 'hidden',
              border: `2px solid ${theme.cardBorder}`,
              boxShadow: '0 18px 46px rgba(0,0,0,0.28)',
              animation: anim('ebmGalaRise', 220, 620)
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse', fontFamily: "'Fredoka', sans-serif" }}>
              <thead>
                <tr style={{ background: theme.tableHeaderBg, color: theme.tableHeaderText }}>
                  <th style={{ padding: '12px 14px', fontSize: 18, textAlign: 'center', width: 150 }}>PERINGKAT</th>
                  <th style={{ padding: '12px 18px', fontSize: 18, textAlign: 'left' }}>NAMA MURID</th>
                  <th style={{ padding: '12px 14px', fontSize: 18, textAlign: 'center', width: 140 }}>KELAS</th>
                  <th style={{ padding: '12px 14px', fontSize: 18, textAlign: 'center', width: 180 }}>TOTAL NILAI</th>
                  <th style={{ padding: '12px 14px', fontSize: 18, textAlign: 'center', width: 180 }}>RATA-RATA</th>
                </tr>
              </thead>
              <tbody>
                {(slide.rows || []).map((r, idx) => {
                  const isTop = slide.highlightTop3 && r.rank <= 3
                  return (
                    <tr
                      key={`${r.rank}-${r.name}`}
                      style={{
                        background: isTop
                          ? theme.tableTop3Row
                          : idx % 2 === 0
                          ? theme.tableRowEven
                          : theme.tableRowOdd,
                        borderTop: `1px solid ${theme.tableBorder}`
                      }}
                    >
                      <td style={{ padding: '11px 14px', fontSize: 20, fontWeight: 700, textAlign: 'center', color: isTop ? theme.accentColor : theme.nameColor }}>
                        {isTop ? `★ ${r.rank}` : r.rank}
                      </td>
                      <td style={{ padding: '11px 18px', fontSize: 20, fontWeight: isTop ? 700 : 500, color: theme.titleColor }}>
                        {r.name}
                      </td>
                      <td style={{ padding: '11px 14px', fontSize: 19, fontWeight: 600, textAlign: 'center', color: theme.mutedColor }}>
                        {r.kelas}
                      </td>
                      <td style={{ padding: '11px 14px', fontSize: 20, fontWeight: 700, textAlign: 'center', color: theme.titleColor }}>
                        {r.totalText}
                      </td>
                      <td style={{ padding: '11px 14px', fontSize: 20, fontWeight: 700, textAlign: 'center', color: theme.eyebrowColor }}>
                        {r.avgText}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ─── GRAND CHAMPIONS ─── */}
      {slide.type === 'champions' && (
        <>
          <div style={{ position: 'absolute', left: 80, right: 80, top: 34, textAlign: 'center', fontFamily: "'Chakra Petch', sans-serif", fontWeight: 700, fontSize: 46, letterSpacing: 3, color: theme.accentColor, textShadow: titleShadow, animation: anim('ebmGalaDrop', 0, 600) }}>
            ★  JUARA TERBAIK 1 SETIAP TINGKAT  ★
          </div>
          <div style={{ position: 'absolute', left: 80, right: 80, top: 96, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 700, fontSize: 21, color: theme.mutedColor, animation: anim('ebmGalaFadeIn', 120, 550) }}>
            Tiga Prestasi Tertinggi  •  {schoolName}
          </div>

          <div style={{ position: 'absolute', left: 60, right: 60, top: 148, bottom: 72, display: 'flex', justifyContent: 'center', gap: 36 }}>
            {(slide.champions || []).map((ch, idx) => (
              <div
                key={ch.grade}
                style={{
                  width: 460,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  animation: anim('ebmGalaRise', 160 + idx * 140, 650)
                }}
              >
                <div style={{ padding: '10px 28px', borderRadius: 999, background: theme.badgeBg, color: theme.badgeText, fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 16, letterSpacing: 1.8 }}>
                  JUARA 1 • KELAS {ch.grade}
                </div>

                <div style={{ position: 'relative', width: 380, height: 420, marginTop: 4 }}>
                  <PortraitBlock
                    x={0}
                    y={0}
                    w={380}
                    h={420}
                    photoUrl={ch.photoUrl}
                    name={ch.name}
                    rankLabel="#1"
                    isTop3={true}
                    isGreenscreen={isGreenscreen}
                    assets={assets}
                    theme={theme}
                    animate={false}
                  />
                </div>

                <div style={{ marginTop: 4, textAlign: 'center', fontFamily: "'Chakra Petch', sans-serif", fontWeight: 700, fontSize: String(ch.name || '').length > 24 ? 22 : 25, lineHeight: 1.15, color: theme.nameColor, minHeight: 58, display: 'flex', alignItems: 'center', justifyContent: 'center', textShadow: titleShadow }}>
                  {String(ch.name || '-').toUpperCase()}
                </div>
                <div style={{ fontFamily: "'Lilita One', sans-serif", fontSize: 22, letterSpacing: 2, color: theme.eyebrowColor }}>
                  KELAS {ch.kelas}
                </div>
                <div style={{ marginTop: 8, padding: '8px 18px', borderRadius: 12, background: theme.cardBg, border: `1.5px solid ${theme.cardBorder}`, fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 17, color: theme.accentColor }}>
                  Total: {ch.totalText}  •  Rata-rata: {ch.avgText}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ─── CUSTOM MEDIA SLIDE ─── */}
      {slide.type === 'media' && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: isGreenscreen ? 'transparent' : '#000', overflow: 'hidden', animation: anim('ebmGalaFadeIn', 0, 500) }}>
          <div
            onMouseDown={(e) => startDrag(e, 'mediaX', 'mediaY')}
            title={interactiveEdit ? 'Seret untuk menggeser posisi Video/Gambar' : undefined}
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transform: `translate(${mediaX}px, ${mediaY}px) scale(${mediaScale})`,
              transformOrigin: 'center center',
              ...dragStyle
            }}
          >
            {slide.mediaKind === 'video' ? (
              slide.mediaUrl ? (
                <StageVideoElement
                  key={`${slide.id}-${liveKey}`}
                  src={slide.mediaUrl}
                  autoPlay={Boolean(animate)}
                  loop={Boolean(slide.videoLoop)}
                  muted={!allowMediaAudio || Boolean(slide.videoMuted)}
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              ) : (
                <div style={{ color: '#94A3B8', fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 28, fontWeight: 600 }}>
                  Memuat video...
                </div>
              )
            ) : slide.mediaUrl ? (
              <img src={slide.mediaUrl} alt={slide.label || ''} style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }} />
            ) : (
              <div style={{ color: '#94A3B8', fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 28, fontWeight: 600 }}>
                Memuat gambar...
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── CLOSING SLIDE ─── */}
      {slide.type === 'closing' && (
        <>
          {logoUrl && (
            <img
              src={logoUrl}
              alt="Logo"
              style={{ position: 'absolute', left: 710, top: 68, width: 180, height: 232, objectFit: 'contain', filter: theme.isLight ? 'drop-shadow(0 10px 24px rgba(15,23,42,0.18))' : 'drop-shadow(0 10px 24px rgba(0,0,0,0.8))', animation: anim('ebmGalaDrop', 0, 700) }}
            />
          )}
          {theme.useGalaOrnaments ? (
            <div style={{ position: 'absolute', left: 380, top: 300, width: 840, height: 205, animation: anim('ebmGalaDrop', 100, 650) }}>
              <img src={assets.crownHeader} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <div style={{ position: 'absolute', left: 85, right: 85, top: 132, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 18, letterSpacing: 3, color: theme.eyebrowColor }}>
                {slide.eyebrow || 'TERIMA KASIH & APRESIASI SETINGGI-TINGGINYA'}
              </div>
            </div>
          ) : (
            <div style={{ position: 'absolute', left: 160, right: 160, top: 356, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 20, letterSpacing: 4, color: theme.eyebrowColor, animation: anim('ebmGalaDrop', 100, 650) }}>
              {slide.eyebrow || 'TERIMA KASIH & APRESIASI SETINGGI-TINGGINYA'}
            </div>
          )}
          <div
            onMouseDown={(e) => startDrag(e, 'titleX', 'titleY')}
            title={interactiveEdit ? 'Seret untuk menggeser Judul Penutup' : undefined}
            style={{ position: 'absolute', left: 100 + titleX, width: 1400, top: (theme.useGalaOrnaments ? 492 : 426) + titleY, textAlign: 'center', fontFamily: customFont || "'Chakra Petch', sans-serif", fontWeight: 700, fontSize: Math.round(82 * titleRatio), letterSpacing: 4, color: theme.accentColor, textShadow: titleShadow, animation: anim('ebmGalaRise', 220, 700), ...dragStyle }}
          >
            {slide.title || 'SELAMAT & SUKSES'}
          </div>
          <div style={{ position: 'absolute', left: 460, top: theme.useGalaOrnaments ? 604 : 560, width: 680, animation: anim('ebmGalaStreakExpand', 330, 650) }}>
            <ThemeDividerLine theme={theme} assets={assets} width={680} />
          </div>
          <div
            onMouseDown={(e) => startDrag(e, 'subX', 'subY')}
            title={interactiveEdit ? 'Seret untuk menggeser Kalimat Penutup' : undefined}
            style={{ position: 'absolute', left: 160 + subX, width: 1280, top: (theme.useGalaOrnaments ? 672 : 636) + subY, textAlign: 'center', fontFamily: customFont || "'Playfair Display', Georgia, serif", fontStyle: 'italic', fontSize: Math.round(28 * subRatio), color: theme.nameColor, animation: anim('ebmGalaRise', 420, 650), ...dragStyle }}
          >
            {slide.subtitle || 'Teruslah bertumbuh, berkarya, berprestasi, dan menjadi teladan.'}
          </div>
          <div style={{ position: 'absolute', left: 160, right: 160, top: theme.useGalaOrnaments ? 756 : 726, textAlign: 'center', fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 800, fontSize: 20, letterSpacing: 3.5, color: theme.mutedColor, animation: anim('ebmGalaFadeIn', 520, 650) }}>
            {schoolName.toUpperCase()}   ✦   {semesterLabel.toUpperCase()}
          </div>
        </>
      )}

      {/* Footer Bar */}
      {showFooter && (
        <div
          style={{
            position: 'absolute',
            left: 60,
            right: 60,
            bottom: 14,
            textAlign: 'center',
            fontFamily: "'Plus Jakarta Sans', sans-serif",
            fontWeight: 700,
            fontSize: 15,
            letterSpacing: 3,
            color: theme.mutedColor,
            textShadow: theme.isLight ? 'none' : '0 2px 8px rgba(0,0,0,0.9)'
          }}
        >
          {schoolName.toUpperCase()}   ✦   APRESIASI MURID BERPRESTASI   ✦   {semesterLabel.toUpperCase()}
        </div>
      )}
    </div>
  )
}

export default function LiveStageCanvas({
  slide,
  liveKey = 0,
  stageTheme = 'gala-gold',
  transitionType = 'fade',
  transitionMs = 450,
  backgroundMode = 'animated-gold',
  customVideoUrl = '',
  schoolName = 'SMP BUDI MULIA JAKARTA',
  semesterLabel = 'Semester Ganjil 2026/2027',
  logoUrl = '/logo_budimulia_transparent.png',
  standby = false,
  standbyConfig = null,
  lowerThird = null,
  animateEntrance = true,
  allowMediaAudio = false,
  interactiveEdit = false,
  onLayoutChange = null,
  confettiKey = 0,
  blackout = false
}) {
  const containerRef = useRef(null)
  const [scale, setScale] = useState(0.5)
  const [blackFlash, setBlackFlash] = useState(false)
  const [renderedSlide, setRenderedSlide] = useState(slide)
  const [renderedKey, setRenderedKey] = useState(liveKey)

  const assets = useMemo(() => buildApresiasiVisualAssets(), [])
  const theme = STAGE_THEMES[stageTheme] || STAGE_THEMES['gala-gold']

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setScale(Math.min(rect.width / 1600, rect.height / 900))
      }
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!animateEntrance || transitionType === 'cut') {
      setRenderedSlide(slide)
      setRenderedKey(liveKey)
      setBlackFlash(false)
      return
    }
    if (transitionType === 'fade-black') {
      setBlackFlash(true)
      const half = Math.max(150, Math.round(transitionMs * 0.5))
      const t1 = setTimeout(() => {
        setRenderedSlide(slide)
        setRenderedKey(liveKey)
      }, half)
      const t2 = setTimeout(() => {
        setBlackFlash(false)
      }, half + 40)
      return () => {
        clearTimeout(t1)
        clearTimeout(t2)
      }
    }
    setRenderedSlide(slide)
    setRenderedKey(liveKey)
  }, [slide, liveKey, transitionType, transitionMs, animateEntrance])

  const isGreenscreen = backgroundMode === 'greenscreen'

  const wrapperAnimation = useMemo(() => {
    if (!animateEntrance || transitionType === 'cut' || transitionType === 'fade-black') return 'none'
    if (transitionType === 'zoom-gold') return `ebmGalaZoomIn ${transitionMs}ms cubic-bezier(0.22, 1, 0.36, 1) both`
    if (transitionType === 'slide-up') return `ebmGalaSlideUp ${transitionMs}ms cubic-bezier(0.22, 1, 0.36, 1) both`
    return `ebmGalaFadeIn ${transitionMs}ms ease-out both`
  }, [animateEntrance, transitionType, transitionMs])

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background: isGreenscreen ? '#00FF00' : theme.canvasBg,
        userSelect: 'none'
      }}
    >
      <style>{STAGE_KEYFRAMES}</style>

      {backgroundMode === 'animated-gold' && <AnimatedStageBackdrop active={true} themeId={theme.id} />}
      {backgroundMode === 'custom-video' && customVideoUrl && (
        <video
          src={customVideoUrl}
          autoPlay
          loop
          muted
          playsInline
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
        />
      )}
      {backgroundMode === 'custom-video' && !customVideoUrl && <AnimatedStageBackdrop active={true} themeId={theme.id} />}

      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: 1600,
          height: 900,
          transform: `translate(-50%, -50%) scale(${scale})`,
          transformOrigin: 'center center'
        }}
      >
        {standby ? (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 22, padding: '0 120px', textAlign: 'center', animation: 'ebmGalaFadeIn 500ms ease both' }}>
            {logoUrl && standbyConfig?.showLogo !== false && (
              <img
                src={logoUrl}
                alt="Logo"
                style={{ width: 220, height: 280, objectFit: 'contain', filter: theme.isLight ? 'drop-shadow(0 12px 26px rgba(15,23,42,0.2))' : 'drop-shadow(0 12px 30px rgba(0,0,0,0.85))' }}
              />
            )}
            <div
              style={{
                fontFamily: standbyConfig?.fontFamily || "'Chakra Petch', sans-serif",
                fontWeight: 700,
                fontSize: Math.round(52 * ((Number(standbyConfig?.textScale) || 100) / 100)),
                letterSpacing: 4,
                lineHeight: 1.15,
                whiteSpace: 'pre-line',
                color: theme.titleColor,
                textShadow: theme.isLight ? 'none' : '0 8px 26px rgba(0,0,0,0.85)'
              }}
            >
              {(standbyConfig?.title !== undefined && standbyConfig?.title !== '' ? standbyConfig.title : schoolName).toUpperCase()}
            </div>
            {(standbyConfig?.subtitle !== undefined ? standbyConfig.subtitle : semesterLabel) && (
              <div
                style={{
                  fontFamily: standbyConfig?.fontFamily || "'Plus Jakarta Sans', sans-serif",
                  fontWeight: 800,
                  fontSize: Math.round(22 * ((Number(standbyConfig?.textScale) || 100) / 100)),
                  letterSpacing: 3.5,
                  color: theme.eyebrowColor
                }}
              >
                {String(standbyConfig?.subtitle !== undefined ? standbyConfig.subtitle : semesterLabel).toUpperCase()}
              </div>
            )}
            {standbyConfig?.note && (
              <div
                style={{
                  marginTop: 8,
                  fontFamily: "'Playfair Display', Georgia, serif",
                  fontStyle: 'italic',
                  fontSize: Math.round(26 * ((Number(standbyConfig?.textScale) || 100) / 100)),
                  color: theme.mutedColor,
                  maxWidth: 1120
                }}
              >
                {standbyConfig.note}
              </div>
            )}
          </div>
        ) : (
          <div key={renderedKey} style={{ position: 'absolute', inset: 0, animation: wrapperAnimation }}>
            <SlideContent
              slide={renderedSlide}
              schoolName={schoolName}
              semesterLabel={semesterLabel}
              logoUrl={logoUrl}
              isGreenscreen={isGreenscreen}
              assets={assets}
              theme={theme}
              animate={animateEntrance}
              allowMediaAudio={allowMediaAudio}
              liveKey={renderedKey}
              interactiveEdit={interactiveEdit}
              onLayoutChange={onLayoutChange}
              stageScale={scale}
            />
          </div>
        )}

        {/* Broadcast Lower-Third Banner */}
        {lowerThird?.visible && (lowerThird?.title || lowerThird?.subtitle) && (
          <div
            style={{
              position: 'absolute',
              left: 64,
              right: 64,
              bottom: 42,
              zIndex: 35,
              padding: '18px 30px',
              borderRadius: 16,
              background: theme.cardBg,
              borderLeft: `8px solid ${theme.ringBorder}`,
              borderTop: `1.5px solid ${theme.cardBorder}`,
              borderRight: `1.5px solid ${theme.cardBorder}`,
              borderBottom: `1.5px solid ${theme.cardBorder}`,
              boxShadow: '0 20px 44px rgba(0,0,0,0.55)',
              animation: 'ebmGalaSlideUp 380ms cubic-bezier(0.22, 1, 0.36, 1) both'
            }}
          >
            {lowerThird.title && (
              <div style={{ fontFamily: "'Chakra Petch', sans-serif", fontWeight: 700, fontSize: 30, color: theme.accentColor, letterSpacing: 1 }}>
                {lowerThird.title}
              </div>
            )}
            {lowerThird.subtitle && (
              <div style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontWeight: 600, fontSize: 20, color: theme.titleColor, marginTop: 4 }}>
                {lowerThird.subtitle}
              </div>
            )}
          </div>
        )}

        <GoldenConfettiBurst burstKey={confettiKey} colors={theme.confettiColors} />
      </div>

      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: '#000000',
          opacity: blackout || blackFlash ? 1 : 0,
          transition: `opacity ${Math.max(150, Math.round(transitionMs * 0.48))}ms ease-in-out`,
          pointerEvents: 'none',
          zIndex: 50
        }}
      />
    </div>
  )
}
