import { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Capacitor } from '@capacitor/core'
import { MOOD_BY_ID } from '../utils/zonaSeruUtils'
import { downloadFile } from '../utils/fileDownloader'
import { trackBmSpaceEvent } from '../utils/bmSpaceAnalytics'
import {
  PAL,
  TIMELAPSE_BASE_MS,
  computePersona,
  drawCover,
  drawWrappedPoster,
  loadImage,
  loadSelfieFrames,
  pickSupportedVideoMime,
  renderWrappedReel,
} from '../utils/wrappedArt'

const SLIDE_DURATION_MS = 5800
const TOTAL_SLIDES = 6
const TIMELAPSE_SPEED_OPTIONS = [
  { mult: 0.5, label: '0,5×' },
  { mult: 0.75, label: '0,75×' },
  { mult: 1, label: '1×' },
  { mult: 1.25, label: '1,25×' },
  { mult: 1.5, label: '1,5×' },
  { mult: 2, label: '2×' },
]
const STICKER_BG_CYCLE = [PAL.cream, PAL.yellow, PAL.sky, PAL.orange, PAL.violet, PAL.lime]
const MONTH_BG_CYCLE = [PAL.lime, PAL.sky, PAL.orange, PAL.violet, PAL.yellow, PAL.coral]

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

/** Hitung naik angka yang mulus menggunakan window.requestAnimationFrame */
function useCountUp(target, triggerKey, duration = 850) {
  const [val, setVal] = useState(0)
  useEffect(() => {
    const end = Number(target) || 0
    if (end <= 0) {
      setVal(0)
      return
    }
    let rafId = null
    const startAt = Date.now()
    const step = () => {
      const elapsed = Date.now() - startAt
      const p = Math.min(1, elapsed / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setVal(Math.round(end * eased))
      if (p < 1) {
        rafId = window.requestAnimationFrame(step)
      }
    }
    rafId = window.requestAnimationFrame(step)
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [target, triggerKey, duration])
  return val
}

/** Ornamen bintang geometris flat solid (SVG murni, tanpa blur/gradient) */
function StarburstSvg({ points = 8, color = PAL.yellow, size = 84, className = '' }) {
  const cx = 50
  const cy = 50
  const ro = 48
  const ri = 22
  const pts = []
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? ro : ri
    const a = (Math.PI * i) / points - Math.PI / 2
    pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`)
  }
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={className} aria-hidden="true">
      <polygon points={pts.join(' ')} fill={color} />
    </svg>
  )
}

/** Garis zigzag grafis flat solid */
function ZigzagSvg({ color = PAL.coral, width = 128, className = '' }) {
  return (
    <svg width={width} height="22" viewBox="0 0 128 22" fill="none" className={className} aria-hidden="true">
      <polyline
        points="4,18 20,4 36,18 52,4 68,18 84,4 100,18 116,4 124,11"
        stroke={color}
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Latar titik halus berbasis SVG pattern (100% solid flat, zero gradient) */
function DotGridSvg({ color = 'rgba(13,19,38,0.09)', id = 'bm-dots' }) {
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
      <defs>
        <pattern id={id} width="24" height="24" patternUnits="userSpaceOnUse">
          <circle cx="12" cy="12" r="1.5" fill={color} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  )
}

export default function EbudimuliaWrappedModal({
  open,
  onClose,
  studentData,
  activeTa,
  wrappedData,
  allowVideo = true,
  trackAnalytics = true,
}) {
  const [slideIdx, setSlideIdx] = useState(0)
  const [isPaused, setIsPaused] = useState(false)
  const [slideProgress, setSlideProgress] = useState(0)

  // Live Polaroid Timelapse Preview (Slide 5) dengan preloader pintar & variasi kecepatan
  const [playerPlaying, setPlayerPlaying] = useState(true)
  const [playerIdx, setPlayerIdx] = useState(0)
  const [speedMult, setSpeedMult] = useState(1)
  const [preloadedCount, setPreloadedCount] = useState(0)
  const [bufferingPreview, setBufferingPreview] = useState(false)

  // Client-side Animated Reel & Poster Export State
  const [renderingVideo, setRenderingVideo] = useState(false)
  const [renderStatus, setRenderStatus] = useState('')
  const [renderProgress, setRenderProgress] = useState(0)
  const [renderError, setRenderError] = useState('')
  const [generatedVideo, setGeneratedVideo] = useState(null)
  const [savingPoster, setSavingPoster] = useState(false)

  const cancelRenderRef = useRef(false)
  const progressRef = useRef(0)
  const maxSlideReachedRef = useRef(1)
  const preloadedMapRef = useRef(new Map())
  const failedUrlsRef = useRef(new Set())
  const previewCanvasRef = useRef(null)
  const taAnalyticsKey = activeTa?.id || studentData?.tahun_ajaran_id || 'default'

  const selfies = useMemo(() => wrappedData?.streakStats?.selfieEntries || [], [wrappedData])
  const playerIntervalMs = Math.round(TIMELAPSE_BASE_MS / speedMult)
  const initialBufferTarget = Math.min(6, selfies.length)

  // Reset saat modal dibuka/ditutup + kirim pelacakan hemat egress
  useEffect(() => {
    if (open) {
      setSlideIdx(0)
      setIsPaused(false)
      setSlideProgress(0)
      progressRef.current = 0
      maxSlideReachedRef.current = 1
      setPlayerIdx(0)
      setPlayerPlaying(true)
      setBufferingPreview(false)
      setRenderError('')
      // Hitung foto yang mungkin sudah ada di cache memori untuk siswa ini
      const alreadyCached = selfies.filter((s) => preloadedMapRef.current.has(s.url)).length
      setPreloadedCount(alreadyCached)
      if (trackAnalytics) {
        trackBmSpaceEvent({ taKey: taAnalyticsKey, event: 'open_wrapped', slide: 1 })
      }
    } else {
      if (trackAnalytics && maxSlideReachedRef.current > 1 && maxSlideReachedRef.current < TOTAL_SLIDES) {
        trackBmSpaceEvent({ taKey: taAnalyticsKey, event: 'view_slide', slide: maxSlideReachedRef.current })
      }
      cancelRenderRef.current = true
      preloadedMapRef.current.clear()
      failedUrlsRef.current.clear()
      setPreloadedCount(0)
      setGeneratedVideo((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url)
        return null
      })
    }
  }, [open, trackAnalytics, taAnalyticsKey])

  // Catat progres slide tertinggi secara hemat (kirim langsung hanya saat mencapai slide terakhir / selesai)
  useEffect(() => {
    if (!open) return
    const currentSlideNum = slideIdx + 1
    if (currentSlideNum > maxSlideReachedRef.current) {
      maxSlideReachedRef.current = currentSlideNum
    }
    if (trackAnalytics && currentSlideNum >= TOTAL_SLIDES) {
      trackBmSpaceEvent({ taKey: taAnalyticsKey, event: 'view_slide', slide: TOTAL_SLIDES })
    }
  }, [open, slideIdx, trackAnalytics, taAnalyticsKey])

  // Cleanup blob URL saat unmount
  useEffect(() => {
    return () => {
      cancelRenderRef.current = true
      if (generatedVideo?.url) URL.revokeObjectURL(generatedVideo.url)
    }
  }, [generatedVideo])

  // Auto-advance Story progress bar (Slide 0..4; Slide 5 Studio berhenti otomatis)
  useEffect(() => {
    if (!open) return
    if (slideIdx >= TOTAL_SLIDES - 1 || isPaused || renderingVideo) return

    let rafId = null
    let lastTs = Date.now()
    const tick = () => {
      const now = Date.now()
      const dt = now - lastTs
      lastTs = now
      const next = progressRef.current + dt / SLIDE_DURATION_MS
      if (next >= 1) {
        progressRef.current = 0
        setSlideProgress(0)
        setSlideIdx((prev) => Math.min(TOTAL_SLIDES - 1, prev + 1))
        return
      }
      progressRef.current = next
      setSlideProgress(next)
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [open, slideIdx, isPaused, renderingVideo])

  // Reset progress ketika berpindah slide secara manual
  const goToSlide = (nextIdx) => {
    const bounded = Math.max(0, Math.min(TOTAL_SLIDES - 1, nextIdx))
    progressRef.current = 0
    setSlideProgress(0)
    setSlideIdx(bounded)
  }

  // Preload & decode foto selfie secara paralel di background sejak Slide 1 dibuka
  // (Jadi tidak perlu menunggu semua foto selesai: cukup buffer 6 foto pertama, sisanya mengalir di belakang layar!)
  useEffect(() => {
    if (!open || !allowVideo || selfies.length === 0) return
    let cancelled = false
    const uniqueUrls = selfies.map((s) => s.url).filter(Boolean)
    const pending = uniqueUrls.filter(
      (u) => !preloadedMapRef.current.has(u) && !failedUrlsRef.current.has(u)
    )
    setPreloadedCount(uniqueUrls.length - pending.length)
    if (pending.length === 0) return

    let cursor = 0
    const concurrency = 5
    const workers = Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
      while (cursor < pending.length && !cancelled) {
        const url = pending[cursor++]
        if (preloadedMapRef.current.has(url) || failedUrlsRef.current.has(url)) continue
        const img = await loadImage(url)
        if (cancelled) return
        if (img) {
          preloadedMapRef.current.set(url, img)
        } else {
          failedUrlsRef.current.add(url)
        }
        const ready = uniqueUrls.filter(
          (u) => preloadedMapRef.current.has(u) || failedUrlsRef.current.has(u)
        ).length
        setPreloadedCount(ready)
      }
    })

    Promise.all(workers).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [open, allowVideo, selfies])

  // Lukis frame aktif langsung ke <canvas> dari Image yang sudah ter-decode di RAM (ZERO kedip / ZERO lag)
  useEffect(() => {
    if (!open || slideIdx !== TOTAL_SLIDES - 1 || generatedVideo || selfies.length === 0) return
    const canvas = previewCanvasRef.current
    if (!canvas) return
    const current = selfies[playerIdx % selfies.length]
    const img = current?.url ? preloadedMapRef.current.get(current.url) : null
    if (!img) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    drawCover(ctx, img, 0, 0, canvas.width, canvas.height)
  }, [open, slideIdx, generatedVideo, selfies, playerIdx, preloadedCount])

  // Siklus mini polaroid timelapse buffer-aware di Slide 5:
  // Mulai otomatis begitu 6 foto awal siap (tidak menunggu semua 79 foto!), dan tidak melompat ke frame yang belum ter-decode
  useEffect(() => {
    if (!open || slideIdx !== TOTAL_SLIDES - 1 || !playerPlaying || generatedVideo || selfies.length <= 1) {
      setBufferingPreview(false)
      return
    }

    const nextIdx = (playerIdx + 1) % selfies.length
    const nextUrl = selfies[nextIdx]?.url
    const isNextReady = !nextUrl || preloadedMapRef.current.has(nextUrl) || failedUrlsRef.current.has(nextUrl)
    const isInitialReady = preloadedCount >= initialBufferTarget

    if (!isInitialReady || !isNextReady) {
      setBufferingPreview(true)
      // Fallback pengaman agar tidak pernah macet permanen jika koneksi sangat lambat
      const retryId = window.setTimeout(() => {
        if (nextUrl && (preloadedMapRef.current.has(nextUrl) || failedUrlsRef.current.has(nextUrl))) {
          setBufferingPreview(false)
          setPlayerIdx(nextIdx)
        }
      }, 450)
      return () => window.clearTimeout(retryId)
    }

    setBufferingPreview(false)
    const timerId = window.setTimeout(() => {
      setPlayerIdx(nextIdx)
    }, playerIntervalMs)
    return () => window.clearTimeout(timerId)
  }, [open, slideIdx, playerPlaying, generatedVideo, selfies, playerIdx, playerIntervalMs, preloadedCount, initialBufferTarget])

  // Navigasi keyboard (Desktop)
  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape' && !renderingVideo) onClose()
      if (e.key === 'ArrowRight') goToSlide(slideIdx + 1)
      if (e.key === 'ArrowLeft') goToSlide(slideIdx - 1)
      if (e.key === ' ' && slideIdx < TOTAL_SLIDES - 1) {
        e.preventDefault()
        setIsPaused((p) => !p)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, slideIdx, renderingVideo, onClose])

  // Data terstruktur untuk slide & renderer canvas
  const streakStats = wrappedData?.streakStats || {
    currentStreak: 0,
    longestStreak: 0,
    totalHadir: 0,
    totalTepatWaktu: 0,
    totalTerlambat: 0,
    earlyBirdCount: 0,
    earliestCheckin: null,
    selfieEntries: [],
  }
  const totalPositifPoin = wrappedData?.totalPositifPoin || 0
  const nilai100Count = wrappedData?.nilai100Count || 0
  const topMapel = wrappedData?.topMapel || null
  const unlockedBadges = wrappedData?.unlockedBadges || []
  const topMoodId = wrappedData?.topMoodId || null
  const moodCount = wrappedData?.moodCount || 0
  const approvedMotivasiCount = wrappedData?.approvedMotivasiCount || 0
  const totalMotivasiLikes = wrappedData?.totalMotivasiLikes || 0
  const schoolMessage = wrappedData?.schoolMessage || ''
  const schoolSigner = wrappedData?.schoolSigner || 'SMP Budi Mulia Jakarta'

  const nama = studentData?.nama_lengkap || studentData?.nama || 'Siswa'
  const firstName = String(nama).trim().split(/\s+/)[0] || 'Sobat'
  const kelas = studentData?.kelas || '-'
  const taNama = activeTa?.nama || studentData?.tahun_ajaran || 'Tahun Ajaran Aktif'
  const topMood = topMoodId ? MOOD_BY_ID[topMoodId] : null
  const onTimePct = streakStats.totalHadir > 0
    ? Math.round((streakStats.totalTepatWaktu / streakStats.totalHadir) * 100)
    : 0
  const hasPointsFocus = totalPositifPoin > 0 || nilai100Count > 0

  const persona = useMemo(
    () =>
      computePersona({
        streakStats,
        totalPositifPoin,
        nilai100Count,
        approvedMotivasiCount,
      }),
    [streakStats, totalPositifPoin, nilai100Count, approvedMotivasiCount]
  )

  // Angka beranimasi (count-up per slide)
  const animHadir = useCountUp(slideIdx === 1 ? streakStats.totalHadir : 0, `s1-${slideIdx}-${open}`, 900)
  const animStreak = useCountUp(slideIdx === 2 ? streakStats.longestStreak : 0, `s2-${slideIdx}-${open}`, 900)
  const animTile1 = useCountUp(
    slideIdx === 3 ? (hasPointsFocus ? totalPositifPoin : streakStats.earlyBirdCount) : 0,
    `s3a-${slideIdx}-${open}`,
    800
  )
  const animTile2 = useCountUp(
    slideIdx === 3 ? (hasPointsFocus ? nilai100Count : onTimePct) : 0,
    `s3b-${slideIdx}-${open}`,
    900
  )

  if (!open || !wrappedData) return null

  const artData = {
    nama,
    firstName,
    kelas,
    taNama,
    streakStats,
    onTimePct,
    totalPositifPoin,
    nilai100Count,
    topMapel,
    unlockedBadges,
    topMood,
    moodCount,
    approvedMotivasiCount,
    totalMotivasiLikes,
    schoolMessage,
    schoolSigner,
    persona,
  }

  // Tema solid pekat per slide (setiap slide punya karakter warna sendiri seperti Spotify Wrapped!)
  const SLIDE_THEMES = [
    { bg: PAL.violet, fg: PAL.ink, chipBg: PAL.ink, chipFg: PAL.lime, trackBg: 'rgba(13,19,38,0.18)', fillBg: PAL.ink, dotColor: 'rgba(13,19,38,0.09)' },
    { bg: PAL.lime, fg: PAL.ink, chipBg: PAL.ink, chipFg: PAL.lime, trackBg: 'rgba(13,19,38,0.18)', fillBg: PAL.ink, dotColor: 'rgba(13,19,38,0.08)' },
    { bg: PAL.coral, fg: PAL.cream, chipBg: PAL.ink, chipFg: PAL.yellow, trackBg: 'rgba(249,247,247,0.28)', fillBg: PAL.cream, dotColor: 'rgba(13,19,38,0.10)' },
    { bg: PAL.sky, fg: PAL.ink, chipBg: PAL.ink, chipFg: PAL.sky, trackBg: 'rgba(13,19,38,0.18)', fillBg: PAL.ink, dotColor: 'rgba(13,19,38,0.08)' },
    {
      bg: persona.color,
      fg: persona.fg,
      chipBg: persona.fg === PAL.ink ? PAL.ink : PAL.cream,
      chipFg: persona.color,
      trackBg: persona.fg === PAL.ink ? 'rgba(13,19,38,0.18)' : 'rgba(249,247,247,0.28)',
      fillBg: persona.fg,
      dotColor: 'rgba(13,19,38,0.09)',
    },
    { bg: PAL.ink, fg: PAL.cream, chipBg: PAL.lime, chipFg: PAL.ink, trackBg: 'rgba(249,247,247,0.22)', fillBg: PAL.lime, dotColor: 'rgba(255,255,255,0.06)' },
  ]
  const theme = SLIDE_THEMES[slideIdx] || SLIDE_THEMES[0]

  const safeSlug = String(nama)
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 26) || 'Siswa'

  const triggerFileDownload = async (blob, filename, shareTitle) => {
    if (Capacitor.isNativePlatform()) {
      await downloadFile(blob, filename, blob.type || 'application/octet-stream')
      return
    }
    try {
      const fileObj = new File([blob], filename, { type: blob.type })
      if (
        typeof navigator !== 'undefined' &&
        navigator.canShare &&
        navigator.canShare({ files: [fileObj] }) &&
        /Android|iPhone|iPad/i.test(navigator.userAgent || '')
      ) {
        await navigator.share({ title: shareTitle, files: [fileObj] })
        return
      }
    } catch (shareErr) {
      if (shareErr?.name === 'AbortError') return
    }
    await downloadFile(blob, filename, blob.type || 'application/octet-stream')
  }

  // ── Generator Video Reel Beranimasi (100% Client-Side, 0 AI API, 0 Server Storage) ──
  const handleGenerateWrappedReel = async () => {
    if (renderingVideo || !allowVideo) return
    const mimeType = pickSupportedVideoMime()
    if (!mimeType) {
      setRenderError(
        'Browser di perangkat ini belum mendukung perekaman video langsung. Kamu tetap bisa simpan Poster Kolase Story PNG di bawah!'
      )
      return
    }

    cancelRenderRef.current = false
    setRenderingVideo(true)
    setRenderError('')
    setRenderProgress(4)
    setRenderStatus(
      selfies.length > 0
        ? `Memuat momen selfie presensi (0/${Math.min(selfies.length, 80)})...`
        : 'Menyiapkan animasi Wrapped Reel...'
    )

    if (generatedVideo?.url) {
      URL.revokeObjectURL(generatedVideo.url)
      setGeneratedVideo(null)
    }

    try {
      const [logo, frames] = await Promise.all([
        loadImage('/logo.png').catch(() => null),
        selfies.length > 0
          ? loadSelfieFrames(selfies, {
              max: 80,
              concurrency: 6,
              preloadedMap: preloadedMapRef.current,
              shouldCancel: () => cancelRenderRef.current,
              onProgress: (done, total) => {
                setRenderProgress(Math.round(4 + (done / Math.max(1, total)) * 34))
                setRenderStatus(`Menyiapkan momen selfie (${done}/${total})...`)
              },
            })
          : Promise.resolve([]),
      ])

      if (cancelRenderRef.current) return

      setRenderStatus('Merekam animasi Wrapped Reel (30fps)...')
      const result = await renderWrappedReel({
        data: artData,
        frames,
        logo,
        mimeType,
        timelapseSpeed: speedMult,
        shouldCancel: () => cancelRenderRef.current,
        onProgress: (p) => {
          const pct = Math.round(38 + p * 60)
          setRenderProgress(pct)
          setRenderStatus(`Merekam animasi Wrapped Reel (${pct}%)...`)
        },
      })

      if (!result || cancelRenderRef.current) return

      const url = URL.createObjectURL(result.blob)
      setGeneratedVideo({
        url,
        blob: result.blob,
        ext: result.ext,
        frameCount: frames.length,
      })
      setRenderProgress(100)
      setRenderStatus('Video Wrapped Reel siap dibagikan!')
      if (trackAnalytics) {
        trackBmSpaceEvent({ taKey: taAnalyticsKey, event: 'render_video', slide: TOTAL_SLIDES })
      }
    } catch (err) {
      setRenderError(err?.message || 'Gagal merender Video Wrapped Reel.')
    } finally {
      setRenderingVideo(false)
    }
  }

  const handleCancelRender = () => {
    cancelRenderRef.current = true
    setRenderingVideo(false)
    setRenderStatus('')
    setRenderProgress(0)
  }

  // ── Export Poster Kolase Story PNG (1080×1920) ──
  const handleDownloadPoster = async () => {
    if (savingPoster) return
    setSavingPoster(true)
    try {
      const [logo, ...recentSelfies] = await Promise.all([
        loadImage('/logo.png').catch(() => null),
        ...selfies.slice(-2).map((s) => loadImage(s.url).catch(() => null)),
      ])
      const selfieImgs = recentSelfies.filter(Boolean)
      const blob = await drawWrappedPoster({ data: artData, selfieImgs, logo })
      if (!blob) throw new Error('Gagal membuat gambar poster.')
      await triggerFileDownload(blob, `eBudiMulia_Wrapped_${safeSlug}.png`, `eBudiMulia Wrapped — ${nama}`)
      if (trackAnalytics) {
        trackBmSpaceEvent({ taKey: taAnalyticsKey, event: 'download_poster', slide: TOTAL_SLIDES })
      }
    } catch (err) {
      setRenderError(err?.message || 'Gagal menyimpan poster kolase.')
    } finally {
      setSavingPoster(false)
    }
  }

  // Tap kiri/kanan seperti Story (khusus Slide 0..4, tidak mengganggu tombol interaktif di Slide 5)
  const handleStageTap = (e) => {
    if (slideIdx >= TOTAL_SLIDES - 1) return
    if (e.target.closest('button, a, video')) return
    const rect = e.currentTarget.getBoundingClientRect()
    const relX = (e.clientX - rect.left) / rect.width
    if (relX < 0.32) {
      if (slideIdx > 0) goToSlide(slideIdx - 1)
    } else {
      goToSlide(slideIdx + 1)
    }
  }

  const currentPreviewSelfie = selfies.length > 0 ? selfies[playerIdx % selfies.length] : null
  const previewMonthIdx = currentPreviewSelfie
    ? Number(String(currentPreviewSelfie.tanggal || '').slice(5, 7)) || 1
    : 0
  const previewMatColor = MONTH_BG_CYCLE[previewMonthIdx % MONTH_BG_CYCLE.length]
  const personaWords = persona.title.split(' ')

  return createPortal(
    <div
      className="fixed inset-0 h-[100dvh] z-[10000] bg-slate-950/90 flex items-center justify-center p-3 sm:p-5 overflow-hidden"
      onClick={(e) => {
        if (e.target === e.currentTarget && !renderingVideo) onClose()
      }}
    >
      {/* Animasi ringan murni transform/opacity — zero blur, zero gradient */}
      <style>{`
        @keyframes bmWrapPop {
          0% { opacity: 0; transform: scale(0.84) translateY(14px); }
          100% { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes bmWrapSlideUp {
          0% { opacity: 0; transform: translateY(20px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        @keyframes bmWrapSpin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        @keyframes bmWrapFloat {
          0%, 100% { transform: translateY(0px) rotate(-2deg); }
          50% { transform: translateY(-7px) rotate(2deg); }
        }
        .bm-wrap-pop { animation: bmWrapPop 0.48s cubic-bezier(0.22, 1.25, 0.36, 1) both; }
        .bm-wrap-up { animation: bmWrapSlideUp 0.45s cubic-bezier(0.22, 1, 0.36, 1) both; }
        .bm-wrap-spin { animation: bmWrapSpin 18s linear infinite; }
        .bm-wrap-spin-rev { animation: bmWrapSpin 22s linear infinite reverse; }
        .bm-wrap-float { animation: bmWrapFloat 2.8s ease-in-out infinite; }
      `}</style>

      {/* Kartu Story Vertikal (aman di semua layar HP & Desktop) */}
      <div
        style={{ backgroundColor: theme.bg, color: theme.fg }}
        className="relative w-[calc(100vw-1.5rem)] max-w-[396px] h-[min(748px,calc(100dvh-2rem))] rounded-[30px] overflow-hidden flex flex-col border-2 border-white/15 shadow-2xl transition-colors duration-300 select-none"
      >
        {/* Pola titik flat halus */}
        <DotGridSvg color={theme.dotColor} id={`bm-dots-${slideIdx}`} />

        {/* ── Progress Bar Story di Atas ── */}
        <div className="relative z-20 px-4 pt-3.5 pb-1.5 flex items-center gap-1.5 shrink-0">
          {Array.from({ length: TOTAL_SLIDES }).map((_, idx) => {
            const widthPct =
              idx < slideIdx ? 100 : idx === slideIdx ? (slideIdx === TOTAL_SLIDES - 1 ? 100 : Math.round(slideProgress * 100)) : 0
            return (
              <button
                key={idx}
                type="button"
                aria-label={`Slide ${idx + 1}`}
                onClick={() => goToSlide(idx)}
                style={{ backgroundColor: theme.trackBg }}
                className="flex-1 h-1.5 rounded-full overflow-hidden cursor-pointer"
              >
                <div
                  style={{ width: `${widthPct}%`, backgroundColor: theme.fillBg }}
                  className="h-full rounded-full"
                />
              </button>
            )
          })}
        </div>

        {/* ── Top Bar: Brand Sticker + Pause + Close ── */}
        <div className="relative z-20 px-4 pt-1 pb-2 flex items-center justify-between gap-2 shrink-0">
          <span
            style={{ backgroundColor: theme.chipBg, color: theme.chipFg }}
            className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider -rotate-1 inline-block"
          >
            eBUDIMULIA WRAPPED
          </span>
          <div className="flex items-center gap-1.5">
            {slideIdx < TOTAL_SLIDES - 1 && (
              <button
                type="button"
                onClick={() => setIsPaused((p) => !p)}
                title={isPaused ? 'Lanjutkan otomatis' : 'Jeda slide'}
                style={{ backgroundColor: theme.trackBg, color: theme.fg }}
                className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-black hover:opacity-80 cursor-pointer"
              >
                {isPaused ? '▶' : '❚❚'}
              </button>
            )}
            <button
              type="button"
              disabled={renderingVideo}
              onClick={onClose}
              aria-label="Tutup Wrapped"
              style={{ backgroundColor: theme.trackBg, color: theme.fg }}
              className="w-8 h-8 rounded-full flex items-center justify-center text-sm font-black hover:opacity-80 cursor-pointer disabled:opacity-40"
            >
              ✕
            </button>
          </div>
        </div>

        {/* ── AREA SLIDE UTAMA ── */}
        <div
          key={slideIdx}
          onClick={handleStageTap}
          className="relative z-10 flex-1 overflow-y-auto px-5 py-2 flex flex-col"
        >
          {/* ════════════════ SLIDE 0: COVER BOLD ════════════════ */}
          {slideIdx === 0 && (
            <div className="relative flex-1 flex flex-col justify-between py-2">
              {/* Dekorasi geometris */}
              <div
                style={{ backgroundColor: PAL.sky }}
                className="w-44 h-44 rounded-full absolute -top-12 -right-14 pointer-events-none"
              />
              <StarburstSvg
                color={PAL.yellow}
                size={96}
                className="absolute bottom-8 -left-7 pointer-events-none bm-wrap-spin"
              />
              <ZigzagSvg
                color={PAL.coral}
                width={118}
                className="absolute bottom-2 right-1 pointer-events-none"
              />

              {/* Identitas sekolah */}
              <div className="relative z-10 flex items-center gap-2.5 bm-wrap-up">
                <div
                  style={{ backgroundColor: PAL.cream }}
                  className="w-11 h-11 rounded-2xl flex items-center justify-center p-1.5 shrink-0"
                >
                  <img src="/logo.png" alt="Logo" className="w-full h-full object-contain" />
                </div>
                <div>
                  <p className="text-[11px] font-black uppercase tracking-wider leading-tight">SMP Budi Mulia</p>
                  <p className="text-[10px] font-bold opacity-75">Budi Mulia Space</p>
                </div>
              </div>

              {/* Headline raksasa */}
              <div className="relative z-10 my-auto py-4">
                <div className="flex flex-wrap items-center gap-2 mb-3 bm-wrap-pop">
                  <span
                    style={{ backgroundColor: PAL.ink, color: PAL.cream }}
                    className="px-3.5 py-1 rounded-full text-xs font-black tracking-wide -rotate-2 inline-block"
                  >
                    {taNama}
                  </span>
                  <span
                    style={{ backgroundColor: PAL.lime, color: PAL.ink }}
                    className="px-3.5 py-1 rounded-full text-xs font-black tracking-wide rotate-2 inline-block"
                  >
                    KELAS {kelas}
                  </span>
                </div>

                <h1 className="text-[54px] sm:text-[60px] font-black leading-[0.9] tracking-tighter uppercase bm-wrap-pop">
                  WRAPPED
                </h1>

                <div className="mt-4 space-y-1.5 bm-wrap-up" style={{ animationDelay: '120ms' }}>
                  <p className="text-2xl font-black tracking-tight leading-tight">
                    Halo, {firstName}!
                  </p>
                  <p className="text-xs font-bold opacity-85 leading-relaxed max-w-[290px]">
                    Ini kilas balik perjalananmu di SMP Budi Mulia Jakarta — dari rekor pagi sampai julukan spesialmu!
                  </p>
                </div>

                {/* Cuplikan polaroid mini jika siswa punya foto selfie presensi */}
                {selfies.length > 0 && (
                  <div
                    className="mt-5 flex items-center gap-3 bm-wrap-pop"
                    style={{ animationDelay: '220ms' }}
                  >
                    <div className="flex -space-x-3">
                      {selfies.slice(-2).map((s, idx) => (
                        <div
                          key={`${s.tanggal}-${idx}`}
                          style={{ backgroundColor: PAL.cream }}
                          className={`w-14 h-16 p-1 pb-2.5 rounded-lg border-2 border-[#0D1326] ${
                            idx === 0 ? '-rotate-6' : 'rotate-6'
                          }`}
                        >
                          <img
                            src={s.url}
                            alt=""
                            className="w-full h-full object-cover rounded-sm"
                          />
                        </div>
                      ))}
                    </div>
                    <div
                      style={{ backgroundColor: PAL.cream, color: PAL.ink }}
                      className="px-3 py-2 rounded-2xl text-[11px] font-extrabold leading-snug rotate-1"
                    >
                      📸 {selfies.length} momen selfie siap jadi Video Reel!
                    </div>
                  </div>
                )}
              </div>

              <div className="relative z-10 text-center">
                <span
                  style={{ backgroundColor: PAL.ink, color: PAL.yellow }}
                  className="inline-block px-3.5 py-1 rounded-full text-[11px] font-extrabold"
                >
                  Ketuk kanan atau Lanjut untuk mulai →
                </span>
              </div>
            </div>
          )}

          {/* ════════════════ SLIDE 1: TOTAL KEHADIRAN ════════════════ */}
          {slideIdx === 1 && (
            <div className="relative flex-1 flex flex-col justify-between py-2">
              <StarburstSvg
                color={PAL.ink}
                size={84}
                points={6}
                className="absolute -top-2 -right-4 pointer-events-none bm-wrap-spin-rev"
              />

              <div className="relative z-10 bm-wrap-pop">
                <span
                  style={{ backgroundColor: PAL.ink, color: PAL.lime }}
                  className="inline-block px-3.5 py-1.5 rounded-full text-xs font-black tracking-wider uppercase -rotate-2"
                >
                  KEHADIRANMU
                </span>
              </div>

              <div className="relative z-10 my-auto py-2">
                <div className="flex items-end gap-2.5 bm-wrap-pop">
                  <span className="text-[92px] sm:text-[104px] font-black leading-[0.86] tracking-tighter tabular-nums">
                    {animHadir}
                  </span>
                  <span className="text-3xl font-black uppercase pb-2 tracking-tight">HARI</span>
                </div>
                <p className="text-base font-extrabold mt-2 leading-snug bm-wrap-up" style={{ animationDelay: '100ms' }}>
                  kamu hadir ke sekolah sepanjang {taNama}.
                </p>

                {/* Progress bar solid tepat waktu */}
                <div className="mt-5 space-y-2 bm-wrap-up" style={{ animationDelay: '180ms' }}>
                  <div className="h-5 rounded-full bg-[#0D1326]/20 overflow-hidden p-1">
                    <div
                      style={{ width: `${Math.max(10, onTimePct)}%`, backgroundColor: PAL.ink }}
                      className="h-full rounded-full transition-all duration-700"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span
                      style={{ backgroundColor: PAL.cream, color: PAL.ink }}
                      className="px-3.5 py-1.5 rounded-full text-xs font-black rotate-1 inline-block"
                    >
                      {onTimePct}% TEPAT WAKTU
                    </span>
                    <span
                      style={{ backgroundColor: PAL.coral, color: PAL.cream }}
                      className="px-3.5 py-1.5 rounded-full text-xs font-black -rotate-2 inline-block"
                    >
                      {streakStats.totalTepatWaktu} HARI ON-TIME
                    </span>
                  </div>
                </div>

                {/* Mini 2-Polaroid collage */}
                {selfies.length > 0 && (
                  <div className="mt-5 flex justify-end gap-2 bm-wrap-pop" style={{ animationDelay: '260ms' }}>
                    {selfies.slice(-2).map((s, idx) => (
                      <div
                        key={`${s.tanggal}-${idx}`}
                        style={{ backgroundColor: PAL.cream, color: PAL.ink }}
                        className={`w-24 p-1.5 pb-2 rounded-xl border-2 border-[#0D1326] ${
                          idx === 0 ? '-rotate-6' : 'rotate-3 translate-y-1.5'
                        }`}
                      >
                        <div className="aspect-square rounded-md overflow-hidden bg-slate-900">
                          <img src={s.url} alt="" className="w-full h-full object-cover" />
                        </div>
                        <p className="text-[9px] font-black text-center mt-1 truncate">
                          {formatShortDate(s.tanggal)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <p className="relative z-10 text-xs font-extrabold opacity-80">
                {onTimePct >= 95
                  ? 'Disiplin level atas! Hampir nggak pernah telat sama sekali.'
                  : onTimePct >= 80
                    ? 'Konsistensi yang keren banget, terus pertahankan!'
                    : 'Setiap langkah pagi ke sekolah selalu berarti!'}
              </p>
            </div>
          )}

          {/* ════════════════ SLIDE 2: REKOR STREAK ════════════════ */}
          {slideIdx === 2 && (
            <div className="relative flex-1 flex flex-col justify-between py-2">
              <StarburstSvg
                color={PAL.yellow}
                size={76}
                className="absolute top-12 -left-5 pointer-events-none bm-wrap-spin"
              />
              <ZigzagSvg
                color={PAL.ink}
                width={108}
                className="absolute top-2 right-0 pointer-events-none"
              />

              <div className="relative z-10 bm-wrap-pop">
                <span
                  style={{ backgroundColor: PAL.ink, color: PAL.cream }}
                  className="inline-block px-3.5 py-1.5 rounded-full text-xs font-black tracking-wider uppercase -rotate-2"
                >
                  REKOR STREAK
                </span>
              </div>

              <div className="relative z-10 my-auto text-center py-2">
                <div className="text-[76px] leading-none bm-wrap-float inline-block">🔥</div>
                <div className="mt-1 bm-wrap-pop">
                  <span className="text-[92px] sm:text-[102px] font-black leading-[0.88] tracking-tighter tabular-nums block">
                    {animStreak}
                  </span>
                  <span className="text-xs font-black uppercase tracking-[0.16em] opacity-95 mt-1 block">
                    HARI TEPAT WAKTU BERUNTUN
                  </span>
                </div>

                {/* 3 Stiker Miring Dinamis */}
                <div className="mt-6 flex flex-col items-center gap-2.5">
                  <span
                    style={{ backgroundColor: PAL.sky, color: PAL.ink, animationDelay: '120ms' }}
                    className="px-4 py-1.5 rounded-full text-xs font-black -rotate-2 inline-block bm-wrap-pop"
                  >
                    🌅 TERPAGI{' '}
                    {streakStats.earliestCheckin
                      ? `${streakStats.earliestCheckin.waktu} WIB (${formatShortDate(streakStats.earliestCheckin.tanggal)})`
                      : 'BELUM TERCATAT'}
                  </span>
                  <span
                    style={{ backgroundColor: PAL.yellow, color: PAL.ink, animationDelay: '220ms' }}
                    className="px-4 py-1.5 rounded-full text-xs font-black rotate-2 inline-block bm-wrap-pop"
                  >
                    ⚡ EARLY BIRD {streakStats.earlyBirdCount}× SEBELUM 06:40
                  </span>
                  <span
                    style={{ backgroundColor: PAL.ink, color: PAL.lime, animationDelay: '320ms' }}
                    className="px-4 py-1.5 rounded-full text-xs font-black -rotate-1 inline-block bm-wrap-pop"
                  >
                    🔥 STREAK AKTIF SAAT INI: {streakStats.currentStreak} HARI
                  </span>
                </div>
              </div>

              <div className="h-2" />
            </div>
          )}

          {/* ════════════════ SLIDE 3: PRESTASI & JEJAK (KOLASE BENTO) ════════════════ */}
          {slideIdx === 3 && (
            <div className="relative flex-1 flex flex-col justify-between py-1">
              <StarburstSvg
                color={PAL.coral}
                size={64}
                className="absolute -top-2 -right-3 pointer-events-none bm-wrap-spin"
              />

              <div className="relative z-10 bm-wrap-pop">
                <span
                  style={{ backgroundColor: PAL.ink, color: PAL.sky }}
                  className="inline-block px-3.5 py-1.5 rounded-full text-xs font-black tracking-wider uppercase -rotate-2"
                >
                  PRESTASI &amp; JEJAK
                </span>
              </div>

              <div className="relative z-10 my-auto space-y-2.5 py-2">
                {/* Tile 1: Poin Positif atau Pejuang Pagi */}
                <div
                  style={{ backgroundColor: PAL.cream, color: PAL.ink }}
                  className="p-4 rounded-3xl bm-wrap-up"
                >
                  <p className="text-[10px] font-black uppercase tracking-wider opacity-70">
                    {hasPointsFocus ? 'POIN POSITIF TERKUMPUL' : 'PEJUANG PAGI (< 06:40)'}
                  </p>
                  <div className="flex items-baseline justify-between gap-2 mt-0.5">
                    <p className="text-5xl font-black tracking-tight tabular-nums">
                      {hasPointsFocus ? `+${animTile1}` : `${animTile1}×`}
                    </p>
                    <span
                      style={{ backgroundColor: PAL.lime, color: PAL.ink }}
                      className="px-2.5 py-1 rounded-full text-[10px] font-black -rotate-2"
                    >
                      {hasPointsFocus ? 'PRESTASI' : 'ANTI TELAT'}
                    </span>
                  </div>
                </div>

                {/* Tile 2: Nilai 100 atau Disiplin Tepat Waktu */}
                <div
                  style={{ backgroundColor: PAL.coral, color: PAL.cream, animationDelay: '100ms' }}
                  className="p-4 rounded-3xl bm-wrap-up"
                >
                  <p className="text-[10px] font-black uppercase tracking-wider opacity-85">
                    {hasPointsFocus ? 'KOLEKSI NILAI 100 ASESMEN' : 'TINGKAT KETEPATAN WAKTU'}
                  </p>
                  <div className="flex items-baseline justify-between gap-2 mt-0.5">
                    <p className="text-5xl font-black tracking-tight tabular-nums">
                      {hasPointsFocus ? `${animTile2}×` : `${animTile2}%`}
                    </p>
                    <span
                      style={{ backgroundColor: PAL.yellow, color: PAL.ink }}
                      className="px-2.5 py-1 rounded-full text-[10px] font-black rotate-2"
                    >
                      {hasPointsFocus ? 'SEMPURNA 💯' : 'KONSISTEN'}
                    </span>
                  </div>
                </div>

                {/* Tile 3: Mapel Terkuat / Mood / Streak Aktif */}
                <div
                  style={{ backgroundColor: PAL.ink, color: PAL.cream, animationDelay: '200ms' }}
                  className="p-4 rounded-3xl bm-wrap-up"
                >
                  <p style={{ color: PAL.lime }} className="text-[10px] font-black uppercase tracking-wider">
                    {topMapel ? 'MAPEL TERKUATMU' : topMood ? 'MOOD TERBANYAKMU' : 'STREAK AKTIF SAAT INI'}
                  </p>
                  <p className="text-2xl font-black tracking-tight leading-snug mt-1 line-clamp-2">
                    {topMapel
                      ? topMapel.nama
                      : topMood
                        ? `${topMood.emoji} ${topMood.label}`
                        : `${streakStats.currentStreak} Hari Beruntun`}
                  </p>
                  <p style={{ color: PAL.sky }} className="text-xs font-bold mt-1">
                    {topMapel
                      ? `Rata-rata ${topMapel.avg} (${topMapel.count} penilaian)`
                      : topMood
                        ? `${moodCount}× check-in mood pagi`
                        : 'Pertahankan terus ritme terbaikmu!'}
                  </p>
                </div>

                {/* Strip ekstra Mood & Motivasi bila ada */}
                {(topMood || approvedMotivasiCount > 0) && (
                  <div className="flex flex-wrap gap-1.5 pt-1 bm-wrap-pop" style={{ animationDelay: '280ms' }}>
                    {topMood && topMapel && (
                      <span
                        style={{ backgroundColor: PAL.yellow, color: PAL.ink }}
                        className="px-3 py-1 rounded-full text-[11px] font-black -rotate-1"
                      >
                        {topMood.emoji} Mood: {topMood.label} ({moodCount}×)
                      </span>
                    )}
                    {approvedMotivasiCount > 0 && (
                      <span
                        style={{ backgroundColor: PAL.violet, color: PAL.ink }}
                        className="px-3 py-1 rounded-full text-[11px] font-black rotate-1"
                      >
                        ✍️ {approvedMotivasiCount} Motivasi • ❤️ {totalMotivasiLikes}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="h-1" />
            </div>
          )}

          {/* ════════════════ SLIDE 4: REVEAL JULUKAN & STIKER LENCANA ════════════════ */}
          {slideIdx === 4 && (
            <div className="relative flex-1 flex flex-col justify-between py-2 text-center">
              <StarburstSvg
                color={persona.fg}
                size={68}
                className="absolute top-6 -right-4 opacity-90 pointer-events-none bm-wrap-spin"
              />
              <StarburstSvg
                color={persona.fg}
                size={54}
                points={6}
                className="absolute bottom-24 -left-3 opacity-90 pointer-events-none bm-wrap-spin-rev"
              />

              <div className="relative z-10 bm-wrap-pop">
                <span
                  style={{
                    backgroundColor: persona.fg === PAL.ink ? PAL.ink : PAL.cream,
                    color: persona.color,
                  }}
                  className="inline-block px-3.5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wider -rotate-2"
                >
                  ★ {persona.tag}
                </span>
              </div>

              <div className="relative z-10 my-auto py-2">
                <p className="text-[11px] font-black uppercase tracking-[0.2em] opacity-80 bm-wrap-up">
                  JULUKANMU TAHUN INI
                </p>

                <div className="mt-2 bm-wrap-pop" style={{ animationDelay: '100ms' }}>
                  {personaWords.map((w, idx) => (
                    <span
                      key={`${w}-${idx}`}
                      className="block text-[44px] sm:text-[50px] font-black leading-[0.94] tracking-tighter uppercase"
                    >
                      {w}
                    </span>
                  ))}
                </div>

                <p
                  className="text-xs sm:text-sm font-extrabold mt-3 max-w-[280px] mx-auto leading-snug opacity-90 bm-wrap-up"
                  style={{ animationDelay: '200ms' }}
                >
                  {persona.sub}
                </p>

                {/* Dinding Stiker Lencana Miring */}
                <div className="mt-5">
                  <p className="text-[10px] font-black uppercase tracking-wider opacity-75 mb-2">
                    LENCANA TERBUKA ({unlockedBadges.length}/6)
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {unlockedBadges.length === 0 ? (
                      <span
                        style={{ backgroundColor: PAL.ink, color: PAL.cream }}
                        className="px-3.5 py-1.5 rounded-full text-xs font-extrabold -rotate-1 inline-block"
                      >
                        Terus semangat buka lencana pertamamu!
                      </span>
                    ) : (
                      unlockedBadges.map((b, i) => (
                        <span
                          key={b.id}
                          style={{
                            backgroundColor: STICKER_BG_CYCLE[i % STICKER_BG_CYCLE.length],
                            color: PAL.ink,
                            animationDelay: `${240 + i * 70}ms`,
                          }}
                          className={`px-3 py-1.5 rounded-full text-xs font-black border-2 border-[#0D1326] inline-block bm-wrap-pop ${
                            i % 2 === 0 ? '-rotate-2' : 'rotate-2'
                          }`}
                        >
                          {b.icon} {b.name}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <p className="relative z-10 text-[11px] font-extrabold opacity-80">
                Geser ke slide terakhir untuk bikin Video Reel &amp; Poster PNG →
              </p>
            </div>
          )}

          {/* ════════════════ SLIDE 5: STUDIO VIDEO REEL & POSTER KOLASE ════════════════ */}
          {slideIdx === 5 && (
            <div className="relative flex-1 flex flex-col gap-3 py-1">
              {/* Pesan khusus dari Sekolah (jika diisi Admin) */}
              {schoolMessage && schoolMessage.trim() && (
                <div
                  style={{ backgroundColor: PAL.yellow, color: PAL.ink }}
                  className="px-3.5 py-2.5 rounded-2xl -rotate-1 shrink-0 bm-wrap-pop"
                >
                  <p className="text-[11px] font-black leading-snug">“{schoolMessage.trim()}”</p>
                  <p className="text-[10px] font-extrabold opacity-75 mt-0.5">— {schoolSigner}</p>
                </div>
              )}

              {/* Panggung Pratinjau Visual: Video Hasil Render / Polaroid Timelapse / Mini Poster */}
              <div className="flex-1 min-h-[210px] flex flex-col justify-center">
                {generatedVideo ? (
                  <div className="space-y-2 bm-wrap-pop">
                    <div className="relative rounded-2xl overflow-hidden bg-black border-2 border-[#7AE582] aspect-[9/12] max-h-[300px] mx-auto">
                      <video
                        src={generatedVideo.url}
                        controls
                        autoPlay
                        loop
                        playsInline
                        className="w-full h-full object-contain bg-black"
                      />
                    </div>
                    <div className="flex items-center justify-center gap-2">
                      <span
                        style={{ backgroundColor: PAL.lime, color: PAL.ink }}
                        className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase"
                      >
                        ✓ REEL SIAP ({generatedVideo.ext.toUpperCase()})
                      </span>
                      <span className="text-[10px] font-bold text-slate-300">
                        {generatedVideo.frameCount > 0
                          ? `7 scene • ${generatedVideo.frameCount} foto`
                          : '6 scene animasi penuh'}
                      </span>
                    </div>
                  </div>
                ) : allowVideo && currentPreviewSelfie ? (
                  <div
                    style={{ backgroundColor: previewMatColor, color: PAL.ink }}
                    className="rounded-3xl p-3.5 flex flex-col items-center justify-between gap-2.5 transition-colors duration-300 bm-wrap-pop"
                  >
                    <div className="w-full flex items-center justify-between gap-2">
                      <span
                        style={{ backgroundColor: PAL.ink, color: PAL.cream }}
                        className="px-2.5 py-1 rounded-full text-[10px] font-black uppercase -rotate-1"
                      >
                        PRATINJAU TIMELAPSE
                      </span>
                      <span
                        style={{ backgroundColor: PAL.cream, color: PAL.ink }}
                        className="px-2.5 py-1 rounded-full text-[10px] font-black tabular-nums rotate-1"
                      >
                        {playerIdx + 1} / {selfies.length}
                      </span>
                    </div>

                    {/* Kartu Polaroid Miring */}
                    <div
                      style={{ backgroundColor: PAL.cream, color: PAL.ink }}
                      className={`w-44 sm:w-48 p-2 pb-2.5 rounded-2xl border-2 border-[#0D1326] transition-transform duration-200 ${
                        playerIdx % 2 === 0 ? '-rotate-2' : 'rotate-2'
                      }`}
                    >
                      <div className="relative aspect-square rounded-xl overflow-hidden bg-slate-900">
                        <canvas
                          ref={previewCanvasRef}
                          width={360}
                          height={360}
                          className="w-full h-full object-cover block"
                        />
                        {!preloadedMapRef.current.has(currentPreviewSelfie.url) && (
                          <img
                            src={currentPreviewSelfie.url}
                            alt={`Selfie ${currentPreviewSelfie.tanggal}`}
                            className="absolute inset-0 w-full h-full object-cover"
                          />
                        )}
                        {bufferingPreview && (
                          <div
                            style={{ backgroundColor: 'rgba(13,19,38,0.78)', color: PAL.cream }}
                            className="absolute bottom-1.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full text-[9px] font-black whitespace-nowrap"
                          >
                            Menyiapkan {Math.min(preloadedCount, selfies.length)}/{selfies.length}...
                          </div>
                        )}
                      </div>
                      <div className="flex items-center justify-between mt-1.5 px-0.5">
                        <span className="text-[10px] font-black truncate">
                          {formatShortDate(currentPreviewSelfie.tanggal)}
                        </span>
                        <span className="text-[10px] font-extrabold opacity-75">
                          {currentPreviewSelfie.waktu ? `${currentPreviewSelfie.waktu}` : 'Hadir'}
                        </span>
                      </div>
                    </div>

                    {/* Kontrol Putar/Jeda + 6 Variasi Kecepatan (0,5× sampai 2×) */}
                    <div className="w-full flex flex-col items-center gap-1.5">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPlayerPlaying((p) => !p)}
                          style={{ backgroundColor: PAL.ink, color: PAL.cream }}
                          className="px-3 py-1 rounded-full text-[10px] font-black cursor-pointer hover:opacity-90"
                        >
                          {playerPlaying ? '⏸ Jeda' : '▶ Putar'}
                        </button>
                        {preloadedCount < selfies.length && (
                          <span
                            style={{ backgroundColor: PAL.cream, color: PAL.ink }}
                            className="px-2.5 py-1 rounded-full text-[9.5px] font-extrabold tabular-nums"
                          >
                            Buffer {preloadedCount}/{selfies.length}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-1">
                        {TIMELAPSE_SPEED_OPTIONS.map((opt) => {
                          const isActive = speedMult === opt.mult
                          return (
                            <button
                              key={opt.mult}
                              type="button"
                              onClick={() => setSpeedMult(opt.mult)}
                              style={
                                isActive
                                  ? { backgroundColor: PAL.ink, color: PAL.lime }
                                  : { backgroundColor: PAL.cream, color: PAL.ink }
                              }
                              className="px-2 py-0.5 rounded-full text-[10px] font-black cursor-pointer transition-colors hover:opacity-90 tabular-nums"
                            >
                              {opt.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Mini Pratinjau Poster Kolase (jika tidak ada foto selfie / video dimatikan) */
                  <div className="space-y-2.5 bm-wrap-pop">
                    <div className="grid grid-cols-2 gap-2">
                      <div style={{ backgroundColor: PAL.lime, color: PAL.ink }} className="p-3.5 rounded-2xl">
                        <p className="text-[9px] font-black uppercase">HADIR</p>
                        <p className="text-3xl font-black tabular-nums leading-tight">{streakStats.totalHadir}</p>
                        <p className="text-[10px] font-extrabold">{onTimePct}% tepat waktu</p>
                      </div>
                      <div style={{ backgroundColor: PAL.coral, color: PAL.cream }} className="p-3.5 rounded-2xl">
                        <p className="text-[9px] font-black uppercase">REKOR STREAK</p>
                        <p className="text-3xl font-black tabular-nums leading-tight">🔥 {streakStats.longestStreak}</p>
                        <p className="text-[10px] font-extrabold">hari beruntun</p>
                      </div>
                    </div>
                    <div
                      style={{ backgroundColor: persona.color, color: persona.fg }}
                      className="p-3.5 rounded-2xl flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-[9px] font-black uppercase opacity-80">JULUKANMU</p>
                        <p className="text-lg font-black uppercase leading-tight">{persona.title}</p>
                      </div>
                      <span className="text-2xl">★</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Progress bar saat sedang merender Video Reel */}
              {renderingVideo && (
                <div
                  style={{ backgroundColor: PAL.ink2 }}
                  className="p-3 rounded-2xl border border-white/15 space-y-2 shrink-0"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-extrabold">
                    <span className="text-[#7AE582] truncate">{renderStatus || 'Memproses...'}</span>
                    <span className="tabular-nums text-white">{renderProgress}%</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-white/15 overflow-hidden">
                    <div
                      style={{ width: `${renderProgress}%`, backgroundColor: PAL.lime }}
                      className="h-full rounded-full transition-all duration-200"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelRender}
                    className="w-full py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-[11px] font-bold text-slate-200 cursor-pointer"
                  >
                    Batalkan Render
                  </button>
                </div>
              )}

              {renderError && (
                <div
                  style={{ backgroundColor: PAL.coral, color: PAL.cream }}
                  className="px-3 py-2 rounded-xl text-[11px] font-bold shrink-0"
                >
                  {renderError}
                </div>
              )}

              {/* Tombol Aksi Utama (Video Reel + Poster Kolase PNG) */}
              <div className="space-y-2 shrink-0">
                {allowVideo && !renderingVideo && (
                  generatedVideo ? (
                    <div className="grid grid-cols-12 gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await triggerFileDownload(
                            generatedVideo.blob,
                            `eBudiMulia_Wrapped_Reel_${safeSlug}.${generatedVideo.ext}`,
                            `eBudiMulia Wrapped Reel — ${nama}`
                          )
                          if (trackAnalytics) {
                            trackBmSpaceEvent({ taKey: taAnalyticsKey, event: 'download_video', slide: TOTAL_SLIDES })
                          }
                        }}
                        style={{ backgroundColor: PAL.lime, color: PAL.ink }}
                        className="col-span-8 py-3 px-3 rounded-2xl text-xs font-black hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
                      >
                        ⬇️ Simpan Video (.{generatedVideo.ext.toUpperCase()})
                      </button>
                      <button
                        type="button"
                        onClick={handleGenerateWrappedReel}
                        style={{ backgroundColor: PAL.ink2, color: PAL.cream }}
                        className="col-span-4 py-3 px-2 rounded-2xl text-xs font-extrabold border border-white/15 hover:opacity-90 cursor-pointer"
                      >
                        ↻ Ulang
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleGenerateWrappedReel}
                      style={{ backgroundColor: PAL.lime, color: PAL.ink }}
                      className="w-full py-3 px-4 rounded-2xl text-xs sm:text-sm font-black hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
                    >
                      🎬 Buat Video Wrapped Reel {selfies.length > 0 ? `(${selfies.length} Foto • ${speedMult}×)` : '(Animasi)'}
                    </button>
                  )
                )}

                <button
                  type="button"
                  disabled={savingPoster || renderingVideo}
                  onClick={handleDownloadPoster}
                  style={{ backgroundColor: PAL.sky, color: PAL.ink }}
                  className="w-full py-3 px-4 rounded-2xl text-xs sm:text-sm font-black hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-50"
                >
                  {savingPoster ? 'Menyiapkan Poster Kolase...' : '📸 Simpan Poster Kolase (Story PNG)'}
                </button>

                <p className="text-[10px] font-semibold text-center text-slate-400">
                  100% diproses di perangkatmu • siap bagikan ke Story WA &amp; IG
                </p>
              </div>
            </div>
          )}
        </div>

        {/* ── Footer Navigasi Bawah ── */}
        <div className="relative z-20 px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            disabled={slideIdx === 0 || renderingVideo}
            onClick={() => goToSlide(slideIdx - 1)}
            style={{ backgroundColor: theme.trackBg, color: theme.fg }}
            className="px-3.5 py-2 rounded-full text-xs font-black hover:opacity-85 cursor-pointer disabled:opacity-30"
          >
            ← Balik
          </button>

          <span className="text-[11px] font-black tabular-nums opacity-75">
            {slideIdx + 1} / {TOTAL_SLIDES}
          </span>

          {slideIdx < TOTAL_SLIDES - 1 ? (
            <button
              type="button"
              onClick={() => goToSlide(slideIdx + 1)}
              style={{ backgroundColor: theme.chipBg, color: theme.chipFg }}
              className="px-4 py-2 rounded-full text-xs font-black hover:opacity-90 cursor-pointer"
            >
              Lanjut →
            </button>
          ) : (
            <button
              type="button"
              disabled={renderingVideo}
              onClick={onClose}
              style={{ backgroundColor: PAL.cream, color: PAL.ink }}
              className="px-4 py-2 rounded-full text-xs font-black hover:opacity-90 cursor-pointer disabled:opacity-40"
            >
              Selesai
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
