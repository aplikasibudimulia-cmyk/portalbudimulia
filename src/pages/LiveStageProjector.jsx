import { useEffect, useRef, useState } from 'react'
import LiveStageCanvas from '../components/LiveStageCanvas'

const CHANNEL_NAME = 'ebm_live_stage_v1'

const isSafeMediaUrl = (url) => {
  if (!url || typeof url !== 'string') return false
  const s = url.trim()
  return (
    s.startsWith('/') ||
    s.startsWith('https://') ||
    s.startsWith('http://') ||
    s.startsWith('data:image/') ||
    s.startsWith('data:video/') ||
    s.startsWith('blob:')
  )
}

const sanitizeSlideUrls = (slide) => {
  if (!slide || typeof slide !== 'object') return slide
  const next = { ...slide }
  if (next.photoUrl && !isSafeMediaUrl(next.photoUrl)) next.photoUrl = ''
  if (next.mediaUrl && !isSafeMediaUrl(next.mediaUrl)) next.mediaUrl = ''
  if (Array.isArray(next.champions)) {
    next.champions = next.champions.map((c) => ({
      ...c,
      photoUrl: isSafeMediaUrl(c?.photoUrl) ? c.photoUrl : ''
    }))
  }
  return next
}

export default function LiveStageProjector() {
  const [stageState, setStageState] = useState({
    slide: null,
    liveKey: 0,
    stageTheme: 'gala-gold',
    transitionType: 'fade',
    transitionMs: 450,
    backgroundMode: 'animated-gold',
    schoolName: 'SMP BUDI MULIA JAKARTA',
    semesterLabel: 'Semester Ganjil 2026/2027',
    logoUrl: '/logo_budimulia_transparent.png',
    standby: false,
    standbyConfig: null,
    lowerThird: null,
    confettiKey: 0,
    blackout: false
  })
  const [customVideoUrl, setCustomVideoUrl] = useState('')
  const [slideMediaUrls, setSlideMediaUrls] = useState({})
  const [isFullscreen, setIsFullscreen] = useState(false)

  const videoUrlRef = useRef('')
  const slideMediaUrlsRef = useRef({})

  useEffect(() => {
    document.title = 'Layar Proyektor • Live Stage Apresiasi eBudimulia'
    const channel = new window.BroadcastChannel(CHANNEL_NAME)

    channel.onmessage = (event) => {
      const msg = event.data
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'STAGE_STATE' && msg.payload) {
        const safePayload = {
          ...msg.payload,
          slide: sanitizeSlideUrls(msg.payload.slide),
          logoUrl: isSafeMediaUrl(msg.payload.logoUrl) ? msg.payload.logoUrl : '/logo_budimulia_transparent.png'
        }
        setStageState((prev) => ({ ...prev, ...safePayload }))
      } else if (msg.type === 'VIDEO_BLOB' && msg.blob) {
        try {
          if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current)
          const nextUrl = URL.createObjectURL(msg.blob)
          videoUrlRef.current = nextUrl
          setCustomVideoUrl(nextUrl)
        } catch (err) {
          console.warn('Gagal memuat video background di layar proyektor:', err)
        }
      } else if (msg.type === 'SLIDE_MEDIA_BLOB' && msg.slideId && msg.blob) {
        try {
          if (slideMediaUrlsRef.current[msg.slideId]) {
            URL.revokeObjectURL(slideMediaUrlsRef.current[msg.slideId])
          }
          const nextUrl = URL.createObjectURL(msg.blob)
          slideMediaUrlsRef.current[msg.slideId] = nextUrl
          setSlideMediaUrls((prev) => ({ ...prev, [msg.slideId]: nextUrl }))
        } catch (err) {
          console.warn('Gagal memuat media slide di layar proyektor:', err)
        }
      } else if (msg.type === 'TRIGGER_CONFETTI') {
        setStageState((prev) => ({ ...prev, confettiKey: Date.now() }))
      } else if (msg.type === 'PING') {
        channel.postMessage({ type: 'PROJECTOR_PONG' })
      }
    }

    // Minta state terbaru dari jendela Operator begitu proyektor terbuka
    channel.postMessage({ type: 'PROJECTOR_READY' })

    const heartbeat = setInterval(() => {
      channel.postMessage({ type: 'PROJECTOR_PONG' })
    }, 3000)

    return () => {
      clearInterval(heartbeat)
      channel.postMessage({ type: 'PROJECTOR_CLOSED' })
      channel.close()
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current)
      Object.values(slideMediaUrlsRef.current).forEach((u) => {
        try { URL.revokeObjectURL(u) } catch {}
      })
    }
  }, [])

  const enterFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen()
      }
    } catch {
      // Browser keamanan mensyaratkan 1 klik user jika auto-fullscreen diblokir
    }
  }

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    // Coba langsung masuk Fullscreen saat tab terbuka (jika diizinkan browser)
    enterFullscreen()

    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    const onKeyDown = (e) => {
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        toggleFullscreen()
      }
    }

    document.addEventListener('fullscreenchange', onFsChange)
    window.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const effectiveSlide =
    stageState.slide?.type === 'media' && slideMediaUrls[stageState.slide.id]
      ? { ...stageState.slide, mediaUrl: slideMediaUrls[stageState.slide.id] }
      : stageState.slide

  return (
    <div
      onClick={() => {
        if (!document.fullscreenElement) enterFullscreen()
      }}
      onDoubleClick={toggleFullscreen}
      className="fixed inset-0 bg-black overflow-hidden"
      style={{ cursor: isFullscreen ? 'none' : 'default' }}
    >
      <LiveStageCanvas
        slide={effectiveSlide}
        liveKey={stageState.liveKey}
        stageTheme={stageState.stageTheme}
        transitionType={stageState.transitionType}
        transitionMs={stageState.transitionMs}
        backgroundMode={stageState.backgroundMode}
        customVideoUrl={customVideoUrl}
        schoolName={stageState.schoolName}
        semesterLabel={stageState.semesterLabel}
        logoUrl={stageState.logoUrl}
        standby={stageState.standby}
        standbyConfig={stageState.standbyConfig}
        lowerThird={stageState.lowerThird}
        animateEntrance={true}
        allowMediaAudio={false}
        confettiKey={stageState.confettiKey}
        blackout={stageState.blackout}
      />
    </div>
  )
}
