import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval'
import {
  IconArrowsExchange,
  IconBook,
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronUp,
  IconColorFilter,
  IconConfetti,
  IconDeviceFloppy,
  IconEdit,
  IconExternalLink,
  IconEyeOff,
  IconFlag,
  IconLayoutBottombar,
  IconMaximize,
  IconMicrophone,
  IconMusic,
  IconPalette,
  IconPhotoPlus,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlus,
  IconPresentation,
  IconRefresh,
  IconRepeat,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconTrophy,
  IconUpload,
  IconVideo,
  IconVolume,
  IconVolume2,
  IconVolumeOff,
  IconX
} from '@tabler/icons-react'
import { supabase } from '../supabaseClient'
import LiveStageCanvas, { STAGE_FONT_OPTIONS, STAGE_THEMES } from './LiveStageCanvas'
import { isDefaultExcludedMapel } from '../utils/apresiasiPptExport'

const CHANNEL_NAME = 'ebm_live_stage_v1'
const STORAGE_SPEAKERS_KEY = 'ebm_live_stage_speakers_v2'
const STORAGE_LIBRARY_KEY = 'ebm_live_stage_library_v2'
const STORAGE_TEXTS_KEY = 'ebm_live_stage_texts_v2'
const STORAGE_OVERRIDES_KEY = 'ebm_live_stage_overrides_v2'
const STORAGE_META_KEY = 'ebm_live_stage_meta_v2'
const STORAGE_AUDIO_LINKS_KEY = 'ebm_live_stage_audio_links_v1'
const STORAGE_SCENE_ORDER_KEY = 'ebm_live_stage_scene_order_v1'
const STORAGE_CUSTOM_SCENES_META_KEY = 'ebm_live_stage_custom_scenes_meta_v1'
const STORAGE_EXTRA_SLIDES_KEY = 'ebm_live_stage_extra_slides_v1'
const STORAGE_STANDBY_CONFIG_KEY = 'ebm_live_stage_standby_config_v1'
const STORAGE_STANDBY_SCENE_KEY = 'ebm_live_stage_standby_scene_v1'
const IDB_AUDIO_TRACKS_KEY = 'ebm_live_stage_audio_tracks_idb_v1'
const IDB_BG_VIDEO_KEY = 'ebm_live_stage_bg_video_idb_v1'
const IDB_CUSTOM_SCENES_KEY = 'ebm_live_stage_custom_scenes_idb_v1'
const IDB_SLIDE_BLOB_PREFIX = 'ebm_live_stage_slide_blob_v1_'
const DEFAULT_SCENE_ORDER = ['cover', 'sambutan', 'akademik', 'perpustakaan', 'closing']

const fmtAudioTime = (sec) => {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

const parseStartTimeInput = (raw) => {
  const s = String(raw || '').trim()
  if (!s) return 0
  if (s.includes(':')) {
    const parts = s.split(':').map((p) => Number(p))
    if (parts.length === 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      return Math.max(0, parts[0] * 60 + parts[1])
    }
  }
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

const DEFAULT_SPEAKERS = [
  {
    id: 'spk-1',
    name: 'SEPTIAN RUSWADI, S.Pd',
    jabatan: 'Kepala Sekolah',
    roleLabel: 'SAMBUTAN KEPALA SEKOLAH',
    eyebrow: 'SAMBUTAN KEPALA SEKOLAH • SMP BUDI MULIA',
    photoUrl: ''
  },
  {
    id: 'spk-2',
    name: 'THERESIA',
    jabatan: 'Wakil Kepala Sekolah Bidang Kurikulum',
    roleLabel: 'SAMBUTAN WAKA KURIKULUM',
    eyebrow: 'SAMBUTAN WAKA KURIKULUM • SMP BUDI MULIA',
    photoUrl: ''
  }
]

const DEFAULT_LIBRARY_AWARDS = [
  {
    id: 'lib-1',
    name: 'PENERIMA APRESIASI PERPUSTAKAAN',
    kelas: '7A',
    awardLabel: 'Sahabat Perpustakaan 1',
    statsLine: 'Kategori Kunjungan & Literasi Teraktif',
    nisn: '',
    photoUrl: ''
  }
]

const DEFAULT_TEXTS = {
  coverTitle: 'APRESIASI MURID\nBERPRESTASI',
  coverMotto: '"Meraih Prestasi, Membangun Karakter Mulia"',
  libraryDividerEyebrow: 'PENGHARGAAN LITERASI',
  libraryDividerTitle: 'APRESIASI PERPUSTAKAAN',
  libraryDividerRange: 'SAHABAT LITERASI',
  closingEyebrow: 'TERIMA KASIH & APRESIASI SETINGGI-TINGGINYA',
  closingTitle: 'SELAMAT & SUKSES',
  closingSubtitle: 'Teruslah bertumbuh, berkarya, berprestasi, dan menjadi teladan.'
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

const buildPortraitUrl = (url) => {
  if (!url) return ''
  if (url.includes('/upload/')) {
    return url.replace('/upload/', '/upload/w_600,h_600,c_fill,g_face,q_auto:good,f_jpg/')
  }
  return url
}

const parseEkskulVal = (raw) => {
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

const compareForAward = (a, b, rankConfig) => {
  const avgDiff = (b.avgScore ?? -1) - (a.avgScore ?? -1)
  if (avgDiff !== 0) return avgDiff
  const totalDiff = (b.totalScore ?? -1) - (a.totalScore ?? -1)
  if (totalDiff !== 0) return totalDiff
  const order = Array.isArray(rankConfig?.order) ? rankConfig.order : ['poin', 'presensi', 'ekskul']
  const enabled = rankConfig?.enabled || { poin: true, presensi: true, ekskul: true }
  for (const key of order) {
    if (!enabled[key]) continue
    if (key === 'poin') {
      const d = (b.totalPoin ?? -9999) - (a.totalPoin ?? -9999)
      if (d !== 0) return d
    } else if (key === 'presensi') {
      const pa = (Number(a.alpha) || 0) * 10000 + (Number(a.izin) || 0) * 100 + (Number(a.sakit) || 0)
      const pb = (Number(b.alpha) || 0) * 10000 + (Number(b.izin) || 0) * 100 + (Number(b.sakit) || 0)
      if (pa !== pb) return pa - pb
    } else if (key === 'ekskul') {
      const ea = parseEkskulVal(a.ekskulDetail?.pramuka) + parseEkskulVal(a.ekskulDetail?.utamaNilai)
      const eb = parseEkskulVal(b.ekskulDetail?.pramuka) + parseEkskulVal(b.ekskulDetail?.utamaNilai)
      if (eb !== ea) return eb - ea
    }
  }
  return String(a.nama || '').localeCompare(String(b.nama || ''), 'id')
}

export default function LiveStageStudioModal({
  open,
  onClose,
  dataset,
  activeTa,
  decimalPlaces = 2,
  rankConfig,
  initialSchoolName = 'SMP BUDI MULIA JAKARTA',
  initialSemesterLabel = 'Semester Ganjil 2026/2027'
}) {
  const [schoolName, setSchoolName] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_META_KEY) || 'null')
      if (saved?.schoolName) return saved.schoolName
    } catch {}
    return initialSchoolName
  })
  const [semesterLabel, setSemesterLabel] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_META_KEY) || 'null')
      if (saved?.semesterLabel) return saved.semesterLabel
    } catch {}
    return initialSemesterLabel
  })
  const [customTexts, setCustomTexts] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_TEXTS_KEY) || 'null')
      if (saved && typeof saved === 'object') return { ...DEFAULT_TEXTS, ...saved }
    } catch {}
    return DEFAULT_TEXTS
  })
  // Per-slide custom text & photo overrides (persisted permanently in localStorage)
  const [slideOverrides, setSlideOverrides] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_OVERRIDES_KEY) || 'null')
      if (saved && typeof saved === 'object') return saved
    } catch {}
    return {}
  })
  const [saveFeedback, setSaveFeedback] = useState('')

  const [photoUrlByNisn, setPhotoUrlByNisn] = useState({})
  const [photosLoading, setPhotosLoading] = useState(false)
  const [guruList, setGuruList] = useState([])

  const [speakers, setSpeakers] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_SPEAKERS_KEY) || 'null')
      if (Array.isArray(saved) && saved.length > 0) return saved
    } catch {}
    return DEFAULT_SPEAKERS
  })
  const [libraryAwards, setLibraryAwards] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_LIBRARY_KEY) || 'null')
      if (Array.isArray(saved) && saved.length > 0) return saved
    } catch {}
    return DEFAULT_LIBRARY_AWARDS
  })
  const [customScenes, setCustomScenes] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_CUSTOM_SCENES_META_KEY) || 'null')
      if (Array.isArray(saved) && saved.length > 0) return saved
    } catch {}
    return []
  })
  // Extra slides (Slide Judul / Video / Gambar) yang ditambahkan ke scene bawaan manapun
  const [extraSceneSlides, setExtraSceneSlides] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_EXTRA_SLIDES_KEY) || 'null')
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved
    } catch {}
    return {}
  })
  const [sceneOrder, setSceneOrder] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_SCENE_ORDER_KEY) || 'null')
      if (Array.isArray(saved) && saved.length > 0) return saved
    } catch {}
    return DEFAULT_SCENE_ORDER
  })
  const [addingSceneOpen, setAddingSceneOpen] = useState(false)
  const [newSceneName, setNewSceneName] = useState('')
  const [confirmDialog, setConfirmDialog] = useState(null) // { title, message, onConfirm }
  const customSlideBlobsRef = useRef({}) // { [slideId]: Blob } untuk video/gambar di scene custom
  const fadeOutActiveAudioRef = useRef(null)

  const requestDeleteConfirm = useCallback((title, message, onConfirm) => {
    setConfirmDialog({ title, message, onConfirm })
  }, [])

  // Broadcast Studio State
  const [activeSceneId, setActiveSceneId] = useState('cover')
  const [previewSlideId, setPreviewSlideId] = useState('cover-main')
  const [programSlide, setProgramSlide] = useState(null)
  const [liveKey, setLiveKey] = useState(1)
  const [confettiKey, setConfettiKey] = useState(0)
  const [blackout, setBlackout] = useState(false)

  const [transitionType, setTransitionType] = useState('fade')
  const [transitionMs, setTransitionMs] = useState(450)
  const [autoLive, setAutoLive] = useState(false)
  const [stageTheme, setStageTheme] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_META_KEY) || 'null')
      if (saved?.stageTheme && STAGE_THEMES[saved.stageTheme]) return saved.stageTheme
    } catch {}
    return 'gala-gold'
  })

  const [backgroundMode, setBackgroundMode] = useState('animated-gold')
  const [customVideoUrl, setCustomVideoUrl] = useState('')
  const [customVideoName, setCustomVideoName] = useState('')
  const customVideoBlobRef = useRef(null)

  const [projectorConnected, setProjectorConnected] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [inspectorTab, setInspectorTab] = useState('slide') // 'slide' | 'audio' | 'overlay'
  const [gradeFilter, setGradeFilter] = useState('ALL')
  const [librarySearch, setLibrarySearch] = useState('')

  // TV Broadcast Overlays: Standby Logo Hold & Lower-Third Pengumuman
  const [standby, setStandby] = useState(false)
  const [standbySceneId, setStandbySceneId] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_STANDBY_SCENE_KEY) || ''
    } catch {}
    return ''
  })
  const [standbyConfig, setStandbyConfig] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_STANDBY_CONFIG_KEY) || 'null')
      if (saved && typeof saved === 'object') return saved
    } catch {}
    return {
      title: '',
      subtitle: '',
      note: '',
      showLogo: true,
      fontFamily: '',
      textScale: 100
    }
  })
  const [lowerThird, setLowerThird] = useState({
    visible: false,
    title: 'INFORMASI ACARA',
    subtitle: 'Dimohon para penerima penghargaan bersiap di sisi kiri panggung.'
  })

  // Exclusive Broadcast Audio Playlist (1 audio aktif pada satu waktu — nol saling menimpa!)
  const [audioTracks, setAudioTracks] = useState([]) // [{ id, name, fileName, url, loop, currentTime, duration }]
  const [playingTrackId, setPlayingTrackId] = useState(null)
  const [masterVolume, setMasterVolume] = useState(0.8)
  const [audioDucked, setAudioDucked] = useState(false)
  const [slideAudioLinks, setSlideAudioLinks] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_AUDIO_LINKS_KEY) || 'null')
      if (saved && typeof saved === 'object') return saved
    } catch {}
    return {}
  })
  const audioInstancesRef = useRef({}) // { [trackId]: HTMLAudioElement }
  const audioBlobsRef = useRef({}) // { [trackId]: Blob } untuk simpan permanen di IndexedDB
  const audioStartTimesRef = useRef({}) // { [trackId]: number } detik mulai per audio
  const audioHydratedRef = useRef(false)
  const audioFileInputRef = useRef(null)
  const fadeTimersRef = useRef({}) // { [trackId]: intervalId }
  const switchSeqRef = useRef(0) // Token generasi eksklusif — mencegah 2 lagu pernah jalan bareng!
  const switchToTrackSmoothRef = useRef(null)

  // Single-Screen Presentation Mode (1 Monitor / Mirror Display)
  const [singleScreenPresent, setSingleScreenPresent] = useState(false)
  const [presentHudVisible, setPresentHudVisible] = useState(false)
  const presentContainerRef = useRef(null)
  const presentHudTimerRef = useRef(null)

  const channelRef = useRef(null)
  const latestBroadcastPayloadRef = useRef(null)
  const videoInputRef = useRef(null)
  const mediaInputRef = useRef(null)

  // Persist user edits permanently in localStorage
  useEffect(() => {
    try { localStorage.setItem(STORAGE_SPEAKERS_KEY, JSON.stringify(speakers)) } catch {}
  }, [speakers])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_LIBRARY_KEY, JSON.stringify(libraryAwards)) } catch {}
  }, [libraryAwards])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_TEXTS_KEY, JSON.stringify(customTexts)) } catch {}
  }, [customTexts])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_OVERRIDES_KEY, JSON.stringify(slideOverrides)) } catch {}
  }, [slideOverrides])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_META_KEY, JSON.stringify({ schoolName, semesterLabel, stageTheme })) } catch {}
  }, [schoolName, semesterLabel, stageTheme])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_AUDIO_LINKS_KEY, JSON.stringify(slideAudioLinks)) } catch {}
  }, [slideAudioLinks])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_SCENE_ORDER_KEY, JSON.stringify(sceneOrder)) } catch {}
  }, [sceneOrder])
  useEffect(() => {
    try {
      const metaOnly = customScenes.map((sc) => ({
        id: sc.id,
        name: sc.name,
        slides: (sc.slides || []).map((sl) => {
          const { mediaUrl: _u, blob: _b, ...rest } = sl
          return rest
        })
      }))
      localStorage.setItem(STORAGE_CUSTOM_SCENES_META_KEY, JSON.stringify(metaOnly))
    } catch {}
  }, [customScenes])
  useEffect(() => {
    try {
      const metaMap = {}
      Object.entries(extraSceneSlides).forEach(([scId, list]) => {
        metaMap[scId] = (list || []).map((sl) => {
          const { mediaUrl: _u, blob: _b, ...rest } = sl
          return rest
        })
      })
      localStorage.setItem(STORAGE_EXTRA_SLIDES_KEY, JSON.stringify(metaMap))
    } catch {}
  }, [extraSceneSlides])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_STANDBY_CONFIG_KEY, JSON.stringify(standbyConfig)) } catch {}
  }, [standbyConfig])
  useEffect(() => {
    try { localStorage.setItem(STORAGE_STANDBY_SCENE_KEY, standbySceneId || '') } catch {}
  }, [standbySceneId])

  // Helper membuat HTMLAudioElement + event listener untuk 1 track (dipakai saat upload baru maupun restore dari IndexedDB)
  const attachAudioElement = useCallback((id, url, loop = false, startTime = 0) => {
    // Pastikan instance lama (jika ada) dimatikan total agar tidak pernah jadi zombie audio!
    const existing = audioInstancesRef.current[id]
    if (existing) {
      try {
        existing.pause()
        existing.src = ''
      } catch {}
    }
    const audioEl = new window.Audio(url)
    audioEl.preload = 'metadata'
    // Loop manual di listener 'ended' agar saat loop kembali ke startTime (bukan 00:00!)
    audioEl.loop = false
    audioEl._customLoop = Boolean(loop)
    audioStartTimesRef.current[id] = Number(startTime) || 0

    audioEl.addEventListener('loadedmetadata', () => {
      const st = Math.min(audioStartTimesRef.current[id] || 0, Math.max(0, (audioEl.duration || 0) - 0.5))
      if (st > 0 && audioEl.currentTime < st) {
        audioEl.currentTime = st
      }
      setAudioTracks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, duration: audioEl.duration || 0, currentTime: audioEl.currentTime || st } : t))
      )
    })
    audioEl.addEventListener('timeupdate', () => {
      setAudioTracks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, currentTime: audioEl.currentTime || 0 } : t))
      )
    })
    audioEl.addEventListener('ended', () => {
      const st = audioStartTimesRef.current[id] || 0
      audioEl.currentTime = st
      if (audioEl._customLoop) {
        audioEl.play().catch(() => {})
      } else {
        setPlayingTrackId((cur) => (cur === id ? null : cur))
        setAudioTracks((prev) =>
          prev.map((t) => (t.id === id ? { ...t, currentTime: st } : t))
        )
      }
    })
    audioInstancesRef.current[id] = audioEl
    return audioEl
  }, [])

  // Restore daftar audio, video background MP4, & scene custom dari IndexedDB secara PARALEL (kebal StrictMode / HMR!)
  useEffect(() => {
    if (!open) {
      audioHydratedRef.current = false
      return
    }
    if (audioHydratedRef.current) return
    let cancelled = false

    const hydrateMediaFromIdb = async () => {
      const hydrateAudio = async () => {
        try {
          const savedTracks = await idbGet(IDB_AUDIO_TRACKS_KEY)
          if (cancelled || !Array.isArray(savedTracks) || savedTracks.length === 0) return
          const restored = []
          for (const item of savedTracks) {
            if (!item?.id || !item?.blob) continue
            const url = URL.createObjectURL(item.blob)
            const st = Number(item.startTime) || 0
            audioBlobsRef.current[item.id] = item.blob
            attachAudioElement(item.id, url, Boolean(item.loop), st)
            restored.push({
              id: item.id,
              name: item.name || item.fileName || 'Audio',
              fileName: item.fileName || '',
              url,
              loop: Boolean(item.loop),
              startTime: st,
              currentTime: st,
              duration: 0
            })
          }
          if (!cancelled && restored.length > 0) setAudioTracks(restored)
        } catch (err) {
          console.warn('Gagal memulihkan daftar audio dari IndexedDB:', err)
        }
      }

      const hydrateBgVideo = async () => {
        try {
          const savedVideo = await idbGet(IDB_BG_VIDEO_KEY)
          if (!cancelled && savedVideo?.blob) {
            const url = URL.createObjectURL(savedVideo.blob)
            customVideoBlobRef.current = savedVideo.blob
            setCustomVideoUrl(url)
            setCustomVideoName(savedVideo.name || 'Video Background')
          }
        } catch (err) {
          console.warn('Gagal memulihkan video background dari IndexedDB:', err)
        }
      }

      const hydrateCustomScenes = async () => {
        try {
          let metaScenes = []
          try {
            const rawMeta = JSON.parse(localStorage.getItem(STORAGE_CUSTOM_SCENES_META_KEY) || 'null')
            if (Array.isArray(rawMeta)) metaScenes = rawMeta
          } catch {}

          // Jika localStorage masih kosong (misal migrasi dari versi lama), baca dari IDB_CUSTOM_SCENES_KEY
          if (metaScenes.length === 0) {
            const legacyScenes = await idbGet(IDB_CUSTOM_SCENES_KEY)
            if (!cancelled && Array.isArray(legacyScenes) && legacyScenes.length > 0) {
              const restoredLegacy = await Promise.all(
                legacyScenes.map(async (sc) => ({
                  id: sc.id,
                  name: sc.name || 'Scene Custom',
                  slides: await Promise.all(
                    (sc.slides || []).map(async (sl) => {
                      if (sl.type === 'media' && sl.blob) {
                        const url = URL.createObjectURL(sl.blob)
                        customSlideBlobsRef.current[sl.id] = sl.blob
                        // Migrasi ke per-slide blob key agar super cepat
                        idbSet(IDB_SLIDE_BLOB_PREFIX + sl.id, sl.blob).catch(() => {})
                        const { blob: _b, ...rest } = sl
                        return { ...rest, mediaUrl: url }
                      }
                      return sl
                    })
                  )
                }))
              )
              if (!cancelled) setCustomScenes(restoredLegacy)
              return
            }
          }

          if (metaScenes.length > 0) {
            // Hydrate blob untuk setiap slide media dari key per-slide (dan fallback legacy jika belum termigrasi)
            let legacyBlobMap = null
            const hydrated = await Promise.all(
              metaScenes.map(async (sc) => ({
                ...sc,
                slides: await Promise.all(
                  (sc.slides || []).map(async (sl) => {
                    if (sl.type !== 'media') return sl
                    let blob = customSlideBlobsRef.current[sl.id] || (await idbGet(IDB_SLIDE_BLOB_PREFIX + sl.id))
                    if (!blob) {
                      if (!legacyBlobMap) {
                        legacyBlobMap = {}
                        const leg = await idbGet(IDB_CUSTOM_SCENES_KEY)
                        if (Array.isArray(leg)) {
                          leg.forEach((lsc) => (lsc.slides || []).forEach((lsl) => {
                            if (lsl?.id && lsl?.blob) legacyBlobMap[lsl.id] = lsl.blob
                          }))
                        }
                      }
                      blob = legacyBlobMap[sl.id]
                      if (blob) idbSet(IDB_SLIDE_BLOB_PREFIX + sl.id, blob).catch(() => {})
                    }
                    if (blob) {
                      const url = URL.createObjectURL(blob)
                      customSlideBlobsRef.current[sl.id] = blob
                      return { ...sl, mediaUrl: url }
                    }
                    return sl
                  })
                )
              }))
            )
            if (!cancelled) setCustomScenes(hydrated)
          }
        } catch (err) {
          console.warn('Gagal memulihkan scene custom dari IndexedDB:', err)
        }
      }

      const hydrateExtraSlides = async () => {
        try {
          const rawMap = JSON.parse(localStorage.getItem(STORAGE_EXTRA_SLIDES_KEY) || 'null')
          if (!rawMap || typeof rawMap !== 'object') return
          const hydratedMap = {}
          for (const [scId, list] of Object.entries(rawMap)) {
            hydratedMap[scId] = await Promise.all(
              (list || []).map(async (sl) => {
                if (sl.type !== 'media') return sl
                const blob = customSlideBlobsRef.current[sl.id] || (await idbGet(IDB_SLIDE_BLOB_PREFIX + sl.id))
                if (blob) {
                  const url = URL.createObjectURL(blob)
                  customSlideBlobsRef.current[sl.id] = blob
                  return { ...sl, mediaUrl: url }
                }
                return sl
              })
            )
          }
          if (!cancelled) setExtraSceneSlides(hydratedMap)
        } catch (err) {
          console.warn('Gagal memulihkan extra slides dari IndexedDB:', err)
        }
      }

      await Promise.allSettled([hydrateAudio(), hydrateBgVideo(), hydrateCustomScenes(), hydrateExtraSlides()])
      if (!cancelled) {
        audioHydratedRef.current = true
      }
    }

    hydrateMediaFromIdb()
    return () => { cancelled = true }
  }, [open, attachAudioElement])

  // Simpan daftar audio (termasuk Blob file MP3) ke IndexedDB setiap kali ada perubahan
  const persistAudioTracksToIdb = useCallback((tracksList) => {
    try {
      const payload = tracksList
        .map((t) => ({
          id: t.id,
          name: t.name,
          fileName: t.fileName,
          loop: Boolean(t.loop),
          startTime: Number(t.startTime) || 0,
          blob: audioBlobsRef.current[t.id]
        }))
        .filter((item) => Boolean(item.blob))
      idbSet(IDB_AUDIO_TRACKS_KEY, payload).catch(() => {})
    } catch {}
  }, [])

  const persistCustomScenesToIdb = useCallback((scenesList) => {
    try {
      const metaOnly = scenesList.map((sc) => ({
        id: sc.id,
        name: sc.name,
        slides: (sc.slides || []).map((sl) => {
          const { mediaUrl: _u, blob: _b, ...rest } = sl
          return rest
        })
      }))
      localStorage.setItem(STORAGE_CUSTOM_SCENES_META_KEY, JSON.stringify(metaOnly))
      // Pastikan setiap media slide yang punya blob juga tersimpan di per-slide IndexedDB key
      scenesList.forEach((sc) => {
        ;(sc.slides || []).forEach((sl) => {
          if (sl.type === 'media' && customSlideBlobsRef.current[sl.id]) {
            idbSet(IDB_SLIDE_BLOB_PREFIX + sl.id, customSlideBlobsRef.current[sl.id]).catch(() => {})
          }
        })
      })
    } catch {}
  }, [])

  const handleManualSaveAll = () => {
    try {
      localStorage.setItem(STORAGE_SPEAKERS_KEY, JSON.stringify(speakers))
      localStorage.setItem(STORAGE_LIBRARY_KEY, JSON.stringify(libraryAwards))
      localStorage.setItem(STORAGE_TEXTS_KEY, JSON.stringify(customTexts))
      localStorage.setItem(STORAGE_OVERRIDES_KEY, JSON.stringify(slideOverrides))
      localStorage.setItem(STORAGE_META_KEY, JSON.stringify({ schoolName, semesterLabel, stageTheme }))
      localStorage.setItem(STORAGE_AUDIO_LINKS_KEY, JSON.stringify(slideAudioLinks))
      localStorage.setItem(STORAGE_SCENE_ORDER_KEY, JSON.stringify(sceneOrder))
      persistAudioTracksToIdb(audioTracks)
      persistCustomScenesToIdb(customScenes)
      setSaveFeedback('Tersimpan permanen')
      setTimeout(() => setSaveFeedback(''), 2500)
    } catch {
      setSaveFeedback('Gagal menyimpan (storage penuh)')
      setTimeout(() => setSaveFeedback(''), 3000)
    }
  }

  // Compute Top 20 per grade + full student list for Library picker
  const { academicBuckets, allStudentOptions } = useMemo(() => {
    if (!dataset) return { academicBuckets: [], allStudentOptions: [] }
    const safeDec = Math.max(0, Math.min(4, Number(decimalPlaces) || 2))
    const activeMapels = (dataset.mapels || []).filter((m) => !isDefaultExcludedMapel(m))
    const mapelsToUse = activeMapels.length > 0 ? activeMapels : (dataset.mapels || [])

    const recomputed = (dataset.studentRows || []).map((r) => {
      let totalScore = 0
      let count = 0
      for (const m of mapelsToUse) {
        const sc = r.mapelScores?.[m.id]
        if (sc !== null && sc !== undefined && !Number.isNaN(Number(sc))) {
          totalScore += Number(sc)
          count++
        }
      }
      const avgRaw = count > 0 ? totalScore / count : null
      return {
        ...r,
        totalScore: count > 0 ? +totalScore.toFixed(safeDec) : null,
        avgScore: avgRaw !== null ? +avgRaw.toFixed(safeDec) : null
      }
    })

    const grades = [...(dataset.grades || ['7', '8', '9'])].map(String).sort((a, b) => Number(a) - Number(b))
    const buckets = []
    grades.forEach((grade) => {
      const rows = recomputed
        .filter((r) => String(r.grade || String(r.kelas || '').replace(/\D/g, '')) === grade && r.avgScore !== null)
        .sort((a, b) => compareForAward(a, b, rankConfig))
        .slice(0, 20)
        .map((r, idx) => ({ ...r, computedRank: idx + 1 }))
      if (rows.length > 0) buckets.push({ grade, rows })
    })

    const opts = (dataset.studentRows || [])
      .map((r) => ({ nisn: String(r.nisn || '').trim(), nama: r.nama || '', kelas: r.kelas || '' }))
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))

    return { academicBuckets: buckets, allStudentOptions: opts }
  }, [dataset, decimalPlaces, rankConfig])

  // Fetch Cloudinary photos for all awarded + library students
  useEffect(() => {
    if (!open || !dataset) return
    let cancelled = false
    const loadPhotos = async () => {
      setPhotosLoading(true)
      try {
        const nisnSet = new Set()
        academicBuckets.forEach((b) => {
          b.rows.forEach((s) => {
            const raw = String(s.nisn || '').trim()
            if (raw) {
              nisnSet.add(raw)
              const nz = raw.replace(/^0+/, '')
              if (nz) nisnSet.add(nz)
            }
          })
        })
        libraryAwards.forEach((item) => {
          const raw = String(item.nisn || '').trim()
          if (raw) {
            nisnSet.add(raw)
            const nz = raw.replace(/^0+/, '')
            if (nz) nisnSet.add(nz)
          }
        })

        const allNisns = Array.from(nisnSet)
        const map = {}
        for (let i = 0; i < allNisns.length; i += 80) {
          const chunk = allNisns.slice(i, i + 80)
          const { data } = await supabase
            .from('foto')
            .select('nisn, cloudinary_url, tahun_ajaran_id')
            .in('nisn', chunk)
          const grouped = {}
          ;(data || []).forEach((row) => {
            const k = String(row.nisn || '').trim()
            if (!k || !row.cloudinary_url) return
            if (!grouped[k]) grouped[k] = []
            grouped[k].push(row)
          })
          Object.entries(grouped).forEach(([k, rows]) => {
            const pick = (activeTa?.id ? rows.find((r) => r.tahun_ajaran_id === activeTa.id) : null) || rows[0]
            if (pick?.cloudinary_url) {
              const url = buildPortraitUrl(pick.cloudinary_url)
              map[k] = url
              const nz = k.replace(/^0+/, '')
              if (nz && !map[nz]) map[nz] = url
            }
          })
        }
        if (!cancelled) setPhotoUrlByNisn(map)
      } catch (err) {
        console.warn('Gagal memuat foto untuk Live Stage:', err)
      } finally {
        if (!cancelled) setPhotosLoading(false)
      }
    }
    loadPhotos()
    return () => { cancelled = true }
  }, [open, dataset, academicBuckets, libraryAwards, activeTa?.id])

  // Fetch data guru & pejabat sekolah (termasuk foto_url Kepsek & Waka Kurikulum dari eBudimulia!)
  useEffect(() => {
    if (!open) return
    let cancelled = false
    const loadGurus = async () => {
      try {
        const { data } = await supabase
          .from('guru')
          .select('id, nama_guru, foto_url, guru_role ( roles ( nama ) )')
          .order('nama_guru')
        if (cancelled || !Array.isArray(data)) return

        const normalized = data.map((g) => {
          const roleNames = (g.guru_role || [])
            .map((gr) => String(gr?.roles?.nama || '').trim())
            .filter(Boolean)
          return {
            id: g.id,
            nama: String(g.nama_guru || '').trim(),
            fotoUrl: g.foto_url ? buildPortraitUrl(g.foto_url) : '',
            roles: roleNames
          }
        })
        setGuruList(normalized)

        // Otomatis pasangkan foto (dan nama lengkap jika cocok) untuk Kepsek & Waka Kurikulum
        setSpeakers((prev) =>
          prev.map((spk) => {
            if (spk.photoUrl) return spk
            const spkNameLow = String(spk.name || '').toLowerCase()
            const spkJabLow = String(spk.jabatan || '').toLowerCase()
            const spkFirstWord = spkNameLow.split(/[\s,]+/).find((w) => w.length >= 4) || ''

            const match =
              // 1. Cocokkan berdasarkan nama depan (misal "septian", "theresia")
              (spkFirstWord && normalized.find((g) => g.nama.toLowerCase().includes(spkFirstWord))) ||
              // 2. Cocokkan berdasarkan role Kepala Sekolah
              (spkJabLow.includes('kepala sekolah') && !spkJabLow.includes('wakil') &&
                normalized.find((g) => g.roles.some((r) => /kepala\s*sekolah|kepsek/i.test(r) && !/wakil|waka/i.test(r)))) ||
              // 3. Cocokkan berdasarkan role Waka Kurikulum
              (spkJabLow.includes('kurikulum') &&
                normalized.find((g) => g.roles.some((r) => /kurikulum/i.test(r))))

            if (!match) return spk
            return {
              ...spk,
              guruId: match.id,
              name: spk.name === 'THERESIA' && match.nama ? match.nama.toUpperCase() : spk.name,
              photoUrl: match.fotoUrl || spk.photoUrl
            }
          })
        )
      } catch (err) {
        console.warn('Gagal memuat data guru untuk Live Stage:', err)
      }
    }
    loadGurus()
    return () => { cancelled = true }
  }, [open])

  const getPhotoForNisn = useCallback((nisn) => {
    const raw = String(nisn || '').trim()
    if (!raw) return ''
    return photoUrlByNisn[raw] || photoUrlByNisn[raw.replace(/^0+/, '')] || ''
  }, [photoUrlByNisn])

  // Build all scenes & apply any live per-slide text overrides
  const scenes = useMemo(() => {
    const safeDec = Math.max(0, Math.min(4, Number(decimalPlaces) || 2))
    const applyOverride = (sl) => (slideOverrides[sl.id] ? { ...sl, ...slideOverrides[sl.id] } : sl)

    const coverSlides = [
      applyOverride({
        id: 'cover-main',
        label: 'Judul Kegiatan (Cover)',
        shortTag: 'COVER',
        type: 'cover',
        schoolName,
        title: customTexts.coverTitle,
        subtitle: semesterLabel,
        motto: customTexts.coverMotto
      })
    ]

    const speakerSlides = speakers.map((spk, idx) =>
      applyOverride({
        id: spk.id || `spk-${idx}`,
        speakerIndex: idx,
        label: `${spk.jabatan || 'Sambutan'} — ${spk.name}`,
        shortTag: `SAMBUTAN ${idx + 1}`,
        type: 'speaker',
        name: spk.name,
        jabatan: spk.jabatan,
        roleLabel: spk.roleLabel || 'SAMBUTAN',
        eyebrow: spk.eyebrow || `SAMBUTAN • ${schoolName}`,
        photoUrl: spk.photoUrl || ''
      })
    )

    const academicSlides = []
    const grandChampions = []
    academicBuckets.forEach((bucket) => {
      const gradeLabel = `Kelas ${bucket.grade}`
      const r11to20 = bucket.rows.filter((r) => r.computedRank >= 11 && r.computedRank <= 20)
      const r1to10 = bucket.rows.filter((r) => r.computedRank >= 1 && r.computedRank <= 10)

      if (bucket.rows[0]) {
        const c = bucket.rows[0]
        grandChampions.push({
          grade: bucket.grade,
          name: c.nama,
          kelas: c.kelas,
          photoUrl: getPhotoForNisn(c.nisn),
          totalText: fmtTotal(c.totalScore),
          avgText: fmtScore(c.avgScore, safeDec)
        })
      }

      if (r11to20.length > 0) {
        const sRank = r11to20[r11to20.length - 1].computedRank
        const eRank = r11to20[0].computedRank
        academicSlides.push(
          applyOverride({
            id: `div-${bucket.grade}-20-11`,
            grade: bucket.grade,
            label: `${gradeLabel}: Pembatas ${sRank} → ${eRank}`,
            shortTag: `KLS ${bucket.grade} • ${sRank}→${eRank}`,
            type: 'divider',
            eyebrow: `PENGHARGAAN PRESTASI • ${gradeLabel.toUpperCase()}`,
            title: `APRESIASI ${gradeLabel.toUpperCase()}`,
            rangeTitle: `${sRank} → ${eRank}`,
            subtitle: semesterLabel
          })
        )
        ;[...r11to20].sort((a, b) => b.computedRank - a.computedRank).forEach((stu) => {
          academicSlides.push(
            applyOverride({
              id: `stu-${bucket.grade}-${stu.computedRank}`,
              grade: bucket.grade,
              label: `#${stu.computedRank} ${stu.nama} (${stu.kelas})`,
              shortTag: `#${stu.computedRank} • ${stu.kelas}`,
              type: 'spotlight',
              rank: stu.computedRank,
              isTop3: false,
              name: stu.nama,
              kelas: stu.kelas,
              photoUrl: getPhotoForNisn(stu.nisn),
              statsLine: `Total Nilai: ${fmtTotal(stu.totalScore)}   ✦   Rata-Rata: ${fmtScore(stu.avgScore, safeDec)}`,
              categoryTab: `KATEGORI PENGHARGAAN • ${gradeLabel.toUpperCase()}`,
              awardLabel: `Peringkat ${stu.computedRank}`
            })
          )
        })
        academicSlides.push(
          applyOverride({
            id: `recap-${bucket.grade}-11-20`,
            grade: bucket.grade,
            label: `Rekap ${gradeLabel} (${eRank}–${sRank})`,
            shortTag: `REKAP ${eRank}–${sRank}`,
            type: 'recap',
            title: `Rekap Murid Berprestasi ${gradeLabel}`,
            subtitle: `Peringkat ${eRank} – ${sRank}  •  ${semesterLabel}`,
            highlightTop3: false,
            rows: [...r11to20].sort((a, b) => a.computedRank - b.computedRank).map((r) => ({
              rank: r.computedRank,
              name: r.nama,
              kelas: r.kelas,
              totalText: fmtTotal(r.totalScore),
              avgText: fmtScore(r.avgScore, safeDec)
            }))
          })
        )
      }

      if (r1to10.length > 0) {
        const sRank = r1to10[r1to10.length - 1].computedRank
        academicSlides.push(
          applyOverride({
            id: `div-${bucket.grade}-10-1`,
            grade: bucket.grade,
            label: `${gradeLabel}: 10 Besar (${sRank} → 1)`,
            shortTag: `KLS ${bucket.grade} • TOP 10`,
            type: 'divider',
            eyebrow: `10 BESAR TERBAIK • ${gradeLabel.toUpperCase()}`,
            title: `APRESIASI ${gradeLabel.toUpperCase()}`,
            rangeTitle: `${sRank} → 1`,
            subtitle: `Menuju Puncak Prestasi • ${semesterLabel}`
          })
        )
        ;[...r1to10].sort((a, b) => b.computedRank - a.computedRank).forEach((stu) => {
          const isTop3 = stu.computedRank <= 3
          academicSlides.push(
            applyOverride({
              id: `stu-${bucket.grade}-${stu.computedRank}`,
              grade: bucket.grade,
              label: `#${stu.computedRank} ${stu.nama} (${stu.kelas})`,
              shortTag: isTop3 ? `JUARA ${stu.computedRank}` : `#${stu.computedRank} • ${stu.kelas}`,
              type: 'spotlight',
              rank: stu.computedRank,
              isTop3,
              autoConfetti: isTop3,
              name: stu.nama,
              kelas: stu.kelas,
              photoUrl: getPhotoForNisn(stu.nisn),
              statsLine: `Total Nilai: ${fmtTotal(stu.totalScore)}   ✦   Rata-Rata: ${fmtScore(stu.avgScore, safeDec)}`,
              categoryTab: `KATEGORI PENGHARGAAN • ${gradeLabel.toUpperCase()}`,
              awardLabel: isTop3 ? `Juara Terbaik ${stu.computedRank}` : `Peringkat ${stu.computedRank}`
            })
          )
        })
        academicSlides.push(
          applyOverride({
            id: `recap-${bucket.grade}-1-10`,
            grade: bucket.grade,
            label: `Rekap 10 Besar ${gradeLabel}`,
            shortTag: `REKAP 1–10`,
            type: 'recap',
            title: `Rekap 10 Besar ${gradeLabel}`,
            subtitle: `Peringkat 1 – ${sRank}  •  ${semesterLabel}`,
            highlightTop3: true,
            rows: [...r1to10].sort((a, b) => a.computedRank - b.computedRank).map((r) => ({
              rank: r.computedRank,
              name: r.nama,
              kelas: r.kelas,
              totalText: fmtTotal(r.totalScore),
              avgText: fmtScore(r.avgScore, safeDec)
            }))
          })
        )
      }
    })

    if (grandChampions.length > 0) {
      academicSlides.push(
        applyOverride({
          id: 'grand-finale-champions',
          grade: 'FINALE',
          label: 'Grand Finale — Juara Terbaik 1 (Kls 7, 8, 9)',
          shortTag: 'GRAND FINALE',
          type: 'champions',
          autoConfetti: true,
          champions: grandChampions
        })
      )
    }

    const librarySlides = [
      applyOverride({
        id: 'lib-divider',
        label: 'Pembatas Apresiasi Perpustakaan',
        shortTag: 'COVER PERPUS',
        type: 'divider',
        eyebrow: `${customTexts.libraryDividerEyebrow} • ${schoolName}`,
        title: customTexts.libraryDividerTitle,
        rangeTitle: customTexts.libraryDividerRange,
        subtitle: semesterLabel
      }),
      ...libraryAwards.map((item, idx) =>
        applyOverride({
          id: item.id || `lib-${idx}`,
          libraryIndex: idx,
          label: `#${idx + 1} ${item.name} (${item.kelas || '-'})`,
          shortTag: `PERPUS #${idx + 1}`,
          type: 'spotlight',
          rank: idx + 1,
          medalText: `#${idx + 1}`,
          isTop3: idx < 3,
          autoConfetti: idx === 0,
          eyebrow: 'APRESIASI PERPUSTAKAAN & LITERASI',
          name: item.name,
          kelas: item.kelas || '-',
          photoUrl: item.photoUrl || getPhotoForNisn(item.nisn),
          metaLabel: 'KELAS & KETERANGAN:',
          statsLine: item.statsLine || 'Penghargaan Literasi Sekolah',
          categoryTab: 'KATEGORI APRESIASI PERPUSTAKAAN',
          awardLabel: item.awardLabel || `Sahabat Perpustakaan ${idx + 1}`
        })
      )
    ]

    const closingSlides = [
      applyOverride({
        id: 'closing-main',
        label: 'Penutup — Selamat & Sukses',
        shortTag: 'PENUTUP',
        type: 'closing',
        eyebrow: customTexts.closingEyebrow,
        title: customTexts.closingTitle,
        subtitle: customTexts.closingSubtitle
      })
    ]

    const withExtra = (sceneId, baseSlides) => {
      const extras = (extraSceneSlides[sceneId] || []).map((sl) =>
        applyOverride({ ...sl, _extraOwnerSceneId: sceneId })
      )
      return [...baseSlides, ...extras]
    }

    const builtInMap = {
      cover: { id: 'cover', Icon: IconPresentation, name: 'Judul Kegiatan', isCustom: false, slides: withExtra('cover', coverSlides) },
      sambutan: { id: 'sambutan', Icon: IconMicrophone, name: 'Sambutan Kepsek & Wakasek', isCustom: false, slides: withExtra('sambutan', speakerSlides) },
      akademik: { id: 'akademik', Icon: IconTrophy, name: 'Apresiasi Akademik', isCustom: false, slides: withExtra('akademik', academicSlides) },
      perpustakaan: { id: 'perpustakaan', Icon: IconBook, name: 'Apresiasi Perpustakaan', isCustom: false, slides: withExtra('perpustakaan', librarySlides) },
      closing: { id: 'closing', Icon: IconFlag, name: 'Penutup', isCustom: false, slides: withExtra('closing', closingSlides) }
    }

    const customMap = {}
    customScenes.forEach((cs) => {
      customMap[cs.id] = {
        id: cs.id,
        Icon: IconVideo,
        name: cs.name || 'Scene Custom',
        isCustom: true,
        slides: (cs.slides || []).map((sl) => applyOverride({ ...sl, _customSceneId: cs.id }))
      }
    })

    const allMap = { ...builtInMap, ...customMap }
    const ordered = []
    const seen = new Set()

    sceneOrder.forEach((id) => {
      if (allMap[id] && !seen.has(id)) {
        ordered.push(allMap[id])
        seen.add(id)
      }
    })
    Object.keys(allMap).forEach((id) => {
      if (!seen.has(id)) {
        ordered.push(allMap[id])
        seen.add(id)
      }
    })

    return ordered
  }, [schoolName, semesterLabel, customTexts, slideOverrides, speakers, academicBuckets, libraryAwards, customScenes, extraSceneSlides, sceneOrder, decimalPlaces, getPhotoForNisn])

  // Flatten all slides in full rundown order (untuk navigasi mulus di Mode Present 1 Layar!)
  const { allSlidesList, allSlidesById } = useMemo(() => {
    const list = []
    const map = {}
    scenes.forEach((sc) => {
      sc.slides.forEach((sl) => {
        const enriched = { ...sl, _sceneId: sc.id, _sceneName: sc.name }
        list.push(enriched)
        map[sl.id] = enriched
      })
    })
    return { allSlidesList: list, allSlidesById: map }
  }, [scenes])

  const previewSlide = allSlidesById[previewSlideId] || scenes[0]?.slides?.[0] || null

  const activeScene = useMemo(
    () => scenes.find((s) => s.id === activeSceneId) || scenes[0],
    [scenes, activeSceneId]
  )

  // Jika ada scene yang ditag sebagai Standby, tombol Standby akan langsung menayangkan slide pertama scene tersebut!
  const standbySceneObj = useMemo(
    () => (standbySceneId ? scenes.find((s) => s.id === standbySceneId) || null : null),
    [scenes, standbySceneId]
  )
  const standbySlide = standbySceneObj?.slides?.[0] || null
  const effectiveProgramSlide = standby && standbySlide ? standbySlide : programSlide
  const effectiveStandbyFlag = standby && !standbySlide

  const handleToggleStandby = useCallback(() => {
    setStandby((prev) => {
      const next = !prev
      if (next && standbySlide) {
        setLiveKey((k) => k + 1)
        if (standbySlide.type === 'media' && customSlideBlobsRef.current[standbySlide.id]) {
          channelRef.current?.postMessage({
            type: 'SLIDE_MEDIA_BLOB',
            slideId: standbySlide.id,
            blob: customSlideBlobsRef.current[standbySlide.id]
          })
        }
        const linked = slideAudioLinks[standbySlide.id]
        if (linked?.trackId && switchToTrackSmoothRef.current) {
          switchToTrackSmoothRef.current(linked.trackId, { restart: linked.mode !== 'resume' })
        }
      } else if (!next && standbySlide) {
        setLiveKey((k) => k + 1)
      }
      return next
    })
  }, [standbySlide, slideAudioLinks])

  const visibleSlides = useMemo(() => {
    if (!activeScene) return []
    if (activeScene.id === 'akademik' && gradeFilter !== 'ALL') {
      return activeScene.slides.filter((s) => s.grade === gradeFilter)
    }
    return activeScene.slides
  }, [activeScene, gradeFilter])

  // Initialize Program slide on open
  useEffect(() => {
    if (!open) return
    const firstSlide = scenes[0]?.slides?.[0] || null
    if (!programSlide && firstSlide) setProgramSlide(firstSlide)
  }, [open, scenes, programSlide])

  // BroadcastChannel sync with Projector tab
  useEffect(() => {
    if (!open) return
    const channel = new window.BroadcastChannel(CHANNEL_NAME)
    channelRef.current = channel

    channel.onmessage = (event) => {
      const msg = event.data
      if (!msg) return
      if (msg.type === 'PROJECTOR_READY') {
        setProjectorConnected(true)
        if (latestBroadcastPayloadRef.current) {
          channel.postMessage({ type: 'STAGE_STATE', payload: latestBroadcastPayloadRef.current })
        }
        if (customVideoBlobRef.current) {
          channel.postMessage({ type: 'VIDEO_BLOB', blob: customVideoBlobRef.current })
        }
        Object.entries(customSlideBlobsRef.current).forEach(([slideId, blob]) => {
          if (blob) channel.postMessage({ type: 'SLIDE_MEDIA_BLOB', slideId, blob })
        })
      } else if (msg.type === 'PROJECTOR_PONG') {
        setProjectorConnected(true)
      } else if (msg.type === 'PROJECTOR_CLOSED') {
        setProjectorConnected(false)
      }
    }

    channel.postMessage({ type: 'PING' })
    return () => {
      channel.close()
      channelRef.current = null
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const payload = {
      slide: effectiveProgramSlide,
      liveKey,
      stageTheme,
      transitionType,
      transitionMs,
      backgroundMode,
      schoolName,
      semesterLabel,
      logoUrl: '/logo_budimulia_transparent.png',
      standby: effectiveStandbyFlag,
      standbyConfig,
      lowerThird,
      confettiKey,
      blackout
    }
    latestBroadcastPayloadRef.current = payload
    channelRef.current?.postMessage({ type: 'STAGE_STATE', payload })
  }, [open, effectiveProgramSlide, liveKey, stageTheme, transitionType, transitionMs, backgroundMode, schoolName, semesterLabel, effectiveStandbyFlag, standbyConfig, lowerThird, confettiKey, blackout])

  const sendToProgram = useCallback((slideObj) => {
    if (!slideObj) return
    if (slideObj.type === 'media' && customSlideBlobsRef.current[slideObj.id]) {
      channelRef.current?.postMessage({
        type: 'SLIDE_MEDIA_BLOB',
        slideId: slideObj.id,
        blob: customSlideBlobsRef.current[slideObj.id]
      })
    }
    setProgramSlide(slideObj)
    setLiveKey((k) => k + 1)
    if (slideObj.autoConfetti) {
      setTimeout(() => {
        setConfettiKey(Date.now())
      }, 420)
    }
    // Jika video bersuara tayang live & autoFadeBgm aktif -> otomatis fade-out cepat semua BGM agar tidak bentrok!
    const isAudibleVideo = slideObj.type === 'media' && slideObj.mediaKind === 'video' && !slideObj.videoMuted
    if (isAudibleVideo && slideObj.autoFadeBgm !== false) {
      fadeOutActiveAudioRef.current?.(350)
    }
    // Auto-play audio cue dengan fade-out -> fade-in halus jika slide dihubungkan ke audio (hanya jika bukan video bersuara)!
    const linked = slideAudioLinks[slideObj.id]
    if (!isAudibleVideo && linked?.trackId && switchToTrackSmoothRef.current) {
      switchToTrackSmoothRef.current(linked.trackId, { restart: linked.mode !== 'resume' })
    }
  }, [slideAudioLinks])

  const handleTransitionNow = useCallback(() => {
    if (!previewSlide) return
    sendToProgram(previewSlide)
  }, [previewSlide, sendToProgram])

  const handleSelectSlide = useCallback((sl) => {
    if (!sl) return
    setPreviewSlideId(sl.id)
    if (autoLive) {
      sendToProgram(sl)
    }
  }, [autoLive, sendToProgram])

  const handleStepSlide = useCallback((delta) => {
    if (!visibleSlides.length) return
    const currentId = autoLive ? programSlide?.id : previewSlide?.id
    const idx = visibleSlides.findIndex((s) => s.id === currentId)
    const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(visibleSlides.length - 1, idx + delta))
    const nextSlide = visibleSlides[nextIdx]
    if (nextSlide) handleSelectSlide(nextSlide)
  }, [visibleSlides, autoLive, programSlide?.id, previewSlide?.id, handleSelectSlide])

  const handleTriggerConfetti = useCallback(() => {
    const key = Date.now()
    setConfettiKey(key)
    channelRef.current?.postMessage({ type: 'TRIGGER_CONFETTI' })
  }, [])

  // ─── EXCLUSIVE BROADCAST AUDIO ENGINE (SMOOTH FADE-OUT -> FADE-IN, ZERO JLEB!) ───
  const clearTrackFade = useCallback((trackId) => {
    if (fadeTimersRef.current[trackId]) {
      clearInterval(fadeTimersRef.current[trackId])
      delete fadeTimersRef.current[trackId]
    }
  }, [])

  const clearAllFades = useCallback(() => {
    Object.keys(fadeTimersRef.current).forEach((id) => {
      clearInterval(fadeTimersRef.current[id])
      delete fadeTimersRef.current[id]
    })
  }, [])

  const rampSingleTrack = useCallback((trackId, targetVol, durationMs = 500, onDone = null) => {
    const audioEl = audioInstancesRef.current[trackId]
    if (!audioEl) {
      if (onDone) onDone()
      return
    }
    clearTrackFade(trackId)
    const startVol = Number.isFinite(audioEl.volume) ? audioEl.volume : 0
    const steps = Math.max(1, Math.round(durationMs / 25))
    let step = 0
    fadeTimersRef.current[trackId] = setInterval(() => {
      step++
      const ratio = Math.min(1, step / steps)
      // Smooth ease-out curve
      const eased = 1 - Math.pow(1 - ratio, 2)
      audioEl.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * eased))
      if (ratio >= 1) {
        clearTrackFade(trackId)
        if (onDone) onDone()
      }
    }, 25)
  }, [clearTrackFade])

  // Smooth fade-out semua audio lain lalu pause + fade-in audio target! (100% EKSKLUSIF, ZERO OVERLAP!)
  const switchToTrackSmooth = useCallback((trackId, { restart = false } = {}) => {
    const targetEl = audioInstancesRef.current[trackId]
    if (!targetEl) return

    const seq = ++switchSeqRef.current
    const targetVol = audioDucked ? Math.min(0.2, masterVolume * 0.25) : masterVolume

    // Hentikan semua timer fade yang masih jalan agar tidak ada callback lama yang menyalakan lagu lain
    clearAllFades()

    // Cek semua audio lain yang sedang berbunyi
    const otherPlayingIds = Object.entries(audioInstancesRef.current)
      .filter(([id, el]) => id !== trackId && el && !el.paused)
      .map(([id]) => id)

    const startTarget = () => {
      if (seq !== switchSeqRef.current) return
      // Hard safety: pastikan 100% semua audio lain benar-benar paused sebelum target mulai!
      Object.entries(audioInstancesRef.current).forEach(([id, el]) => {
        if (id !== trackId && el && !el.paused) {
          try {
            el.pause()
            el.volume = masterVolume
          } catch {}
        }
      })
      clearTrackFade(trackId)
      const st = audioStartTimesRef.current[trackId] || 0
      if (restart || targetEl.currentTime < st) {
        targetEl.currentTime = st
      }
      targetEl.volume = 0
      targetEl.play()
        .then(() => {
          if (seq !== switchSeqRef.current) {
            try { targetEl.pause() } catch {}
            return
          }
          setPlayingTrackId(trackId)
          rampSingleTrack(trackId, targetVol, 420)
        })
        .catch(() => {})
    }

    if (otherPlayingIds.length > 0) {
      // Fade out halus (500ms) semua audio sebelumnya, lalu mulai audio baru dengan fade-in halus
      let pending = otherPlayingIds.length
      let started = false
      const triggerOnce = () => {
        if (started || seq !== switchSeqRef.current) return
        started = true
        startTarget()
      }
      otherPlayingIds.forEach((otherId) => {
        const otherEl = audioInstancesRef.current[otherId]
        rampSingleTrack(otherId, 0, 500, () => {
          if (otherEl) {
            otherEl.pause()
            otherEl.volume = masterVolume
          }
          pending--
          if (pending <= 0) triggerOnce()
        })
      })
    } else {
      startTarget()
    }
  }, [audioDucked, masterVolume, clearAllFades, clearTrackFade, rampSingleTrack])

  useEffect(() => {
    switchToTrackSmoothRef.current = switchToTrackSmooth
  }, [switchToTrackSmooth])

  const handlePlayTrack = useCallback((trackId, { restart = false } = {}) => {
    const el = audioInstancesRef.current[trackId]
    if (!el) return

    // Jika track yang sama sedang play & bukan perintah restart -> fade out halus lalu pause!
    if (playingTrackId === trackId && !el.paused && !restart) {
      const seq = ++switchSeqRef.current
      clearAllFades()
      setPlayingTrackId(null)
      rampSingleTrack(trackId, 0, 380, () => {
        if (seq !== switchSeqRef.current) return
        el.pause()
        el.volume = masterVolume
      })
      return
    }

    switchToTrackSmooth(trackId, { restart })
  }, [playingTrackId, masterVolume, clearAllFades, rampSingleTrack, switchToTrackSmooth])

  const handleToggleAudioDuck = useCallback(() => {
    const nextDuck = !audioDucked
    setAudioDucked(nextDuck)
    if (playingTrackId) {
      const target = nextDuck ? Math.min(0.2, masterVolume * 0.25) : masterVolume
      rampSingleTrack(playingTrackId, target, 500)
    }
  }, [audioDucked, playingTrackId, masterVolume, rampSingleTrack])

  const handleFadeOutActiveAudio = useCallback((durationMs = 1200) => {
    const seq = ++switchSeqRef.current
    clearAllFades()
    setPlayingTrackId(null)
    setAudioDucked(false)

    const playingEntries = Object.entries(audioInstancesRef.current).filter(([, el]) => el && !el.paused)
    if (playingEntries.length === 0) return

    playingEntries.forEach(([id, el]) => {
      rampSingleTrack(id, 0, durationMs, () => {
        if (seq !== switchSeqRef.current) return
        el.pause()
        el.volume = masterVolume
      })
    })
  }, [masterVolume, clearAllFades, rampSingleTrack])

  useEffect(() => {
    fadeOutActiveAudioRef.current = handleFadeOutActiveAudio
  }, [handleFadeOutActiveAudio])

  const handleAddAudioFiles = (e) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return

    const created = files.map((file, idx) => {
      const id = `aud-${Date.now()}-${idx}`
      const url = URL.createObjectURL(file)
      const cleanName = file.name.replace(/\.[^.]+$/, '')
      audioBlobsRef.current[id] = file
      attachAudioElement(id, url, false, 0)
      return {
        id,
        name: cleanName,
        fileName: file.name,
        url,
        loop: false,
        startTime: 0,
        currentTime: 0,
        duration: 0
      }
    })

    setAudioTracks((prev) => {
      const next = [...prev, ...created]
      persistAudioTracksToIdb(next)
      return next
    })
    e.target.value = ''
  }

  const handleDeleteAudioTrack = (trackId) => {
    const targetTrack = audioTracks.find((t) => t.id === trackId)
    requestDeleteConfirm(
      'Hapus Audio?',
      `Audio "${targetTrack?.name || 'ini'}" akan dihapus permanen dari daftar audio dan penyimpanan.`,
      () => {
        clearTrackFade(trackId)
        const el = audioInstancesRef.current[trackId]
        if (el) {
          el.pause()
          el.src = ''
          delete audioInstancesRef.current[trackId]
        }
        delete audioBlobsRef.current[trackId]
        delete audioStartTimesRef.current[trackId]
        setAudioTracks((prev) => {
          const target = prev.find((t) => t.id === trackId)
          if (target?.url) URL.revokeObjectURL(target.url)
          const next = prev.filter((t) => t.id !== trackId)
          persistAudioTracksToIdb(next)
          return next
        })
        setSlideAudioLinks((prev) => {
          const next = { ...prev }
          Object.keys(next).forEach((slId) => {
            if (next[slId]?.trackId === trackId) delete next[slId]
          })
          return next
        })
        if (playingTrackId === trackId) setPlayingTrackId(null)
      }
    )
  }

  const handleToggleTrackLoop = (trackId) => {
    setAudioTracks((prev) => {
      const next = prev.map((t) => {
        if (t.id !== trackId) return t
        const nextLoop = !t.loop
        if (audioInstancesRef.current[trackId]) {
          audioInstancesRef.current[trackId]._customLoop = nextLoop
        }
        return { ...t, loop: nextLoop }
      })
      persistAudioTracksToIdb(next)
      return next
    })
  }

  const handleUpdateTrackStartTime = (trackId, secondsVal) => {
    const el = audioInstancesRef.current[trackId]
    const maxSec = el && el.duration > 1 ? Math.floor(el.duration - 1) : 9999
    const safeSec = Math.max(0, Math.min(maxSec, Math.floor(Number(secondsVal) || 0)))
    audioStartTimesRef.current[trackId] = safeSec
    if (el && el.paused && el.currentTime < safeSec) {
      el.currentTime = safeSec
    }
    setAudioTracks((prev) => {
      const next = prev.map((t) => (t.id === trackId ? { ...t, startTime: safeSec, currentTime: el?.paused ? safeSec : t.currentTime } : t))
      persistAudioTracksToIdb(next)
      return next
    })
  }

  // Cleanup semua audio instances saat modal ditutup ATAU unmount (mencegah zombie audio saat HMR!)
  useEffect(() => {
    if (!open) {
      switchSeqRef.current++
      clearAllFades()
      Object.values(audioInstancesRef.current).forEach((el) => {
        try { el.pause() } catch {}
      })
      setPlayingTrackId(null)
    }
    return () => {
      switchSeqRef.current++
      clearAllFades()
      Object.values(audioInstancesRef.current).forEach((el) => {
        try { el.pause() } catch {}
      })
    }
  }, [open, clearAllFades])

  // Step across the ENTIRE rundown seamlessly in Single-Screen Present Mode
  const handleSingleScreenStep = useCallback((delta) => {
    if (!allSlidesList.length) return
    const curIdx = allSlidesList.findIndex((s) => s.id === programSlide?.id)
    const nextIdx = curIdx < 0 ? 0 : Math.max(0, Math.min(allSlidesList.length - 1, curIdx + delta))
    const nextSlide = allSlidesList[nextIdx]
    if (nextSlide) {
      setActiveSceneId(nextSlide._sceneId)
      setPreviewSlideId(nextSlide.id)
      sendToProgram(nextSlide)
    }
  }, [allSlidesList, programSlide?.id, sendToProgram])

  const enterSingleScreenPresent = useCallback(async () => {
    if (!programSlide && previewSlide) {
      sendToProgram(previewSlide)
    }
    setSingleScreenPresent(true)
    setPresentHudVisible(true)
    if (presentHudTimerRef.current) clearTimeout(presentHudTimerRef.current)
    presentHudTimerRef.current = setTimeout(() => setPresentHudVisible(false), 2600)
    try {
      await document.documentElement.requestFullscreen()
    } catch {
      // tetap jalan fullscreen overlay meski API diblokir
    }
  }, [programSlide, previewSlide, sendToProgram])

  const exitSingleScreenPresent = useCallback(async () => {
    setSingleScreenPresent(false)
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
    } catch {}
  }, [])

  // Sinkronkan keluar mode present jika user menekan Esc keluar dari Fullscreen browser
  useEffect(() => {
    if (!singleScreenPresent) return
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setSingleScreenPresent(false)
      }
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [singleScreenPresent])

  // Keyboard shortcuts (mendukung Studio Mode maupun Mode Present 1 Layar + Presenter Clicker!)
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e) => {
      if (confirmDialog) {
        if (e.key === 'Escape') {
          e.preventDefault()
          setConfirmDialog(null)
        }
        return
      }
      const tag = (e.target?.tagName || '').toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return

      if (singleScreenPresent) {
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ' || e.key === 'Enter') {
          e.preventDefault()
          handleSingleScreenStep(1)
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault()
          handleSingleScreenStep(-1)
        } else if (e.key === 'c' || e.key === 'C') {
          e.preventDefault()
          handleTriggerConfetti()
        } else if (e.key === 'b' || e.key === 'B') {
          e.preventDefault()
          setBlackout((prev) => !prev)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          exitSingleScreenPresent()
        }
        return
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault()
        handleStepSlide(1)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        handleStepSlide(-1)
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        handleTransitionNow()
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault()
        handleTriggerConfetti()
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault()
        setBlackout((prev) => !prev)
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault()
        handleToggleAudioDuck()
      } else if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1
        const track = audioTracks[idx]
        if (track) {
          e.preventDefault()
          handlePlayTrack(track.id)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, confirmDialog, singleScreenPresent, handleSingleScreenStep, exitSingleScreenPresent, handleStepSlide, handleTransitionNow, handleTriggerConfetti, handleToggleAudioDuck, handlePlayTrack, audioTracks])

  // Buka Layar Proyektor ke TAB BARU via root query param (100% kebal 404 di Hostinger meski tanpa .htaccess)
  const handleOpenProjectorTab = () => {
    const url = `${window.location.origin}/?live_stage_projector=1`
    const tab = window.open(url, '_blank', 'noopener=no')
    if (!tab) {
      alert('Tab baru diblokir oleh browser. Izinkan pop-up/tab baru untuk eBudimulia agar Layar Proyektor dapat dibuka.')
    }
  }

  const handlePickCustomVideo = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (customVideoUrl) URL.revokeObjectURL(customVideoUrl)
    const url = URL.createObjectURL(file)
    customVideoBlobRef.current = file
    setCustomVideoUrl(url)
    setCustomVideoName(file.name)
    setBackgroundMode('custom-video')
    channelRef.current?.postMessage({ type: 'VIDEO_BLOB', blob: file })
    idbSet(IDB_BG_VIDEO_KEY, { name: file.name, blob: file }).catch(() => {})
    e.target.value = ''
  }

  // ─── CUSTOM SCENES & VIDEO/GAMBAR SLIDES (PERSISTED IN INDEXEDDB) ───
  const handleCreateCustomScene = (rawName) => {
    const title = String(rawName || '').trim() || `Scene Baru ${customScenes.length + 1}`
    const sceneId = `cscene-${Date.now()}`
    const introSlideId = `cslide-${Date.now()}-intro`
    const initialSlide = {
      id: introSlideId,
      label: `Pembatas — ${title}`,
      shortTag: 'JUDUL',
      type: 'divider',
      eyebrow: `ACARA • ${schoolName}`,
      title: title.toUpperCase(),
      rangeTitle: '',
      subtitle: semesterLabel
    }
    const newScene = { id: sceneId, name: title, slides: [initialSlide] }
    setCustomScenes((prev) => {
      const next = [...prev, newScene]
      persistCustomScenesToIdb(next)
      return next
    })
    setSceneOrder((prev) => {
      const base = prev.length > 0 ? [...prev] : [...DEFAULT_SCENE_ORDER]
      const curIdx = base.indexOf(activeSceneId)
      if (curIdx >= 0) {
        base.splice(curIdx + 1, 0, sceneId)
      } else {
        base.push(sceneId)
      }
      return base
    })
    setActiveSceneId(sceneId)
    setPreviewSlideId(introSlideId)
    setInspectorOpen(true)
    setInspectorTab('slide')
    setNewSceneName('')
    setAddingSceneOpen(false)
  }

  const handleMoveScene = (sceneId, delta) => {
    setSceneOrder((prev) => {
      const currentIds = scenes.map((s) => s.id)
      const idx = currentIds.indexOf(sceneId)
      const targetIdx = idx + delta
      if (idx < 0 || targetIdx < 0 || targetIdx >= currentIds.length) return prev
      const next = [...currentIds]
      const [moved] = next.splice(idx, 1)
      next.splice(targetIdx, 0, moved)
      return next
    })
  }

  const handleRenameCustomScene = (sceneId, nextName) => {
    setCustomScenes((prev) => {
      const next = prev.map((sc) => (sc.id === sceneId ? { ...sc, name: nextName } : sc))
      persistCustomScenesToIdb(next)
      return next
    })
  }

  const handleDeleteCustomScene = (sceneId) => {
    const target = customScenes.find((sc) => sc.id === sceneId)
    if (!target) return
    requestDeleteConfirm(
      'Hapus Scene?',
      `Scene "${target.name}" beserta ${target.slides?.length || 0} slide/video di dalamnya akan dihapus permanen.`,
      () => {
        ;(target.slides || []).forEach((sl) => {
          if (sl.mediaUrl && sl.mediaUrl.startsWith('blob:')) {
            try { URL.revokeObjectURL(sl.mediaUrl) } catch {}
          }
          delete customSlideBlobsRef.current[sl.id]
          idbDel(IDB_SLIDE_BLOB_PREFIX + sl.id).catch(() => {})
        })
        setCustomScenes((prev) => {
          const next = prev.filter((sc) => sc.id !== sceneId)
          persistCustomScenesToIdb(next)
          return next
        })
        setSceneOrder((prev) => prev.filter((id) => id !== sceneId))
        if (activeSceneId === sceneId) {
          setActiveSceneId('cover')
          setPreviewSlideId('cover-main')
        }
      }
    )
  }

  const handleAddCustomMediaSlide = (e) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return

    const newSlides = files.map((file, idx) => {
      const isVideo = file.type.startsWith('video/')
      const slideId = `media-${Date.now()}-${idx}`
      const mediaUrl = URL.createObjectURL(file)
      customSlideBlobsRef.current[slideId] = file
      idbSet(IDB_SLIDE_BLOB_PREFIX + slideId, file).catch(() => {})
      channelRef.current?.postMessage({ type: 'SLIDE_MEDIA_BLOB', slideId, blob: file })
      return {
        id: slideId,
        label: file.name.replace(/\.[^.]+$/, ''),
        fileName: file.name,
        shortTag: isVideo ? 'VIDEO' : 'GAMBAR',
        type: 'media',
        mediaKind: isVideo ? 'video' : 'image',
        mediaUrl,
        videoMuted: false,
        videoLoop: false,
        autoFadeBgm: true
      }
    })

    const activeIsCustom = customScenes.some((sc) => sc.id === activeSceneId)
    if (activeIsCustom) {
      setCustomScenes((prev) => {
        const next = prev.map((sc) =>
          sc.id === activeSceneId ? { ...sc, slides: [...(sc.slides || []), ...newSlides] } : sc
        )
        persistCustomScenesToIdb(next)
        return next
      })
    } else {
      // Tambahkan langsung ke scene bawaan yang sedang aktif!
      setExtraSceneSlides((prev) => ({
        ...prev,
        [activeSceneId]: [...(prev[activeSceneId] || []), ...newSlides]
      }))
    }
    setPreviewSlideId(newSlides[0].id)
    setInspectorOpen(true)
    setInspectorTab('slide')
    if (autoLive) sendToProgram(newSlides[0])
    e.target.value = ''
  }

  const handleAddDividerToCustomScene = (sceneId) => {
    const targetSceneObj = scenes.find((sc) => sc.id === sceneId)
    const sceneTitle = targetSceneObj?.name || 'JUDUL'
    const slideId = `cslide-${Date.now()}`
    const newSlide = {
      id: slideId,
      label: `Judul — ${sceneTitle}`,
      shortTag: 'JUDUL',
      type: 'divider',
      eyebrow: `ACARA • ${schoolName}`,
      title: String(sceneTitle).toUpperCase(),
      rangeTitle: '',
      subtitle: semesterLabel
    }
    const isCustom = customScenes.some((sc) => sc.id === sceneId)
    if (isCustom) {
      setCustomScenes((prev) => {
        const next = prev.map((sc) =>
          sc.id === sceneId ? { ...sc, slides: [...(sc.slides || []), newSlide] } : sc
        )
        persistCustomScenesToIdb(next)
        return next
      })
    } else {
      setExtraSceneSlides((prev) => ({
        ...prev,
        [sceneId]: [...(prev[sceneId] || []), newSlide]
      }))
    }
    setPreviewSlideId(slideId)
    setInspectorOpen(true)
    setInspectorTab('slide')
  }

  const handleUpdateCustomSlide = (sceneId, slideId, patch) => {
    const isCustom = customScenes.some((sc) => sc.id === sceneId)
    if (isCustom) {
      setCustomScenes((prev) => {
        const next = prev.map((sc) => {
          if (sc.id !== sceneId) return sc
          return {
            ...sc,
            slides: (sc.slides || []).map((sl) => (sl.id === slideId ? { ...sl, ...patch } : sl))
          }
        })
        persistCustomScenesToIdb(next)
        return next
      })
    } else {
      setExtraSceneSlides((prev) => ({
        ...prev,
        [sceneId]: (prev[sceneId] || []).map((sl) => (sl.id === slideId ? { ...sl, ...patch } : sl))
      }))
    }
    setProgramSlide((prev) => (prev && prev.id === slideId ? { ...prev, ...patch } : prev))
  }

  const handleRemoveCustomMediaSlide = useCallback((slideId, sceneIdOverride = null) => {
    const ownerCustomScene = customScenes.find((sc) =>
      sceneIdOverride ? sc.id === sceneIdOverride : (sc.slides || []).some((sl) => sl.id === slideId)
    )
    if (ownerCustomScene) {
      const targetSlide = (ownerCustomScene.slides || []).find((sl) => sl.id === slideId)
      requestDeleteConfirm(
        'Hapus Slide?',
        `Slide "${targetSlide?.label || 'ini'}" akan dihapus permanen dari scene "${ownerCustomScene.name}".`,
        () => {
          if (targetSlide?.mediaUrl && targetSlide.mediaUrl.startsWith('blob:')) {
            try { URL.revokeObjectURL(targetSlide.mediaUrl) } catch {}
          }
          delete customSlideBlobsRef.current[slideId]
          idbDel(IDB_SLIDE_BLOB_PREFIX + slideId).catch(() => {})

          setCustomScenes((prev) => {
            const next = prev.map((sc) => {
              if (sc.id !== ownerCustomScene.id) return sc
              const remaining = (sc.slides || []).filter((item) => item.id !== slideId)
              if (previewSlideId === slideId) {
                setPreviewSlideId(remaining[0]?.id || 'cover-main')
              }
              return { ...sc, slides: remaining }
            })
            persistCustomScenesToIdb(next)
            return next
          })
        }
      )
      return
    }

    // Cek apakah slide ini adalah extra slide di scene bawaan
    const extraOwnerId =
      sceneIdOverride && (extraSceneSlides[sceneIdOverride] || []).some((sl) => sl.id === slideId)
        ? sceneIdOverride
        : Object.keys(extraSceneSlides).find((k) => (extraSceneSlides[k] || []).some((sl) => sl.id === slideId))
    if (!extraOwnerId) return
    const targetExtra = (extraSceneSlides[extraOwnerId] || []).find((sl) => sl.id === slideId)
    requestDeleteConfirm(
      'Hapus Slide Tambahan?',
      `Slide "${targetExtra?.label || 'ini'}" akan dihapus permanen.`,
      () => {
        if (targetExtra?.mediaUrl && targetExtra.mediaUrl.startsWith('blob:')) {
          try { URL.revokeObjectURL(targetExtra.mediaUrl) } catch {}
        }
        delete customSlideBlobsRef.current[slideId]
        idbDel(IDB_SLIDE_BLOB_PREFIX + slideId).catch(() => {})
        setExtraSceneSlides((prev) => ({
          ...prev,
          [extraOwnerId]: (prev[extraOwnerId] || []).filter((sl) => sl.id !== slideId)
        }))
        if (previewSlideId === slideId) setPreviewSlideId('cover-main')
      }
    )
  }, [customScenes, extraSceneSlides, previewSlideId, persistCustomScenesToIdb, requestDeleteConfirm])

  const handleImageFileToDataUri = (file, cb) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') cb(reader.result)
    }
    reader.readAsDataURL(file)
  }

  const filteredLibraryStudents = useMemo(() => {
    const q = librarySearch.trim().toLowerCase()
    if (!q) return allStudentOptions.slice(0, 30)
    return allStudentOptions
      .filter((s) => s.nama.toLowerCase().includes(q) || s.kelas.toLowerCase().includes(q))
      .slice(0, 40)
  }, [allStudentOptions, librarySearch])

  const updateSlideOverride = (slideId, patch) => {
    setSlideOverrides((prev) => ({
      ...prev,
      [slideId]: { ...(prev[slideId] || {}), ...patch }
    }))
  }

  const handleUpdateSlideLayout = useCallback((slideId, layoutPatch) => {
    if (!slideId) return
    setSlideOverrides((prev) => {
      const curOv = prev[slideId] || {}
      const nextLayout = { ...(curOv.layoutStyle || {}), ...layoutPatch }
      return {
        ...prev,
        [slideId]: { ...curOv, layoutStyle: nextLayout }
      }
    })
  }, [])

  const handleResetSlideLayout = useCallback((slideId) => {
    if (!slideId) return
    setSlideOverrides((prev) => {
      if (!prev[slideId]) return prev
      const nextOv = { ...prev[slideId] }
      delete nextOv.layoutStyle
      return { ...prev, [slideId]: nextOv }
    })
  }, [])

  if (!open) return null

  const studioUi = (
    <div className="fixed inset-0 z-[10025] bg-[#0D0E11] text-zinc-100 flex flex-col select-none overflow-hidden font-sans">
      <input ref={videoInputRef} type="file" accept="video/mp4,video/webm,video/quicktime" onChange={handlePickCustomVideo} className="hidden" />
      <input ref={mediaInputRef} type="file" accept="video/*,image/*" multiple onChange={handleAddCustomMediaSlide} className="hidden" />
      <input ref={audioFileInputRef} type="file" accept="audio/*" multiple onChange={handleAddAudioFiles} className="hidden" />

      {/* ─── TOP BROADCAST TOOLBAR (MATTE CARBON PRO UI) ─── */}
      <div className="h-12 px-3.5 bg-[#14161A] border-b border-[#252830] flex items-center justify-between gap-3 shrink-0">
        {/* Brand & Status */}
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-red-500" />
            <span className="text-[13px] font-bold tracking-tight text-zinc-100">
              eBudimulia Stage
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#22252D] border border-[#323642] text-zinc-300 text-[10px] font-semibold uppercase tracking-wider">
              Studio
            </span>
          </div>
          {photosLoading && (
            <span className="text-[11px] text-zinc-400">Memuat foto murid...</span>
          )}
        </div>

        {/* Center Theme & Background Mode Switcher */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 bg-[#0D0E11] rounded-md px-2 py-1 border border-[#252830] text-[11px]">
            <IconPalette size={13} className="text-zinc-400 shrink-0" />
            <select
              value={stageTheme}
              onChange={(e) => setStageTheme(e.target.value)}
              className="bg-transparent text-zinc-100 font-medium outline-none cursor-pointer pr-1"
              title="Pilih Tema Tampilan Presentasi"
            >
              {Object.values(STAGE_THEMES).map((t) => (
                <option key={t.id} value={t.id} className="bg-[#14161A] text-zinc-100">
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center bg-[#0D0E11] rounded-md p-0.5 border border-[#252830] text-[11px]">
          <button
            type="button"
            onClick={() => setBackgroundMode('animated-gold')}
            className={`px-2.5 py-1 rounded flex items-center gap-1.5 font-medium cursor-pointer transition-colors ${
              backgroundMode === 'animated-gold' ? 'bg-[#252932] text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <IconSparkles size={13} />
            <span>Motion Gold</span>
          </button>
          <button
            type="button"
            onClick={() => videoInputRef.current?.click()}
            className={`px-2.5 py-1 rounded flex items-center gap-1.5 font-medium cursor-pointer transition-colors ${
              backgroundMode === 'custom-video' ? 'bg-[#252932] text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
            title={customVideoName || 'Pilih file video background (.mp4)'}
          >
            <IconVideo size={13} />
            <span>{customVideoName ? customVideoName.slice(0, 14) : 'Video MP4'}</span>
          </button>
          <button
            type="button"
            onClick={() => setBackgroundMode('greenscreen')}
            className={`px-2.5 py-1 rounded flex items-center gap-1.5 font-medium cursor-pointer transition-colors ${
              backgroundMode === 'greenscreen' ? 'bg-emerald-700 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <IconColorFilter size={13} />
            <span>Chroma Key</span>
          </button>
        </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            className="px-2.5 py-1.5 rounded-md bg-[#1D2027] hover:bg-[#272B34] border border-[#2C303A] text-zinc-200 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer"
            title="Tambahkan slide gambar atau video dari Canva"
          >
            <IconPhotoPlus size={14} />
            <span>Media</span>
          </button>

          <button
            type="button"
            onClick={handleTriggerConfetti}
            className="px-2.5 py-1.5 rounded-md bg-[#1D2027] hover:bg-[#272B34] border border-[#2C303A] text-zinc-200 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer"
            title="Confetti Emas (Shortcut: C)"
          >
            <IconConfetti size={14} />
            <span>Confetti</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setInspectorOpen(true)
              setInspectorTab('audio')
            }}
            className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer ${
              playingTrackId
                ? 'bg-emerald-950/70 border-emerald-500/70 text-emerald-300'
                : 'bg-[#1D2027] hover:bg-[#272B34] border-[#2C303A] text-zinc-200'
            }`}
            title="Daftar Audio & Musik Acara (Shortcut 1–9, M untuk Duck)"
          >
            <IconMusic size={14} />
            <span>{playingTrackId ? (audioDucked ? 'Audio Ducked' : 'Audio On') : 'Audio'}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleStandby}
            className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer ${
              standby
                ? 'bg-amber-600/30 border-amber-400 text-amber-200'
                : 'bg-[#1D2027] hover:bg-[#272B34] border-[#2C303A] text-zinc-200'
            }`}
            title={standbySceneObj ? `Standby aktifkan scene "${standbySceneObj.name}"` : 'Standby / Logo Hold (bisa tag scene sebagai Standby di tab Overlay)'}
          >
            <span>{standby ? 'Standby On' : 'Standby'}</span>
          </button>

          <button
            type="button"
            onClick={() => setBlackout((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer ${
              blackout
                ? 'bg-red-600 border-red-500 text-white'
                : 'bg-[#1D2027] hover:bg-[#272B34] border-[#2C303A] text-zinc-200'
            }`}
            title="Blackout Layar (Shortcut: B)"
          >
            <IconEyeOff size={14} />
            <span>{blackout ? 'Blackout On' : 'Blackout'}</span>
          </button>

          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            className={`px-2.5 py-1.5 rounded-md border text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer ${
              inspectorOpen
                ? 'bg-[#282D38] border-zinc-500 text-white'
                : 'bg-[#1D2027] hover:bg-[#272B34] border-[#2C303A] text-zinc-300'
            }`}
          >
            <IconEdit size={14} />
            <span>Edit Konten</span>
          </button>

          <button
            type="button"
            onClick={enterSingleScreenPresent}
            className="px-3 py-1.5 rounded-md bg-zinc-100 hover:bg-white border border-white text-zinc-950 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
            title="Mode Presentasi Fullscreen untuk 1 Monitor / Mirror Display (Bisa pakai Clicker / Panah)"
          >
            <IconMaximize size={13} />
            <span>Present 1 Layar</span>
          </button>

          <button
            type="button"
            onClick={handleOpenProjectorTab}
            className={`px-3 py-1.5 rounded-md text-[11px] font-semibold cursor-pointer flex items-center gap-1.5 border ${
              projectorConnected
                ? 'bg-emerald-950/80 border-emerald-600/70 text-emerald-300 hover:bg-emerald-900/70'
                : 'bg-[#1D2027] hover:bg-[#272B34] border-[#2C303A] text-zinc-200'
            }`}
            title="Buka Layar Proyektor di Tab Baru (Untuk 2 Monitor / Extended Display)"
          >
            <span className={`w-1.5 h-1.5 rounded-full ${projectorConnected ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
            <IconExternalLink size={13} />
            <span>{projectorConnected ? 'Tab Proyektor Aktif' : 'Tab Proyektor (2 Layar)'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md bg-[#1D2027] hover:bg-red-600 border border-[#2C303A] text-zinc-300 hover:text-white cursor-pointer"
            title="Tutup Studio"
          >
            <IconX size={15} />
          </button>
        </div>
      </div>

      {/* ─── MAIN 3-COLUMN BROADCAST WORKSPACE ─── */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT RAIL: SCENES */}
        <div className="w-56 bg-[#14161A] border-r border-[#252830] flex flex-col shrink-0">
          <div className="px-3 py-2 border-b border-[#252830] flex items-center justify-between gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-400">
              Scenes
            </span>
            <button
              type="button"
              onClick={() => setAddingSceneOpen((v) => !v)}
              className="px-2 py-0.5 rounded bg-[#232731] hover:bg-zinc-100 text-zinc-200 hover:text-zinc-950 border border-[#353B48] text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
              title="Tambah Scene Baru (misal: Menyanyikan Lagu, Video Pembuka, dll)"
            >
              <IconPlus size={11} />
              <span>Scene</span>
            </button>
          </div>

          {addingSceneOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleCreateCustomScene(newSceneName)
              }}
              className="p-2 border-b border-[#252830] bg-[#101216] space-y-1.5"
            >
              <input
                type="text"
                autoFocus
                value={newSceneName}
                onChange={(e) => setNewSceneName(e.target.value)}
                placeholder="Nama scene (mis: Indonesia Raya)"
                className="w-full px-2 py-1 rounded bg-[#181B21] border border-[#343946] text-[11px] text-zinc-100 outline-none focus:border-zinc-400"
              />
              <div className="flex items-center gap-1">
                <button
                  type="submit"
                  className="flex-1 py-1 rounded bg-zinc-100 hover:bg-white text-zinc-950 text-[10.5px] font-semibold cursor-pointer"
                >
                  Tambah
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingSceneOpen(false)
                    setNewSceneName('')
                  }}
                  className="px-2 py-1 rounded bg-[#1D2027] hover:bg-[#272B34] text-zinc-400 text-[10.5px] cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </form>
          )}

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {scenes.map((sc, scIdx) => {
              const IconComp = sc.Icon
              const isSelected = sc.id === activeSceneId
              return (
                <div
                  key={sc.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActiveSceneId(sc.id)
                    if (sc.slides[0]) handleSelectSlide(sc.slides[0])
                  }}
                  className={`w-full px-2 py-2 rounded-md text-left cursor-pointer transition-colors flex items-center gap-2 group ${
                    isSelected
                      ? 'bg-[#232731] text-white border border-[#353B48]'
                      : 'text-zinc-400 hover:bg-[#1B1E24] hover:text-zinc-200 border border-transparent'
                  }`}
                >
                  <IconComp size={14} className={isSelected ? 'text-zinc-100 shrink-0' : 'text-zinc-500 shrink-0'} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[11.5px] font-medium truncate">{sc.name}</div>
                    <div className="text-[9.5px] text-zinc-500 flex items-center gap-1.5">
                      <span>{sc.slides.length} slide</span>
                      {standbySceneId === sc.id && (
                        <span className="px-1 py-0.2 rounded bg-amber-500/20 border border-amber-500/50 text-amber-300 text-[8.5px] font-bold uppercase tracking-wider">
                          Standby
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    {scIdx > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleMoveScene(sc.id, -1)
                        }}
                        className="p-0.5 rounded hover:bg-[#323744] text-zinc-400 hover:text-white cursor-pointer"
                        title="Naikkan urutan scene"
                      >
                        <IconChevronUp size={12} />
                      </button>
                    )}
                    {scIdx < scenes.length - 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleMoveScene(sc.id, 1)
                        }}
                        className="p-0.5 rounded hover:bg-[#323744] text-zinc-400 hover:text-white cursor-pointer"
                        title="Turunkan urutan scene"
                      >
                        <IconChevronDown size={12} />
                      </button>
                    )}
                    {sc.isCustom && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDeleteCustomScene(sc.id)
                        }}
                        className="p-0.5 rounded hover:bg-red-950/70 text-zinc-500 hover:text-red-400 cursor-pointer"
                        title="Hapus scene ini"
                      >
                        <IconTrash size={11} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="p-2.5 border-t border-[#252830] text-[10px] text-zinc-500 space-y-1 bg-[#111317]">
            <div className="flex justify-between"><span>Geser Slide</span><span className="text-zinc-300 font-mono">← / →</span></div>
            <div className="flex justify-between"><span>Take / Live</span><span className="text-zinc-300 font-mono">Space</span></div>
            <div className="flex justify-between"><span>Confetti / Black</span><span className="text-zinc-300 font-mono">C / B</span></div>
          </div>
        </div>

        {/* CENTER WORKSPACE: PVW / PGM MONITORS + SLIDE DECK */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* MONITORS BAY */}
          <div className="flex-1 min-h-0 p-3 flex items-center justify-center gap-3 overflow-hidden bg-[#0D0E11]">
            {/* PREVIEW MONITOR (GREEN TALLY) */}
            <div className="flex-1 min-w-0 flex flex-col items-center justify-center h-full">
              <div className="w-full max-w-[680px]">
                <div className="flex items-center justify-between mb-1 px-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-400 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Preview
                  </span>
                  <span className="text-[11px] text-zinc-400 truncate max-w-[240px]">
                    {previewSlide?.label || '—'}
                  </span>
                </div>
                <div className="w-full aspect-video bg-black rounded-md border-2 border-emerald-500/70 overflow-hidden shadow-2xl">
                  <LiveStageCanvas
                    slide={previewSlide}
                    liveKey={0}
                    stageTheme={stageTheme}
                    transitionType="cut"
                    backgroundMode={backgroundMode}
                    customVideoUrl={customVideoUrl}
                    schoolName={schoolName}
                    semesterLabel={semesterLabel}
                    animateEntrance={false}
                    allowMediaAudio={false}
                    interactiveEdit={true}
                    onLayoutChange={(patch) => previewSlide && handleUpdateSlideLayout(previewSlide.id, patch)}
                    blackout={false}
                  />
                </div>
              </div>
            </div>

            {/* CENTER TRANSITION SWITCHER */}
            <div className="w-36 shrink-0 flex flex-col items-stretch justify-center gap-2">
              <button
                type="button"
                onClick={handleTransitionNow}
                className="py-2.5 px-3 rounded-md bg-red-600 hover:bg-red-500 text-white font-bold text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-lg cursor-pointer active:scale-95 transition-transform"
              >
                <IconArrowsExchange size={15} />
                <span>Take / Live</span>
              </button>

              <div className="bg-[#14161A] rounded-md p-2 border border-[#252830] space-y-1">
                <div className="text-[9.5px] font-semibold uppercase tracking-widest text-zinc-500 mb-1">
                  Transisi
                </div>
                {[
                  { id: 'fade', label: 'Fade' },
                  { id: 'fade-black', label: 'Fade Black' },
                  { id: 'zoom-gold', label: 'Zoom' },
                  { id: 'slide-up', label: 'Slide Up' },
                  { id: 'cut', label: 'Cut' }
                ].map((tr) => (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => setTransitionType(tr.id)}
                    className={`w-full py-1 px-2 rounded text-[11px] font-medium text-left cursor-pointer transition-colors ${
                      transitionType === tr.id
                        ? 'bg-[#282D38] text-white'
                        : 'text-zinc-400 hover:bg-[#1B1E24] hover:text-zinc-200'
                    }`}
                  >
                    {tr.label}
                  </button>
                ))}

                <div className="flex items-center gap-1 pt-1.5 mt-1 border-t border-[#252830]">
                  {[300, 450, 700].map((ms) => (
                    <button
                      key={ms}
                      type="button"
                      onClick={() => setTransitionMs(ms)}
                      className={`flex-1 py-0.5 rounded text-[9.5px] font-mono cursor-pointer ${
                        transitionMs === ms ? 'bg-[#282D38] text-white' : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      {ms}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-[#14161A] border border-[#252830] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoLive}
                  onChange={(e) => setAutoLive(e.target.checked)}
                  className="rounded accent-red-500"
                />
                <span className="text-[10.5px] font-medium text-zinc-300">Auto-Live</span>
              </label>
            </div>

            {/* PROGRAM MONITOR (RED TALLY) */}
            <div className="flex-1 min-w-0 flex flex-col items-center justify-center h-full">
              <div className="w-full max-w-[680px]">
                <div className="flex items-center justify-between mb-1 px-0.5">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-red-400 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                    Program · On Air
                  </span>
                  <span className="text-[11px] text-zinc-300 truncate max-w-[240px]">
                    {standby && standbySceneObj ? `STANDBY · ${standbySceneObj.name}` : (programSlide?.label || '—')}
                  </span>
                </div>
                <div className="w-full aspect-video bg-black rounded-md border-2 border-red-600/80 overflow-hidden shadow-2xl">
                  <LiveStageCanvas
                    slide={effectiveProgramSlide}
                    liveKey={liveKey}
                    stageTheme={stageTheme}
                    transitionType={transitionType}
                    transitionMs={transitionMs}
                    backgroundMode={backgroundMode}
                    customVideoUrl={customVideoUrl}
                    schoolName={schoolName}
                    semesterLabel={semesterLabel}
                    standby={effectiveStandbyFlag}
                    standbyConfig={standbyConfig}
                    lowerThird={lowerThird}
                    animateEntrance={true}
                    allowMediaAudio={!singleScreenPresent}
                    confettiKey={confettiKey}
                    blackout={blackout}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* BOTTOM SLIDE DECK */}
          <div className="h-36 bg-[#14161A] border-t border-[#252830] flex flex-col shrink-0">
            <div className="px-3 py-1.5 border-b border-[#252830] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11px] font-semibold text-zinc-200 truncate">
                  {activeScene?.name}
                </span>
                {activeScene?.id === 'akademik' && (
                  <div className="flex items-center gap-1">
                    {['ALL', '7', '8', '9', 'FINALE'].map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGradeFilter(g)}
                        className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                          gradeFilter === g
                            ? 'bg-zinc-100 text-zinc-950'
                            : 'bg-[#1D2027] text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {g === 'ALL' ? 'Semua' : g === 'FINALE' ? 'Finale' : `Kelas ${g}`}
                      </button>
                    ))}
                  </div>
                )}
                {activeScene && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => mediaInputRef.current?.click()}
                      className="px-2 py-0.5 rounded bg-zinc-100 hover:bg-white text-zinc-950 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                      title="Tambahkan Video atau Gambar ke scene ini"
                    >
                      <IconUpload size={11} />
                      <span>+ Video / Gambar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddDividerToCustomScene(activeScene.id)}
                      className="px-2 py-0.5 rounded bg-[#1D2027] hover:bg-[#272B34] border border-[#2C303A] text-zinc-200 text-[10px] font-medium flex items-center gap-1 cursor-pointer"
                      title="Tambahkan Slide Judul / Pembatas ke scene ini"
                    >
                      <IconPlus size={11} />
                      <span>Slide Judul</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStepSlide(-1)}
                  className="px-2.5 py-1 rounded bg-[#1D2027] hover:bg-[#272B34] border border-[#2C303A] text-zinc-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                >
                  <IconChevronLeft size={13} />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStepSlide(1)}
                  className="px-2.5 py-1 rounded bg-[#272B34] hover:bg-[#323743] border border-[#3A404E] text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                >
                  <span>Next</span>
                  <IconChevronRight size={13} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-x-auto overflow-y-hidden px-3 py-2 flex items-center gap-2">
              {visibleSlides.length === 0 && activeScene?.isCustom && (
                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  className="h-full px-5 rounded-md border border-dashed border-[#383E4D] hover:border-zinc-400 text-zinc-400 hover:text-zinc-100 flex items-center gap-2 text-[11.5px] font-medium cursor-pointer"
                >
                  <IconUpload size={15} />
                  <span>Upload Video Lagu / Gambar ke Scene "{activeScene.name}"</span>
                </button>
              )}
              {visibleSlides.map((sl, idx) => {
                const isPreview = previewSlide?.id === sl.id
                const isProgram = programSlide?.id === sl.id
                return (
                  <div
                    key={sl.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelectSlide(sl)}
                    onDoubleClick={() => {
                      setPreviewSlideId(sl.id)
                      sendToProgram(sl)
                    }}
                    className={`h-full w-40 shrink-0 rounded-md p-2 text-left flex flex-col justify-between border transition-colors cursor-pointer relative group ${
                      isProgram
                        ? 'bg-[#261416] border-red-500 text-white'
                        : isPreview
                        ? 'bg-[#14231B] border-emerald-500 text-white'
                        : 'bg-[#1B1E24] border-[#292D36] hover:border-[#3E4452] text-zinc-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className={`text-[9.5px] font-bold uppercase tracking-wider flex items-center gap-1 ${
                        isProgram ? 'text-red-400' : isPreview ? 'text-emerald-400' : 'text-zinc-400'
                      }`}>
                        <span>{sl.shortTag || `#${idx + 1}`}</span>
                        {slideAudioLinks[sl.id]?.trackId && (
                          <IconMusic size={10} className="text-amber-400 shrink-0" title="Terhubung ke Audio Auto-Play" />
                        )}
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="text-[9px] font-mono text-zinc-500">
                          {isProgram ? 'LIVE' : isPreview ? 'PVW' : idx + 1}
                        </span>
                        {(sl.type === 'media' || activeScene?.isCustom || Boolean(sl._extraOwnerSceneId)) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleRemoveCustomMediaSlide(sl.id, sl._extraOwnerSceneId || (activeScene?.isCustom ? activeScene.id : null))
                            }}
                            className="p-0.5 rounded text-zinc-500 hover:text-red-400 hover:bg-red-950/60 cursor-pointer"
                            title="Hapus slide ini"
                          >
                            <IconTrash size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] font-medium leading-snug line-clamp-2">
                      {sl.label}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* RIGHT INSPECTOR PANEL: LIVE EDIT TEXT, IMPORT FOTO, & PILIH MURID PERPUSTAKAAN */}
        {inspectorOpen && (
          <div className="w-80 bg-[#14161A] border-l border-[#252830] flex flex-col shrink-0">
            <div className="px-2.5 py-2 border-b border-[#252830] flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                {[
                  { id: 'slide', label: 'Slide' },
                  { id: 'audio', label: 'Audio & FX' },
                  { id: 'overlay', label: 'Overlay' }
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setInspectorTab(t.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                      inspectorTab === t.id ? 'bg-[#252932] text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                className="text-zinc-500 hover:text-zinc-200 p-1 cursor-pointer"
              >
                <IconX size={14} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
              {/* ─── EXCLUSIVE AUDIO PLAYLIST (ZERO OVERLAP + LANJUTKAN / ULANG AWAL) ─── */}
              {inspectorTab === 'audio' && (
                <div className="space-y-3.5">
                  {/* Master Volume, Duck & Fade Out */}
                  <div className="p-3 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
                        <IconVolume2 size={13} /> Master Audio
                      </span>
                      <span className="text-[10px] font-mono text-zinc-400">
                        {Math.round(masterVolume * 100)}%
                      </span>
                    </div>

                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={masterVolume}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        setMasterVolume(v)
                        const activeEl = playingTrackId ? audioInstancesRef.current[playingTrackId] : null
                        if (activeEl && !audioDucked) activeEl.volume = v
                      }}
                      className="w-full accent-zinc-200 cursor-pointer"
                    />

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleToggleAudioDuck}
                        disabled={!playingTrackId}
                        className={`flex-1 py-1.5 rounded text-[11px] font-semibold border cursor-pointer disabled:opacity-40 ${
                          audioDucked
                            ? 'bg-amber-600/30 border-amber-400 text-amber-200'
                            : 'bg-[#252932] hover:bg-[#303642] border-[#383E4D] text-zinc-200'
                        }`}
                        title="Kecilkan volume halus saat MC/Kepsek bicara (Shortcut: M)"
                      >
                        {audioDucked ? 'Restore (M)' : 'Duck (M)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFadeOutActiveAudio(1200)}
                        disabled={!playingTrackId}
                        className="flex-1 py-1.5 rounded bg-[#252932] hover:bg-[#303642] border border-[#383E4D] text-zinc-200 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                        title="Turunkan audio perlahan lalu pause"
                      >
                        Fade Out
                      </button>
                    </div>
                  </div>

                  {/* Daftar Audio Custom */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
                        Daftar Audio ({audioTracks.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => audioFileInputRef.current?.click()}
                        className="px-2.5 py-1 rounded bg-zinc-100 hover:bg-white text-zinc-950 text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <IconPlus size={12} /> Tambah Audio
                      </button>
                    </div>

                    {audioTracks.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => audioFileInputRef.current?.click()}
                        className="w-full py-6 px-3 rounded-md border border-dashed border-[#343946] hover:border-zinc-400 text-zinc-400 hover:text-zinc-200 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <IconMusic size={20} />
                        <span className="text-[11.5px] font-semibold">Tambah File Lagu / Audio (MP3/WAV)</span>
                        <span className="text-[10px] text-zinc-500 text-center">
                          Bisa pilih beberapa file sekaligus. Hanya 1 audio yang berbunyi agar tidak saling menimpa.
                        </span>
                      </button>
                    ) : (
                      <div className="space-y-2">
                        {audioTracks.map((track, idx) => {
                          const isPlaying = playingTrackId === track.id
                          const startSec = Number(track.startTime) || 0
                          const isPausedMidway = !isPlaying && track.currentTime > startSec + 0.5
                          const progressPct = track.duration > 0 ? Math.min(100, (track.currentTime / track.duration) * 100) : 0
                          const startMarkerPct = track.duration > 0 ? Math.min(100, (startSec / track.duration) * 100) : 0

                          return (
                            <div
                              key={track.id}
                              className={`p-2.5 rounded-md border space-y-2 transition-colors ${
                                isPlaying
                                  ? 'bg-emerald-950/45 border-emerald-500/80'
                                  : isPausedMidway
                                  ? 'bg-[#1D1B15] border-amber-500/40'
                                  : 'bg-[#1B1E24] border-[#2A2E38]'
                              }`}
                            >
                              {/* Row 1: Shortcut number + Editable Name + Loop + Delete */}
                              <div className="flex items-center gap-1.5">
                                {idx < 9 && (
                                  <span className={`w-5 h-5 rounded text-[10px] font-mono font-bold flex items-center justify-center shrink-0 ${
                                    isPlaying ? 'bg-emerald-500 text-black' : 'bg-[#0D0E11] border border-[#343946] text-zinc-400'
                                  }`}>
                                    {idx + 1}
                                  </span>
                                )}
                                <input
                                  type="text"
                                  value={track.name}
                                  onChange={(e) => {
                                    const nextName = e.target.value
                                    setAudioTracks((prev) => {
                                      const next = prev.map((t) => (t.id === track.id ? { ...t, name: nextName } : t))
                                      persistAudioTracksToIdb(next)
                                      return next
                                    })
                                  }}
                                  placeholder="Nama Audio..."
                                  className="flex-1 min-w-0 bg-transparent text-[11.5px] font-semibold text-zinc-100 border-b border-transparent focus:border-zinc-500 outline-none py-0.5"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleToggleTrackLoop(track.id)}
                                  className={`p-1 rounded cursor-pointer ${track.loop ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-500 hover:text-zinc-200'}`}
                                  title={track.loop ? 'Loop Aktif' : 'Aktifkan Loop'}
                                >
                                  <IconRepeat size={12} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAudioTrack(track.id)}
                                  className="p-1 rounded text-zinc-500 hover:text-red-400 cursor-pointer"
                                  title="Hapus Audio"
                                >
                                  <IconTrash size={12} />
                                </button>
                              </div>

                              {/* Row 2: Clickable Progress Bar (with Start Cue Marker) & Time */}
                              <div className="space-y-1">
                                <div
                                  onClick={(e) => {
                                    const el = audioInstancesRef.current[track.id]
                                    if (!el || !track.duration) return
                                    const rect = e.currentTarget.getBoundingClientRect()
                                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                                    const nextTime = ratio * track.duration
                                    el.currentTime = nextTime
                                    setAudioTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, currentTime: nextTime } : t)))
                                  }}
                                  className="relative w-full h-2 rounded-full bg-[#0D0E11] overflow-hidden cursor-pointer"
                                  title="Klik untuk lompat ke posisi detik tertentu"
                                >
                                  <div
                                    className={`h-full transition-all duration-150 ${isPlaying ? 'bg-emerald-400' : 'bg-amber-400/70'}`}
                                    style={{ width: `${progressPct}%` }}
                                  />
                                  {startSec > 0 && (
                                    <div
                                      className="absolute top-0 bottom-0 w-0.5 bg-white"
                                      style={{ left: `${startMarkerPct}%` }}
                                      title={`Titik mulai: ${fmtAudioTime(startSec)}`}
                                    />
                                  )}
                                </div>
                                <div className="flex items-center justify-between text-[9.5px] font-mono text-zinc-400">
                                  <span>{isPlaying ? '● PLAYING' : isPausedMidway ? '❚❚ PAUSED' : 'SIAP'}</span>
                                  <span>{fmtAudioTime(track.currentTime)} / {fmtAudioTime(track.duration)}</span>
                                </div>
                              </div>

                              {/* Row 2.5: Cue Start Time Control (Mulai di detik ke-N) */}
                              <div className="flex items-center justify-between gap-1.5 bg-[#0D0E11] px-2 py-1 rounded border border-[#252830]">
                                <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                                  <span>Mulai di:</span>
                                  <input
                                    type="text"
                                    key={`${track.id}-st-${startSec}`}
                                    defaultValue={fmtAudioTime(startSec)}
                                    onBlur={(e) => handleUpdateTrackStartTime(track.id, parseStartTimeInput(e.target.value))}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.currentTarget.blur()
                                      }
                                    }}
                                    placeholder="00:00"
                                    className="w-12 px-1 py-0.5 rounded bg-[#181B22] border border-[#2F3440] text-zinc-100 font-mono text-[10px] text-center outline-none focus:border-zinc-400"
                                    title="Format mm:ss (misal 00:25) atau detik (misal 25), tekan Enter"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleUpdateTrackStartTime(track.id, Math.floor(track.currentTime || 0))}
                                  className="px-1.5 py-0.5 rounded bg-[#232731] hover:bg-[#303642] text-zinc-300 hover:text-white text-[9.5px] font-medium cursor-pointer"
                                  title="Jadikan posisi detik saat ini sebagai titik mulai permanen"
                                >
                                  Set Posisi Ini
                                </button>
                              </div>

                              {/* Row 3: Action Controls (Play / Pause / Lanjutkan / Ulang Awal) */}
                              <div className="flex items-center gap-1.5">
                                {isPlaying ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handlePlayTrack(track.id)}
                                      className="flex-1 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                                    >
                                      <IconPlayerPause size={13} /> Pause
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handlePlayTrack(track.id, { restart: true })}
                                      className="px-2.5 py-1.5 rounded bg-[#252932] hover:bg-[#313643] text-zinc-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                                      title="Putar ulang dari 00:00"
                                    >
                                      <IconRefresh size={12} /> Ulang
                                    </button>
                                  </>
                                ) : isPausedMidway ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handlePlayTrack(track.id, { restart: false })}
                                      className="flex-1 py-1.5 rounded bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                                    >
                                      <IconPlayerPlay size={13} /> Lanjutkan
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handlePlayTrack(track.id, { restart: true })}
                                      className="flex-1 py-1.5 rounded bg-[#252932] hover:bg-[#313643] border border-[#383E4D] text-zinc-100 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                                    >
                                      <IconRefresh size={12} /> Ulang Awal
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handlePlayTrack(track.id, { restart: true })}
                                    className="w-full py-1.5 rounded bg-[#252932] hover:bg-zinc-100 text-zinc-100 hover:text-zinc-950 border border-[#343946] text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                                  >
                                    <IconPlayerPlay size={13} /> Play Audio
                                  </button>
                                )}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ─── BROADCAST OVERLAYS (LOWER-THIRD & STANDBY) ─── */}
              {inspectorTab === 'overlay' && (
                <div className="space-y-3.5">
                  <div className="p-3 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
                      <IconLayoutBottombar size={13} /> Lower-Third Pengumuman
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Judul Pita</label>
                      <input
                        type="text"
                        value={lowerThird.title}
                        onChange={(e) => setLowerThird((p) => ({ ...p, title: e.target.value }))}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Isi Pengumuman</label>
                      <textarea
                        rows={2}
                        value={lowerThird.subtitle}
                        onChange={(e) => setLowerThird((p) => ({ ...p, subtitle: e.target.value }))}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setLowerThird((p) => ({ ...p, visible: !p.visible }))}
                      className={`w-full py-2 rounded font-semibold text-xs cursor-pointer ${
                        lowerThird.visible ? 'bg-red-600 hover:bg-red-500 text-white' : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {lowerThird.visible ? 'Sembunyikan Lower-Third' : 'Tampilkan di Proyektor'}
                    </button>
                  </div>

                  <div className="p-3 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-300">
                      Standby / Logo Hold
                    </div>
                    <p className="text-[10px] text-zinc-400 leading-relaxed">
                      Pilih salah satu Scene sebagai layar Standby (rekomendasi), atau pakai layar Logo Hold bawaan.
                    </p>

                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Scene Standby</label>
                      <select
                        value={standbySceneId}
                        onChange={(e) => setStandbySceneId(e.target.value)}
                        className="w-full px-2 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 text-[11px] outline-none focus:border-amber-400"
                      >
                        <option value="">— Bawaan (Logo Hold di bawah) —</option>
                        {scenes.map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            Scene: {sc.name} ({sc.slides.length} slide)
                          </option>
                        ))}
                      </select>
                    </div>

                    {!standbySceneId && (
                      <>

                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Judul Utama Standby</label>
                      <textarea
                        rows={2}
                        value={standbyConfig.title}
                        onChange={(e) => setStandbyConfig((p) => ({ ...p, title: e.target.value }))}
                        placeholder={schoolName}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none focus:border-zinc-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Subjudul Standby</label>
                      <input
                        type="text"
                        value={standbyConfig.subtitle}
                        onChange={(e) => setStandbyConfig((p) => ({ ...p, subtitle: e.target.value }))}
                        placeholder={semesterLabel}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none focus:border-zinc-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Catatan Bawah (Opsional)</label>
                      <input
                        type="text"
                        value={standbyConfig.note || ''}
                        onChange={(e) => setStandbyConfig((p) => ({ ...p, note: e.target.value }))}
                        placeholder="mis: Acara akan segera dimulai..."
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none focus:border-zinc-500"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Font Standby</label>
                        <select
                          value={standbyConfig.fontFamily || ''}
                          onChange={(e) => setStandbyConfig((p) => ({ ...p, fontFamily: e.target.value }))}
                          className="w-full px-2 py-1 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 text-[10.5px] outline-none"
                        >
                          {STAGE_FONT_OPTIONS.map((f) => (
                            <option key={f.id || 'default'} value={f.id}>{f.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Ukuran: {standbyConfig.textScale || 100}%</label>
                        <input
                          type="range"
                          min={60}
                          max={160}
                          step={5}
                          value={standbyConfig.textScale || 100}
                          onChange={(e) => setStandbyConfig((p) => ({ ...p, textScale: Number(e.target.value) }))}
                          className="w-full accent-amber-400 cursor-pointer mt-1.5"
                        />
                      </div>
                    </div>

                    <label className="flex items-center gap-2 px-2 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={standbyConfig.showLogo !== false}
                        onChange={(e) => setStandbyConfig((p) => ({ ...p, showLogo: e.target.checked }))}
                        className="rounded accent-amber-400"
                      />
                      <span className="text-[10.5px] text-zinc-300">Tampilkan Logo Sekolah</span>
                    </label>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={handleToggleStandby}
                      className={`w-full py-2 rounded font-semibold text-xs cursor-pointer ${
                        standby ? 'bg-amber-600 hover:bg-amber-500 text-white' : 'bg-[#252932] hover:bg-[#313643] text-zinc-100'
                      }`}
                    >
                      {standby ? 'Matikan Mode Standby' : 'Aktifkan Standby Sekarang'}
                    </button>
                  </div>
                </div>
              )}

              {/* ─── AUTO-PLAY AUDIO LINK UNTUK SLIDE AKTIF (SEMUA SCENE!) ─── */}
              {inspectorTab === 'slide' && previewSlide && (
                <div className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
                      <IconMusic size={12} className="text-amber-400" /> Auto-Play Audio Slide Ini
                    </span>
                    {audioTracks.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setInspectorTab('audio')}
                        className="text-[10px] text-amber-300 hover:underline cursor-pointer"
                      >
                        + Tambah Audio
                      </button>
                    )}
                  </div>

                  {audioTracks.length === 0 ? (
                    <div className="text-[10.5px] text-zinc-500 leading-snug">
                      Tambahkan lagu di tab <strong className="text-zinc-300">Audio &amp; FX</strong> dulu, lalu hubungkan ke slide ini agar otomatis berbunyi saat slide tayang.
                    </div>
                  ) : (
                    <>
                      <select
                        value={slideAudioLinks[previewSlide.id]?.trackId || ''}
                        onChange={(e) => {
                          const tid = e.target.value
                          setSlideAudioLinks((prev) => {
                            if (!tid) {
                              const next = { ...prev }
                              delete next[previewSlide.id]
                              return next
                            }
                            return {
                              ...prev,
                              [previewSlide.id]: {
                                trackId: tid,
                                mode: prev[previewSlide.id]?.mode || 'restart'
                              }
                            }
                          })
                        }}
                        className="w-full px-2 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 text-[11px] outline-none focus:border-zinc-500"
                      >
                        <option value="">— Tidak ada (Biarkan audio sebelumnya) —</option>
                        {audioTracks.map((t, i) => (
                          <option key={t.id} value={t.id}>
                            [{i + 1}] {t.name}
                          </option>
                        ))}
                      </select>

                      {slideAudioLinks[previewSlide.id]?.trackId && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setSlideAudioLinks((prev) => ({
                                ...prev,
                                [previewSlide.id]: { ...prev[previewSlide.id], mode: 'restart' }
                              }))
                            }
                            className={`flex-1 py-1 rounded text-[10px] font-semibold border cursor-pointer ${
                              (slideAudioLinks[previewSlide.id]?.mode || 'restart') === 'restart'
                                ? 'bg-zinc-100 text-zinc-950 border-white'
                                : 'bg-[#0D0E11] text-zinc-400 border-[#2A2E38]'
                            }`}
                          >
                            Mulai dari Awal
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSlideAudioLinks((prev) => ({
                                ...prev,
                                [previewSlide.id]: { ...prev[previewSlide.id], mode: 'resume' }
                              }))
                            }
                            className={`flex-1 py-1 rounded text-[10px] font-semibold border cursor-pointer ${
                              slideAudioLinks[previewSlide.id]?.mode === 'resume'
                                ? 'bg-zinc-100 text-zinc-950 border-white'
                                : 'bg-[#0D0E11] text-zinc-400 border-[#2A2E38]'
                            }`}
                          >
                            Lanjutkan (Resume)
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* ─── TIPOGRAFI & POSISI (OBS TRANSFORM: DRAG, FONT, UKURAN) ─── */}
              {inspectorTab === 'slide' && previewSlide && (
                <div className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2.5">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-300">
                      Tipografi &amp; Posisi (OBS)
                    </span>
                    {previewSlide.layoutStyle && Object.keys(previewSlide.layoutStyle).length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleResetSlideLayout(previewSlide.id)}
                        className="text-[10px] text-amber-300 hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  {previewSlide.type === 'media' ? (
                    <>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span>Skala Video / Gambar</span>
                          <span className="font-mono text-zinc-200">{previewSlide.layoutStyle?.mediaScale || 100}%</span>
                        </div>
                        <input
                          type="range"
                          min={40}
                          max={170}
                          step={2}
                          value={previewSlide.layoutStyle?.mediaScale || 100}
                          onChange={(e) => handleUpdateSlideLayout(previewSlide.id, { mediaScale: Number(e.target.value) })}
                          className="w-full accent-emerald-400 cursor-pointer"
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                        <span>Posisi X: {previewSlide.layoutStyle?.mediaX || 0}px</span>
                        <span>Y: {previewSlide.layoutStyle?.mediaY || 0}px</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Jenis Font</label>
                        <select
                          value={previewSlide.layoutStyle?.fontFamily || ''}
                          onChange={(e) => handleUpdateSlideLayout(previewSlide.id, { fontFamily: e.target.value })}
                          className="w-full px-2 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 text-[11px] outline-none focus:border-zinc-500"
                        >
                          {STAGE_FONT_OPTIONS.map((f) => (
                            <option key={f.id || 'default'} value={f.id}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span>Ukuran Judul</span>
                          <span className="font-mono text-zinc-200">{previewSlide.layoutStyle?.titleSize || 100}%</span>
                        </div>
                        <input
                          type="range"
                          min={55}
                          max={175}
                          step={2}
                          value={previewSlide.layoutStyle?.titleSize || 100}
                          onChange={(e) => handleUpdateSlideLayout(previewSlide.id, { titleSize: Number(e.target.value) })}
                          className="w-full accent-emerald-400 cursor-pointer"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-zinc-400">
                          <span>Ukuran Subjudul / Teks Tengah</span>
                          <span className="font-mono text-zinc-200">{previewSlide.layoutStyle?.subtitleSize || 100}%</span>
                        </div>
                        <input
                          type="range"
                          min={55}
                          max={175}
                          step={2}
                          value={previewSlide.layoutStyle?.subtitleSize || 100}
                          onChange={(e) => handleUpdateSlideLayout(previewSlide.id, { subtitleSize: Number(e.target.value) })}
                          className="w-full accent-emerald-400 cursor-pointer"
                        />
                      </div>
                    </>
                  )}

                  <div className="text-[9.5px] text-emerald-300/80 leading-snug">
                    Tip: Seret langsung teks/media bergaris hijau di layar Preview (kiri) untuk menggeser posisinya.
                  </div>
                </div>
              )}

              {/* ─── EDITOR EXTRA SLIDE (SLIDE JUDUL / VIDEO TAMBAHAN DI SCENE BAWAAN) ─── */}
              {inspectorTab === 'slide' && previewSlide?._extraOwnerSceneId && (
                <div className="p-2.5 rounded-md bg-[#1B1E24] border border-emerald-500/40 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-emerald-300">
                      {previewSlide.type === 'media'
                        ? previewSlide.mediaKind === 'video' ? 'Slide Video Tambahan' : 'Slide Gambar Tambahan'
                        : 'Edit Slide Judul Tambahan'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCustomMediaSlide(previewSlide.id, previewSlide._extraOwnerSceneId)}
                      className="text-zinc-500 hover:text-red-400 flex items-center gap-1 text-[10px] cursor-pointer"
                    >
                      <IconTrash size={12} /> Hapus
                    </button>
                  </div>

                  {previewSlide.type === 'media' ? (
                    <>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Nama Slide</label>
                        <input
                          type="text"
                          value={previewSlide.label || ''}
                          onChange={(e) => handleUpdateCustomSlide(previewSlide._extraOwnerSceneId, previewSlide.id, { label: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                      {previewSlide.mediaKind === 'video' && (
                        <>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleUpdateCustomSlide(previewSlide._extraOwnerSceneId, previewSlide.id, { videoMuted: !previewSlide.videoMuted })}
                              className={`py-1.5 px-2 rounded text-[10.5px] font-semibold border flex items-center justify-center gap-1 cursor-pointer ${
                                !previewSlide.videoMuted
                                  ? 'bg-emerald-950/60 border-emerald-500/70 text-emerald-300'
                                  : 'bg-[#0D0E11] border-[#2A2E38] text-zinc-400'
                              }`}
                            >
                              {!previewSlide.videoMuted ? <IconVolume size={13} /> : <IconVolumeOff size={13} />}
                              <span>{!previewSlide.videoMuted ? 'Suara Aktif' : 'Muted'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleUpdateCustomSlide(previewSlide._extraOwnerSceneId, previewSlide.id, { videoLoop: !previewSlide.videoLoop })}
                              className={`py-1.5 px-2 rounded text-[10.5px] font-semibold border flex items-center justify-center gap-1 cursor-pointer ${
                                previewSlide.videoLoop
                                  ? 'bg-zinc-100 border-white text-zinc-950'
                                  : 'bg-[#0D0E11] border-[#2A2E38] text-zinc-400'
                              }`}
                            >
                              <IconRepeat size={12} />
                              <span>{previewSlide.videoLoop ? 'Loop Aktif' : 'Putar 1x'}</span>
                            </button>
                          </div>
                          <label className="flex items-center gap-2 px-2 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={previewSlide.autoFadeBgm !== false}
                              onChange={(e) => handleUpdateCustomSlide(previewSlide._extraOwnerSceneId, previewSlide.id, { autoFadeBgm: e.target.checked })}
                              className="rounded accent-emerald-500"
                            />
                            <span className="text-[10.5px] text-zinc-300">Otomatis fade-out BGM saat video tayang</span>
                          </label>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Header Atas</label>
                        <input
                          type="text"
                          value={previewSlide.eyebrow || ''}
                          onChange={(e) => handleUpdateCustomSlide(previewSlide._extraOwnerSceneId, previewSlide.id, { eyebrow: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Judul Utama</label>
                        <input
                          type="text"
                          value={previewSlide.title || ''}
                          onChange={(e) => handleUpdateCustomSlide(previewSlide._extraOwnerSceneId, previewSlide.id, { title: e.target.value, label: `Judul — ${e.target.value}` })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Teks Besar Tengah (Opsional)</label>
                        <input
                          type="text"
                          value={previewSlide.rangeTitle || ''}
                          onChange={(e) => handleUpdateCustomSlide(previewSlide._extraOwnerSceneId, previewSlide.id, { rangeTitle: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Subjudul Plakat Bawah</label>
                        <input
                          type="text"
                          value={previewSlide.subtitle || ''}
                          onChange={(e) => handleUpdateCustomSlide(previewSlide._extraOwnerSceneId, previewSlide.id, { subtitle: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* ─── COVER / CLOSING EDITOR ─── */}
              {inspectorTab === 'slide' && (activeSceneId === 'cover' || activeSceneId === 'closing') && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[10.5px] font-medium text-zinc-400 mb-1">Nama Sekolah</label>
                    <input
                      type="text"
                      value={schoolName}
                      onChange={(e) => setSchoolName(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 focus:border-zinc-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-medium text-zinc-400 mb-1">Semester &amp; Tahun Ajaran</label>
                    <input
                      type="text"
                      value={semesterLabel}
                      onChange={(e) => setSemesterLabel(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 focus:border-zinc-500 outline-none"
                    />
                  </div>
                  {activeSceneId === 'cover' ? (
                    <>
                      <div>
                        <label className="block text-[10.5px] font-medium text-zinc-400 mb-1">Judul Utama Cover</label>
                        <textarea
                          rows={2}
                          value={customTexts.coverTitle}
                          onChange={(e) => setCustomTexts((p) => ({ ...p, coverTitle: e.target.value }))}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 focus:border-zinc-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-medium text-zinc-400 mb-1">Motto / Kutipan</label>
                        <input
                          type="text"
                          value={customTexts.coverMotto}
                          onChange={(e) => setCustomTexts((p) => ({ ...p, coverMotto: e.target.value }))}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 focus:border-zinc-500 outline-none"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[10.5px] font-medium text-zinc-400 mb-1">Judul Penutup</label>
                        <input
                          type="text"
                          value={customTexts.closingTitle}
                          onChange={(e) => setCustomTexts((p) => ({ ...p, closingTitle: e.target.value }))}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 focus:border-zinc-500 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] font-medium text-zinc-400 mb-1">Kalimat Penutup</label>
                        <textarea
                          rows={2}
                          value={customTexts.closingSubtitle}
                          onChange={(e) => setCustomTexts((p) => ({ ...p, closingSubtitle: e.target.value }))}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 focus:border-zinc-500 outline-none"
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* ─── SPEAKERS / SAMBUTAN EDITOR (IMPORT FOTO KEPSEK & WAKASEK) ─── */}
              {inspectorTab === 'slide' && activeSceneId === 'sambutan' && (
                <div className="space-y-3">
                  {speakers.map((spk, idx) => (
                    <div key={spk.id || idx} className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-zinc-200">Sambutan #{idx + 1}</span>
                        {speakers.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              requestDeleteConfirm(
                                'Hapus Pembicara?',
                                `Slide sambutan "${spk.name || `Sambutan #${idx + 1}`}" akan dihapus dari daftar.`,
                                () => setSpeakers((prev) => prev.filter((_, i) => i !== idx))
                              )
                            }
                            className="text-zinc-500 hover:text-red-400 cursor-pointer"
                          >
                            <IconTrash size={13} />
                          </button>
                        )}
                      </div>

                      {/* Pilih Guru / Pejabat langsung dari database eBudimulia */}
                      {guruList.length > 0 && (
                        <select
                          value={spk.guruId || ''}
                          onChange={(e) => {
                            const g = guruList.find((item) => String(item.id) === String(e.target.value))
                            if (!g) return
                            setSpeakers((prev) =>
                              prev.map((s, i) =>
                                i === idx
                                  ? {
                                      ...s,
                                      guruId: g.id,
                                      name: g.nama.toUpperCase(),
                                      photoUrl: g.fotoUrl || s.photoUrl
                                    }
                                  : s
                              )
                            )
                          }}
                          className="w-full px-2 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-200 text-[11px] outline-none focus:border-zinc-500"
                        >
                          <option value="">— Pilih dari Data Guru eBudimulia —</option>
                          {guruList.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.nama}{g.roles.length > 0 ? ` (${g.roles[0]})` : ''}
                            </option>
                          ))}
                        </select>
                      )}

                      {/* Photo Preview + Import Button */}
                      <div className="flex items-center gap-2.5">
                        <div className="w-11 h-11 rounded-full bg-[#0D0E11] border border-[#343946] overflow-hidden shrink-0 flex items-center justify-center text-[11px] font-bold text-zinc-400">
                          {spk.photoUrl ? (
                            <img src={spk.photoUrl} alt="" className="w-full h-full object-cover" />
                          ) : (
                            'FOTO'
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <label className="px-2.5 py-1 rounded bg-[#272B35] hover:bg-[#323846] border border-[#3A4050] text-zinc-100 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer">
                            <IconUpload size={12} />
                            <span>Import Foto</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                handleImageFileToDataUri(e.target.files?.[0], (uri) => {
                                  setSpeakers((prev) => prev.map((s, i) => (i === idx ? { ...s, photoUrl: uri } : s)))
                                })
                                e.target.value = ''
                              }}
                            />
                          </label>
                          {spk.photoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                requestDeleteConfirm(
                                  'Hapus Foto Pembicara?',
                                  `Foto untuk "${spk.name || `Sambutan #${idx + 1}`}" akan dihapus.`,
                                  () => setSpeakers((prev) => prev.map((s, i) => (i === idx ? { ...s, photoUrl: '' } : s)))
                                )
                              }
                              className="px-1.5 py-1 rounded text-[10px] text-zinc-400 hover:text-red-400 cursor-pointer"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      </div>

                      <input
                        type="text"
                        placeholder="Nama Lengkap & Gelar"
                        value={spk.name}
                        onChange={(e) => setSpeakers((prev) => prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)))}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none focus:border-zinc-500"
                      />
                      <input
                        type="text"
                        placeholder="Jabatan (Plakat Bawah)"
                        value={spk.jabatan}
                        onChange={(e) => setSpeakers((prev) => prev.map((s, i) => (i === idx ? { ...s, jabatan: e.target.value } : s)))}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none focus:border-zinc-500"
                      />
                      <input
                        type="text"
                        placeholder="Teks Header Atas (Eyebrow)"
                        value={spk.eyebrow || ''}
                        onChange={(e) => setSpeakers((prev) => prev.map((s, i) => (i === idx ? { ...s, eyebrow: e.target.value } : s)))}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-300 text-[11px] outline-none focus:border-zinc-500"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      const nextId = `spk-${Date.now()}`
                      setSpeakers((prev) => [
                        ...prev,
                        {
                          id: nextId,
                          name: 'NAMA PEMBICARA',
                          jabatan: 'Jabatan',
                          roleLabel: 'SAMBUTAN',
                          eyebrow: `SAMBUTAN • ${schoolName}`,
                          photoUrl: ''
                        }
                      ])
                      setPreviewSlideId(nextId)
                    }}
                    className="w-full py-2 rounded-md border border-dashed border-[#3A4050] hover:border-zinc-400 text-zinc-300 font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <IconPlus size={14} />
                    <span>Tambah Pembicara</span>
                  </button>
                </div>
              )}

              {/* ─── APRESIASI PERPUSTAKAAN EDITOR (PILIH MURID DARI MASTER LEGER!) ─── */}
              {inspectorTab === 'slide' && activeSceneId === 'perpustakaan' && (
                <div className="space-y-3.5">
                  {/* Edit Pembatas Perpustakaan */}
                  <div className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
                      Teks Slide Pembatas
                    </div>
                    <input
                      type="text"
                      value={customTexts.libraryDividerTitle}
                      onChange={(e) => setCustomTexts((p) => ({ ...p, libraryDividerTitle: e.target.value }))}
                      placeholder="Judul Pembatas"
                      className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                    />
                    <input
                      type="text"
                      value={customTexts.libraryDividerRange}
                      onChange={(e) => setCustomTexts((p) => ({ ...p, libraryDividerRange: e.target.value }))}
                      placeholder="Subjudul Besar"
                      className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                    />
                  </div>

                  {/* Quick Add Student Picker from Master Leger */}
                  <div className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-300">
                      Pilih Murid Penerima (Otomatis Foto Asli)
                    </div>
                    <div className="relative">
                      <IconSearch size={13} className="absolute left-2.5 top-2 text-zinc-500" />
                      <input
                        type="text"
                        placeholder="Cari nama atau kelas murid..."
                        value={librarySearch}
                        onChange={(e) => setLibrarySearch(e.target.value)}
                        className="w-full pl-7 pr-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none focus:border-zinc-500"
                      />
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-[#252830] rounded border border-[#252830] bg-[#0D0E11]">
                      {filteredLibraryStudents.map((stu) => (
                        <button
                          key={stu.nisn}
                          type="button"
                          onClick={() => {
                            const nextId = `lib-${Date.now()}`
                            setLibraryAwards((prev) => {
                              const cleaned = prev.length === 1 && !prev[0].nisn && prev[0].name.includes('PENERIMA APRESIASI') ? [] : prev
                              return [
                                ...cleaned,
                                {
                                  id: nextId,
                                  nisn: stu.nisn,
                                  name: stu.nama,
                                  kelas: stu.kelas,
                                  awardLabel: `Sahabat Perpustakaan ${cleaned.length + 1}`,
                                  statsLine: 'Kategori Kunjungan & Literasi Teraktif',
                                  photoUrl: ''
                                }
                              ]
                            })
                            setPreviewSlideId(nextId)
                          }}
                          className="w-full px-2.5 py-1.5 text-left hover:bg-[#1E222B] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate text-zinc-200 font-medium">{stu.nama}</span>
                          <span className="text-[10px] text-zinc-400 shrink-0">{stu.kelas}</span>
                        </button>
                      ))}
                      {filteredLibraryStudents.length === 0 && (
                        <div className="px-2.5 py-2 text-zinc-500 text-center">Murid tidak ditemukan</div>
                      )}
                    </div>
                  </div>

                  {/* Daftar Penerima Terpilih */}
                  <div className="space-y-2">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
                      Daftar Penerima ({libraryAwards.length})
                    </div>
                    {libraryAwards.map((item, idx) => (
                      <div key={item.id || idx} className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-1.5">
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => setPreviewSlideId(item.id)}
                            className="text-[11px] font-semibold text-zinc-200 hover:underline cursor-pointer"
                          >
                            #{idx + 1} · {item.kelas || '-'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              requestDeleteConfirm(
                                'Hapus Penerima Perpustakaan?',
                                `Murid "${item.name || `#${idx + 1}`}" akan dihapus dari daftar Apresiasi Perpustakaan.`,
                                () => setLibraryAwards((prev) => prev.filter((_, i) => i !== idx))
                              )
                            }
                            className="text-zinc-500 hover:text-red-400 cursor-pointer"
                          >
                            <IconTrash size={13} />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => setLibraryAwards((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                          placeholder="Nama Murid"
                          className="w-full px-2 py-1 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                        <div className="grid grid-cols-3 gap-1.5">
                          <input
                            type="text"
                            value={item.kelas}
                            onChange={(e) => setLibraryAwards((prev) => prev.map((x, i) => (i === idx ? { ...x, kelas: e.target.value } : x)))}
                            placeholder="Kelas"
                            className="px-2 py-1 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                          <input
                            type="text"
                            value={item.awardLabel}
                            onChange={(e) => setLibraryAwards((prev) => prev.map((x, i) => (i === idx ? { ...x, awardLabel: e.target.value } : x)))}
                            placeholder="Judul Plakat"
                            className="col-span-2 px-2 py-1 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <input
                          type="text"
                          value={item.statsLine}
                          onChange={(e) => setLibraryAwards((prev) => prev.map((x, i) => (i === idx ? { ...x, statsLine: e.target.value } : x)))}
                          placeholder="Keterangan (misal: 42 Buku Dipinjam)"
                          className="w-full px-2 py-1 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-300 text-[11px] outline-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ─── CUSTOM SCENE EDITOR (VIDEO LAGU / GAMBAR / SLIDE JUDUL) ─── */}
              {inspectorTab === 'slide' && activeScene?.isCustom && (
                <div className="space-y-3">
                  <div className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
                        Pengaturan Scene Custom
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomScene(activeScene.id)}
                        className="text-zinc-500 hover:text-red-400 flex items-center gap-1 text-[10px] cursor-pointer"
                      >
                        <IconTrash size={12} /> Hapus Scene
                      </button>
                    </div>
                    <div>
                      <label className="block text-[10px] text-zinc-400 mb-1">Nama Scene</label>
                      <input
                        type="text"
                        value={activeScene.name}
                        onChange={(e) => handleRenameCustomScene(activeScene.id, e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none focus:border-zinc-500"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => mediaInputRef.current?.click()}
                        className="flex-1 py-1.5 rounded bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <IconUpload size={12} />
                        <span>Upload Video / Foto</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddDividerToCustomScene(activeScene.id)}
                        className="px-2.5 py-1.5 rounded bg-[#252932] hover:bg-[#313643] border border-[#383E4D] text-zinc-100 text-[11px] font-medium cursor-pointer"
                      >
                        + Judul
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStandbySceneId((cur) => (cur === activeScene.id ? '' : activeScene.id))}
                      className={`w-full py-1.5 rounded text-[11px] font-semibold border cursor-pointer transition-colors ${
                        standbySceneId === activeScene.id
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-[#0D0E11] hover:bg-[#252932] border-[#2A2E38] text-zinc-300'
                      }`}
                    >
                      {standbySceneId === activeScene.id ? '✓ Ditag sebagai Scene Standby (Klik lepas)' : 'Tag Scene Ini sebagai Standby'}
                    </button>
                  </div>

                  {previewSlide && previewSlide._customSceneId === activeScene.id && previewSlide.type === 'media' && (
                    <div className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-300">
                          {previewSlide.mediaKind === 'video' ? 'Slide Video' : 'Slide Gambar'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveCustomMediaSlide(previewSlide.id, activeScene.id)}
                          className="text-zinc-500 hover:text-red-400 flex items-center gap-1 text-[10px] cursor-pointer"
                        >
                          <IconTrash size={12} /> Hapus Slide
                        </button>
                      </div>

                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Nama Slide</label>
                        <input
                          type="text"
                          value={previewSlide.label || ''}
                          onChange={(e) => handleUpdateCustomSlide(activeScene.id, previewSlide.id, { label: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none focus:border-zinc-500"
                        />
                      </div>

                      {previewSlide.mediaKind === 'video' && (
                        <>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleUpdateCustomSlide(activeScene.id, previewSlide.id, { videoMuted: !previewSlide.videoMuted })}
                              className={`py-1.5 px-2 rounded text-[10.5px] font-semibold border flex items-center justify-center gap-1 cursor-pointer ${
                                !previewSlide.videoMuted
                                  ? 'bg-emerald-950/60 border-emerald-500/70 text-emerald-300'
                                  : 'bg-[#0D0E11] border-[#2A2E38] text-zinc-400'
                              }`}
                            >
                              {!previewSlide.videoMuted ? <IconVolume size={13} /> : <IconVolumeOff size={13} />}
                              <span>{!previewSlide.videoMuted ? 'Suara Aktif' : 'Muted'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleUpdateCustomSlide(activeScene.id, previewSlide.id, { videoLoop: !previewSlide.videoLoop })}
                              className={`py-1.5 px-2 rounded text-[10.5px] font-semibold border flex items-center justify-center gap-1 cursor-pointer ${
                                previewSlide.videoLoop
                                  ? 'bg-zinc-100 border-white text-zinc-950'
                                  : 'bg-[#0D0E11] border-[#2A2E38] text-zinc-400'
                              }`}
                            >
                              <IconRepeat size={12} />
                              <span>{previewSlide.videoLoop ? 'Loop Aktif' : 'Putar 1x'}</span>
                            </button>
                          </div>

                          <label className="flex items-center gap-2 px-2 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={previewSlide.autoFadeBgm !== false}
                              onChange={(e) => handleUpdateCustomSlide(activeScene.id, previewSlide.id, { autoFadeBgm: e.target.checked })}
                              className="rounded accent-emerald-500"
                            />
                            <span className="text-[10.5px] text-zinc-300">
                              Otomatis fade-out BGM saat video tayang
                            </span>
                          </label>
                        </>
                      )}
                    </div>
                  )}

                  {previewSlide && previewSlide._customSceneId === activeScene.id && previewSlide.type === 'divider' && (
                    <div className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-300">
                          Edit Slide Judul / Pembatas
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveCustomMediaSlide(previewSlide.id, activeScene.id)}
                          className="text-zinc-500 hover:text-red-400 flex items-center gap-1 text-[10px] cursor-pointer"
                        >
                          <IconTrash size={12} /> Hapus Slide
                        </button>
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Header Atas</label>
                        <input
                          type="text"
                          value={previewSlide.eyebrow || ''}
                          onChange={(e) => handleUpdateCustomSlide(activeScene.id, previewSlide.id, { eyebrow: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Judul Utama</label>
                        <input
                          type="text"
                          value={previewSlide.title || ''}
                          onChange={(e) => handleUpdateCustomSlide(activeScene.id, previewSlide.id, { title: e.target.value, label: `Judul — ${e.target.value}` })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Teks Besar Tengah (Opsional)</label>
                        <input
                          type="text"
                          value={previewSlide.rangeTitle || ''}
                          onChange={(e) => handleUpdateCustomSlide(activeScene.id, previewSlide.id, { rangeTitle: e.target.value })}
                          placeholder="mis: INDONESIA RAYA"
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-zinc-400 mb-1">Subjudul Plakat Bawah</label>
                        <input
                          type="text"
                          value={previewSlide.subtitle || ''}
                          onChange={(e) => handleUpdateCustomSlide(activeScene.id, previewSlide.id, { subtitle: e.target.value })}
                          className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* ─── APRESIASI AKADEMIK: LIVE EDIT SLIDE TERPILIH ─── */}
              {inspectorTab === 'slide' && activeSceneId === 'akademik' && previewSlide && (
                <div className="space-y-3">
                  <div className="p-2.5 rounded-md bg-[#1B1E24] border border-[#2A2E38] space-y-2.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
                      Edit Teks Slide Aktif
                    </div>
                    {previewSlide.type === 'divider' && (
                      <>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Header Atas</label>
                          <input
                            type="text"
                            value={previewSlide.eyebrow || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { eyebrow: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Judul Utama</label>
                          <input
                            type="text"
                            value={previewSlide.title || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { title: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Rentang Peringkat</label>
                          <input
                            type="text"
                            value={previewSlide.rangeTitle || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { rangeTitle: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Subjudul Plakat Bawah</label>
                          <input
                            type="text"
                            value={previewSlide.subtitle || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { subtitle: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                      </>
                    )}

                    {previewSlide.type === 'spotlight' && (
                      <>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Nama Murid</label>
                          <input
                            type="text"
                            value={previewSlide.name || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { name: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Kelas</label>
                          <input
                            type="text"
                            value={previewSlide.kelas || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { kelas: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Baris Nilai / Keterangan</label>
                          <input
                            type="text"
                            value={previewSlide.statsLine || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { statsLine: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Judul Plakat Penghargaan</label>
                          <input
                            type="text"
                            value={previewSlide.awardLabel || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { awardLabel: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <div className="pt-1">
                          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#272B35] hover:bg-[#323846] border border-[#3A4050] text-zinc-100 text-[11px] font-medium cursor-pointer">
                            <IconUpload size={12} />
                            <span>Ganti Foto Murid Ini</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                handleImageFileToDataUri(e.target.files?.[0], (uri) => {
                                  updateSlideOverride(previewSlide.id, { photoUrl: uri })
                                })
                                e.target.value = ''
                              }}
                            />
                          </label>
                        </div>
                      </>
                    )}

                    {previewSlide.type === 'recap' && (
                      <>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Judul Tabel Rekap</label>
                          <input
                            type="text"
                            value={previewSlide.title || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { title: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-zinc-400 mb-1">Subjudul Tabel</label>
                          <input
                            type="text"
                            value={previewSlide.subtitle || ''}
                            onChange={(e) => updateSlideOverride(previewSlide.id, { subtitle: e.target.value })}
                            className="w-full px-2.5 py-1.5 rounded bg-[#0D0E11] border border-[#2A2E38] text-zinc-100 outline-none"
                          />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="px-3.5 py-2.5 border-t border-[#252830] bg-[#111317] flex items-center justify-between gap-2 shrink-0">
              <span className="text-[10.5px] text-emerald-400 flex items-center gap-1 truncate">
                <IconCheck size={13} className="shrink-0" />
                <span>{saveFeedback || 'Auto-save aktif'}</span>
              </span>
              <button
                type="button"
                onClick={handleManualSaveAll}
                className="px-3 py-1.5 rounded bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <IconDeviceFloppy size={13} />
                <span>Simpan</span>
              </button>
            </div>
          </div>
        )}
      </div>
      {/* ─── KONFIRMASI HAPUS (ANTI TERHAPUS TIDAK SENGAJA) ─── */}
      {confirmDialog && (
        <div
          onClick={() => setConfirmDialog(null)}
          className="fixed inset-0 z-[10080] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-lg bg-[#181B21] border border-[#323744] shadow-2xl p-4 space-y-3.5"
          >
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-md bg-red-950/70 border border-red-500/40 text-red-400 flex items-center justify-center shrink-0">
                <IconTrash size={16} />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-bold text-zinc-100">{confirmDialog.title}</div>
                <p className="text-[11.5px] text-zinc-400 mt-1 leading-relaxed">
                  {confirmDialog.message}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="px-3 py-1.5 rounded-md bg-[#232731] hover:bg-[#2E3340] border border-[#353B48] text-zinc-200 text-[11.5px] font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = confirmDialog.onConfirm
                  setConfirmDialog(null)
                  if (fn) fn()
                }}
                className="px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-[11.5px] font-semibold cursor-pointer"
              >
                Ya, Hapus
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── SINGLE-SCREEN FULLSCREEN PRESENTATION OVERLAY (1 MONITOR / MIRROR) ─── */}
      {singleScreenPresent && (
        <div
          ref={presentContainerRef}
          onMouseMove={() => {
            setPresentHudVisible(true)
            if (presentHudTimerRef.current) clearTimeout(presentHudTimerRef.current)
            presentHudTimerRef.current = setTimeout(() => setPresentHudVisible(false), 2600)
          }}
          className="fixed inset-0 z-[10050] bg-black overflow-hidden"
          style={{ cursor: presentHudVisible ? 'default' : 'none' }}
        >
          <LiveStageCanvas
            slide={effectiveProgramSlide || previewSlide}
            liveKey={liveKey}
            stageTheme={stageTheme}
            transitionType={transitionType}
            transitionMs={transitionMs}
            backgroundMode={backgroundMode}
            customVideoUrl={customVideoUrl}
            schoolName={schoolName}
            semesterLabel={semesterLabel}
            standby={effectiveStandbyFlag}
            standbyConfig={standbyConfig}
            lowerThird={lowerThird}
            animateEntrance={true}
            allowMediaAudio={true}
            confettiKey={confettiKey}
            blackout={blackout}
          />

          {/* Auto-hiding Floating Broadcast Bar (muncul hanya saat mouse digerakkan) */}
          <div
            className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[10060] px-3 py-2 rounded-full bg-[#111318]/88 border border-zinc-700/70 backdrop-blur-md flex items-center gap-2 shadow-2xl transition-opacity duration-300"
            style={{
              opacity: presentHudVisible ? 1 : 0,
              pointerEvents: presentHudVisible ? 'auto' : 'none'
            }}
          >
            <button
              type="button"
              onClick={() => handleSingleScreenStep(-1)}
              className="px-2.5 py-1 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
            >
              <IconChevronLeft size={14} />
              <span>Prev</span>
            </button>

            <span className="px-2 text-[11px] font-medium text-zinc-300 max-w-[260px] truncate">
              {programSlide?.label || '—'}
            </span>

            <button
              type="button"
              onClick={() => handleSingleScreenStep(1)}
              className="px-2.5 py-1 rounded-full bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <span>Next</span>
              <IconChevronRight size={14} />
            </button>

            <div className="w-px h-4 bg-zinc-700 mx-0.5" />

            <button
              type="button"
              onClick={handleTriggerConfetti}
              className="px-2.5 py-1 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              title="Confetti (C)"
            >
              <IconConfetti size={13} />
              <span>Confetti</span>
            </button>

            <button
              type="button"
              onClick={() => setBlackout((prev) => !prev)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium flex items-center gap-1 cursor-pointer ${blackout ? 'bg-red-600 text-white' : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'}`}
              title="Blackout (B)"
            >
              <IconEyeOff size={13} />
              <span>Black</span>
            </button>

            <button
              type="button"
              onClick={exitSingleScreenPresent}
              className="px-2.5 py-1 rounded-full bg-zinc-800 hover:bg-red-600 text-zinc-200 hover:text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              title="Keluar ke Studio (Esc)"
            >
              <IconX size={13} />
              <span>Studio</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(studioUi, document.body) : studioUi
}
