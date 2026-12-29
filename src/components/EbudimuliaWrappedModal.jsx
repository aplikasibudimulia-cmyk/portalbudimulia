import { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Capacitor } from '@capacitor/core'
import { MOOD_BY_ID } from '../utils/zonaSeruUtils'
import { downloadFile } from '../utils/fileDownloader'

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
  const rad = Math.min(r, w / 2, h / 2)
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

/**
 * Bungkus teks berdasarkan batas kata (TIDAK PERNAH memotong kata di tengah!)
 */
function wrapWords(ctx, text, maxWidth, maxLines = 2) {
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
        // Sisa kata masuk ke baris terakhir (di-ellipsis rapi kalau masih kepanjangan)
        const rest = words.slice(i).join(' ')
        let trimmed = rest
        while (trimmed.length > 3 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
          trimmed = trimmed.slice(0, -1).trimEnd()
        }
        lines.push(trimmed === rest ? rest : `${trimmed}…`)
        return lines
      }
    }
  }
  lines.push(current)
  return lines
}

/**
 * Hitung julukan (Persona) unik bergaya Spotify Wrapped berdasarkan pencapaian riil siswa
 */
function computeWrappedPersona({ streakStats, totalPositifPoin, nilai100Count, approvedMotivasiCount }) {
  const longest = streakStats?.longestStreak || 0
  const early = streakStats?.earlyBirdCount || 0
  const totalHadir = streakStats?.totalHadir || 0
  const pctTepat = totalHadir > 0 ? Math.round(((streakStats?.totalTepatWaktu || 0) / totalHadir) * 100) : 0

  if (longest >= 30 && early >= 5) {
    return { title: 'LEGENDA SUBUH', tag: 'ULTRA DISIPLIN', sub: 'Selalu datang lebih pagi dari bel sekolah!', color: '#7AE582', fg: '#0F172A' }
  }
  if (nilai100Count >= 5) {
    return { title: 'MESIN NILAI 100', tag: 'OTAK ENCER', sub: 'Koleksi nilai sempurna yang bikin kagum!', color: '#FF9248', fg: '#0F172A' }
  }
  if (totalPositifPoin >= 40) {
    return { title: 'BINTANG PRESTASI', tag: 'PANUTAN SEKOLAH', sub: 'Aktif berprestasi dan bawa nama baik sekolah!', color: '#7CD4FD', fg: '#0F172A' }
  }
  if (longest >= 15 || (totalHadir >= 10 && pctTepat >= 95)) {
    return { title: 'PEJUANG PAGI', tag: 'ANTI TELAT', sub: 'Konsisten hadir tepat waktu setiap hari!', color: '#7AE582', fg: '#0F172A' }
  }
  if (approvedMotivasiCount >= 1) {
    return { title: 'SANG INSPIRATOR', tag: 'PENULIS KEREN', sub: 'Kata-katamu menyemangati satu sekolah!', color: '#E94560', fg: '#F9F7F7' }
  }
  return { title: 'BINTANG BUDI MULIA', tag: 'CERDAS BERKUALITAS', sub: 'Terus melangkah & cetak rekor terbaikmu!', color: '#7AE582', fg: '#0F172A' }
}

/**
 * Latar belakang grafis editorial (geometris bold modern, zero blur/glossy)
 */
function drawEditorialBackdrop(ctx, W, H, taLabel) {
  // Base deep ink
  ctx.fillStyle = '#0D1326'
  ctx.fillRect(0, 0, W, H)

  // Subtle dot-matrix grid pattern
  ctx.fillStyle = 'rgba(255, 255, 255, 0.045)'
  for (let gx = 48; gx < W; gx += 48) {
    for (let gy = 48; gy < H; gy += 48) {
      ctx.beginPath()
      ctx.arc(gx, gy, 2.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Bold geometric rings & color blocks (Spotify Wrapped / Bauhaus vibe)
  ctx.save()
  ctx.strokeStyle = 'rgba(122, 229, 130, 0.16)'
  ctx.lineWidth = 42
  ctx.beginPath()
  ctx.arc(W - 40, 140, 290, 0, Math.PI * 2)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(124, 212, 253, 0.12)'
  ctx.lineWidth = 28
  ctx.beginPath()
  ctx.arc(70, H - 180, 250, 0, Math.PI * 2)
  ctx.stroke()

  // Diagonal solid accent ribbon di kanan atas
  ctx.fillStyle = '#E94560'
  ctx.beginPath()
  ctx.moveTo(W - 220, 0)
  ctx.lineTo(W, 0)
  ctx.lineTo(W, 220)
  ctx.closePath()
  ctx.fill()

  ctx.fillStyle = '#FF9248'
  ctx.beginPath()
  ctx.moveTo(W - 115, 0)
  ctx.lineTo(W, 0)
  ctx.lineTo(W, 115)
  ctx.closePath()
  ctx.fill()

  // Oversized watermark year on side
  ctx.translate(W - 56, H * 0.52)
  ctx.rotate(-Math.PI / 2)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)'
  ctx.font = '900 130px system-ui, -apple-system, sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(String(taLabel || '2026/2027').toUpperCase(), 0, 0)
  ctx.restore()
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
  allowVideo = true,
}) {
  const [slideIdx, setSlideIdx] = useState(0)

  // Live Timelapse Player state (Slide 5)
  const [playerPlaying, setPlayerPlaying] = useState(true)
  const [playerIdx, setPlayerIdx] = useState(0)
  const [playerSpeed, setPlayerSpeed] = useState(280)

  // Client-side Video Render state
  const [renderingVideo, setRenderingVideo] = useState(false)
  const [renderStatus, setRenderStatus] = useState('')
  const [renderProgress, setRenderProgress] = useState(0)
  const [renderError, setRenderError] = useState('')
  const [generatedVideo, setGeneratedVideo] = useState(null)
  const [savingPoster, setSavingPoster] = useState(false)

  const cancelRenderRef = useRef(false)

  const selfies = useMemo(() => wrappedData?.streakStats?.selfieEntries || [], [wrappedData])
  const totalSlides = 5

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

  useEffect(() => {
    if (!open || slideIdx !== 4 || !playerPlaying || selfies.length <= 1) return
    const id = setInterval(() => {
      setPlayerIdx(prev => (prev + 1) % selfies.length)
    }, playerSpeed)
    return () => clearInterval(id)
  }, [open, slideIdx, playerPlaying, selfies.length, playerSpeed])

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
    schoolMessage,
    schoolSigner,
  } = wrappedData

  const nama = studentData?.nama_lengkap || studentData?.nama || 'Siswa'
  const kelas = studentData?.kelas || '-'
  const taNama = activeTa?.nama || studentData?.tahun_ajaran || 'Tahun Ajaran Aktif'
  const topMood = topMoodId ? MOOD_BY_ID[topMoodId] : null
  const onTimePct = streakStats.totalHadir > 0
    ? Math.round((streakStats.totalTepatWaktu / streakStats.totalHadir) * 100)
    : 0
  const persona = computeWrappedPersona({
    streakStats,
    totalPositifPoin,
    nilai100Count,
    approvedMotivasiCount,
  })

  const triggerFileDownload = async (blob, filename, shareTitle) => {
    // Jika berjalan di aplikasi native Android/iOS (Capacitor), gunakan Filesystem + Share Sheet native
    if (Capacitor.isNativePlatform()) {
      await downloadFile(blob, filename, blob.type || 'application/octet-stream')
      return
    }

    // Di Web Mobile (Safari iOS / Chrome Android): coba Web Share API agar bisa langsung Simpan ke Galeri / Kirim ke WA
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

    // Fallback standar Web (Desktop & semua browser): langsung ter-download
    await downloadFile(blob, filename, blob.type || 'application/octet-stream')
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

      const logoImg = await loadImageForCanvas('/logo.png').catch(() => null)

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

      // ── 1. INTRO SLIDE (Editorial Bold, 1.4s) ──
      drawEditorialBackdrop(ctx, W, H, taNama)

      if (logoImg) {
        ctx.drawImage(logoImg, W / 2 - 44, 300, 88, 88)
      }

      ctx.fillStyle = '#7AE582'
      drawRoundedRect(ctx, W / 2 - 170, 418, 340, 48, 24)
      ctx.fill()
      ctx.fillStyle = '#0F172A'
      ctx.font = '900 20px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('eBUDIMULIA WRAPPED', W / 2, 450)

      ctx.fillStyle = '#F9F7F7'
      ctx.font = '900 50px system-ui, -apple-system, sans-serif'
      ctx.fillText('Jejak Presensiku', W / 2, 540)

      ctx.fillStyle = '#7CD4FD'
      ctx.font = '800 32px system-ui, -apple-system, sans-serif'
      const introNameLines = wrapWords(ctx, nama, W - 120, 2)
      introNameLines.forEach((ln, idx) => ctx.fillText(ln, W / 2, 616 + idx * 42))

      ctx.fillStyle = '#CBD5E1'
      ctx.font = '700 24px system-ui, -apple-system, sans-serif'
      ctx.fillText(`Kelas ${kelas}  •  ${taNama}`, W / 2, 636 + introNameLines.length * 42)

      // Persona pill
      ctx.fillStyle = persona.color
      drawRoundedRect(ctx, W / 2 - 180, 748, 360, 56, 18)
      ctx.fill()
      ctx.fillStyle = persona.fg
      ctx.font = '900 24px system-ui, -apple-system, sans-serif'
      ctx.fillText(`★ ${persona.title}`, W / 2, 784)

      ctx.fillStyle = '#94A3B8'
      ctx.font = '700 22px system-ui, -apple-system, sans-serif'
      ctx.fillText(`${loadedFrames.length} Momen Selfie Kehadiran`, W / 2, 864)

      await waitMs(1400)

      // ── 2. FRAME SELFIE HARIAN ──
      const frameDurationMs = loadedFrames.length > 50 ? 220 : 300
      for (let i = 0; i < loadedFrames.length; i++) {
        if (cancelRenderRef.current) {
          recorder.stop()
          return
        }
        const f = loadedFrames[i]
        ctx.fillStyle = '#0D1326'
        ctx.fillRect(0, 0, W, H)

        ctx.save()
        drawRoundedRect(ctx, 40, 152, W - 80, 872, 36)
        ctx.clip()
        drawCoverImage(ctx, f.img, 40, 152, W - 80, 872)
        ctx.restore()

        ctx.strokeStyle = '#7AE582'
        ctx.lineWidth = 4
        drawRoundedRect(ctx, 40, 152, W - 80, 872, 36)
        ctx.stroke()

        ctx.textAlign = 'left'
        ctx.fillStyle = '#7AE582'
        ctx.font = '900 20px system-ui, -apple-system, sans-serif'
        ctx.fillText('eBUDIMULIA WRAPPED', 46, 78)

        ctx.fillStyle = '#F9F7F7'
        ctx.font = '800 26px system-ui, -apple-system, sans-serif'
        const shortHeaderName = wrapWords(ctx, `${nama} (${kelas})`, W - 210, 1)[0]
        ctx.fillText(shortHeaderName, 46, 118)

        ctx.fillStyle = '#1E293B'
        drawRoundedRect(ctx, W - 156, 56, 114, 44, 14)
        ctx.fill()
        ctx.fillStyle = '#7AE582'
        ctx.font = '800 20px system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(`${i + 1}/${loadedFrames.length}`, W - 99, 85)

        // Footer solid bawah (tanggal & jam)
        ctx.fillStyle = '#16213E'
        drawRoundedRect(ctx, 40, 1054, W - 80, 144, 28)
        ctx.fill()

        ctx.textAlign = 'left'
        ctx.fillStyle = '#F9F7F7'
        ctx.font = '900 34px system-ui, -apple-system, sans-serif'
        ctx.fillText(formatShortDate(f.tanggal), 72, 1114)

        ctx.fillStyle = '#CBD5E1'
        ctx.font = '700 24px system-ui, -apple-system, sans-serif'
        ctx.fillText(f.waktu ? `Presensi pukul ${f.waktu} WIB` : 'Tercatat Hadir', 72, 1158)

        const isLate = String(f.status || '').toUpperCase() === 'T'
        ctx.fillStyle = isLate ? '#FF9248' : '#7AE582'
        drawRoundedRect(ctx, W - 256, 1094, 184, 58, 16)
        ctx.fill()
        ctx.fillStyle = '#0F172A'
        ctx.font = '900 22px system-ui, -apple-system, sans-serif'
        ctx.textAlign = 'center'
        ctx.fillText(isLate ? 'Terlambat' : 'Tepat Waktu', W - 164, 1131)

        const pct = Math.round(50 + ((i + 1) / loadedFrames.length) * 44)
        setRenderProgress(pct)
        setRenderStatus(`Merekam video (${i + 1}/${loadedFrames.length})...`)
        await waitMs(frameDurationMs)
      }

      // ── 3. OUTRO SLIDE (1.6s) ──
      drawEditorialBackdrop(ctx, W, H, taNama)

      ctx.textAlign = 'center'
      ctx.fillStyle = persona.color
      drawRoundedRect(ctx, W / 2 - 190, 320, 380, 56, 20)
      ctx.fill()
      ctx.fillStyle = persona.fg
      ctx.font = '900 24px system-ui, -apple-system, sans-serif'
      ctx.fillText(`★ ${persona.title}`, W / 2, 356)

      ctx.fillStyle = '#F9F7F7'
      ctx.font = '900 40px system-ui, -apple-system, sans-serif'
      const outroLines = wrapWords(ctx, nama, W - 120, 2)
      outroLines.forEach((ln, idx) => ctx.fillText(ln, W / 2, 444 + idx * 48))

      const statRows = [
        ['Total Hadir', `${streakStats.totalHadir} Hari`, '#7AE582'],
        ['Rekor Streak', `${streakStats.longestStreak} Hari`, '#7CD4FD'],
        ['Tepat Waktu', `${onTimePct}%`, '#FF9248'],
      ]
      statRows.forEach(([lbl, val, acc], idx) => {
        const y = 556 + idx * 116
        ctx.fillStyle = '#16213E'
        drawRoundedRect(ctx, 76, y, W - 152, 92, 24)
        ctx.fill()
        ctx.textAlign = 'left'
        ctx.fillStyle = '#CBD5E1'
        ctx.font = '700 24px system-ui, -apple-system, sans-serif'
        ctx.fillText(lbl, 112, y + 55)
        ctx.textAlign = 'right'
        ctx.fillStyle = acc
        ctx.font = '900 32px system-ui, -apple-system, sans-serif'
        ctx.fillText(val, W - 112, y + 57)
      })

      ctx.textAlign = 'center'
      ctx.fillStyle = '#94A3B8'
      ctx.font = '700 22px system-ui, -apple-system, sans-serif'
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

  // ─── Simpan Poster Ringkasan Wrapped PNG (1080×1920, Gaya Majalah / Spotify Wrapped Bold!) ───
  const handleDownloadPosterPng = async () => {
    setSavingPoster(true)
    try {
      const W = 1080
      const H = 1920
      const canvas = document.createElement('canvas')
      canvas.width = W
      canvas.height = H
      const ctx = canvas.getContext('2d')

      // 1. Latar editorial geometris dinamis
      drawEditorialBackdrop(ctx, W, H, taNama)

      // Muat logo sekolah + maks. 3 foto selfie pilihan (jika tersedia) untuk sentuhan personal!
      const [logoImg, ...sampleSelfies] = await Promise.all([
        loadImageForCanvas('/logo.png').catch(() => null),
        ...selfies.slice(-3).map(s => loadImageForCanvas(s.url).catch(() => null)),
      ])
      const validThumbs = sampleSelfies.filter(Boolean)

      // 2. Top Brand Header + Tahun Ajaran Pill
      let headerX = 76
      if (logoImg) {
        ctx.fillStyle = '#FFFFFF'
        drawRoundedRect(ctx, 76, 86, 78, 78, 22)
        ctx.fill()
        ctx.drawImage(logoImg, 86, 96, 58, 58)
        headerX = 174
      }

      ctx.textAlign = 'left'
      ctx.fillStyle = '#7AE582'
      ctx.font = '900 24px system-ui, -apple-system, sans-serif'
      ctx.fillText('eBUDIMULIA WRAPPED', headerX, 118)

      ctx.fillStyle = '#CBD5E1'
      ctx.font = '700 24px system-ui, -apple-system, sans-serif'
      ctx.fillText(`SMP Budi Mulia Jakarta  •  ${taNama}`, headerX, 152)

      // 3. Nama Lengkap Siswa (Auto-wrap berdasarkan kata — TIDAK PERNAH terpotong di tengah!)
      ctx.fillStyle = '#FFFFFF'
      const nameFontSize = nama.length > 26 ? 52 : 64
      ctx.font = `900 ${nameFontSize}px system-ui, -apple-system, sans-serif`
      const nameLines = wrapWords(ctx, nama, W - 180, 2)
      let cursorY = 258
      nameLines.forEach((line) => {
        ctx.fillText(line, 76, cursorY)
        cursorY += nameFontSize + 12
      })

      // Baris Pill Kelas + Persona Stamp!
      const pillY = cursorY - 12
      ctx.fillStyle = '#1E293B'
      drawRoundedRect(ctx, 76, pillY, 178, 52, 16)
      ctx.fill()
      ctx.fillStyle = '#F9F7F7'
      ctx.font = '800 24px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(`KELAS ${kelas}`, 76 + 89, pillY + 34)

      // Persona Stamp Pill (Bold Color!)
      ctx.font = '900 24px system-ui, -apple-system, sans-serif'
      const personaText = `★  ${persona.title}`
      const personaW = Math.min(W - 350, ctx.measureText(personaText).width + 54)
      ctx.fillStyle = persona.color
      drawRoundedRect(ctx, 272, pillY, personaW, 52, 16)
      ctx.fill()
      ctx.fillStyle = persona.fg
      ctx.textAlign = 'center'
      ctx.fillText(personaText, 272 + personaW / 2, pillY + 34)

      // 4. BIG HERO SPOTLIGHT CARD (Electric Lime #7AE582 — Menonjol banget di Story WA!)
      const heroY = pillY + 86
      const heroH = 384
      ctx.fillStyle = '#7AE582'
      drawRoundedRect(ctx, 76, heroY, W - 152, heroH, 38)
      ctx.fill()

      // Dekorasi garis miring tegas di pojok kanan kartu Hero
      ctx.save()
      drawRoundedRect(ctx, 76, heroY, W - 152, heroH, 38)
      ctx.clip()
      ctx.fillStyle = 'rgba(15, 23, 42, 0.08)'
      ctx.beginPath()
      ctx.arc(W - 120, heroY + 60, 210, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(W - 40, heroY + 320, 150, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()

      ctx.textAlign = 'left'
      ctx.fillStyle = '#0F172A'
      ctx.font = '900 24px system-ui, -apple-system, sans-serif'
      ctx.fillText('TOTAL KEHADIRAN & DISIPLIN', 118, heroY + 66)

      // Angka Hero Raksasa
      ctx.font = '900 154px system-ui, -apple-system, sans-serif'
      const hadirNumStr = String(streakStats.totalHadir)
      ctx.fillText(hadirNumStr, 114, heroY + 224)
      const numW = ctx.measureText(hadirNumStr).width
      ctx.font = '900 44px system-ui, -apple-system, sans-serif'
      ctx.fillText('HARI', 132 + numW, heroY + 188)
      ctx.font = '800 28px system-ui, -apple-system, sans-serif'
      ctx.fillText(`${onTimePct}% tepat waktu`, 132 + numW, heroY + 226)

      // 2 Highlight Dark Pills di bagian bawah Hero Card
      const subPillY = heroY + 278
      ctx.fillStyle = '#0F172A'
      drawRoundedRect(ctx, 116, subPillY, 396, 66, 20)
      ctx.fill()
      ctx.fillStyle = '#7AE582'
      ctx.font = '800 25px system-ui, -apple-system, sans-serif'
      ctx.fillText(`🔥  Rekor Streak: ${streakStats.longestStreak} Hari`, 144, subPillY + 42)

      ctx.fillStyle = '#0F172A'
      drawRoundedRect(ctx, 530, subPillY, 430, 66, 20)
      ctx.fill()
      ctx.fillStyle = '#7CD4FD'
      ctx.font = '800 25px system-ui, -apple-system, sans-serif'
      const earlyLabel = streakStats.earliestCheckin
        ? `🌅  Terpagi: ${streakStats.earliestCheckin.waktu} WIB`
        : `🌅  Early Bird: ${streakStats.earlyBirdCount}×`
      ctx.fillText(earlyLabel, 558, subPillY + 42)

      // 5. ASYMMETRIC COLOR-BLOCK BENTO ROW (Vibrant Sky Blue & Coral Orange — Tidak ada kartu "Belum ada" yang sedih!)
      const bentoY = heroY + heroH + 34
      const bentoH = 266
      const leftCardW = 446
      const rightCardW = 446

      // Kartu Kiri: Sky Blue (#7CD4FD) -> Poin Positif ATAU Early Bird
      const showPointsFocus = totalPositifPoin > 0 || nilai100Count > 0
      ctx.fillStyle = '#7CD4FD'
      drawRoundedRect(ctx, 76, bentoY, leftCardW, bentoH, 34)
      ctx.fill()
      ctx.fillStyle = '#0F172A'
      ctx.textAlign = 'left'
      ctx.font = '900 22px system-ui, -apple-system, sans-serif'
      ctx.fillText(showPointsFocus ? 'POIN POSITIF' : 'PEJUANG PAGI', 112, bentoY + 60)

      ctx.font = '900 84px system-ui, -apple-system, sans-serif'
      ctx.fillText(showPointsFocus ? `+${totalPositifPoin}` : `${streakStats.earlyBirdCount}×`, 112, bentoY + 160)

      ctx.font = '800 25px system-ui, -apple-system, sans-serif'
      ctx.fillText(
        showPointsFocus ? `${nilai100Count}× nilai 100 asesmen` : 'Datang sebelum 06:40 WIB',
        112,
        bentoY + 218
      )

      // Kartu Kanan: Coral Orange (#FF9248) -> Mapel Terkuat (kalau ada) ATAU Streak Aktif
      ctx.fillStyle = '#FF9248'
      drawRoundedRect(ctx, 76 + leftCardW + 36, bentoY, rightCardW, bentoH, 34)
      ctx.fill()
      ctx.fillStyle = '#0F172A'
      const rx = 76 + leftCardW + 36 + 36
      ctx.font = '900 22px system-ui, -apple-system, sans-serif'
      ctx.fillText(topMapel ? 'MAPEL TERKUAT' : 'STREAK AKTIF', rx, bentoY + 60)

      if (topMapel) {
        ctx.font = '900 44px system-ui, -apple-system, sans-serif'
        const mapelLines = wrapWords(ctx, topMapel.nama, rightCardW - 72, 2)
        mapelLines.forEach((ln, i) => ctx.fillText(ln, rx, bentoY + 124 + i * 48))
        ctx.font = '800 25px system-ui, -apple-system, sans-serif'
        ctx.fillText(`Rata-rata ${topMapel.avg}`, rx, bentoY + 226)
      } else {
        ctx.font = '900 84px system-ui, -apple-system, sans-serif'
        ctx.fillText(`${streakStats.currentStreak}`, rx, bentoY + 160)
        ctx.font = '800 25px system-ui, -apple-system, sans-serif'
        ctx.fillText('Hari tepat waktu beruntun', rx, bentoY + 218)
      }

      // 6. KARTU LENCANA (Pill-Tag Flow Wrapping — TIDAK PERNAH memotong kata seperti "E / arly Bird"!)
      const badgeBoxY = bentoY + bentoH + 34
      const badgeBoxH = 278
      ctx.fillStyle = '#16213E'
      drawRoundedRect(ctx, 76, badgeBoxY, W - 152, badgeBoxH, 34)
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.1)'
      ctx.lineWidth = 2
      drawRoundedRect(ctx, 76, badgeBoxY, W - 152, badgeBoxH, 34)
      ctx.stroke()

      ctx.textAlign = 'left'
      ctx.fillStyle = '#94A3B8'
      ctx.font = '900 22px system-ui, -apple-system, sans-serif'
      ctx.fillText(`KOLEKSI LENCANA TERBUKA  (${unlockedBadges.length}/6)`, 114, badgeBoxY + 58)

      if (unlockedBadges.length === 0) {
        ctx.fillStyle = '#E2E8F0'
        ctx.font = '700 28px system-ui, -apple-system, sans-serif'
        ctx.fillText('Terus semangat hadir & berprestasi untuk buka lencanamu!', 114, badgeBoxY + 146)
      } else {
        let px = 114
        let py = badgeBoxY + 92
        const maxRowX = W - 114
        const pillColors = ['#7AE582', '#7CD4FD', '#FF9248', '#E94560', '#F9F7F7', '#7AE582']
        const pillFgs = ['#0F172A', '#0F172A', '#0F172A', '#F9F7F7', '#0F172A', '#0F172A']

        ctx.font = '800 24px system-ui, -apple-system, sans-serif'
        unlockedBadges.forEach((b, idx) => {
          const label = `${b.icon} ${b.name}`
          const pillW = Math.ceil(ctx.measureText(label).width) + 38
          if (px + pillW > maxRowX) {
            px = 114
            py += 72
          }
          ctx.fillStyle = pillColors[idx % pillColors.length]
          drawRoundedRect(ctx, px, py, pillW, 54, 18)
          ctx.fill()

          ctx.fillStyle = pillFgs[idx % pillFgs.length]
          ctx.textAlign = 'center'
          ctx.fillText(label, px + pillW / 2, py + 35)
          ctx.textAlign = 'left'
          px += pillW + 14
        })
      }

      // 7. KARTU BAWAH: JEJAK MOOD & MOTIVASI + MINI POLAROID SELFIE (jika ada!)
      const bottomBoxY = badgeBoxY + badgeBoxH + 34
      const bottomBoxH = 264
      ctx.fillStyle = '#0F3460'
      drawRoundedRect(ctx, 76, bottomBoxY, W - 152, bottomBoxH, 34)
      ctx.fill()

      const hasThumbs = validThumbs.length > 0
      const textRightLimit = hasThumbs ? 620 : W - 152

      ctx.textAlign = 'left'
      ctx.fillStyle = '#7CD4FD'
      ctx.font = '900 22px system-ui, -apple-system, sans-serif'
      ctx.fillText('WARNA HARIMU', 114, bottomBoxY + 58)

      ctx.fillStyle = '#FFFFFF'
      ctx.font = '800 32px system-ui, -apple-system, sans-serif'
      const moodLine = topMood
        ? `${topMood.emoji}  ${topMood.label}`
        : persona.sub
      const wrappedMood = wrapWords(ctx, moodLine, textRightLimit - 114, 2)
      wrappedMood.forEach((ln, idx) => ctx.fillText(ln, 114, bottomBoxY + 114 + idx * 42))

      ctx.fillStyle = '#CBD5E1'
      ctx.font = '700 24px system-ui, -apple-system, sans-serif'
      const secondLine = topMood
        ? `Mood tersering (${moodCount}× check-in)`
        : `Julukan: ${persona.tag}`
      ctx.fillText(secondLine, 114, bottomBoxY + 194)

      ctx.fillStyle = '#7AE582'
      ctx.font = '800 24px system-ui, -apple-system, sans-serif'
      ctx.fillText(
        approvedMotivasiCount > 0
          ? `✍️ ${approvedMotivasiCount} motivasi tayang  •  ♥ ${totalMotivasiLikes}`
          : `📸 ${selfies.length} momen selfie presensi`,
        114,
        bottomBoxY + 232
      )

      // Mini Polaroid Selfie Strip di kanan kartu bawah (keren banget di WA Status!)
      if (hasThumbs) {
        validThumbs.slice(0, 3).forEach((thumbImg, idx) => {
          const size = 112
          const tx = W - 114 - (validThumbs.length - idx) * 102
          const ty = bottomBoxY + 76 + (idx % 2 === 0 ? -8 : 10)
          ctx.save()
          ctx.translate(tx + size / 2, ty + size / 2)
          ctx.rotate((idx - 1) * 0.08)
          ctx.fillStyle = '#FFFFFF'
          drawRoundedRect(ctx, -size / 2 - 6, -size / 2 - 6, size + 12, size + 12, 22)
          ctx.fill()
          drawRoundedRect(ctx, -size / 2, -size / 2, size, size, 16)
          ctx.clip()
          drawCoverImage(ctx, thumbImg, -size / 2, -size / 2, size, size)
          ctx.restore()
        })
      }

      // 8. Footer Branding Crisp (atau Pesan Khusus Sekolah jika diisi Admin)
      ctx.textAlign = 'center'
      if (schoolMessage && schoolMessage.trim()) {
        ctx.fillStyle = '#7AE582'
        ctx.font = '800 24px system-ui, -apple-system, sans-serif'
        const msgLine = wrapWords(ctx, `“${schoolMessage.trim()}”`, W - 160, 1)[0]
        ctx.fillText(msgLine, W / 2, H - 102)

        ctx.fillStyle = '#94A3B8'
        ctx.font = '700 22px system-ui, -apple-system, sans-serif'
        ctx.fillText(`— ${schoolSigner || 'SMP Budi Mulia Jakarta'}  •  eBudiMulia`, W / 2, H - 56)
      } else {
        ctx.fillStyle = '#F9F7F7'
        ctx.font = '800 26px system-ui, -apple-system, sans-serif'
        ctx.fillText('eBudiMulia  •  Budi Mulia Space', W / 2, H - 96)

        ctx.fillStyle = '#94A3B8'
        ctx.font = '600 22px system-ui, -apple-system, sans-serif'
        ctx.fillText('SMP Budi Mulia Jakarta — Cerdas Berkualitas', W / 2, H - 56)
      }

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
        style={{ backgroundColor: '#0D1326', color: '#F9F7F7' }}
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

        {/* Slide Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 flex flex-col">
          <div className="my-auto py-1">
            {/* SLIDE 1: COVER + JULUKAN */}
            {slideIdx === 0 && (
              <div className="space-y-4 animate-fade-in">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-[#7CD4FD]">
                    {taNama}
                  </p>
                  <h2 className="text-3xl font-black leading-tight text-white">
                    Halo, {nama.split(' ')[0]}!
                  </h2>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Ini rangkuman perjalanan kerenmu di <strong className="text-white">SMP Budi Mulia Jakarta</strong>.
                  </p>
                </div>

                {/* Persona Stamp */}
                <div
                  style={{ backgroundColor: persona.color, color: persona.fg }}
                  className="p-4 rounded-2xl space-y-1"
                >
                  <span className="text-[10px] font-black uppercase tracking-widest opacity-75 block">
                    JULUKANMU TAHUN INI
                  </span>
                  <p className="text-2xl font-black tracking-tight leading-tight">
                    ★ {persona.title}
                  </p>
                  <p className="text-xs font-bold opacity-85">{persona.sub}</p>
                </div>

                {/* Big Attendance Box */}
                <div className="p-4 rounded-2xl border border-slate-700 flex items-center justify-between gap-3" style={{ backgroundColor: '#16213E' }}>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Total Kehadiran
                    </span>
                    <p className="text-4xl font-black text-[#7AE582] tabular-nums leading-none mt-1">
                      {streakStats.totalHadir} <span className="text-base font-bold text-white">Hari</span>
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="px-2.5 py-1 rounded-lg bg-[#0F3460] text-[#7CD4FD] text-xs font-extrabold">
                      Kelas {kelas}
                    </span>
                    <p className="text-[11px] text-slate-300 mt-1.5 font-semibold">
                      {onTimePct}% tepat waktu
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* SLIDE 2: PEJUANG PAGI & STREAK */}
            {slideIdx === 1 && (
              <div className="space-y-4 animate-fade-in">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-[#7AE582]">
                    Pejuang Pagi
                  </p>
                  <h2 className="text-2xl font-black text-white mt-0.5 leading-tight">
                    Disiplinmu Patut Diacungi Jempol!
                  </h2>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-4 rounded-2xl" style={{ backgroundColor: '#7AE582', color: '#0F172A' }}>
                    <p className="text-[10px] font-black uppercase tracking-wider opacity-75">Rekor Streak</p>
                    <p className="text-3xl font-black mt-1 tabular-nums">
                      🔥 {streakStats.longestStreak}
                    </p>
                    <p className="text-[11px] font-bold opacity-80 mt-0.5">Hari beruntun</p>
                  </div>

                  <div className="p-4 rounded-2xl" style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }}>
                    <p className="text-[10px] font-black uppercase tracking-wider opacity-75">Datang Terpagi</p>
                    <p className="text-3xl font-black mt-1 tabular-nums">
                      {streakStats.earliestCheckin ? streakStats.earliestCheckin.waktu : '--:--'}
                    </p>
                    <p className="text-[11px] font-bold opacity-80 mt-0.5">
                      {streakStats.earliestCheckin ? formatShortDate(streakStats.earliestCheckin.tanggal) : 'Belum tercatat'}
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-2xl border border-slate-700 space-y-2" style={{ backgroundColor: '#16213E' }}>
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

            {/* SLIDE 3: PRESTASI, POIN & LENCANA */}
            {slideIdx === 2 && (
              <div className="space-y-4 animate-fade-in">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-[#FF9248]">
                    Prestasi &amp; Lencana
                  </p>
                  <h2 className="text-2xl font-black text-white mt-0.5 leading-tight">
                    Langkah Nyata Menuju Hebat!
                  </h2>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-4 rounded-2xl" style={{ backgroundColor: '#16213E' }}>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Poin Positif</p>
                    <p className="text-3xl font-black text-[#7AE582] mt-1 tabular-nums">
                      +{totalPositifPoin}
                    </p>
                    <p className="text-[11px] text-slate-300 mt-0.5">Penghargaan tahun ini</p>
                  </div>
                  <div className="p-4 rounded-2xl" style={{ backgroundColor: '#FF9248', color: '#0F172A' }}>
                    <p className="text-[10px] font-black uppercase tracking-wider opacity-75">Nilai 100</p>
                    <p className="text-3xl font-black mt-1 tabular-nums">
                      {nilai100Count}×
                    </p>
                    <p className="text-[11px] font-bold opacity-80 mt-0.5">Nilai sempurna</p>
                  </div>
                </div>

                {topMapel && (
                  <div className="p-4 rounded-2xl border border-slate-700 space-y-0.5" style={{ backgroundColor: '#0F3460' }}>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                      Mata Pelajaran Terkuatmu
                    </span>
                    <p className="text-lg font-black text-white">{topMapel.nama}</p>
                    <p className="text-xs font-bold text-[#7AE582]">
                      Rata-rata {topMapel.avg} ({topMapel.count} penilaian)
                    </p>
                  </div>
                )}

                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Lencana Terbuka ({unlockedBadges.length}/6)
                  </p>
                  {unlockedBadges.length === 0 ? (
                    <p className="text-xs text-slate-400">Terus tingkatkan kehadiran &amp; prestasi untuk membuka lencana pertamamu!</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {unlockedBadges.map(b => (
                        <span
                          key={b.id}
                          style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                          className="px-2.5 py-1 rounded-xl text-xs font-extrabold"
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
              <div className="space-y-4 animate-fade-in">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-[#7CD4FD]">
                    Warna Harimu
                  </p>
                  <h2 className="text-2xl font-black text-white mt-0.5 leading-tight">
                    Mood &amp; Suara Inspirasimu
                  </h2>
                </div>

                <div className="p-4 rounded-2xl border border-slate-700 space-y-2" style={{ backgroundColor: '#16213E' }}>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Mood Paling Sering Kamu Rasakan
                  </span>
                  {topMood ? (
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
                  ) : (
                    <p className="text-xs text-slate-300">
                      Yuk rutin isi Check-in Mood Pagi di Budi Mulia Space agar rangkuman moodmu muncul di sini!
                    </p>
                  )}
                </div>

                <div className="p-4 rounded-2xl border border-slate-700 space-y-2" style={{ backgroundColor: '#0F3460' }}>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                    Kontribusi Motivasi Harian
                  </span>
                  <div className="flex items-baseline gap-5">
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

            {/* SLIDE 5: VIDEO TIMELAPSE SELFIE PRESENSI + PESAN SEKOLAH + SIMPAN POSTER */}
            {slideIdx === 4 && (
              <div className="space-y-3.5 animate-fade-in">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-[#7AE582]">
                    Momen Spesial
                  </p>
                  <h2 className="text-xl font-black text-white mt-0.5 leading-tight">
                    {allowVideo ? 'Video Timelapse & Poster Wrapped' : 'Simpan Poster Wrapped Kamu'}
                  </h2>
                </div>

                {schoolMessage && schoolMessage.trim() && (
                  <div className="p-3.5 rounded-2xl border border-slate-700 space-y-1" style={{ backgroundColor: '#0F3460' }}>
                    <p className="text-xs font-semibold text-white leading-relaxed">
                      &ldquo;{schoolMessage.trim()}&rdquo;
                    </p>
                    <p className="text-[10px] font-extrabold text-[#7AE582]">
                      — {schoolSigner || 'SMP Budi Mulia Jakarta'}
                    </p>
                  </div>
                )}

                {allowVideo && (
                  selfies.length === 0 ? (
                    <div className="p-4 rounded-2xl border border-slate-700 text-center space-y-1.5" style={{ backgroundColor: '#16213E' }}>
                      <p className="text-xs font-bold text-white">Belum Ada Foto Selfie Presensi</p>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        Setiap presensi masuk dengan selfie otomatis terkumpul di sini untuk dijadikan video timelapse!
                      </p>
                    </div>
                  ) : generatedVideo ? (
                    <div className="space-y-2.5">
                      <div className="rounded-2xl overflow-hidden border border-slate-700 bg-black flex items-center justify-center max-h-[240px]">
                        <video
                          src={generatedVideo.url}
                          controls
                          playsInline
                          autoPlay
                          loop
                          className="max-h-[240px] w-auto object-contain"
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
                          Download (.{generatedVideo.ext})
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
                    <div className="space-y-2.5">
                      <div className="relative rounded-2xl overflow-hidden border border-slate-700 bg-slate-950 aspect-square max-h-[200px] mx-auto w-full max-w-[220px] flex items-center justify-center">
                        {activeSelfie && (
                          <img
                            src={activeSelfie.url}
                            alt={activeSelfie.tanggal}
                            className="w-full h-full object-cover"
                          />
                        )}
                        <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1.5">
                          <span className="px-2 py-0.5 rounded-lg bg-black/75 text-white text-[10px] font-bold">
                            {formatShortDate(activeSelfie?.tanggal)}{activeSelfie?.waktu ? ` • ${activeSelfie.waktu}` : ''}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-lg bg-black/75 text-[#7AE582] text-[10px] font-extrabold tabular-nums">
                            {playerIdx + 1}/{selfies.length}
                          </span>
                        </div>
                        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPlayerPlaying(p => !p)}
                            className="px-2.5 py-1 rounded-lg bg-black/75 hover:bg-black text-white text-[10px] font-bold cursor-pointer"
                          >
                            {playerPlaying ? '⏸ Jeda' : '▶ Putar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPlayerSpeed(s => (s === 280 ? 150 : 280))}
                            className="px-2 py-1 rounded-lg bg-black/75 hover:bg-black text-white text-[10px] font-bold cursor-pointer"
                          >
                            {playerSpeed === 150 ? '2×' : '1×'}
                          </button>
                        </div>
                      </div>

                      {renderingVideo ? (
                        <div className="p-3 rounded-xl border border-slate-700 space-y-1.5" style={{ backgroundColor: '#16213E' }}>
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
                  )
                )}

                <button
                  type="button"
                  disabled={savingPoster || renderingVideo}
                  onClick={handleDownloadPosterPng}
                  style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }}
                  className="w-full py-2.5 px-4 rounded-xl text-xs font-extrabold hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-40"
                >
                  {savingPoster ? 'Membuat Poster PNG...' : '📸 Simpan Poster Wrapped (Story PNG)'}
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
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-30 text-white text-xs font-bold cursor-pointer disabled:cursor-not-allowed"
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
