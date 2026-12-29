import { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { MOOD_BY_ID } from '../utils/zonaSeruUtils'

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

async function loadImageForCanvas(url) {
  try {
    const res = await fetch(url, { mode: 'cors' })
    if (!res.ok) return null
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    return await new Promise((resolve) => {
      const img = new Image()
      img.onload = () => {
        URL.revokeObjectURL(objUrl)
        resolve(img)
      }
      img.onerror = () => {
        URL.revokeObjectURL(objUrl)
        resolve(null)
      }
      img.src = objUrl
    })
  } catch {
    // Fallback crossOrigin image load
    return await new Promise((resolve) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = url
    })
  }
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function drawCoverImage(ctx, img, dx, dy, dWidth, dHeight) {
  const sRatio = img.width / img.height
  const dRatio = dWidth / dHeight
  let sx = 0
  let sy = 0
  let sWidth = img.width
  let sHeight = img.height
  if (sRatio > dRatio) {
    sWidth = img.height * dRatio
    sx = (img.width - sWidth) / 2
  } else {
    sHeight = img.width / dRatio
    sy = (img.height - sHeight) / 2
  }
  ctx.drawImage(img, sx, sy, sWidth, sHeight, dx, dy, dWidth, dHeight)
}

function pickSupportedVideoMime() {
  const RecorderCtor = typeof window !== 'undefined' ? window.MediaRecorder : null
  if (!RecorderCtor) return ''
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  for (const mime of candidates) {
    if (RecorderCtor.isTypeSupported(mime)) return mime
  }
  return ''
}

export default function EbudimuliaWrappedModal({
  open,
  onClose,
  studentData,
  activeTa,
  wrappedData,
}) {
  const [slideIdx, setSlideIdx] = useState(0)

  // Live Timelapse Player state (Slide 5)
  const [playerPlaying, setPlayerPlaying] = useState(true)
  const [playerIdx, setPlayerIdx] = useState(0)
  const [playerSpeed, setPlayerSpeed] = useState(280) // ms per frame

  // Client-side Video Render state
  const [renderingVideo, setRenderingVideo] = useState(false)
  const [renderStatus, setRenderStatus] = useState('')
  const [renderProgress, setRenderProgress] = useState(0)
  const [renderError, setRenderError] = useState('')
  const [generatedVideo, setGeneratedVideo] = useState(null) // { url, blob, ext, count }
  const [savingPoster, setSavingPoster] = useState(false)

  const cancelRenderRef = useRef(false)

  const selfies = useMemo(() => wrappedData?.streakStats?.selfieEntries || [], [wrappedData])
  const totalSlides = 5

  // Reset slide on open; cleanup blob URL on close/unmount
  useEffect(() => {
    if (open) {
      setSlideIdx(0)
      setPlayerIdx(0)
      setPlayerPlaying(true)
      setRenderError('')
    } else {
      cancelRenderRef.current = true
      if (generatedVideo?.url) {
        URL.revokeObjectURL(generatedVideo.url)
        setGeneratedVideo(null)
      }
    }
  }, [open])

  useEffect(() => {
    return () => {
      cancelRenderRef.current = true
      if (generatedVideo?.url) URL.revokeObjectURL(generatedVideo.url)
    }
  }, [generatedVideo])

  // Live Timelapse frame ticker saat di Slide 5
  useEffect(() => {
    if (!open || slideIdx !== 4 || !playerPlaying || selfies.length <= 1) return
    const id = setInterval(() => {
      setPlayerIdx(prev => (prev + 1) % selfies.length)
    }, playerSpeed)
    return () => clearInterval(id)
  }, [open, slideIdx, playerPlaying, selfies.length, playerSpeed])

  // Keyboard navigation
  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape' && !renderingVideo) onClose()
      if (e.key === 'ArrowRight') setSlideIdx(i => Math.min(totalSlides - 1, i + 1))
      if (e.key === 'ArrowLeft') setSlideIdx(i => Math.max(0, i - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, renderingVideo, onClose])

  if (!open || !wrappedData) return null

  const {
    streakStats,
    totalPositifPoin,
    nilai100Count,
    topMapel,
    unlockedBadges,
    topMoodId,
    moodCount,
    approvedMotivasiCount,
    totalMotivasiLikes,
  } = wrappedData

  const nama = studentData?.nama_lengkap || studentData?.nama || 'Siswa'
  const kelas = studentData?.kelas || '-'
  const taNama = activeTa?.nama || studentData?.tahun_ajaran || 'Tahun Ajaran Aktif'
  const topMood = topMoodId ? MOOD_BY_ID[topMoodId] : null

  const triggerFileDownload = async (blob, filename, shareTitle) => {
    // Coba native Web Share API dulu di perangkat mobile jika mendukung file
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

    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  // ─── Generator Video Timelapse Selfie 100% Client-Side (0 AI API, 0 Server Storage) ───
  const handleGenerateTimelapseVideo = async () => {
    if (renderingVideo || selfies.length === 0) return
    const mimeType = pickSupportedVideoMime()
    if (!mimeType) {
      setRenderError('Browser di perangkat ini belum mendukung perekaman video langsung. Kamu tetap bisa menonton Timelapse langsung di layar dan menyimpan Kartu Ringkasan PNG.')
      return
    }

    cancelRenderRef.current = false
    setRenderingVideo(true)
    setRenderError('')
    setRenderProgress(5)
    setRenderStatus(`Memuat foto selfie presensi (0/${selfies.length})...`)

    if (generatedVideo?.url) {
      URL.revokeObjectURL(generatedVideo.url)
      setGeneratedVideo(null)
    }

    try {
      // Maksimal 120 foto agar video tetap ringkas & ringan di RAM HP
      const maxFrames = 120
      const sampled = selfies.length <= maxFrames
        ? selfies
        : Array.from({ length: maxFrames }, (_, i) => selfies[Math.floor((i * selfies.length) / maxFrames)])

      const loadedFrames = []
      for (let i = 0; i < sampled.length; i++) {
        if (cancelRenderRef.current) return
        const entry = sampled[i]
        const img = await loadImageForCanvas(entry.url)
        if (img) loadedFrames.push({ ...entry, img })
        const pct = Math.round(5 + ((i + 1) / sampled.length) * 45)
        setRenderProgress(pct)
        setRenderStatus(`Memuat foto selfie (${i + 1}/${sampled.length})...`)
      }

      if (loadedFrames.length === 0) {
        throw new Error('Tidak ada foto selfie presensi yang bisa dimuat untuk dijadikan video.')
      }

      setRenderStatus('Merekam video Timelapse...')
      const W = 720
      const H = 1280
      const canvas = document.createElement('canvas')
      canvas.width = W
      canvas.height = H
      const ctx = canvas.getContext('2d')

      const stream = canvas.captureStream(30)
      const RecorderCtor = window.MediaRecorder
      const recorder = new RecorderCtor(stream, {
        mimeType,
        videoBitsPerSecond: 2_200_000,
      })

      const chunks = []
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data)
      }

      const stoppedPromise = new Promise((resolve) => {
        recorder.onstop = () => resolve()
      })

      const waitMs = (ms) => new Promise(r => setTimeout(r, ms))
      recorder.start(100)

      // ── 1. INTRO SLIDE (1.3s) ──
      ctx.fillStyle = '#1A1A2E'
      ctx.fillRect(0, 0, W, H)

      ctx.fillStyle = '#7AE582'
      drawRoundedRect(ctx, 180, 420, 360, 52, 16)
      ctx.fill()
      ctx.fillStyle = '#0F172A'
      ctx.font = '800 22px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('eBUDIMULIA WRAPPED', W / 2, 454)

      ctx.fillStyle = '#F9F7F7'
      ctx.font = '800 44px system-ui, -apple-system, sans-serif'
      ctx.fillText('Jejak Presensiku', W / 2, 540)

      ctx.fillStyle = '#7CD4FD'
      ctx.font = '700 30px system-ui, -apple-system, sans-serif'
      ctx.fillText(nama.slice(0, 26), W / 2, 620)

      ctx.fillStyle = '#CBD5E1'
      ctx.font = '600 24px system-ui, -apple-system, sans-serif'
      ctx.fillText(`Kelas ${kelas}  •  ${taNama}`, W / 2, 668)

      ctx.fillStyle = '#94A3B8'
      ctx.font = '600 22px system-ui, -apple-system, sans-serif'
      ctx.fillText(`${loadedFrames.length} Momen Selfie Kehadiran`, W / 2, 740)

      await waitMs(1300)

      // ── 2. FRAME SELFIE HARIAN (0.28s per foto) ──
      const frameDurationMs = loadedFrames.length > 50 ? 220 : 300
      for (let i = 0; i < loadedFrames.length; i++) {
        if (cancelRenderRef.current) {
          recorder.stop()
          return
        }
        const f = loadedFrames[i]
        ctx.fillStyle = '#0F172A'
        ctx.fillRect(0, 0, W, H)

        // Foto selfie utama dalam bingkai rapi
        ctx.save()
        drawRoundedRect(ctx, 44, 160, W - 88, 860, 36)
        ctx.clip()
        drawCoverImage(ctx, f.img, 44, 160, W - 88, 860)
        ctx.restore()

        // Border crisp
        ctx.strokeStyle = '#334155'
        ctx.lineWidth = 4
        drawRoundedRect(ctx, 44, 160, W - 88, 860, 36)
        ctx.stroke()

        // Header solid atas
        ctx.fillStyle = '#7AE582'
        ctx.font = '800 22px system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'left'
        ctx.fillText('eBudiMulia Wrapped', 48, 86)

        ctx.fillStyle = '#F9F7F7'
        ctx.font = '700 26px system-ui, -apple-system, sans-serif'
        ctx.fillText(`${nama.slice(0, 24)} (${kelas})`, 48, 126)

        ctx.fillStyle = '#94A3B8'
        ctx.font = '700 22px system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'right'
        ctx.fillText(`#${i + 1}/${loadedFrames.length}`, W - 48, 86)

        // Footer solid bawah (tanggal & jam)
        ctx.fillStyle = '#1E293B'
        drawRoundedRect(ctx, 44, 1054, W - 88, 132, 26)
        ctx.fill()

        ctx.textAlign = 'left'
        ctx.fillStyle = '#F9F7F7'
        ctx.font = '800 32px system-ui, -apple-system, sans-serif'
        ctx.fillText(formatShortDate(f.tanggal), 76, 1110)

        ctx.fillStyle = '#CBD5E1'
        ctx.font = '600 24px system-ui, -apple-system, sans-serif'
        ctx.fillText(f.waktu ? `Presensi pukul ${f.waktu} WIB` : 'Tercatat Hadir', 76, 1152)

        const isLate = String(f.status || '').toUpperCase() === 'T'
        ctx.fillStyle = isLate ? '#FF9248' : '#7AE582'
        drawRoundedRect(ctx, W - 260, 1090, 184, 54, 14)
        ctx.fill()
        ctx.fillStyle = '#0F172A'
        ctx.font = '800 22px system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(isLate ? 'Terlambat' : 'Tepat Waktu', W - 168, 1125)

        const pct = Math.round(50 + ((i + 1) / loadedFrames.length) * 44)
        setRenderProgress(pct)
        setRenderStatus(`Merekam video (${i + 1}/${loadedFrames.length})...`)
        await waitMs(frameDurationMs)
      }

      // ── 3. OUTRO SLIDE (1.6s) ──
      ctx.fillStyle = '#0F3460'
      ctx.fillRect(0, 0, W, H)

      ctx.textAlign = 'center'
      ctx.fillStyle = '#7AE582'
      ctx.font = '800 26px system-ui, -apple-system, sans-serif'
      ctx.fillText('TERUS BERPRESTASI!', W / 2, 400)

      ctx.fillStyle = '#F9F7F7'
      ctx.font = '800 44px system-ui, -apple-system, sans-serif'
      ctx.fillText(nama.slice(0, 24), W / 2, 470)

      const statRows = [
        ['Total Hadir', `${streakStats.totalHadir} Hari`],
        ['Rekor Streak', `${streakStats.longestStreak} Hari Beruntun`],
        ['Poin Positif', `+${totalPositifPoin} Poin`],
      ]
      statRows.forEach(([lbl, val], idx) => {
        const y = 550 + idx * 116
        ctx.fillStyle = '#16213E'
        drawRoundedRect(ctx, 84, y, W - 168, 92, 22)
        ctx.fill()
        ctx.textAlign = 'left'
        ctx.fillStyle = '#94A3B8'
        ctx.font = '700 24px system-ui, -apple-system, sans-serif'
        ctx.fillText(lbl, 118, y + 55)
        ctx.textAlign = 'right'
        ctx.fillStyle = '#7AE582'
        ctx.font = '800 28px system-ui, -apple-system, sans-serif'
        ctx.fillText(val, W - 118, y + 56)
      })

      ctx.textAlign = 'center'
      ctx.fillStyle = '#CBD5E1'
      ctx.font = '600 22px system-ui, -apple-system, sans-serif'
      ctx.fillText(`SMP Budi Mulia Jakarta  •  ${taNama}`, W / 2, 1020)

      setRenderProgress(98)
      await waitMs(1600)

      recorder.stop()
      await stoppedPromise
      stream.getTracks().forEach(t => t.stop())

      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm'
      const videoBlob = new Blob(chunks, { type: mimeType })
      const videoUrl = URL.createObjectURL(videoBlob)
      setGeneratedVideo({ url: videoUrl, blob: videoBlob, ext, count: loadedFrames.length })
      setRenderProgress(100)
      setRenderStatus('Video siap disimpan!')
    } catch (err) {
      setRenderError(err?.message || 'Gagal membuat video timelapse.')
    } finally {
      setRenderingVideo(false)
    }
  }

  // ─── Simpan Kartu Ringkasan Wrapped PNG (1080x1920, 100% Kompatibel Semua HP) ───
  const handleDownloadPosterPng = async () => {
    setSavingPoster(true)
    try {
      const W = 1080
      const H = 1920
      const canvas = document.createElement('canvas')
      canvas.width = W
      canvas.height = H
      const ctx = canvas.getContext('2d')

      ctx.fillStyle = '#1A1A2E'
      ctx.fillRect(0, 0, W, H)

      // Top Badge
      ctx.fillStyle = '#7AE582'
      drawRoundedRect(ctx, 80, 110, 410, 62, 18)
      ctx.fill()
      ctx.fillStyle = '#0F172A'
      ctx.font = '800 26px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText('eBUDIMULIA WRAPPED', 112, 150)

      ctx.fillStyle = '#F9F7F7'
      ctx.font = '800 66px system-ui, -apple-system, sans-serif'
      ctx.fillText(nama.slice(0, 22), 80, 265)

      ctx.fillStyle = '#94A3B8'
      ctx.font = '700 32px system-ui, -apple-system, sans-serif'
      ctx.fillText(`Kelas ${kelas}  •  ${taNama}`, 80, 322)

      // 4 Stat Cards (2x2)
      const cards = [
        { label: 'TOTAL HADIR', val: `${streakStats.totalHadir} Hari`, sub: `${streakStats.totalTepatWaktu} tepat waktu`, bg: '#0F3460', accent: '#7AE582' },
        { label: 'REKOR STREAK', val: `${streakStats.longestStreak} Hari`, sub: streakStats.earliestCheckin ? `Terpagi: ${streakStats.earliestCheckin.waktu} WIB` : 'Terus jaga disiplin', bg: '#16213E', accent: '#7CD4FD' },
        { label: 'POIN POSITIF', val: `+${totalPositifPoin}`, sub: `${nilai100Count}× nilai 100`, bg: '#16213E', accent: '#7AE582' },
        { label: 'MAPEL TERKUAT', val: (topMapel?.nama || 'Belum ada').slice(0, 14), sub: topMapel ? `Rata-rata ${topMapel.avg}` : 'Terus semangat belajar', bg: '#0F3460', accent: '#FF9248' },
      ]

      cards.forEach((c, idx) => {
        const col = idx % 2
        const row = Math.floor(idx / 2)
        const x = 80 + col * 476
        const y = 410 + row * 310
        ctx.fillStyle = c.bg
        drawRoundedRect(ctx, x, y, 444, 276, 30)
        ctx.fill()

        ctx.fillStyle = '#94A3B8'
        ctx.font = '800 22px system-ui, -apple-system, sans-serif'
        ctx.fillText(c.label, x + 36, y + 66)

        ctx.fillStyle = c.accent
        ctx.font = '800 54px system-ui, -apple-system, sans-serif'
        ctx.fillText(c.val, x + 36, y + 154)

        ctx.fillStyle = '#E2E8F0'
        ctx.font = '600 26px system-ui, -apple-system, sans-serif'
        ctx.fillText(c.sub, x + 36, y + 220)
      })

      // Badges Banner
      ctx.fillStyle = '#16213E'
      drawRoundedRect(ctx, 80, 1060, W - 160, 260, 30)
      ctx.fill()
      ctx.fillStyle = '#94A3B8'
      ctx.font = '800 24px system-ui, -apple-system, sans-serif'
      ctx.fillText(`LENCANA TERBUKA (${unlockedBadges.length}/6)`, 116, 1126)

      const badgeLine = unlockedBadges.length > 0
        ? unlockedBadges.map(b => `${b.icon} ${b.name}`).join('   •   ')
        : 'Terus rajin hadir & berprestasi untuk membuka lencana!'
      ctx.fillStyle = '#F9F7F7'
      ctx.font = '700 30px system-ui, -apple-system, sans-serif'
      ctx.fillText(badgeLine.slice(0, 48), 116, 1200)
      if (badgeLine.length > 48) {
        ctx.fillText(badgeLine.slice(48, 96), 116, 1250)
      }

      // Mood & Motivasi strip
      ctx.fillStyle = '#0F3460'
      drawRoundedRect(ctx, 80, 1360, W - 160, 210, 30)
      ctx.fill()
      ctx.fillStyle = '#94A3B8'
      ctx.font = '800 24px system-ui, -apple-system, sans-serif'
      ctx.fillText('JEJAK MOOD & MOTIVASI', 116, 1424)
      ctx.fillStyle = '#F9F7F7'
      ctx.font = '700 32px system-ui, -apple-system, sans-serif'
      const moodSummary = topMood
        ? `Mood tersering: ${topMood.emoji} ${topMood.label} (${moodCount}× check-in)`
        : 'Belum ada check-in mood semester ini'
      ctx.fillText(moodSummary, 116, 1488)
      ctx.fillStyle = '#7AE582'
      ctx.font = '700 26px system-ui, -apple-system, sans-serif'
      ctx.fillText(`Motivasi tayang: ${approvedMotivasiCount} karya  •  ♥ ${totalMotivasiLikes} apresiasi`, 116, 1536)

      // Footer
      ctx.textAlign = 'center'
      ctx.fillStyle = '#94A3B8'
      ctx.font = '700 28px system-ui, -apple-system, sans-serif'
      ctx.fillText('SMP Budi Mulia Jakarta  •  eBudiMulia', W / 2, 1810)

      const pngBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      if (pngBlob) {
        await triggerFileDownload(pngBlob, `eBudiMulia-Wrapped-${studentData?.nisn || 'siswa'}.png`, 'eBudiMulia Wrapped Saya')
      }
    } finally {
      setSavingPoster(false)
    }
  }

  const activeSelfie = selfies[playerIdx] || null

  return createPortal(
    <div
      className="fixed inset-0 h-[100dvh] z-[10000] bg-black/80 px-4 py-5 sm:p-6 flex items-center justify-center animate-fade-in"
      onClick={e => e.target === e.currentTarget && !renderingVideo && onClose()}
    >
      <div
        style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
        className="w-[calc(100vw-2rem)] max-w-[390px] max-h-[calc(100dvh-2.5rem)] sm:max-h-[680px] rounded-3xl border border-slate-700 shadow-2xl overflow-hidden flex flex-col relative"
      >
        {/* Top Progress Bars + Close */}
        <div className="px-4 sm:px-5 pt-4 pb-2 shrink-0 space-y-2.5">
          <div className="grid grid-cols-5 gap-1.5">
            {Array.from({ length: totalSlides }, (_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => !renderingVideo && setSlideIdx(idx)}
                className="h-1.5 rounded-full overflow-hidden bg-white/20 cursor-pointer"
                aria-label={`Slide ${idx + 1}`}
              >
                <div
                  style={{ backgroundColor: idx <= slideIdx ? '#7AE582' : 'transparent' }}
                  className="h-full w-full transition-colors"
                />
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span
              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
              className="px-2.5 py-0.5 rounded-lg text-[10px] font-extrabold uppercase tracking-wider"
            >
              eBudiMulia Wrapped
            </span>
            <button
              type="button"
              disabled={renderingVideo}
              onClick={onClose}
              className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm flex items-center justify-center cursor-pointer disabled:opacity-40"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Slide Content (Safe scroll + auto-centered di semua ukuran HP tanpa terpotong atas/bawah) */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 flex flex-col">
          <div className="my-auto py-1">
          {/* SLIDE 1: COVER */}
          {slideIdx === 0 && (
            <div className="space-y-6 animate-fade-in">
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-widest text-[#7CD4FD]">
                  {taNama}
                </p>
                <h2 className="text-3xl sm:text-4xl font-black leading-tight text-white">
                  Halo, {nama.split(' ')[0]}!
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Ini rangkuman perjalanan kerenmu di <strong className="text-white">SMP Budi Mulia Jakarta</strong> sepanjang tahun ajaran ini.
                </p>
              </div>

              <div className="p-5 rounded-2xl border border-slate-700 space-y-1" style={{ backgroundColor: '#0F3460' }}>
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  Total Kehadiran Tercatat
                </span>
                <p className="text-5xl font-black text-[#7AE582] tabular-nums">
                  {streakStats.totalHadir} <span className="text-xl font-bold text-white">Hari</span>
                </p>
                <p className="text-xs text-slate-300 pt-1">
                  Kelas {kelas} • {streakStats.totalTepatWaktu} hari hadir tepat waktu
                </p>
              </div>

              <p className="text-xs text-slate-400">
                Ketuk <strong>Lanjut</strong> di bawah untuk melihat rekor pagi, poin, hingga video timelapse selfiemu!
              </p>
            </div>
          )}

          {/* SLIDE 2: PEJUANG PAGI & STREAK */}
          {slideIdx === 1 && (
            <div className="space-y-5 animate-fade-in">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#7AE582]">
                  Pejuang Pagi
                </p>
                <h2 className="text-2xl sm:text-3xl font-black text-white mt-1 leading-tight">
                  Disiplinmu Patut Diacungi Jempol!
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-4 rounded-2xl border border-slate-700" style={{ backgroundColor: '#16213E' }}>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Rekor Streak</p>
                  <p className="text-3xl font-black text-[#7AE582] mt-1 tabular-nums">
                    🔥 {streakStats.longestStreak}
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5">Hari tepat waktu beruntun</p>
                </div>

                <div className="p-4 rounded-2xl border border-slate-700" style={{ backgroundColor: '#16213E' }}>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Datang Terpagi</p>
                  <p className="text-3xl font-black text-[#7CD4FD] mt-1 tabular-nums">
                    {streakStats.earliestCheckin ? streakStats.earliestCheckin.waktu : '--:--'}
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {streakStats.earliestCheckin ? formatShortDate(streakStats.earliestCheckin.tanggal) : 'Belum tercatat'}
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-2xl border border-slate-700 space-y-2" style={{ backgroundColor: '#0F3460' }}>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-semibold">Streak Aktif Sekarang</span>
                  <span className="font-extrabold text-[#7AE582]">{streakStats.currentStreak} Hari</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-semibold">Early Bird (&le; 06:40 WIB)</span>
                  <span className="font-extrabold text-white">{streakStats.earlyBirdCount}×</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 font-semibold">Momen Selfie Presensi</span>
                  <span className="font-extrabold text-[#7CD4FD]">{selfies.length} Foto</span>
                </div>
              </div>
            </div>
          )}

          {/* SLIDE 3: PRESTASI, POIN & NILAI */}
          {slideIdx === 2 && (
            <div className="space-y-5 animate-fade-in">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#FF9248]">
                  Prestasi &amp; Akademik
                </p>
                <h2 className="text-2xl sm:text-3xl font-black text-white mt-1 leading-tight">
                  Langkah Nyata Menuju Hebat!
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-4 rounded-2xl border border-slate-700" style={{ backgroundColor: '#16213E' }}>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Poin Positif</p>
                  <p className="text-3xl font-black text-[#7AE582] mt-1 tabular-nums">
                    +{totalPositifPoin}
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5">Penghargaan tahun ini</p>
                </div>
                <div className="p-4 rounded-2xl border border-slate-700" style={{ backgroundColor: '#16213E' }}>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Koleksi Nilai 100</p>
                  <p className="text-3xl font-black text-[#FF9248] mt-1 tabular-nums">
                    {nilai100Count}×
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5">Nilai sempurna asesmen</p>
                </div>
              </div>

              <div className="p-4 rounded-2xl border border-slate-700 space-y-1" style={{ backgroundColor: '#0F3460' }}>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                  Mata Pelajaran Terkuatmu
                </span>
                <p className="text-xl font-black text-white">
                  {topMapel ? topMapel.nama : 'Belum ada data nilai'}
                </p>
                {topMapel && (
                  <p className="text-xs font-bold text-[#7AE582]">
                    Rata-rata nilai {topMapel.avg} ({topMapel.count} penilaian)
                  </p>
                )}
              </div>

              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Lencana yang Kamu Buka ({unlockedBadges.length}/6)
                </p>
                {unlockedBadges.length === 0 ? (
                  <p className="text-xs text-slate-400">Terus tingkatkan kehadiran &amp; prestasi untuk membuka lencana pertamamu!</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {unlockedBadges.map(b => (
                      <span
                        key={b.id}
                        style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                        className="px-2.5 py-1 rounded-lg text-xs font-extrabold"
                      >
                        {b.icon} {b.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SLIDE 4: JEJAK MOOD & MOTIVASI */}
          {slideIdx === 3 && (
            <div className="space-y-5 animate-fade-in">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#7CD4FD]">
                  Warna Harimu
                </p>
                <h2 className="text-2xl sm:text-3xl font-black text-white mt-1 leading-tight">
                  Mood &amp; Suara Inspirasimu
                </h2>
              </div>

              <div className="p-5 rounded-2xl border border-slate-700 space-y-2" style={{ backgroundColor: '#16213E' }}>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Mood Paling Sering Kamu Rasakan
                </span>
                {topMood ? (
                  <>
                    <div className="flex items-center gap-3 pt-1">
                      <span
                        style={{ backgroundColor: topMood.bg, color: topMood.fg }}
                        className="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl shrink-0"
                      >
                        {topMood.emoji}
                      </span>
                      <div>
                        <p className="text-xl font-black text-white">{topMood.label}</p>
                        <p className="text-xs text-slate-300">Dari {moodCount} kali check-in pagi</p>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-300">
                    Yuk rutin isi Check-in Mood Pagi di Zona Seru agar rangkuman moodmu muncul di sini!
                  </p>
                )}
              </div>

              <div className="p-5 rounded-2xl border border-slate-700 space-y-2" style={{ backgroundColor: '#0F3460' }}>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                  Kontribusi Motivasi Harian
                </span>
                <div className="flex items-baseline gap-4">
                  <div>
                    <p className="text-3xl font-black text-[#7AE582] tabular-nums">{approvedMotivasiCount}</p>
                    <p className="text-[11px] text-slate-300">Karya disetujui</p>
                  </div>
                  <div>
                    <p className="text-3xl font-black text-[#E94560] tabular-nums">♥ {totalMotivasiLikes}</p>
                    <p className="text-[11px] text-slate-300">Total apresiasi</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SLIDE 5: VIDEO TIMELAPSE SELFIE PRESENSI + SIMPAN POSTER */}
          {slideIdx === 4 && (
            <div className="space-y-4 animate-fade-in">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#7AE582]">
                  Momen Spesial
                </p>
                <h2 className="text-xl sm:text-2xl font-black text-white mt-0.5 leading-tight">
                  Video Timelapse Selfie Presensi
                </h2>
              </div>

              {selfies.length === 0 ? (
                <div className="p-5 rounded-2xl border border-slate-700 text-center space-y-2" style={{ backgroundColor: '#16213E' }}>
                  <p className="text-sm font-bold text-white">Belum Ada Foto Selfie Presensi</p>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Setiap kali kamu melakukan presensi masuk dengan selfie, fotomu akan otomatis terkumpul di sini untuk dijadikan video timelapse!
                  </p>
                </div>
              ) : generatedVideo ? (
                <div className="space-y-2.5">
                  <div className="rounded-2xl overflow-hidden border border-slate-700 bg-black flex items-center justify-center max-h-[300px]">
                    <video
                      src={generatedVideo.url}
                      controls
                      playsInline
                      autoPlay
                      loop
                      className="max-h-[300px] w-auto object-contain"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          generatedVideo.blob,
                          `eBudiMulia-Timelapse-${studentData?.nisn || 'siswa'}.${generatedVideo.ext}`,
                          'Video Timelapse Presensi eBudiMulia'
                        )
                      }
                      style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                      className="py-2.5 px-3 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer"
                    >
                      Download Video (.{generatedVideo.ext})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        URL.revokeObjectURL(generatedVideo.url)
                        setGeneratedVideo(null)
                      }}
                      className="py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer"
                    >
                      Putar Pratinjau
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Live Timelapse Preview Player */}
                  <div className="relative rounded-2xl overflow-hidden border border-slate-700 bg-slate-950 aspect-square max-h-[210px] mx-auto w-full max-w-[240px] flex items-center justify-center">
                    {activeSelfie && (
                      <img
                        src={activeSelfie.url}
                        alt={activeSelfie.tanggal}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                      <span className="px-2.5 py-1 rounded-lg bg-black/75 text-white text-[10px] font-bold">
                        {formatShortDate(activeSelfie?.tanggal)}{activeSelfie?.waktu ? ` • ${activeSelfie.waktu} WIB` : ''}
                      </span>
                      <span className="px-2 py-1 rounded-lg bg-black/75 text-[#7AE582] text-[10px] font-extrabold tabular-nums">
                        {playerIdx + 1}/{selfies.length}
                      </span>
                    </div>
                    <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setPlayerPlaying(p => !p)}
                        className="px-3 py-1 rounded-lg bg-black/75 hover:bg-black text-white text-[11px] font-bold cursor-pointer"
                      >
                        {playerPlaying ? '⏸ Jeda' : '▶ Putar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlayerSpeed(s => (s === 280 ? 150 : 280))}
                        className="px-2.5 py-1 rounded-lg bg-black/75 hover:bg-black text-white text-[11px] font-bold cursor-pointer"
                      >
                        {playerSpeed === 150 ? '2× Cepat' : '1× Normal'}
                      </button>
                    </div>
                  </div>

                  {renderingVideo ? (
                    <div className="p-3 rounded-xl border border-slate-700 space-y-2" style={{ backgroundColor: '#16213E' }}>
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span className="text-slate-200">{renderStatus}</span>
                        <span className="text-[#7AE582] tabular-nums">{renderProgress}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          style={{ width: `${renderProgress}%`, backgroundColor: '#7AE582' }}
                          className="h-full transition-all duration-200"
                        />
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleGenerateTimelapseVideo}
                      style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                      className="w-full py-2.5 px-4 rounded-xl text-xs font-extrabold hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
                    >
                      🎬 Buat &amp; Download Video Timelapse ({selfies.length} Foto)
                    </button>
                  )}

                  {renderError && (
                    <p className="text-[11px] text-[#FF9248] font-semibold leading-relaxed">
                      {renderError}
                    </p>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={savingPoster || renderingVideo}
                onClick={handleDownloadPosterPng}
                className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
              >
                {savingPoster ? 'Membuat Kartu PNG...' : '📸 Simpan Kartu Ringkasan Wrapped (PNG)'}
              </button>
            </div>
          )}
          </div>
        </div>

        {/* Footer Slide Controls */}
        <div className="px-5 py-3.5 border-t border-white/10 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            disabled={slideIdx === 0 || renderingVideo}
            onClick={() => setSlideIdx(i => Math.max(0, i - 1))}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-30 text-white text-xs font-bold cursor-pointer disabled:cursor-not-allowed"
          >
            ← Sebelumnya
          </button>

          <span className="text-[11px] font-bold text-slate-400 tabular-nums">
            {slideIdx + 1} / {totalSlides}
          </span>

          {slideIdx < totalSlides - 1 ? (
            <button
              type="button"
              disabled={renderingVideo}
              onClick={() => setSlideIdx(i => Math.min(totalSlides - 1, i + 1))}
              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
              className="px-4 py-2 rounded-xl hover:opacity-90 text-xs font-extrabold cursor-pointer"
            >
              Lanjut →
            </button>
          ) : (
            <button
              type="button"
              disabled={renderingVideo}
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white text-slate-900 hover:bg-slate-100 text-xs font-extrabold cursor-pointer"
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
