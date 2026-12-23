import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  CircleWarning,
  QrCode,
  MapPin,
  House,
  Lock,
  Info,
  Camera,
  Close,
  Sun,
} from '@coolicons/react'
import { supabase } from '../supabaseClient'
import { useConfirm } from '../utils/useConfirm'

let _Html5QrcodeClass = null
async function getHtml5Qrcode() {
  if (_Html5QrcodeClass) return _Html5QrcodeClass
  const mod = await import('html5-qrcode')
  _Html5QrcodeClass = mod.Html5Qrcode
  return _Html5QrcodeClass
}
import { requestNotifPermission, showLocalNotif, isNotifGranted, subscribeToPushNotification, clearPresensiNotif } from '../utils/pushNotif'
import { getCameraStream, processFileToSelfie } from '../utils/cameraUtils'
import { sendFCMPushNotification } from '../utils/fcmSender'
import SiswaRiwayatPresensi from './SiswaRiwayatPresensi'
import { getTodayWIB, getCurrentTimeWIB, getServerNow, getDayIndexWIB, syncServerTime } from '../utils/dateUtils'
import {
  enqueuePresensi,
  submitPresensiDirectOrQueue,
  forceSyncPendingQueue,
  getLocalPresensiForToday,
  removeLocalPresensi,
  processPresensiQueue
} from '../utils/presensiQueue'
import { evaluatePresensiSession } from '../utils/presensiSessionUtils'
import { compressImage } from '../utils/imageCompressor'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

const STATUS_LABELS = { H: 'Hadir', T: 'Terlambat', S: 'Sakit', I: 'Izin', A: 'Alpha', P: 'Pulang' }
const STATUS_COLORS = {
  H: 'text-emerald-600 bg-emerald-50 border-emerald-200',
  T: 'text-amber-600 bg-amber-50 border-amber-200',
  S: 'text-blue-600 bg-blue-50 border-blue-200',
  I: 'text-purple-600 bg-purple-50 border-purple-200',
  A: 'text-rose-600 bg-rose-50 border-rose-200',
  P: 'text-slate-600 bg-slate-50 border-slate-200',
}

// Tipe presensi
const TIPE = { MASUK: 'masuk', PULANG: 'pulang' }

// Step IDs
const STEP = { IDLE: 'idle', SCANNING: 'scanning', SELFIE: 'selfie', SUBMITTING: 'submitting', SUCCESS: 'success', ERROR: 'error' }

// ===== Haversine Distance Calculator =====
function hitungJarak(lat1, lon1, lat2, lon2) {
  const R = 6371000 // Radius bumi dalam meter
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2)
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

const getPresensiCacheKey = (nisn, tgl) => `ebm_presensi_cache_${nisn}_${tgl}`

const cleanOldPresensiCache = (nisn, today) => {
  if (!nisn) return
  try {
    const prefix = `ebm_presensi_cache_${nisn}_`
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key && key.startsWith(prefix) && key !== `ebm_presensi_cache_${nisn}_${today}`) {
        localStorage.removeItem(key)
      }
    }
  } catch {}
}

const getCachedPresensiData = (nisn, tgl) => {
  if (!nisn) return null
  try {
    const raw = localStorage.getItem(getPresensiCacheKey(nisn, tgl)) || sessionStorage.getItem(getPresensiCacheKey(nisn, tgl))
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export default function SiswaPresensiSection({ studentData }) {
  const [step, setStep] = useState(STEP.IDLE)
  const [currentDate, setCurrentDate] = useState(() => getServerNow())
  useEffect(() => {
    syncServerTime()
    const timer = setInterval(() => {
      setCurrentDate(getServerNow())
    }, 15000)
    return () => clearInterval(timer)
  }, [])

  // Trigger background queue sync & pre-warm QR scanner library saat komponen mount
  useEffect(() => {
    processPresensiQueue().catch(() => {})
    getHtml5Qrcode().catch(() => {})
  }, [])

  // Listener untuk pembaruan status sinkronisasi presensi lokal ke server
  useEffect(() => {
    const handleSynced = (e) => {
      const detail = e.detail
      if (!detail || detail.siswa_nisn !== studentData?.nisn) return
      if (detail.tipe === TIPE.MASUK) {
        setPresensiMasuk(prev => prev ? { ...prev, _syncStatus: 'synced', selfie_url: detail.selfieUrl || prev.selfie_url } : prev)
      } else if (detail.tipe === TIPE.PULANG) {
        setPresensiPulang(prev => prev ? { ...prev, _syncStatus: 'synced', selfie_url: detail.selfieUrl || prev.selfie_url } : prev)
      }
      setLastSubmitSyncStatus('synced')
    }
    const handleRejected = (e) => {
      const detail = e.detail
      if (!detail || detail.siswa_nisn !== studentData?.nisn) return
      if (detail.tipe === TIPE.MASUK) {
        setPresensiMasuk(null)
        setTipeAktif(TIPE.MASUK)
      } else if (detail.tipe === TIPE.PULANG) {
        setPresensiPulang(null)
      }
      setStep(STEP.ERROR)
      setErrorMsg(detail.reason || 'QR Code tidak valid atau tidak berasal dari TV sekolah. Presensi ditolak oleh server.')
    }
    window.addEventListener('ebm-presensi-synced', handleSynced)
    window.addEventListener('ebm-presensi-rejected', handleRejected)
    return () => {
      window.removeEventListener('ebm-presensi-synced', handleSynced)
      window.removeEventListener('ebm-presensi-rejected', handleRejected)
    }
  }, [studentData?.nisn])

  const today = useMemo(() => getTodayWIB(currentDate), [currentDate])

  const cachedData = useMemo(() => {
    return getCachedPresensiData(studentData?.nisn, today)
  }, [studentData?.nisn, today])

  // Bersihkan cache hari kemarin agar penyimpanan HP bersih dan hari baru mulai fresh
  useEffect(() => {
    cleanOldPresensiCache(studentData?.nisn, today)
  }, [studentData?.nisn, today])

  // Evaluasi pengaturan offline dari localStorage untuk render instan 0ms tanpa muter-muter
  const cachedSchoolSettings = useMemo(() => {
    try {
      const raw = localStorage.getItem('ebm_cached_pengaturan_sekolah')
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  }, [])

  const initialEval = useMemo(() => {
    return evaluatePresensiSession({
      settings: cachedSchoolSettings,
      sesiPresensiRow: null,
      dateNow: getServerNow()
    })
  }, [cachedSchoolSettings])

  const [loadingStatus, setLoadingStatus] = useState(() => !cachedData && cachedSchoolSettings.length === 0)
  const [presensiMasuk, setPresensiMasuk] = useState(() => cachedData?.presensiMasuk || null)
  const [presensiPulang, setPresensiPulang] = useState(() => cachedData?.presensiPulang || null)
  const [errorMsg, setErrorMsg] = useState('')
  const [cameraError, setCameraError] = useState('')
  const [selfieSrc, setSelfieSrc] = useState(null)
  const [selfieBlob, setSelfieBlob] = useState(null)
  const [scannedToken, setScannedToken] = useState(null)
  const [jamBatasHadir, setJamBatasHadir] = useState(() => cachedData?.jamBatasHadir || initialEval.jamBatasHadir || '06:55')
  const [qrAktif, setQrAktif] = useState(() => {
    if (cachedData?.qrAktif !== undefined) return cachedData.qrAktif
    const qrStatus = cachedSchoolSettings.find(s => s.setting_key === 'presensi_qr_aktif')?.setting_value
    return qrStatus !== 'false'
  })
  const [selfieRequired, setSelfieRequired] = useState(() => cachedData?.selfieRequired ?? true)
  const [activeTab, setActiveTab] = useState('isi_presensi')
  // Penentuan tipe awal:
  // Jika waktu/sesi pulang sedang aktif dan siswa belum presensi pulang hari ini,
  // maka WAJIB muncul Presensi PULANG (tidak peduli sudah presensi masuk atau belum).
  // Di hari baru (pagi sebelum jam pulang), selalu mulai dari Presensi MASUK.
  const [tipeAktif, setTipeAktif] = useState(() => {
    if ((cachedData?.presensiPulangAktif || initialEval.isSesiPulangAktif) && !cachedData?.presensiPulang) {
      return TIPE.PULANG
    }
    return TIPE.MASUK
  })
  const [sesiAktif, setSesiAktif] = useState(() => cachedData?.sesiAktif ?? initialEval.isSesiMasukAktif)
  const [jadwalOtomatisAktif, setJadwalOtomatisAktif] = useState(() => cachedData?.jadwalOtomatisAktif ?? initialEval.autAct)
  const [jamMulaiPresensi, setJamMulaiPresensi] = useState(() => cachedData?.jamMulaiPresensi || initialEval.jamMulaiMasuk || '04:25')
  const [jamMulaiPulang, setJamMulaiPulang] = useState(() => cachedData?.jamMulaiPulang || initialEval.jamMulaiPulang || '11:00')
  const [hariAktifPresensi, setHariAktifPresensi] = useState(() => cachedData?.hariAktifPresensi || (cachedSchoolSettings.find(s => s.setting_key === 'hari_aktif_presensi')?.setting_value) || '1,2,3,4,5')
  const [jamBatasPulang, setJamBatasPulang] = useState(() => cachedData?.jamBatasPulang || initialEval.jamBatasPulang || '19:00')
  const [presensiMasukMode, setPresensiMasukMode] = useState(() => cachedData?.presensiMasukMode || (cachedSchoolSettings.find(s => s.setting_key === 'presensi_masuk_mode')?.setting_value) || 'qr')
  const [presensiPulangAktif, setPresensiPulangAktif] = useState(() => cachedData?.presensiPulangAktif ?? initialEval.isSesiPulangAktif)
  const [selectedMode, setSelectedMode] = useState(null)
  const [notifGranted, setNotifGranted] = useState(isNotifGranted())
  const { requestConfirm, ConfirmModalComponent } = useConfirm()
  const [geofenceConfig, setGeofenceConfig] = useState(() => {
    if (cachedData?.geofenceConfig) return cachedData.geofenceConfig
    const geoSetting = cachedSchoolSettings.find(s => s.setting_key === 'geofence_aktif')?.setting_value
    // Default ke true jika pengaturan belum termuat di cache agar pilihan mode (Scan QR & GPS) langsung muncul instan 0ms
    const geoAktif = geoSetting !== undefined ? geoSetting === 'true' : true
    const geoLat = parseFloat(cachedSchoolSettings.find(s => s.setting_key === 'geofence_lat')?.setting_value || '')
    const geoLng = parseFloat(cachedSchoolSettings.find(s => s.setting_key === 'geofence_lng')?.setting_value || '')
    const geoRadius = parseInt(cachedSchoolSettings.find(s => s.setting_key === 'geofence_radius_meter')?.setting_value || '200', 10)
    return {
      aktif: geoAktif,
      lat: isNaN(geoLat) ? null : geoLat,
      lng: isNaN(geoLng) ? null : geoLng,
      radius: isNaN(geoRadius) ? 200 : geoRadius
    }
  })
  const [geofenceAreas, setGeofenceAreas] = useState(() => {
    if (cachedData?.geofenceAreas) return cachedData.geofenceAreas
    const areasRaw = cachedSchoolSettings.find(s => s.setting_key === 'geofence_areas')?.setting_value
    if (areasRaw) {
      try {
        return JSON.parse(areasRaw)
      } catch {
        return []
      }
    }
    return []
  })
  const [lastSubmitSyncStatus, setLastSubmitSyncStatus] = useState('synced')
  const [syncingManual, setSyncingManual] = useState(false)

  // Laporan Kendala Presensi States
  const [laporanKendalaList, setLaporanKendalaList] = useState(() => cachedData?.laporanKendalaList || [])
  const [showModalKendala, setShowModalKendala] = useState(false)
  const [kendalaTipe, setKendalaTipe] = useState(TIPE.MASUK)
  const [kendalaDesc, setKendalaDesc] = useState('')
  const [kendalaBlob, setKendalaBlob] = useState(null)
  const [kendalaPreview, setKendalaPreview] = useState(null)
  const [kendalaCompressInfo, setKendalaCompressInfo] = useState(null)
  const [kendalaCompressing, setKendalaCompressing] = useState(false)
  const [kendalaSubmitting, setKendalaSubmitting] = useState(false)
  const [kendalaError, setKendalaError] = useState('')
  const [lightboxImg, setLightboxImg] = useState(null)

  // Rekap Total Kehadiran Sejak Awal Tahun Ajaran
  const [rekapTA, setRekapTA] = useState({ H: 0, T: 0, S: 0, I: 0, A: 0, loaded: false })

  useEffect(() => {
    let active = true
    const loadRekapTA = async () => {
      if (!studentData?.nisn) return
      try {
        const taStr = String(studentData?.tahun_ajaran || '')
        const matchYear = taStr.match(/(\d{4})/)
        const now = new Date()
        const startYear = matchYear
          ? parseInt(matchYear[1], 10)
          : (now.getMonth() + 1 >= 7 ? now.getFullYear() : now.getFullYear() - 1)
        const startDate = `${startYear}-07-01`

        const { data } = await supabase
          .from('presensi_harian')
          .select('status, tanggal')
          .eq('siswa_nisn', String(studentData.nisn).trim())
          .or('tipe.eq.masuk,tipe.is.null')
          .gte('tanggal', startDate)

        if (!active || !Array.isArray(data)) return
        const byDate = new Map()
        data.forEach((row) => {
          if (!byDate.has(row.tanggal)) byDate.set(row.tanggal, row.status)
        })
        const counts = { H: 0, T: 0, S: 0, I: 0, A: 0, loaded: true }
        byDate.forEach((st) => {
          if (counts[st] !== undefined) counts[st] += 1
        })
        setRekapTA(counts)
      } catch {
        if (active) setRekapTA((prev) => ({ ...prev, loaded: true }))
      }
    }
    loadRekapTA()
    return () => { active = false }
  }, [studentData?.nisn, studentData?.tahun_ajaran, presensiMasuk])

  const openLaporKendalaModal = useCallback(() => {
    setKendalaTipe(tipeAktif)
    setKendalaDesc('')
    setKendalaBlob(null)
    setKendalaPreview(null)
    setKendalaCompressInfo(null)
    setKendalaError('')
    setShowModalKendala(true)
  }, [tipeAktif])

  const laporanKendalaToday = useMemo(() => {
    if (!laporanKendalaList || laporanKendalaList.length === 0) return null
    return laporanKendalaList.find(l => l.tipe === tipeAktif) || laporanKendalaList[0] || null
  }, [laporanKendalaList, tipeAktif])

  const scannerRef = useRef(null)
  const selfieFileInputRef = useRef(null)
  const qrFileInputRef = useRef(null)
  const videoRef = useRef(null)
  const selectedModeRef = useRef(null) // ref agar tidak stale di async callbacks

  const reset = useCallback(() => {
    setStep(STEP.IDLE)
    setErrorMsg('')
    setSelfieSrc(null)
    setSelfieBlob(null)
    setScannedToken(null)
    setSelectedMode(null)
    selectedModeRef.current = null
  }, [])

  // Load status presensi hari ini & pengaturan
  const loadStatus = useCallback(async (isSilent = false) => {
    if (!isSilent && !getCachedPresensiData(studentData?.nisn, today)) {
      setLoadingStatus(true)
    }
    try {
      // Baca pengaturan cached dari localStorage sebagai fallback instan jika Supabase lag
      let cachedSettings = []
      try {
        const rawS = localStorage.getItem('ebm_cached_pengaturan_sekolah')
        if (rawS) cachedSettings = JSON.parse(rawS)
      } catch {}

      // Gunakan Promise.allSettled agar kegagalan 1 query tidak menggugurkan status sesi
      const results = await Promise.allSettled([
        supabase.from('presensi_harian')
          .select('*').eq('tanggal', today).eq('siswa_nisn', studentData.nisn),
        supabase.from('pengaturan_sekolah').select('setting_key, setting_value').not('setting_key', 'like', 'kartu_%'),
        supabase.from('sesi_presensi').select('*').eq('tanggal', today).maybeSingle(),
        supabase.from('laporan_kendala_presensi').select('*').eq('tanggal', today).eq('siswa_nisn', studentData.nisn)
      ])

      const prDataAll = results[0].status === 'fulfilled' ? results[0].value.data : null
      const settings = (results[1].status === 'fulfilled' && results[1].value.data?.length > 0)
        ? results[1].value.data
        : (cachedSettings.length > 0 ? cachedSettings : [])
      const sesi = results[2].status === 'fulfilled' ? results[2].value.data : null
      const kendalaData = results[3].status === 'fulfilled' ? (results[3].value.data || []) : []
      setLaporanKendalaList(kendalaData)

      if (results[1].status === 'fulfilled' && results[1].value.data?.length > 0) {
        try {
          localStorage.setItem('ebm_cached_pengaturan_sekolah', JSON.stringify(results[1].value.data))
        } catch {}
      }

      const evalResult = evaluatePresensiSession({
        settings: settings || [],
        sesiPresensiRow: sesi,
        dateNow: getServerNow()
      })

      let masuk = null
      let pulang = null
      let newTipeAktif = TIPE.MASUK

      const isSesiMasukAktif = evalResult.isSesiMasukAktif
      setSesiAktif(isSesiMasukAktif)

      const isSesiPulangAktif = evalResult.isSesiPulangAktif
      setPresensiPulangAktif(isSesiPulangAktif)

      const curJamBatasHadir = evalResult.jamBatasHadir
      setJamBatasHadir(curJamBatasHadir)

      const curJamMulaiPresensi = evalResult.jamMulaiMasuk
      setJamMulaiPresensi(curJamMulaiPresensi)

      const curJamMulaiPulang = evalResult.jamMulaiPulang
      setJamMulaiPulang(curJamMulaiPulang)

      const curJamBatasPulang = evalResult.jamBatasPulang
      setJamBatasPulang(curJamBatasPulang)

      const curHariAktifPresensi = (settings?.find(s => s.setting_key === 'hari_aktif_presensi')?.setting_value) || '1,2,3,4,5'
      setHariAktifPresensi(curHariAktifPresensi)

      const curJadwalOtomatisAktif = evalResult.autAct
      setJadwalOtomatisAktif(curJadwalOtomatisAktif)

      let curQrAktif = true
      let curSelfieRequired = true
      let curPresensiMasukMode = 'qr'
      let curGeofenceConfig = { aktif: false, lat: null, lng: null, radius: 200 }
      let curGeofenceAreas = []

      if (settings) {
        const qrStatus = settings.find(s => s.setting_key === 'presensi_qr_aktif')?.setting_value
        curQrAktif = qrStatus !== 'false'
        setQrAktif(curQrAktif)

        if (prDataAll) {
          masuk = prDataAll.find(p => !p.tipe || p.tipe === TIPE.MASUK) || null
          pulang = prDataAll.find(p => p.tipe === TIPE.PULANG) || null
        }

        // Cek antrean lokal di IndexedDB jika data di server belum ada atau belum tersinkron
        try {
          const localToday = await getLocalPresensiForToday(studentData.nisn, today)

          // 1. Cek Presensi Masuk
          if (!masuk && localToday.masuk) {
            if (localToday.masuk.syncStatus === 'synced') {
              // Jika status di lokal sudah 'synced' tapi di server tidak ada,
              // berarti data ini telah DIHAPUS / DIRESET oleh Petugas Piket / Admin.
              // Bersihkan dari IndexedDB agar akun siswa ter-reset.
              await removeLocalPresensi(studentData.nisn, today, TIPE.MASUK)
            } else {
              // Benar-benar masih pending (offline belum sempat terkirim)
              masuk = {
                id: localToday.masuk.id,
                status: localToday.masuk.status,
                waktu: localToday.masuk.waktu,
                tipe: TIPE.MASUK,
                selfie_url: localToday.masuk.selfieUrl || localToday.masuk.selfiePreview,
                keterangan: localToday.masuk.keterangan,
                _isLocalQueue: true,
                _syncStatus: localToday.masuk.syncStatus
              }
            }
          }

          // 2. Cek Presensi Pulang
          if (!pulang && localToday.pulang) {
            if (localToday.pulang.syncStatus === 'synced') {
              // Data pulang telah dihapus di server oleh Piket/Admin
              await removeLocalPresensi(studentData.nisn, today, TIPE.PULANG)
            } else {
              pulang = {
                id: localToday.pulang.id,
                status: localToday.pulang.status,
                waktu: localToday.pulang.waktu,
                tipe: TIPE.PULANG,
                selfie_url: localToday.pulang.selfieUrl || localToday.pulang.selfiePreview,
                keterangan: localToday.pulang.keterangan,
                _isLocalQueue: true,
                _syncStatus: localToday.pulang.syncStatus
              }
            }
          }
        } catch (queueErr) {
          console.warn('Gagal membaca antrean lokal:', queueErr)
        }

        setPresensiMasuk(masuk)
        setPresensiPulang(pulang)

        // Jika data presensi masuk tidak ada (dihapus/reset oleh piket), kembalikan step ke IDLE
        if (!masuk) {
          setStep(prev => (prev === STEP.SUCCESS || prev === STEP.SUBMITTING) ? STEP.IDLE : prev)
        }

        // Penentuan tipe presensi:
        // 1. Jika sesi pulang sedang aktif (sesuai jam jadwal atau dibuka manual oleh piket/admin)
        //    dan siswa belum presensi pulang hari ini, maka WAJIB muncul mode PULANG
        //    (TIDAK PEDULI apakah dia sudah presensi masuk atau belum).
        // 2. Di hari baru (pagi hari sebelum sesi pulang aktif), selalu reset ke presensi MASUK.
        if (isSesiPulangAktif && !pulang) {
          newTipeAktif = TIPE.PULANG
        } else {
          newTipeAktif = TIPE.MASUK
        }
        setTipeAktif(newTipeAktif)

        const selfieReq = settings.find(s => s.setting_key === 'selfie_required')?.setting_value
        curSelfieRequired = selfieReq !== 'false'
        setSelfieRequired(curSelfieRequired)
        const mMode = settings.find(s => s.setting_key === 'presensi_masuk_mode')?.setting_value || 'qr'
        curPresensiMasukMode = mMode
        setPresensiMasukMode(mMode)

        // Geofence config
        const geoSetting = settings.find(s => s.setting_key === 'geofence_aktif')?.setting_value
        const geoAktif = geoSetting !== undefined ? geoSetting === 'true' : true
        const geoLat = parseFloat(settings.find(s => s.setting_key === 'geofence_lat')?.setting_value || '')
        const geoLng = parseFloat(settings.find(s => s.setting_key === 'geofence_lng')?.setting_value || '')
        const geoRadius = parseInt(settings.find(s => s.setting_key === 'geofence_radius_meter')?.setting_value || '200', 10)
        curGeofenceConfig = {
          aktif: geoAktif,
          lat: isNaN(geoLat) ? null : geoLat,
          lng: isNaN(geoLng) ? null : geoLng,
          radius: isNaN(geoRadius) ? 200 : geoRadius
        }
        setGeofenceConfig(curGeofenceConfig)
        const areasRaw = settings.find(s => s.setting_key === 'geofence_areas')?.setting_value
        if (areasRaw) {
          try {
            curGeofenceAreas = JSON.parse(areasRaw)
            setGeofenceAreas(curGeofenceAreas)
          } catch {
            setGeofenceAreas([])
          }
        }
      }

      // Simpan snapshot ke localStorage & sessionStorage untuk render instan di kunjungan berikutnya
      try {
        const cachePayload = JSON.stringify({
          presensiMasuk: masuk,
          presensiPulang: pulang,
          sesiAktif: isSesiMasukAktif,
          presensiPulangAktif: isSesiPulangAktif,
          tipeAktif: newTipeAktif,
          jamBatasHadir: curJamBatasHadir,
          qrAktif: curQrAktif,
          jadwalOtomatisAktif: curJadwalOtomatisAktif,
          jamMulaiPresensi: curJamMulaiPresensi,
          jamMulaiPulang: curJamMulaiPulang,
          hariAktifPresensi: curHariAktifPresensi,
          jamBatasPulang: curJamBatasPulang,
          selfieRequired: curSelfieRequired,
          presensiMasukMode: curPresensiMasukMode,
          geofenceConfig: curGeofenceConfig,
          geofenceAreas: curGeofenceAreas,
          laporanKendalaList: kendalaData,
          timestamp: Date.now()
        })
        localStorage.setItem(getPresensiCacheKey(studentData.nisn, today), cachePayload)
        sessionStorage.setItem(getPresensiCacheKey(studentData.nisn, today), cachePayload)
      } catch {}
    } catch (e) {
      console.warn('Gagal memuat status presensi:', e)
    } finally {
      setLoadingStatus(false)
    }
  }, [studentData?.nisn, today])

  // Pemicu sinkronisasi manual untuk antrean presensi lokal
  const handleManualSyncQueue = useCallback(async () => {
    setSyncingManual(true)
    try {
      const res = await forceSyncPendingQueue()
      if (res.success) {
        setLastSubmitSyncStatus('synced')
        await loadStatus(true)
        if (step === STEP.SUCCESS) {
          reset()
        }
        alert(res.message || 'Presensi berhasil disinkronkan ke server sekolah!')
      } else {
        alert(res.message || 'Gagal menyinkronkan. Periksa koneksi internet Anda.')
      }
    } catch (err) {
      alert('Terjadi kesalahan: ' + err.message)
    } finally {
      setSyncingManual(false)
    }
  }, [loadStatus, step, reset])

  const isHariAktif = useMemo(() => {
    if (!jadwalOtomatisAktif) return true
    const todayDow = getDayIndexWIB(currentDate)
    const activeDays = (hariAktifPresensi || '1,2,3,4,5').split(',').map(Number)
    return activeDays.includes(todayDow)
  }, [jadwalOtomatisAktif, hariAktifPresensi, currentDate])

  const presensiBelumMulai = useMemo(() => {
    if (sesiAktif) return false
    if (!jadwalOtomatisAktif || !jamMulaiPresensi) return false
    if (!isHariAktif) return false
    const [mh, mm] = jamMulaiPresensi.split(':').map(Number)
    const [nh, nm] = getCurrentTimeWIB(currentDate).split(':').map(Number)
    return nh < mh || (nh === mh && nm < mm)
  }, [jadwalOtomatisAktif, jamMulaiPresensi, isHariAktif, currentDate, sesiAktif])

  const presensiSelesai = useMemo(() => {
    if (sesiAktif || presensiPulangAktif) return false
    if (!jadwalOtomatisAktif || !jamBatasPulang) return false
    if (!isHariAktif) return false
    const [bh, bm] = jamBatasPulang.split(':').map(Number)
    const [nh, nm] = getCurrentTimeWIB(currentDate).split(':').map(Number)
    return nh > bh || (nh === bh && nm >= bm)
  }, [jadwalOtomatisAktif, jamBatasPulang, isHariAktif, currentDate, sesiAktif, presensiPulangAktif])

  useEffect(() => { loadStatus(true) }, [loadStatus])

  // Smart polling: 60 detik + pause saat layar HP mati / tab diminimalkan (hemat bandwidth Supabase)
  useEffect(() => {
    if (presensiPulang) return
    let pollTimer = null

    const startPolling = () => {
      if (pollTimer) clearInterval(pollTimer)
      pollTimer = setInterval(() => {
        loadStatus(true)
      }, 60000)
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        loadStatus(true) // Refresh segera saat kembali aktif
        startPolling()
      } else {
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
      }
    }

    startPolling()
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      if (pollTimer) clearInterval(pollTimer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [presensiPulang, loadStatus])

  const loadStatusRef = useRef(loadStatus)
  useEffect(() => {
    loadStatusRef.current = loadStatus
  }, [loadStatus])

  // Auto-subscribe to Web Push jika izin sudah diberikan sebelumnya
  useEffect(() => {
    if (!notifGranted || !studentData?.nisn) return
    const subKey = `push_subscribed_${studentData.nisn}`
    if (sessionStorage.getItem(subKey)) return

    const autoSubscribe = async () => {
      try {
        const subscription = await subscribeToPushNotification()
        if (subscription) {
          const endpointUrl = subscription.endpoint
          if (endpointUrl) {
            await supabase.from('push_subscriptions')
              .delete()
              .filter('subscription->>endpoint', 'eq', endpointUrl)
          }

          await supabase.from('push_subscriptions').upsert({
            nisn: studentData.nisn,
            subscription: subscription.toJSON()
          }, { onConflict: 'nisn' })

          sessionStorage.setItem(subKey, 'true')
        }
      } catch (err) {
        console.error('Gagal auto-subscribe push notification:', err)
      }
    }
    autoSubscribe()
  }, [notifGranted, studentData?.nisn])

  // Realtime update: gabungkan 3 listener dalam 1 saluran channel
  useEffect(() => {
    if (!studentData?.nisn) return
    let timer = null
    const debouncedLoadStatus = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        loadStatusRef.current?.(true)
      }, 400)
    }

    const channel = supabase
      .channel(`presensi-section-live-${studentData.nisn}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'presensi_harian', filter: `siswa_nisn=eq.${studentData.nisn}`
      }, debouncedLoadStatus)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'pengaturan_sekolah'
      }, debouncedLoadStatus)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'sesi_presensi'
      }, debouncedLoadStatus)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'laporan_kendala_presensi', filter: `siswa_nisn=eq.${studentData.nisn}`
      }, debouncedLoadStatus)
      .subscribe()

    return () => {
      if (timer) clearTimeout(timer)
      supabase.removeChannel(channel)
    }
  }, [studentData?.nisn])

  const handleMulaiPresensiQR = () => {
    selectedModeRef.current = 'qr'
    setSelectedMode('qr')
    startScanner()
  }

  const handleMulaiPresensiGeofence = () => {
    selectedModeRef.current = 'geofence'
    setSelectedMode('geofence')
    setErrorMsg('')
    if (selfieRequired) {
      setStep(STEP.SELFIE)
    } else {
      doSubmit(null, null, null, 'geofence')
    }
  }

  const handleMulaiPresensi = (modeOverride) => {
    if (tipeAktif === TIPE.MASUK) {
      // Jika hanya geofence aktif, atau dipilih geofence
      const hanyaGeofence = !qrAktif && geofenceConfig.aktif
      const dipilihGeofence = modeOverride === 'geofence'

      if (hanyaGeofence || dipilihGeofence) {
        handleMulaiPresensiGeofence()
      } else {
        selectedModeRef.current = 'qr'
        setSelectedMode('qr')
        startScanner()
      }
    } else {
      // Presensi Pulang
      if (presensiPulang) {
        setErrorMsg('Anda sudah melakukan presensi pulang hari ini.')
        setStep(STEP.ERROR)
        return
      }
      const statusMasuk = presensiMasuk?.status
      if (statusMasuk && ['S', 'I', 'A'].includes(statusMasuk)) {
        setErrorMsg('Presensi pulang tidak tersedia karena status presensi Anda hari ini tercatat Sakit, Izin, atau Alpha.')
        setStep(STEP.ERROR)
        return
      }
      if (!presensiPulangAktif) {
        setErrorMsg('Sesi presensi pulang belum dibuka oleh Petugas Piket / Admin. Silakan tunggu hingga sesi pulang dimulai.')
        setStep(STEP.ERROR)
        return
      }
      // Langsung menuju kamera selfie tanpa QR code scanner!
      setErrorMsg('')
      setStep(STEP.SELFIE)
    }
  }


  // === QR Scanner ===
  const startScanner = () => {
    if (!qrAktif) {
      setErrorMsg('Presensi QR sedang dinonaktifkan oleh sekolah. Silakan hubungi guru piket.')
      setStep(STEP.ERROR)
      return
    }
    if (tipeAktif === TIPE.PULANG && presensiPulang) {
      setErrorMsg('Anda sudah presensi pulang hari ini.')
      setStep(STEP.ERROR)
      return
    }
    setStep(STEP.SCANNING)
    setErrorMsg('')
    setCameraError('')

    setTimeout(async () => {
      try {
        const Html5Qrcode = await getHtml5Qrcode()
        const html5QrCode = new Html5Qrcode('qr-reader')
        scannerRef.current = html5QrCode
        
        const qrConfig = { fps: 10, qrbox: { width: 240, height: 240 } }
        const qrSuccessCallback = async (decodedText) => {
          await html5QrCode.stop()
          scannerRef.current = null
          handleQRScanned(decodedText)
        }

        try {
          await html5QrCode.start({ facingMode: 'environment' }, qrConfig, qrSuccessCallback, () => {})
        } catch {
          try {
            await html5QrCode.start({ facingMode: 'user' }, qrConfig, qrSuccessCallback, () => {})
          } catch {
            await html5QrCode.start({ facingMode: { exact: 'environment' } }, qrConfig, qrSuccessCallback, () => {})
          }
        }
      } catch (err) {
        console.warn('Scanner error:', err)
        setCameraError('Kamera langsung browser tidak dapat dibuka. Silakan gunakan opsi foto/upload QR di bawah.')
      }
    }, 100)
  }

  const stopScanner = async () => {
    if (scannerRef.current) {
      try { await scannerRef.current.stop() } catch {}
      scannerRef.current = null
    }
    setStep(STEP.IDLE)
  }

  const handleQRFileSelect = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      setStep(STEP.SUBMITTING)
      if (scannerRef.current) {
        try { await scannerRef.current.stop() } catch {}
        scannerRef.current = null
      }

      const tempId = 'qr-temp-' + Date.now()
      const tempDiv = document.createElement('div')
      tempDiv.id = tempId
      tempDiv.style.display = 'none'
      document.body.appendChild(tempDiv)

      const Html5Qrcode = await getHtml5Qrcode()
      const html5QrCode = new Html5Qrcode(tempId)
      const decodedText = await html5QrCode.scanFile(file, false)
      try { await html5QrCode.clear() } catch {}
      document.body.removeChild(tempDiv)

      handleQRScanned(decodedText)
    } catch (err) {
      console.error('Gagal scan file QR:', err)
      setStep(STEP.ERROR)
      setErrorMsg('QR Code tidak terdeteksi dari foto. Pastikan gambar QR Code terlihat jelas dan terang.')
    } finally {
      if (e.target) e.target.value = ''
    }
  }

  const handleQRScanned = async (raw) => {
    try {
      const parsed = JSON.parse(raw)
      const token = typeof parsed?.token === 'string' ? parsed.token.trim() : ''
      if (!token) throw new Error('QR tidak valid')

      let isVerified = false
      let pendingOfflineVerify = false
      const isCurrentlyOffline = typeof navigator !== 'undefined' && navigator.onLine === false

      if (!isCurrentlyOffline) {
        try {
          // 1. Verifikasi 100% di sisi server via RPC (tanpa secret key di frontend!)
          const { data: isValidRpc, error: rpcErr } = await supabase.rpc('fn_verify_qr_token', { p_token: token })
          if (!rpcErr && typeof isValidRpc === 'boolean') {
            isVerified = isValidRpc
          } else {
            // Jika RPC gagal karena jaringan putus/lemah, izinkan masuk antrean offline
            // namun WAJIB diverifikasi ulang oleh server saat koneksi pulih.
            if (rpcErr && /failed to fetch|network|timeout|load failed/i.test(String(rpcErr.message || ''))) {
              pendingOfflineVerify = true
            } else {
              const { data, error } = await supabase
                .from('qr_tokens')
                .select('token')
                .eq('token', token)
                .gt('expires_at', getServerNow().toISOString())
                .maybeSingle()

              if (!error && data) {
                isVerified = true
              } else if (error && /failed to fetch|network|timeout|load failed/i.test(String(error.message || ''))) {
                pendingOfflineVerify = true
              }
            }
          }
        } catch {
          // Gagal terhubung ke server (jaringan putus) -> antrekan untuk diverifikasi server saat online
          pendingOfflineVerify = true
        }
      } else {
        // HP Siswa sedang Offline (tanpa kuota/sinyal):
        // Tidak ada validasi lokal/secret key di HP. Token disimpan ke antrean dan
        // HANYA akan diterima jika server mengonfirmasi token benar-benar terbit dari TV sekolah.
        pendingOfflineVerify = true
      }

      if (!isVerified && !pendingOfflineVerify) {
        setStep(STEP.ERROR)
        setErrorMsg('QR Code sudah kadaluarsa atau tidak valid. Scan ulang QR terbaru dari TV sekolah.')
        return
      }

      setScannedToken(token)
      if (selfieRequired) {
        setStep(STEP.SELFIE)
      } else {
        // Langsung submit tanpa selfie
        await doSubmit(null, null, token)
      }
    } catch {
      setStep(STEP.ERROR)
      setErrorMsg('QR Code tidak dikenali. Pastikan Anda scan QR dari layar TV sekolah.')
    }
  }

  // === In-browser Camera (Selfie) ===
  useEffect(() => {
    let currentStream = null
    const startCam = async () => {
      setCameraError('')
      try {
        const ms = await getCameraStream('user')
        currentStream = ms
        if (videoRef.current) {
          videoRef.current.srcObject = ms
          videoRef.current.play().catch(() => {})
        }
      } catch (err) {
        console.warn('Camera error:', err)
        setCameraError(err.userMessage || 'Kamera tidak dapat diakses langsung oleh browser.')
      }
    }

    if (step === STEP.SELFIE && !selfieSrc) {
      startCam()
    }

    return () => {
      if (currentStream) {
        currentStream.getTracks().forEach(t => t.stop())
      }
    }
  }, [step, selfieSrc])

  const handleSelfieFileChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const { dataUrl, blob } = await processFileToSelfie(file)
      setSelfieSrc(dataUrl)
      setSelfieBlob(blob)
    } catch (err) {
      setErrorMsg('Gagal memproses foto selfie: ' + err.message)
    } finally {
      if (e.target) e.target.value = ''
    }
  }

  const takeSnapshot = () => {
    if (!videoRef.current) return
    try {
      const video = videoRef.current
      const origW = video.videoWidth || 640
      const origH = video.videoHeight || 480
      
      // Auto-compress & downscale proportionally (Max dimension: 480px, quality 0.55 untuk upload kilat)
      const maxDim = 480
      let targetW = origW
      let targetH = origH

      if (origW > maxDim || origH > maxDim) {
        if (origW > origH) {
          targetW = maxDim
          targetH = Math.round((origH / origW) * maxDim)
        } else {
          targetH = maxDim
          targetW = Math.round((origW / origH) * maxDim)
        }
      }

      const canvas = document.createElement('canvas')
      canvas.width = targetW
      canvas.height = targetH

      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas context tidak tersedia')

      // Mirror the canvas so the saved photo looks exactly like the video preview
      ctx.translate(targetW, 0)
      ctx.scale(-1, 1)
      ctx.drawImage(video, 0, 0, targetW, targetH)

      canvas.toBlob((blob) => {
        if (blob) {
          setSelfieBlob(blob)
          setSelfieSrc(URL.createObjectURL(blob))
        }
      }, 'image/jpeg', 0.55)
    } catch (err) {
      console.error('Error saat mengambil foto selfie:', err)
      setErrorMsg('Gagal mengambil foto. Silakan tekan tombol selfie sekali lagi.')
    }
  }

  // === Upload Selfie ke Supabase Storage ===
  const uploadSelfie = async (blob, nisn, tipe) => {
    if (!blob) return null
    try {
      const fileName = `${nisn}_${tipe}_${today}_${Date.now()}.jpg`
      const { data, error } = await supabase.storage
        .from('selfie-presensi')
        .upload(fileName, blob, { contentType: 'image/jpeg', upsert: true, cacheControl: '31536000' })
      if (error) { console.warn('Upload selfie gagal:', error.message); return null }
      const { data: urlData } = supabase.storage.from('selfie-presensi').getPublicUrl(fileName)
      return urlData?.publicUrl || null
    } catch (err) {
      console.warn('Upload selfie error:', err)
      return null
    }
  }

  // === Kirim Notifikasi Web ke Orangtua via Supabase realtime broadcast + Web Push ===
  const notifyOrangTua = async (nisn, namaLengkap, kelas, status, waktu, tipe, selfieUrl, lokasi = '') => {
    try {
      const tglFormatted = new Date(today).toLocaleDateString('id-ID', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
      })
      const tipeLabel = tipe === TIPE.PULANG ? 'Pulang' : 'Masuk'
      const statusLabel = STATUS_LABELS[status] || status

      const payload = {
        nisn, namaLengkap, kelas, status, statusLabel, waktu,
        tipe, tipeLabel, tanggal: tglFormatted, selfieUrl,
        lokasi: lokasi || ''
      }

      // 1. Broadcast ke channel orangtua via Supabase Realtime (saat app terbuka)
      const channelsToSend = [`notif-ortu-${nisn}`, `app-notif-${nisn}`]
      channelsToSend.forEach(chName => {
        const broadcastCh = supabase.channel(chName, { config: { broadcast: { self: true } } })
        if (broadcastCh.state === 'joined') {
          broadcastCh.send({ type: 'broadcast', event: 'presensi_update', payload })
        } else {
          broadcastCh.subscribe(async (s) => {
            if (s === 'SUBSCRIBED') {
              await broadcastCh.send({ type: 'broadcast', event: 'presensi_update', payload })
              setTimeout(() => supabase.removeChannel(broadcastCh), 4000)
            }
          })
        }
      })

      // 2. Kirim Google FCM Push Notification ke semua HP Siswa & Orang Tua terdaftar (Membangunkan HP walau aplikasi mati)
      sendFCMPushNotification({
        nisn,
        // Dikosongkan agar baik HP Siswa maupun HP Orang Tua sama-sama menerima notifikasi di layar usap
        title: `Presensi ${tipeLabel} Siswa (${statusLabel} - ${waktu} WIB)`,
        body: `${namaLengkap} - Presensi ${tipeLabel} pukul ${waktu} WIB (${statusLabel}).${lokasi ? ` Lokasi: ${lokasi}` : ''}`,
        image: selfieUrl || undefined,
        targetMenu: 'PRESENSI',
        data: { tag: `presensi-${nisn}-${tipe}`, tipe }
      }).catch(err => console.warn('[FCM Presensi] Send error:', err))

      // 4. Kirim LINE Push Notification via Supabase Edge Function line-notify
      if (supabaseUrl && supabaseAnonKey) {
        fetch(`${supabaseUrl}/functions/v1/line-notify`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${supabaseAnonKey}`,
            'apikey': supabaseAnonKey,
          },
          body: JSON.stringify({
            nisn,
            nama: namaLengkap,
            kelas,
            status,
            waktu,
            tipe,
            fotoUrl: selfieUrl,
            keterangan: lokasi || '-'
          }),
        }).catch(err => console.warn('[line-notify] Fetch error:', err))
      }

    } catch (err) {
      console.warn('Gagal kirim notif ke orangtua:', err)
    }
  }

  // === Core Submit ===
  const doSubmit = async (selfieB, selfieSrcLocal, token, modeKirim) => {
    // modeKirim: 'qr' | 'geofence' | undefined (auto-detect dari selectedMode)
    setStep(STEP.SUBMITTING)
    try {
      const modeYangDipakai = modeKirim || selectedModeRef.current
      const isGeofenceRequired = geofenceConfig.aktif && modeYangDipakai !== 'qr'

      // 1. Dapatkan koordinat (HANYA wajib jika geofence aktif dan bukan scan QR)
      let coords = '0,0';
      let accuracy = 0;

      if (isGeofenceRequired) {
        try {
          if ("geolocation" in navigator) {
            const getPos = () => new Promise((resolve) => {
              // 1. Coba High Accuracy (Satelit GPS presisi) dengan waktu tunggu hingga 10 detik
              navigator.geolocation.getCurrentPosition(
                (p) => resolve(p),
                () => {
                  // 2. Fallback network location jika GPS murni gagal
                  navigator.geolocation.getCurrentPosition(
                    (p2) => resolve(p2),
                    () => resolve(null),
                    { enableHighAccuracy: false, timeout: 7000, maximumAge: 10000 }
                  );
                },
                { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
              );
            });
            const pos = await getPos();
            if (pos && pos.coords) {
              coords = `${pos.coords.latitude},${pos.coords.longitude}`;
              accuracy = Math.round(pos.coords.accuracy || 0);
            }
          }
        } catch (err) {
          // Lokasi diabaikan sesuai pengaturan
        }
      } else {
        // Cek cepat lokasi (maks 300ms dari cache browser/HP tanpa memblokir presensi)
        try {
          if ("geolocation" in navigator) {
            const pos = await new Promise((resolve) => {
              navigator.geolocation.getCurrentPosition(
                (p) => resolve(p),
                () => resolve(null),
                { enableHighAccuracy: false, timeout: 300, maximumAge: 300000 }
              );
            });
            if (pos?.coords) {
              coords = `${pos.coords.latitude},${pos.coords.longitude}`;
              accuracy = Math.round(pos.coords.accuracy || 0);
            }
          }
        } catch {}
      }

      // ===== GEOFENCING CHECK =====
      if (isGeofenceRequired) {
        if (!window.isSecureContext && window.location.protocol === 'http:') {
          setStep(STEP.ERROR)
          setErrorMsg('Presensi ditolak. Akses GPS diblokir oleh browser karena website dibuka menggunakan HTTP (tidak aman). Silakan buka menggunakan HTTPS: https://' + window.location.host + window.location.pathname)
          return
        }

        if (coords === '0,0') {
          setStep(STEP.ERROR)
          setErrorMsg('Presensi ditolak. Gagal mendapatkan lokasi GPS HP Anda. Pastikan Izin Lokasi (Lokasi Presisi/Akurat) diizinkan di Pengaturan HP Anda dan fitur GPS HP telah diaktifkan.')
          return
        }

        const [userLat, userLng] = coords.split(',').map(Number);

        // Build all areas to check: primary + extra
        const allAreas = [];
        if (geofenceConfig.lat !== null && geofenceConfig.lng !== null) {
          allAreas.push({ lat: geofenceConfig.lat, lng: geofenceConfig.lng, radius: geofenceConfig.radius, nama: 'Sekolah' });
        }
        geofenceAreas.forEach(a => {
          const lat = parseFloat(a.lat);
          const lng = parseFloat(a.lng);
          if (!isNaN(lat) && !isNaN(lng)) {
            allAreas.push({ lat, lng, radius: a.radius || 200, nama: a.nama || 'Area Tambahan' });
          }
        });

        if (allAreas.length > 0) {
          // OR logic: lolos jika berada di dalam salah satu area dengan mempertimbangkan toleransi sinyal akurasi
          const diDalamSalahSatuArea = allAreas.some(area => {
            const rawJarak = hitungJarak(userLat, userLng, area.lat, area.lng);
            // Berikan toleransi akurasi sinyal indoor hingga 60 meter
            const toleransiAkurasi = Math.min(accuracy || 0, 60);
            const jarakEfektif = Math.max(0, rawJarak - toleransiAkurasi);
            return jarakEfektif <= area.radius;
          });

          if (!diDalamSalahSatuArea) {
            // Cari area terdekat untuk pesan error yang informatif
            const closest = allAreas.reduce((best, area) => {
              const jarak = hitungJarak(userLat, userLng, area.lat, area.lng);
              return jarak < best.jarak ? { ...area, jarak, radius: area.radius } : best;
            }, { jarak: Infinity, radius: geofenceConfig.radius || 204 });
            const jarakMeter = Math.round(closest.jarak);
            setStep(STEP.ERROR);
            if (accuracy > 120) {
              setErrorMsg(`Jarak Anda terdeteksi ${jarakMeter}m dari sekolah (maksimal ${closest.radius}m) dengan sinyal GPS lemah (akurasi ±${accuracy}m). Buka Pengaturan HP > Aplikasi > eBudiMulia > Izin Lokasi dan pastikan opsi 'Gunakan Lokasi Tepat / Akurat' AKTIF, atau gunakan Scan QR di layar TV sekolah.`);
            } else {
              setErrorMsg(`Jarak Anda terdeteksi ${jarakMeter}m dari sekolah (maksimal ${closest.radius}m). Silakan masuk ke area sekolah atau gunakan Scan QR di layar TV sekolah.`);
            }
            return;
          }
        }
      }

      // Ambil waktu & tanggal dari server resmi WIB (kebal manipulasi jam HP & aman saat ganti hari)
      const now = getServerNow();
      const todayServer = getTodayWIB(now);
      const jamSekarang = getCurrentTimeWIB(now);
      const [bH, bM] = jamBatasHadir.split(':').map(Number);
      const [sH, sM] = jamSekarang.split(':').map(Number);
      const lewatBatas = sH > bH || (sH === bH && sM > bM);

      let targetTipe = tipeAktif
      if (targetTipe === TIPE.PULANG && presensiMasuk && ['S', 'I', 'A'].includes(presensiMasuk.status)) {
        setStep(STEP.ERROR)
        setErrorMsg('Presensi pulang tidak tersedia karena status presensi Anda hari ini tercatat Sakit, Izin, atau Alpha.')
        return
      }

      const statusOtomatis = (targetTipe === TIPE.MASUK) ? (lewatBatas ? 'T' : 'H') : 'P';
      let keteranganStr = coords || '';

      // Cek duplikat lokal terlebih dahulu
      if (targetTipe === TIPE.MASUK && presensiMasuk) {
        setStep(STEP.ERROR)
        setErrorMsg('Anda sudah melakukan presensi masuk hari ini.')
        return
      }
      if (targetTipe === TIPE.PULANG && presensiPulang) {
        setStep(STEP.ERROR)
        setErrorMsg('Anda sudah melakukan presensi pulang hari ini.')
        return
      }

      // Tentukan metode presensi
      const metodePilihan = modeYangDipakai === 'geofence' ? 'geofence' : 'qr_scan'
      const previewPhoto = selfieSrcLocal || selfieSrc || null

      setStep(STEP.SUBMITTING)

      // Coba kirim langsung ke database Supabase (Online-first dengan timeout 12 detik)
      // Jika internet putus/timeout, otomatis tersimpan ke IndexedDB antrean lokal sebagai fallback
      const submitResult = await submitPresensiDirectOrQueue({
        tanggal: todayServer,
        tipe: targetTipe,
        siswa_nisn: studentData.nisn,
        nama_lengkap: studentData.nama_lengkap,
        kelas: studentData.kelas || '-',
        tahun_ajaran_id: studentData.tahun_ajaran_id || null,
        status: statusOtomatis,
        waktu: jamSekarang,
        metode: metodePilihan,
        keterangan: keteranganStr,
        qr_token: metodePilihan === 'qr_scan' ? (token || scannedToken || null) : null,
        selfieBlob: selfieB || null,
        selfiePreview: previewPhoto,
        selfieUrl: null
      }, 12000)

      if (submitResult && submitResult.success === false) {
        setStep(STEP.ERROR)
        setErrorMsg(submitResult.error || 'Gagal menyimpan presensi ke server. Silakan coba lagi.')
        return
      }

      const queueItem = submitResult?.queueItem
      const isServerSynced = submitResult?.isServerSynced ?? false

      // Update state lokal
      const presensiObj = {
        id: queueItem?.id || `local_${Date.now()}`,
        status: statusOtomatis,
        waktu: jamSekarang,
        tipe: targetTipe,
        selfie_url: previewPhoto,
        keterangan: keteranganStr,
        _isLocalQueue: !isServerSynced,
        _syncStatus: isServerSynced ? 'synced' : 'pending'
      }

      if (targetTipe === TIPE.MASUK) {
        setPresensiMasuk(presensiObj)
        setTipeAktif(TIPE.PULANG)
      } else {
        setPresensiPulang(presensiObj)
      }

      setLastSubmitSyncStatus(isServerSynced ? 'synced' : 'pending')
      setStep(STEP.SUCCESS)

      // Tampilkan notifikasi konfirmasi lokal di HP siswa
      try {
        if (isNotifGranted()) {
          const tipeLabelSiswa = targetTipe === TIPE.PULANG ? 'Pulang' : 'Masuk'
          const statusLabelSiswa = STATUS_LABELS[statusOtomatis] || statusOtomatis
          const serverKet = isServerSynced ? 'Tercatat di Server Sekolah' : 'Tersimpan Sementara di HP'
          const bodyText = `${studentData.nama_lengkap || 'Siswa'} - Presensi ${tipeLabelSiswa} (${statusLabelSiswa}) ${serverKet} pukul ${jamSekarang} WIB.${keteranganStr ? ' Lokasi: ' + keteranganStr : ''}`
          showLocalNotif(`Presensi ${tipeLabelSiswa} (${statusLabelSiswa} - ${serverKet})`, bodyText, {
            tag: `presensi-siswa-${studentData.nisn}-${targetTipe}`,
            image: previewPhoto || undefined,
            summaryText: bodyText,
            data: { url: '/dashboard?menu=PRESENSI', targetMenu: 'PRESENSI', role: 'Siswa', nisn: studentData?.nisn }
          })
        }
      } catch (notifErr) {
        console.warn('Gagal memicu local notif:', notifErr)
      }
    } catch (err) {
      setStep(STEP.ERROR)
      setErrorMsg(`Gagal menyimpan presensi: ${err.message}`)
    }
  }

  const handleSubmit = async () => {
    if (selfieRequired && !selfieSrc) { setErrorMsg('Selfie belum diambil'); return }
    await doSubmit(selfieBlob, selfieSrc, scannedToken, selectedMode)
  }

  const handleResetTesting = async () => {
    const confirmed = await requestConfirm({
      title: 'Reset Presensi & Laporan?',
      message: 'Hapus data presensi dan laporan kendala hari ini untuk keperluan testing?',
      confirmLabel: 'Hapus Bersih', confirmColor: 'red', icon: 'danger'
    })
    if (!confirmed) return
    setStep(STEP.SUBMITTING)
    try {
      const filesToDelete = []
      if (presensiMasuk?.selfie_url) {
        const urlParts = presensiMasuk.selfie_url.split('/')
        const fileName = urlParts[urlParts.length - 1].split('?')[0] // remove query parameters if any
        filesToDelete.push(fileName)
      }
      if (presensiPulang?.selfie_url) {
        const urlParts = presensiPulang.selfie_url.split('/')
        const fileName = urlParts[urlParts.length - 1].split('?')[0]
        filesToDelete.push(fileName)
      }

      // 1. Hapus presensi harian siswa hari ini
      const { error } = await supabase.from('presensi_harian').delete().eq('tanggal', today).eq('siswa_nisn', studentData.nisn)
      if (error) throw error

      // 2. Ambil bukti screenshot kendala untuk dihapus dari storage jika ada
      try {
        const { data: existingKendala } = await supabase
          .from('laporan_kendala_presensi')
          .select('bukti_url')
          .eq('tanggal', today)
          .eq('siswa_nisn', studentData.nisn)

        if (existingKendala && existingKendala.length > 0) {
          existingKendala.forEach(k => {
            if (k.bukti_url) {
              const urlParts = k.bukti_url.split('/selfie-presensi/')
              if (urlParts[1]) {
                filesToDelete.push(decodeURIComponent(urlParts[1].split('?')[0]))
              }
            }
          })
        }
      } catch {}

      // 3. Hapus laporan kendala presensi hari ini
      await supabase
        .from('laporan_kendala_presensi')
        .delete()
        .eq('tanggal', today)
        .eq('siswa_nisn', studentData.nisn)

      // 4. Hapus file-file selfie & screenshot di storage jika ada
      if (filesToDelete.length > 0) {
        await supabase.storage.from('selfie-presensi').remove(filesToDelete)
      }

      // 5. Bersihkan cache notifikasi & storage
      await clearPresensiNotif(studentData.nisn)
      try {
        localStorage.removeItem(getPresensiCacheKey(studentData.nisn, today))
        sessionStorage.removeItem(getPresensiCacheKey(studentData.nisn, today))
      } catch {}

      setLaporanKendalaList([])
      setPresensiMasuk(null); setPresensiPulang(null)
      setTipeAktif(TIPE.MASUK)
      setStep(STEP.IDLE)
      await loadStatus(true)
    } catch (err) {
      setStep(STEP.ERROR)
      setErrorMsg(`Gagal mereset data: ${err.message}`)
    }
  }

  const handleMintaIzinNotif = async () => {
    const result = await requestNotifPermission()
    if (result === 'granted') {
      setNotifGranted(true)
      await showLocalNotif('Notifikasi Aktif', 'Kamu akan mendapat pengingat presensi setiap hari.', { tag: 'notif-aktif' })
      
      // Subscribe to Web Push and save to Supabase
      const subscription = await subscribeToPushNotification()
      if (subscription) {
        try {
          const endpointUrl = subscription.endpoint
          if (endpointUrl) {
            await supabase.from('push_subscriptions')
              .delete()
              .filter('subscription->>endpoint', 'eq', endpointUrl)
          }

          await supabase.from('push_subscriptions').upsert({
            nisn: studentData.nisn,
            subscription: subscription.toJSON()
          }, { onConflict: 'nisn' })
        } catch (err) {
          console.error('Gagal menyimpan push subscription:', err)
        }
      }
    } else {
      alert('Izin notifikasi ditolak. Aktifkan dari pengaturan browser Anda.')
    }
  }

  // === Laporan Kendala Presensi Handlers ===
  const handleKendalaFileChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setKendalaCompressing(true)
    setKendalaError('')
    try {
      const res = await compressImage(file, {
        maxWidth: 1080,
        maxHeight: 1920,
        quality: 0.65,
        outputType: 'image/jpeg'
      })
      setKendalaBlob(res.blob)
      setKendalaCompressInfo({
        originalSize: res.originalSize,
        compressedSize: res.compressedSize,
        reductionPercent: res.reductionPercent
      })
      const previewUrl = URL.createObjectURL(res.blob)
      setKendalaPreview(previewUrl)
    } catch (err) {
      console.error('Kompresi kendala error:', err)
      setKendalaError('Gagal memproses gambar: ' + (err.message || 'File tidak valid'))
    } finally {
      setKendalaCompressing(false)
    }
  }

  const handleSubmitKendala = async () => {
    if (!kendalaDesc.trim()) {
      setKendalaError('Silakan tuliskan deskripsi kendala yang Anda alami.')
      return
    }
    if (!kendalaBlob && !kendalaPreview) {
      setKendalaError('Silakan unggah screenshot atau foto bukti kendala.')
      return
    }

    setKendalaSubmitting(true)
    setKendalaError('')
    try {
      let uploadedUrl = null
      if (kendalaBlob) {
        // Folder terpusat Supabase Storage: 'kendala-presensi/${today}/...'
        const fileName = `kendala-presensi/${today}/${studentData.nisn}_${kendalaTipe}_${Date.now()}.jpg`
        const { error: uploadErr } = await supabase.storage
          .from('selfie-presensi')
          .upload(fileName, kendalaBlob, { contentType: 'image/jpeg', upsert: true, cacheControl: '31536000' })

        if (uploadErr) {
          throw new Error('Gagal mengunggah bukti kendala: ' + uploadErr.message)
        }
        const { data: urlData } = supabase.storage
          .from('selfie-presensi')
          .getPublicUrl(fileName)
        uploadedUrl = urlData?.publicUrl || null
      }

      const isUUID = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

      const payload = {
        tanggal: today,
        tipe: kendalaTipe,
        siswa_nisn: studentData.nisn,
        nama_siswa: studentData.nama_lengkap || 'Siswa',
        kelas: studentData.kelas || '-',
        deskripsi: kendalaDesc.trim(),
        bukti_url: uploadedUrl,
        status: 'pending',
        reviewed_by: null,
        reviewed_at: null,
        created_at: new Date().toISOString()
      }

      if (studentData.tahun_ajaran_id && isUUID(studentData.tahun_ajaran_id)) {
        payload.tahun_ajaran_id = studentData.tahun_ajaran_id
      }

      let { error: insertErr } = await supabase
        .from('laporan_kendala_presensi')
        .upsert(payload, { onConflict: 'tanggal,siswa_nisn,tipe' })

      // Fallback otomatis jika di database kolom tahun_ajaran_id masih bertipe BIGINT
      if (insertErr && insertErr.message?.includes('bigint') && payload.tahun_ajaran_id) {
        console.warn('Kolom tahun_ajaran_id di database masih bertipe BIGINT. Melakukan retry tanpa tahun_ajaran_id...')
        delete payload.tahun_ajaran_id
        const retryRes = await supabase
          .from('laporan_kendala_presensi')
          .upsert(payload, { onConflict: 'tanggal,siswa_nisn,tipe' })
        insertErr = retryRes.error
      }

      if (insertErr) {
        throw insertErr
      }

      setShowModalKendala(false)
      setKendalaDesc('')
      setKendalaBlob(null)
      setKendalaPreview(null)
      setKendalaCompressInfo(null)
      await loadStatus(true)
    } catch (err) {
      console.error('Submit kendala error:', err)
      setKendalaError(err.message || 'Terjadi kesalahan saat mengirim laporan kendala.')
    } finally {
      setKendalaSubmitting(false)
    }
  }

  const handleHapusLaporanKendala = async (laporanId) => {
    const confirmed = await requestConfirm({
      title: 'Batalkan Laporan Kendala?',
      message: 'Apakah Anda yakin ingin membatalkan laporan kendala presensi ini?',
      confirmLabel: 'Ya, Batalkan',
      confirmColor: 'red',
      icon: 'danger'
    })
    if (!confirmed) return
    try {
      await supabase.from('laporan_kendala_presensi').delete().eq('id', laporanId)
      await loadStatus(true)
    } catch (err) {
      console.error('Hapus kendala error:', err)
    }
  }

  // ===================== RENDER =====================
  if (loadingStatus && !cachedData && cachedSchoolSettings.length === 0) return (
    <div className="flex items-center justify-center py-20">
      <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
    </div>
  )

  const isNotificationSupported = 'Notification' in window;
  if (isNotificationSupported && !notifGranted) {
    return (
      <div className="flex flex-col items-center justify-center p-6 bg-slate-50 min-h-[60vh] text-center">
        <div className="bg-white p-8 rounded-2xl border border-slate-200 shadow-lg max-w-md w-full animate-fade-in flex flex-col items-center">
          <div className="w-16 h-16 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center mb-6 text-amber-500 shadow-sm animate-bounce">
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
          </div>
          <h3 className="text-xl font-black text-slate-800 mb-2">Izin Notifikasi Diperlukan</h3>
          <p className="text-sm text-slate-500 mb-6 leading-relaxed">
            Aplikasi eBudiMulia mewajibkan fitur Notifikasi Browser diaktifkan untuk menerima pengingat presensi dan laporan kehadiran secara real-time.
          </p>
          <button 
            onClick={handleMintaIzinNotif} 
            className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-all shadow-md shadow-indigo-200 flex items-center justify-center gap-2"
          >
            Aktifkan Notifikasi Sekarang
          </button>
          <button 
            onClick={() => setNotifGranted(true)} 
            className="w-full mt-2 py-2 text-slate-500 hover:text-slate-700 font-bold text-xs transition-colors"
          >
            Nanti Saja / Lanjutkan Presensi
          </button>
          <p className="text-[10px] text-slate-400 mt-4 italic">
            *Untuk iOS: Pastikan Anda telah menggunakan menu "Add to Home Screen" di Safari sebelum mengizinkan notifikasi.
          </p>
        </div>
      </div>
    )
  }

  const sudahMasuk = !!presensiMasuk
  const sudahPulang = !!presensiPulang
  const isDone = sudahPulang || (sudahMasuk && sudahPulang)

  return (
    <div className="animate-fade-in w-full max-w-4xl mx-auto">
      {ConfirmModalComponent}

      {/* Sticky Orange Notification Banner */}
      {!notifGranted && 'Notification' in window && (
        <div className="bg-amber-500 text-white text-xs font-bold py-2.5 px-4 flex items-center justify-between gap-3 rounded-xl mb-6 shadow-md shrink-0">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-white shrink-0 animate-bounce" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
            <span>Aktifkan pengingat presensi harian di HP Anda</span>
          </div>
          <button
            onClick={handleMintaIzinNotif}
            className="bg-white text-amber-600 hover:bg-amber-50 font-bold px-3 py-1.5 rounded-lg text-[10px] uppercase tracking-wider transition-colors shadow-sm shrink-0"
          >
            Tampilkan / Allow
          </button>
        </div>
      )}

      {/* TABS NAVIGATION */}
      <div className="flex gap-4 border-b border-slate-200 mb-8 overflow-x-auto no-scrollbar">
        <button
          onClick={() => setActiveTab('isi_presensi')}
          className={`pb-3 text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${activeTab === 'isi_presensi' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
        >
          Isi Presensi Harian
        </button>
        <button
          onClick={() => setActiveTab('riwayat')}
          className={`pb-3 text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${activeTab === 'riwayat' ? 'border-indigo-600 text-indigo-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
        >
          Riwayat Kehadiran
        </button>
      </div>

      {activeTab === 'riwayat' ? (
        <SiswaRiwayatPresensi studentData={studentData} />
      ) : (
        <div className="max-w-md mx-auto">
          <div className="mb-6 hidden">
            <h2 className="text-2xl font-black text-slate-900">Presensi Hari Ini</h2>
            <p className="text-sm text-slate-500 mt-1">Scan QR Code dari layar TV sekolah untuk mencatat kehadiran Anda.</p>
          </div>





          {/* Status Laporan Kendala Presensi Hari Ini (jika ada) */}
          {laporanKendalaToday && (
            <div className={`rounded-2xl p-4 mb-4 border transition-all ${
              laporanKendalaToday.status === 'disetujui'
                ? 'bg-emerald-50/90 border-emerald-300 text-emerald-900'
                : laporanKendalaToday.status === 'ditolak'
                ? 'bg-rose-50/90 border-rose-300 text-rose-900'
                : 'bg-amber-50/90 border-amber-300 text-amber-900'
            }`}>
              <div className="flex items-start gap-3">
                <span className="text-2xl shrink-0 select-none">
                  {laporanKendalaToday.status === 'disetujui' ? '✅' : laporanKendalaToday.status === 'ditolak' ? '❌' : '⏳'}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2 flex-wrap mb-1">
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                      laporanKendalaToday.status === 'disetujui'
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : laporanKendalaToday.status === 'ditolak'
                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                        : 'bg-amber-100 text-amber-800 border-amber-300'
                    }`}>
                      Laporan Kendala ({laporanKendalaToday.tipe === 'pulang' ? 'Pulang' : 'Masuk'}) — {
                        laporanKendalaToday.status === 'disetujui'
                          ? 'Diterima Guru Piket (Bebas Poin)'
                          : laporanKendalaToday.status === 'ditolak'
                          ? 'Ditolak'
                          : 'Menunggu Verifikasi Piket'
                      }
                    </span>
                    {laporanKendalaToday.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => handleHapusLaporanKendala(laporanKendalaToday.id)}
                        className="text-[11px] font-bold text-rose-600 hover:text-rose-800 underline cursor-pointer"
                      >
                        Batalkan Laporan
                      </button>
                    )}
                  </div>
                  <p className="text-xs font-bold text-slate-800 break-words">{laporanKendalaToday.deskripsi}</p>
                  <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                    {laporanKendalaToday.status === 'disetujui'
                      ? 'Kendala Anda telah disetujui oleh Petugas Piket. Status presensi Anda tercatat Hadir resmi tanpa pengurangan poin disiplin.'
                      : laporanKendalaToday.status === 'ditolak'
                      ? 'Laporan kendala Anda tidak disetujui oleh Petugas Piket. Silakan hubungi piket atau ajukan laporan ulang.'
                      : 'Laporan telah dikirim. Petugas Piket akan meninjau screenshot & kendala Anda agar Anda tidak terkena sanksi pengurangan poin.'}
                  </p>
                  {laporanKendalaToday.bukti_url && (
                    <div className="mt-2.5 flex items-center gap-2.5">
                      <img
                        src={laporanKendalaToday.bukti_url}
                        alt="Bukti kendala"
                        onClick={() => setLightboxImg(laporanKendalaToday.bukti_url)}
                        className="w-14 h-14 object-cover rounded-xl border border-slate-200 cursor-pointer hover:opacity-90 transition-opacity shadow-2xs"
                      />
                      <button
                        type="button"
                        onClick={() => setLightboxImg(laporanKendalaToday.bukti_url)}
                        className="text-[11px] text-indigo-700 hover:text-indigo-900 font-bold underline cursor-pointer"
                      >
                        🔍 Lihat Screenshot
                      </button>
                    </div>
                  )}
                  {laporanKendalaToday.status === 'ditolak' && (
                    <button
                      type="button"
                      onClick={() => {
                        setKendalaTipe(tipeAktif)
                        setKendalaDesc('')
                        setKendalaBlob(null)
                        setKendalaPreview(null)
                        setKendalaCompressInfo(null)
                        setKendalaError('')
                        setShowModalKendala(true)
                      }}
                      className="mt-2.5 px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-xs inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>🚨</span>
                      <span>Lapor Kendala Ulang</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Card Rekap Total Kehadiran Sejak Awal Tahun Ajaran */}
          {(() => {
            const totalHadirTA = rekapTA.H + rekapTA.T
            const totalHariTA = totalHadirTA + rekapTA.S + rekapTA.I + rekapTA.A
            const persenTA = totalHariTA > 0 ? Math.round((totalHadirTA / totalHariTA) * 100) : 0
            return (
              <div className="bg-white rounded-2xl border border-slate-200 p-4 mb-4">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div>
                    <p className="text-xs font-bold text-slate-900 leading-tight">
                      Total Kehadiran T.A {studentData?.tahun_ajaran || ''}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Akumulasi sejak awal tahun ajaran</p>
                  </div>
                  <span
                    style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold shrink-0"
                  >
                    {persenTA}% Hadir
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2 text-center">
                  {[
                    { label: 'Hadir', value: totalHadirTA, bg: '#7AE582', text: '#0F172A', sub: 'rgba(15,23,42,0.75)' },
                    { label: 'Sakit', value: rekapTA.S, bg: '#7CD4FD', text: '#0F172A', sub: 'rgba(15,23,42,0.75)' },
                    { label: 'Izin', value: rekapTA.I, bg: '#FF9248', text: '#0F172A', sub: 'rgba(15,23,42,0.75)' },
                    { label: 'Alpha', value: rekapTA.A, bg: '#E94560', text: '#F9F7F7', sub: 'rgba(249,247,247,0.85)' },
                  ].map((st) => (
                    <div
                      key={st.label}
                      style={{ backgroundColor: st.bg, color: st.text }}
                      className="rounded-xl py-2 px-1.5"
                    >
                      <p className="font-cirrus-display text-lg font-extrabold leading-none">{st.value}</p>
                      <p className="text-[10px] font-extrabold uppercase tracking-wide mt-1" style={{ color: st.sub }}>
                        {st.label}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )
          })()}

          {/* Status Masuk & Pulang (Solid Pekat — Zero Glossy) */}
          {sesiAktif && (() => {
            const masukBg =
              presensiMasuk?.status === 'H' ? { backgroundColor: '#7AE582', color: '#0F172A' }
              : presensiMasuk?.status === 'T' ? { backgroundColor: '#FFD166', color: '#0F172A' }
              : presensiMasuk?.status === 'S' ? { backgroundColor: '#7CD4FD', color: '#0F172A' }
              : presensiMasuk?.status === 'I' ? { backgroundColor: '#FF9248', color: '#0F172A' }
              : presensiMasuk?.status === 'A' ? { backgroundColor: '#E94560', color: '#F9F7F7' }
              : { backgroundColor: '#7AE582', color: '#0F172A' }

            return (
              <div className="grid grid-cols-2 gap-3 mb-5">
                <div
                  style={sudahMasuk ? masukBg : undefined}
                  className={`rounded-2xl p-4 text-center ${sudahMasuk ? '' : 'bg-white border border-slate-200'}`}
                >
                  <p className={`text-[10px] font-bold uppercase tracking-widest mb-1 ${sudahMasuk ? 'opacity-80' : 'text-slate-500'}`}>
                    Masuk
                  </p>
                  {sudahMasuk ? (
                    <>
                      <p className="text-sm font-extrabold leading-tight">
                        {STATUS_LABELS[presensiMasuk.status] || 'Hadir'}
                      </p>
                      <p className="text-[11px] font-semibold opacity-85 mt-0.5">
                        {presensiMasuk.waktu} WIB
                      </p>
                      {presensiMasuk.selfie_url && (
                        <img
                          src={presensiMasuk.selfie_url}
                          alt="selfie"
                          className="w-11 h-11 rounded-full object-cover mx-auto mt-2 border-2 border-white"
                        />
                      )}
                      <div className="mt-2 flex justify-center">
                        {presensiMasuk._syncStatus === 'pending' || presensiMasuk._syncStatus === 'failed' ? (
                          <button
                            type="button"
                            onClick={handleManualSyncQueue}
                            disabled={syncingManual}
                            style={{ backgroundColor: '#FFD166', color: '#0F172A' }}
                            className="inline-flex items-center gap-1 text-[9px] font-extrabold px-2.5 py-0.5 rounded-full cursor-pointer transition-opacity hover:opacity-90"
                            title="Data tersimpan di HP, belum masuk server sekolah. Klik untuk kirim sekarang."
                          >
                            {syncingManual ? 'Mengirim...' : 'Kirim ke Server'}
                          </button>
                        ) : (
                          <span
                            style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                            className="inline-flex items-center gap-1 text-[9px] font-bold px-2.5 py-0.5 rounded-full"
                          >
                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: '#7AE582' }} />
                            Tersinkron
                          </span>
                        )}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs font-semibold text-slate-400 mt-2">Belum</p>
                  )}
                </div>

                <div
                  style={sudahPulang ? { backgroundColor: '#7CD4FD', color: '#0F172A' } : undefined}
                  className={`rounded-2xl p-4 text-center ${sudahPulang ? '' : 'bg-white border border-slate-200'}`}
                >
                  <p className={`text-[10px] font-bold uppercase tracking-widest mb-1 ${sudahPulang ? 'opacity-80' : 'text-slate-500'}`}>
                    Pulang
                  </p>
                  {sudahPulang ? (
                    <>
                      <p className="text-sm font-extrabold leading-tight">Pulang</p>
                      <p className="text-[11px] font-semibold opacity-85 mt-0.5">
                        {presensiPulang.waktu} WIB
                      </p>
                      {presensiPulang.selfie_url && (
                        <img
                          src={presensiPulang.selfie_url}
                          alt="selfie"
                          className="w-11 h-11 rounded-full object-cover mx-auto mt-2 border-2 border-white"
                        />
                      )}
                      <div className="mt-2 flex justify-center">
                        {presensiPulang._syncStatus === 'pending' || presensiPulang._syncStatus === 'failed' ? (
                          <button
                            type="button"
                            onClick={handleManualSyncQueue}
                            disabled={syncingManual}
                            style={{ backgroundColor: '#FFD166', color: '#0F172A' }}
                            className="inline-flex items-center gap-1 text-[9px] font-extrabold px-2.5 py-0.5 rounded-full cursor-pointer transition-opacity hover:opacity-90"
                            title="Data tersimpan di HP, belum masuk server sekolah. Klik untuk kirim sekarang."
                          >
                            {syncingManual ? 'Mengirim...' : 'Kirim ke Server'}
                          </button>
                        ) : (
                          <span
                            style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                            className="inline-flex items-center gap-1 text-[9px] font-bold px-2.5 py-0.5 rounded-full"
                          >
                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: '#7AE582' }} />
                            Tersinkron
                          </span>
                        )}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs font-semibold text-slate-400 mt-2">Belum</p>
                  )}
                </div>
              </div>
            )
          })()}

          {/* 1. Presensi Lengkap (Masuk & Pulang sudah tercatat) */}
          {isDone && step !== STEP.SUCCESS ? (
            <div className={`bg-white rounded-xl border shadow-sm p-8 flex flex-col items-center text-center ${(presensiMasuk?._syncStatus === 'pending' || presensiMasuk?._syncStatus === 'failed' || presensiPulang?._syncStatus === 'pending' || presensiPulang?._syncStatus === 'failed') ? 'border-amber-300 ring-2 ring-amber-100' : 'border-emerald-200'}`}>
              {(presensiMasuk?._syncStatus === 'pending' || presensiMasuk?._syncStatus === 'failed' || presensiPulang?._syncStatus === 'pending' || presensiPulang?._syncStatus === 'failed') && (
                <div className="w-full bg-amber-50 border border-amber-300 rounded-2xl p-4 mb-5 text-left shadow-2xs">
                  <div className="flex items-start gap-2.5">
                    <span className="text-xl shrink-0">⚠️</span>
                    <div className="flex-1">
                      <p className="text-xs font-black text-amber-900">Perhatian: Ada Data Belum Terkirim ke Server!</p>
                      <p className="text-[11px] text-amber-700 mt-0.5 leading-relaxed">
                        Sebagian data presensi Anda baru tersimpan di HP ini. Tekan tombol di bawah untuk menyinkronkan ke rekap guru/wali kelas.
                      </p>
                      <button
                        onClick={handleManualSyncQueue}
                        disabled={syncingManual}
                        className="mt-2.5 px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <span className={syncingManual ? "animate-spin" : ""}>🔄</span>
                        <span>{syncingManual ? "Sedang Mengirim..." : "Kirim ke Server Sekarang"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
              <div className="w-16 h-16 rounded-full bg-emerald-50 border-2 border-emerald-200 flex items-center justify-center mb-3">
                <svg className="w-8 h-8 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              </div>
              <h3 className="text-lg font-black text-slate-800 mb-1">
                {sudahMasuk ? 'Presensi Hari Ini Lengkap' : 'Presensi Pulang Tercatat'}
              </h3>
              <p className="text-sm text-slate-500">
                {sudahMasuk 
                  ? 'Presensi masuk dan pulang Anda hari ini telah tercatat. Sampai jumpa besok.' 
                  : 'Presensi pulang Anda hari ini telah tercatat. Sampai jumpa besok.'}
              </p>
              {import.meta.env.DEV && (
                <button onClick={handleResetTesting} className="mt-5 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
              )}
            </div>
          ) : (sudahMasuk && !sudahPulang && !presensiPulangAktif && step !== STEP.SUCCESS) ? (
            /* 2. Sudah Presensi Masuk, Menunggu Sesi Pulang */
            <div className={`bg-white rounded-xl border shadow-sm p-8 flex flex-col items-center text-center ${presensiMasuk._syncStatus === 'pending' || presensiMasuk._syncStatus === 'failed' ? 'border-amber-300 ring-2 ring-amber-100' : 'border-emerald-200'}`}>
              
              {/* Alert jika belum masuk server sekolah */}
              {(presensiMasuk._syncStatus === 'pending' || presensiMasuk._syncStatus === 'failed') && (
                <div className="w-full bg-amber-50 border border-amber-300 rounded-2xl p-4 mb-5 text-left shadow-2xs">
                  <div className="flex items-start gap-2.5">
                    <span className="text-xl shrink-0">⚠️</span>
                    <div className="flex-1">
                      <p className="text-xs font-black text-amber-900">Perhatian: Presensi Belum Masuk Rekap Guru!</p>
                      <p className="text-[11px] text-amber-700 mt-0.5 leading-relaxed">
                        Data kehadiran Anda ({presensiMasuk.waktu} WIB) baru tersimpan di HP ini. Guru &amp; wali kelas masih melihat status Anda <strong>Belum Presensi</strong> sampai data terkirim ke server.
                      </p>
                      <button
                        onClick={handleManualSyncQueue}
                        disabled={syncingManual}
                        className="mt-2.5 px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <span className={syncingManual ? "animate-spin" : ""}>🔄</span>
                        <span>{syncingManual ? "Sedang Mengirim ke Server..." : "Kirim ke Server Sekarang"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className={`w-16 h-16 rounded-full border-2 flex items-center justify-center mb-3 ${presensiMasuk._syncStatus === 'pending' || presensiMasuk._syncStatus === 'failed' ? 'bg-amber-50 border-amber-300 text-amber-600' : 'bg-emerald-50 border-emerald-200 text-emerald-500'}`}>
                {presensiMasuk._syncStatus === 'pending' || presensiMasuk._syncStatus === 'failed' ? (
                  <span className="text-2xl">⏳</span>
                ) : (
                  <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7"/></svg>
                )}
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-1">
                {presensiMasuk._syncStatus === 'pending' || presensiMasuk._syncStatus === 'failed'
                  ? 'Presensi Masuk Tersimpan di HP'
                  : 'Anda Sudah Presensi Masuk'}
              </h3>
              <p className={`text-sm font-semibold mb-2 ${presensiMasuk._syncStatus === 'pending' || presensiMasuk._syncStatus === 'failed' ? 'text-amber-700' : 'text-emerald-600'}`}>
                {STATUS_LABELS[presensiMasuk.status]} pukul {presensiMasuk.waktu} WIB
              </p>
              <p className="text-xs text-slate-500 max-w-sm">
                Presensi pulang akan dibuka otomatis pukul {jamMulaiPulang || '13:00'} WIB.
              </p>
              {presensiMasuk.selfie_url && (
                <img src={presensiMasuk.selfie_url} alt="Foto Kehadiran" className="w-16 h-16 rounded-2xl object-cover border-2 border-emerald-200 shadow-xs mt-4" />
              )}
              {import.meta.env.DEV && (
                <button onClick={handleResetTesting} className="mt-5 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
              )}
            </div>
          ) : presensiSelesai && !sudahPulang ? (
            /* 3. Batas Jam Presensi Hari Ini Telah Lewat */
            <div className="relative bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col items-center text-center">
              {(!laporanKendalaToday || laporanKendalaToday.status === 'ditolak') && (
                <button
                  type="button"
                  onClick={openLaporKendalaModal}
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                  className="absolute top-3 right-3 z-20 px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                >
                  <CircleWarning size={14} strokeWidth={2} />
                  <span>Lapor Kendala</span>
                </button>
              )}
              <div className="w-16 h-16 rounded-full bg-slate-50 border-2 border-slate-100 flex items-center justify-center mb-3 text-slate-400">
                <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">Presensi Hari Ini Ditutup</h3>
              <p className="text-sm text-slate-500 max-w-sm">Waktu presensi hari ini telah berakhir pada pukul <strong>{jamBatasPulang} WIB</strong>. Sampai jumpa besok.</p>

              <button
                onClick={async () => {
                  try {
                    sessionStorage.removeItem(getPresensiCacheKey(studentData?.nisn, today))
                    localStorage.removeItem(getPresensiCacheKey(studentData?.nisn, today))
                    localStorage.removeItem('ebm_cached_pengaturan_sekolah')
                  } catch {}
                  await syncServerTime()
                  loadStatus(false)
                }}
                disabled={loadingStatus}
                className="mt-5 px-5 py-2.5 bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-2 border border-slate-200 shadow-xs cursor-pointer"
              >
                <svg className={`w-4 h-4 ${loadingStatus ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                {loadingStatus ? 'Memeriksa...' : 'Cek Status Sesi / Muat Ulang'}
              </button>

              {import.meta.env.DEV && (
                <button onClick={handleResetTesting} className="mt-5 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
              )}
            </div>
          ) : (jadwalOtomatisAktif && !isHariAktif) ? (
            /* 4. Hari Bebas Presensi (Sabtu/Minggu/Libur) */
            <div className="relative bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col items-center text-center">
              {(!laporanKendalaToday || laporanKendalaToday.status === 'ditolak') && (
                <button
                  type="button"
                  onClick={openLaporKendalaModal}
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                  className="absolute top-3 right-3 z-20 px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                >
                  <CircleWarning size={14} strokeWidth={2} />
                  <span>Lapor Kendala</span>
                </button>
              )}
              <div className="w-16 h-16 rounded-full bg-slate-50 border-2 border-slate-100 flex items-center justify-center mb-3 text-slate-400">
                <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">Hari Bebas Presensi</h3>
              <p className="text-sm text-slate-500 max-w-sm">Hari ini tidak dijadwalkan untuk presensi.</p>
              {import.meta.env.DEV && (
                <button onClick={handleResetTesting} className="mt-5 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
              )}
            </div>
          ) : presensiBelumMulai && !sudahMasuk ? (
            /* 5. Presensi Pagi Belum Dimulai */
            <div className="relative bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col items-center text-center">
              {(!laporanKendalaToday || laporanKendalaToday.status === 'ditolak') && (
                <button
                  type="button"
                  onClick={openLaporKendalaModal}
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                  className="absolute top-3 right-3 z-20 px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                >
                  <CircleWarning size={14} strokeWidth={2} />
                  <span>Lapor Kendala</span>
                </button>
              )}
              <div className="w-16 h-16 rounded-full bg-slate-50 border-2 border-slate-100 flex items-center justify-center mb-3 text-slate-400">
                <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">Presensi Belum Dimulai</h3>
              <p className="text-sm text-slate-500 max-w-sm">Sesi presensi otomatis dijadwalkan mulai pukul <strong>{jamMulaiPresensi} WIB</strong>. Silakan tunggu atau periksa ulang status sesi.</p>

              <button
                onClick={async () => {
                  try {
                    sessionStorage.removeItem(getPresensiCacheKey(studentData?.nisn, today))
                    localStorage.removeItem(getPresensiCacheKey(studentData?.nisn, today))
                    localStorage.removeItem('ebm_cached_pengaturan_sekolah')
                  } catch {}
                  await syncServerTime()
                  loadStatus(false)
                }}
                disabled={loadingStatus}
                className="mt-5 px-5 py-2.5 bg-indigo-50 hover:bg-indigo-100 active:scale-95 text-indigo-700 font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-2 border border-indigo-200 shadow-xs cursor-pointer"
              >
                <svg className={`w-4 h-4 ${loadingStatus ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                {loadingStatus ? 'Memeriksa...' : 'Cek Status Sesi Sekarang'}
              </button>

              {import.meta.env.DEV && (
                <button onClick={handleResetTesting} className="mt-5 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
              )}
            </div>
          ) : !(tipeAktif === TIPE.PULANG ? (presensiPulangAktif || sesiAktif) : sesiAktif) && !sudahMasuk ? (
            /* 6. Belum Dibuka oleh Piket */
            <div className="relative bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col items-center text-center">
              {(!laporanKendalaToday || laporanKendalaToday.status === 'ditolak') && (
                <button
                  type="button"
                  onClick={openLaporKendalaModal}
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                  className="absolute top-3 right-3 z-20 px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                >
                  <CircleWarning size={14} strokeWidth={2} />
                  <span>Lapor Kendala</span>
                </button>
              )}
              <div className="w-16 h-16 rounded-full bg-slate-50 border-2 border-slate-100 flex items-center justify-center mb-3 text-slate-400">
                <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">Sesi Presensi Belum Dibuka</h3>
              <p className="text-sm text-slate-500 max-w-sm">Presensi hari ini belum dibuka oleh Petugas Piket atau sedang memuat jadwal. Silakan klik tombol di bawah untuk memeriksa ulang status sesi.</p>
              
              <button
                onClick={async () => {
                  try {
                    sessionStorage.removeItem(getPresensiCacheKey(studentData?.nisn, today))
                    localStorage.removeItem(getPresensiCacheKey(studentData?.nisn, today))
                    localStorage.removeItem('ebm_cached_pengaturan_sekolah')
                  } catch {}
                  await syncServerTime()
                  loadStatus(false)
                }}
                disabled={loadingStatus}
                className="mt-5 px-5 py-2.5 bg-indigo-50 hover:bg-indigo-100 active:scale-95 text-indigo-700 font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-2 border border-indigo-200 shadow-xs cursor-pointer"
              >
                <svg className={`w-4 h-4 ${loadingStatus ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                {loadingStatus ? 'Memeriksa...' : 'Cek Status Sesi Sekarang'}
              </button>

              {import.meta.env.DEV && (
                <button onClick={handleResetTesting} className="mt-5 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
              )}
            </div>
          ) : step === STEP.IDLE && !isDone ? (
            <div className="relative bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col items-center text-center">
              {(!laporanKendalaToday || laporanKendalaToday.status === 'ditolak') && (
                <button
                  type="button"
                  onClick={openLaporKendalaModal}
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                  className="absolute top-3 right-3 z-20 px-2.5 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                >
                  <CircleWarning size={14} strokeWidth={2} />
                  <span>Lapor Kendala</span>
                </button>
              )}
              {tipeAktif === TIPE.MASUK ? (
                (() => {
                  const keduanyaAktif = qrAktif && geofenceConfig.aktif
                  const hanyaGeofence = !qrAktif && geofenceConfig.aktif

                  if (keduanyaAktif) {
                    // ─── Dual Mode: Tampilkan dua pilihan tombol ───
                    return (
                      <>
                        <div
                          className="w-16 h-16 rounded-[20px] flex items-center justify-center mb-4"
                          style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                        >
                          <QrCode size={30} strokeWidth={1.85} />
                        </div>
                        <h3 className="text-lg font-bold text-slate-800 mb-1">Presensi Masuk</h3>
                        <p className="text-sm text-slate-500 mb-5 max-w-sm">
                          Pilih metode presensi yang ingin Anda gunakan hari ini.
                        </p>
                        <div className="flex flex-col gap-3 w-full">
                          {/* Tombol Scan QR */}
                          <button
                            onClick={() => handleMulaiPresensiQR()}
                            className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
                          >
                            <QrCode size={19} strokeWidth={2} />
                            Scan QR Code
                          </button>
                          {/* Tombol Geofencing */}
                          <button
                            onClick={() => handleMulaiPresensiGeofence()}
                            className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
                          >
                            <MapPin size={19} strokeWidth={2} />
                            Presensi dengan Lokasi GPS
                          </button>
                        </div>
                        <div className="mt-4 p-3 bg-slate-50 border border-slate-200 rounded-xl text-left w-full">
                          <p className="text-[11px] text-slate-500 leading-relaxed">
                            <strong className="text-slate-800">Scan QR Code</strong> — Scan QR dari layar TV di pintu masuk sekolah, lalu selfie.<br/>
                            <strong className="text-slate-800">Presensi GPS</strong> — Langsung selfie, lokasi Anda otomatis diverifikasi terhadap area sekolah.
                          </p>
                        </div>
                        <p className="text-xs text-slate-400 mt-3">Jam batas hadir: <strong>{jamBatasHadir}</strong></p>
                      </>
                    )
                  }

                  if (hanyaGeofence) {
                    // ─── Hanya Geofencing ───
                    return (
                      <>
                        <div
                          className="w-16 h-16 rounded-[20px] flex items-center justify-center mb-4"
                          style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                        >
                          <MapPin size={30} strokeWidth={1.85} />
                        </div>
                        <h3 className="text-lg font-bold text-slate-800 mb-1">Presensi Masuk</h3>
                        <p className="text-sm text-slate-500 mb-6 max-w-sm">
                          Pastikan Anda berada di area sekolah, lalu tekan tombol di bawah untuk ambil foto selfie.
                        </p>
                        <button
                          onClick={() => handleMulaiPresensiGeofence()}
                          className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
                        >
                          <MapPin size={19} strokeWidth={2} />
                          Presensi Masuk (Verifikasi GPS & Selfie)
                        </button>
                        <p className="text-xs text-slate-400 mt-3">Jam batas hadir: <strong>{jamBatasHadir}</strong></p>
                      </>
                    )
                  }

                  // ─── Hanya QR (default) ───
                  return (
                    <>
                      <div
                        className="w-16 h-16 rounded-[20px] flex items-center justify-center mb-4"
                        style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                      >
                        <QrCode size={30} strokeWidth={1.85} />
                      </div>
                      <h3 className="text-lg font-bold text-slate-800 mb-1">Presensi Masuk</h3>
                      <p className="text-sm text-slate-500 mb-6 max-w-sm">
                        Scan QR Code dari layar TV di pintu masuk sekolah.
                      </p>
                      <button
                        onClick={() => handleMulaiPresensi('qr')}
                        className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
                      >
                        <QrCode size={19} strokeWidth={2} />
                        Scan QR — Masuk
                      </button>
                      <p className="text-xs text-slate-400 mt-3">Jam batas hadir: <strong>{jamBatasHadir}</strong></p>
                    </>
                  )
                })()
              ) : (
                /* Mode Presensi Pulang */
                (() => {
                  const statusMasuk = presensiMasuk?.status
                  const isSakitIzinAlpa = ['S', 'I', 'A'].includes(statusMasuk)

                  if (isSakitIzinAlpa) {
                    return (
                      <>
                        <div
                          className="w-16 h-16 rounded-[20px] flex items-center justify-center mb-4"
                          style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                        >
                          <Info size={28} strokeWidth={1.9} />
                        </div>
                        <h3 className="text-lg font-bold text-slate-800 mb-1">Presensi Pulang Tidak Berlaku</h3>
                        <p className="text-sm text-slate-500 mb-4 max-w-sm">
                          Status presensi Anda hari ini tercatat sebagai <strong className="text-slate-800">{STATUS_LABELS[statusMasuk] || statusMasuk}</strong>. Presensi pulang hanya berlaku untuk siswa yang hadir di sekolah.
                        </p>
                      </>
                    )
                  }

                  if (!presensiPulangAktif) {
                    return (
                      <>
                        <div className="w-16 h-16 rounded-[20px] bg-slate-100 text-slate-600 flex items-center justify-center mb-4">
                          <Lock size={28} strokeWidth={1.9} />
                        </div>
                        <h3 className="text-lg font-bold text-slate-800 mb-1">Sesi Presensi Pulang Belum Dibuka</h3>
                        <p className="text-sm text-slate-500 mb-4 max-w-sm">
                          Sesi presensi pulang belum diaktifkan oleh Guru Piket atau Admin. Silakan tunggu hingga jam kepulangan dimulai.
                        </p>
                        <div className="p-3 bg-slate-50 border border-slate-200 text-slate-600 text-xs rounded-xl font-medium">
                          Saat sesi dibuka oleh piket, tombol foto selfie pulang akan otomatis muncul di sini.
                        </div>
                      </>
                    )
                  }

                  return (
                    <>
                      <div
                        className="w-16 h-16 rounded-[20px] flex items-center justify-center mb-4"
                        style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                      >
                        <House size={28} strokeWidth={1.9} />
                      </div>
                      <h3 className="text-lg font-bold text-slate-800 mb-1">Presensi Pulang</h3>
                      <p className="text-sm text-slate-500 mb-6 max-w-sm">
                        Sesi presensi pulang telah dibuka! Klik tombol di bawah untuk langsung melakukan foto selfie kepulangan.
                      </p>
                      <button
                        onClick={handleMulaiPresensi}
                        className="w-full py-3.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
                      >
                        <Camera size={19} strokeWidth={2} />
                        Ambil Foto Selfie Pulang
                      </button>
                    </>
                  )
                })()
              )}

              {import.meta.env.DEV && (
                <button onClick={handleResetTesting} className="mt-5 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
              )}
            </div>
          ) : step === STEP.SCANNING ? (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                <h3 className="font-bold text-slate-800">Scan QR — {tipeAktif === TIPE.MASUK ? 'Masuk' : 'Pulang'}</h3>
                <button onClick={stopScanner} className="text-slate-400 hover:text-slate-600 p-1.5 rounded-2xl hover:bg-slate-100 transition-colors">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"/></svg>
                </button>
              </div>
              <div className="p-4 flex flex-col items-center gap-3">
                <p className="text-sm text-slate-500 text-center">Arahkan kamera ke QR Code di layar TV sekolah</p>

                {/* Live Scanner — tampil langsung */}
                <div id="qr-reader" className="w-full rounded-xl overflow-hidden border border-slate-100" style={{ minHeight: 260 }} />

                {/* Input file untuk fallback foto */}
                <input
                  ref={qrFileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handleQRFileSelect}
                />

                {/* Jika kamera live gagal (mis. HTTP), tampilkan tombol foto */}
                {cameraError && (
                  <div className="w-full p-3 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-xl flex flex-col gap-2">
                    <p className="font-bold">⚠️ Kamera langsung tidak tersedia</p>
                    <p className="text-amber-700">{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => qrFileInputRef.current?.click()}
                      className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-2"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0118.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/><circle cx="12" cy="13" r="3"/></svg>
                      Alternatif: Foto QR via Kamera HP
                    </button>
                  </div>
                )}

                <div className="flex gap-2 w-full">
                  {!cameraError && (
                    <button
                      type="button"
                      onClick={() => qrFileInputRef.current?.click()}
                      className="flex-1 py-2.5 px-3 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 active:scale-95 rounded-xl transition-all border border-indigo-200 flex items-center justify-center gap-2"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0118.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"/><circle cx="12" cy="13" r="3"/></svg>
                      📷 Foto QR via HP
                    </button>
                  )}
                  <button onClick={stopScanner} className="flex-1 py-2.5 text-xs font-semibold text-slate-600 bg-slate-50 hover:bg-slate-100 rounded-xl transition-colors border border-slate-200">
                    Batal
                  </button>
                </div>
              </div>
            </div>
          ) : step === STEP.SELFIE ? (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <input
                ref={selfieFileInputRef}
                type="file"
                accept="image/*"
                capture="user"
                className="hidden"
                onChange={handleSelfieFileChange}
              />

              {/* Full-Width Camera / Photo Viewport */}
              <div className="relative w-full aspect-[3/4] sm:aspect-[4/3] bg-[#111827] overflow-hidden flex items-center justify-center">
                {/* Floating Top-Left Context Badge */}
                <div
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="absolute top-3 left-3 z-20 px-3 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5"
                >
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#7AE582' }} />
                  <span>
                    {tipeAktif === TIPE.MASUK && selectedMode === 'qr'
                      ? 'QR Berhasil'
                      : tipeAktif === TIPE.MASUK && selectedMode === 'geofence'
                      ? 'Verifikasi GPS'
                      : tipeAktif === TIPE.PULANG
                      ? 'Selfie Pulang'
                      : 'Ambil Selfie'}
                  </span>
                </div>

                {/* Floating Top-Right Lapor Kendala Button */}
                {(!laporanKendalaToday || laporanKendalaToday.status === 'ditolak') && (
                  <button
                    type="button"
                    onClick={openLaporKendalaModal}
                    style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                    className="absolute top-3 right-3 z-20 px-3 py-1.5 rounded-xl font-bold text-[11px] inline-flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
                  >
                    <CircleWarning size={14} strokeWidth={2} />
                    <span>Lapor Kendala</span>
                  </button>
                )}

                {selfieSrc ? (
                  <>
                    <img src={selfieSrc} alt="Selfie" className="w-full h-full object-cover" />
                    {/* Floating Retake Button */}
                    <button
                      type="button"
                      onClick={() => { setSelfieSrc(null); setSelfieBlob(null) }}
                      style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                      className="absolute bottom-4 right-4 z-20 px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                      <span>Foto Ulang</span>
                    </button>
                  </>
                ) : (
                  <>
                    {!cameraError ? (
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="absolute inset-0 w-full h-full object-cover transform -scale-x-100"
                      />
                    ) : (
                      <div className="text-center px-6 z-10">
                        <p className="text-xs font-semibold text-white/80 mb-3">Preview kamera tidak tersedia di perangkat ini.</p>
                        <button
                          type="button"
                          onClick={() => selfieFileInputRef.current?.click()}
                          style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                          className="px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-2 active:scale-95 cursor-pointer"
                        >
                          <Camera size={16} strokeWidth={2} />
                          <span>Buka Kamera HP</span>
                        </button>
                      </div>
                    )}

                    {/* Floating Camera Controls at Bottom */}
                    <div className="absolute bottom-4 inset-x-0 z-20 px-4 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={reset}
                        style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                        className="px-3.5 py-2 rounded-xl text-xs font-bold active:scale-95 transition-transform cursor-pointer"
                      >
                        Batal
                      </button>

                      {/* Floating Circular Shutter Button */}
                      {!cameraError && (
                        <button
                          type="button"
                          onClick={takeSnapshot}
                          aria-label="Jepret Foto"
                          className="w-16 h-16 rounded-full bg-white p-1.5 flex items-center justify-center active:scale-90 transition-transform cursor-pointer"
                        >
                          <span className="w-full h-full rounded-full border-[3px] border-[#1A1A2E] bg-white flex items-center justify-center text-[#1A1A2E]">
                            <Camera size={22} strokeWidth={2} />
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => selfieFileInputRef.current?.click()}
                        style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                        className="px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
                        title="Gunakan Kamera Bawaan HP"
                      >
                        <Camera size={15} strokeWidth={2} />
                        <span>Kamera HP</span>
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Bottom Confirm Bar (Shown once photo is captured or optional) */}
              {selfieSrc && (
                <div className="p-4 flex gap-2.5 w-full bg-white border-t border-slate-100">
                  <button
                    type="button"
                    onClick={reset}
                    className="px-4 py-2.5 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={selfieRequired && !selfieSrc}
                    style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                    className="flex-1 py-2.5 text-xs font-extrabold rounded-xl active:scale-95 transition-all disabled:opacity-40 cursor-pointer"
                  >
                    Konfirmasi Presensi
                  </button>
                </div>
              )}
            </div>

          ) : step === STEP.SUBMITTING ? (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-12 flex flex-col items-center text-center">
              <div className="w-16 h-16 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin mb-4" />
              <p className="font-bold text-slate-700">Menyimpan Kehadiran ke Server...</p>
              <p className="text-sm text-slate-400 mt-1">Mohon tunggu sebentar untuk konfirmasi resmi</p>
            </div>
          ) : step === STEP.SUCCESS ? (
            (lastSubmitSyncStatus === 'synced' ||
             (tipeAktif === TIPE.PULANG
               ? (presensiMasuk && presensiMasuk._syncStatus !== 'pending' && presensiMasuk._syncStatus !== 'failed')
               : (presensiPulang && presensiPulang._syncStatus !== 'pending' && presensiPulang._syncStatus !== 'failed'))) ? (
              <div className="bg-white rounded-2xl border-2 border-emerald-300 shadow-md p-8 flex flex-col items-center text-center animate-fade-in">
                <div className="w-20 h-20 rounded-full bg-emerald-50 border-2 border-emerald-200 flex items-center justify-center mb-4 shadow-sm">
                  <svg className="w-10 h-10 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                </div>
                <h3 className="text-xl font-black text-slate-800 mb-1">Presensi Terkirim ke Server! 🎉</h3>
                <p className="text-sm text-slate-500 mb-3">
                  Presensi {tipeAktif === TIPE.PULANG ? 'masuk' : 'pulang'} Anda telah resmi tercatat di database sekolah.
                </p>
                <div className="flex flex-col items-center gap-1.5 w-full bg-emerald-50 border border-emerald-200 rounded-xl p-3 mb-4">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                    <svg className="w-4 h-4 text-emerald-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7"/></svg>
                    <span>Terverifikasi di Server Sekolah</span>
                  </div>
                  <p className="text-[11px] text-emerald-700 leading-snug">
                    Guru &amp; wali kelas sudah dapat melihat status kehadiran Anda di sistem laporan.
                  </p>
                </div>
                <button onClick={reset} className="px-8 py-2.5 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-95 rounded-xl transition-all shadow-md shadow-indigo-100 cursor-pointer">
                  Selesai
                </button>
                {import.meta.env.DEV && (
                  <button onClick={handleResetTesting} className="mt-3 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
                )}
              </div>
            ) : (
              <div className="bg-white rounded-2xl border-2 border-amber-300 shadow-md p-8 flex flex-col items-center text-center animate-fade-in">
                <div className="w-20 h-20 rounded-full bg-amber-50 border-2 border-amber-300 flex items-center justify-center mb-4 shadow-sm text-3xl">
                  ⚠️
                </div>
                <h3 className="text-xl font-black text-amber-900 mb-1">Tersimpan di HP (Belum ke Server)</h3>
                <p className="text-sm text-slate-600 mb-3 max-w-sm">
                  Koneksi internet lambat atau terputus. Data presensi Anda telah diamankan di HP ini, <strong>namun belum masuk ke laporan guru</strong>.
                </p>
                <div className="flex flex-col items-start gap-1.5 w-full bg-amber-50 border border-amber-200 rounded-xl p-3.5 mb-4 text-left">
                  <div className="flex items-center gap-1.5 text-xs font-black text-amber-900">
                    <span>⚠️ PENTING AGAR TIDAK DIANGGAP ALPA:</span>
                  </div>
                  <ul className="text-[11px] text-amber-800 list-disc list-inside space-y-1">
                    <li>Jangan bersihkan riwayat / cache browser Anda.</li>
                    <li>Segera tekan tombol di bawah saat Anda terhubung ke internet/WiFi sekolah.</li>
                  </ul>
                </div>
                <div className="flex flex-col sm:flex-row gap-2.5 w-full">
                  <button
                    onClick={handleManualSyncQueue}
                    disabled={syncingManual}
                    className="flex-1 py-3 px-4 bg-amber-600 hover:bg-amber-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <span className={syncingManual ? "animate-spin" : ""}>🔄</span>
                    {syncingManual ? "Sedang Mengirim..." : "Kirim ke Server Sekarang"}
                  </button>
                  <button onClick={reset} className="py-3 px-5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer">
                    Tutup
                  </button>
                </div>
                {import.meta.env.DEV && (
                  <button onClick={handleResetTesting} className="mt-3 text-[10px] text-slate-400 hover:text-red-500 underline underline-offset-2">Reset Data (Mode Dev)</button>
                )}
              </div>
            )
          ) : step === STEP.ERROR ? (
            <div className="bg-white rounded-xl border border-rose-200 shadow-sm p-8 flex flex-col items-center text-center">
              <div className="w-16 h-16 rounded-full bg-rose-50 border-2 border-rose-200 flex items-center justify-center mb-4">
                <svg className="w-8 h-8 text-rose-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
              </div>
              <h3 className="text-lg font-bold text-slate-800 mb-2">Terjadi Masalah</h3>
              <p className="text-sm text-slate-500 mb-5 leading-relaxed">{errorMsg}</p>
              <div className="flex flex-col sm:flex-row gap-2.5 w-full justify-center">
                <button onClick={reset} className="px-6 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-all text-sm">
                  Coba Lagi
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setKendalaTipe(tipeAktif)
                    setKendalaDesc(errorMsg ? `Kendala saat presensi: ${errorMsg}` : '')
                    setKendalaError('')
                    setShowModalKendala(true)
                  }}
                  className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-bold rounded-xl transition-all text-sm flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <span>🚨</span>
                  <span>Lapor Kendala</span>
                </button>
                {qrAktif && (
                  <button 
                    onClick={() => { reset(); handleMulaiPresensiQR(); }} 
                    className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-all text-sm flex items-center justify-center gap-2 shadow-sm active:scale-95"
                  >
                    <span>📷</span>
                    <span>Scan QR TV Sekolah Saja</span>
                  </button>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Modal Lapor Kendala Presensi (Rendered via Portal above Header & Bottom Bar) */}
      {showModalKendala && createPortal(
        <div
          className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center sm:p-4 bg-black/55 animate-fade-in"
          onClick={() => setShowModalKendala(false)}
        >
          <div
            className="mobile-sheet-enter bg-white rounded-t-[26px] sm:rounded-3xl w-full max-w-md overflow-hidden flex flex-col max-h-[88dvh] border-t sm:border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Solid Pekat Header */}
            <div style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }} className="shrink-0 px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                >
                  <CircleWarning size={19} strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-[#F9F7F7] text-sm leading-tight truncate">Lapor Kendala Presensi</h3>
                  <p className="text-[11px] text-[#F9F7F7]/75 truncate mt-0.5">Lampirkan bukti screenshot &amp; keterangan</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModalKendala(false)}
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <Close size={16} strokeWidth={2.2} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 overscroll-contain">
              {/* Tipe Presensi */}
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                  Tipe Presensi
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setKendalaTipe(TIPE.MASUK)}
                    style={kendalaTipe === TIPE.MASUK ? { backgroundColor: '#1A1A2E', color: '#F9F7F7', borderColor: '#1A1A2E' } : undefined}
                    className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                      kendalaTipe === TIPE.MASUK
                        ? ''
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Sun size={15} strokeWidth={2} />
                    <span>Masuk</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setKendalaTipe(TIPE.PULANG)}
                    style={kendalaTipe === TIPE.PULANG ? { backgroundColor: '#1A1A2E', color: '#F9F7F7', borderColor: '#1A1A2E' } : undefined}
                    className={`py-2.5 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                      kendalaTipe === TIPE.PULANG
                        ? ''
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <House size={15} strokeWidth={2} />
                    <span>Pulang</span>
                  </button>
                </div>
              </div>

              {/* Input Screenshot / Foto Bukti */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Bukti Screenshot <span className="text-[#E94560]">*</span>
                  </label>
                  {kendalaCompressing && (
                    <span className="text-[11px] font-bold text-[#0F3460]">Memproses...</span>
                  )}
                </div>

                <input
                  id="input-kendala-screenshot"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleKendalaFileChange}
                />

                {!kendalaPreview ? (
                  <label
                    htmlFor="input-kendala-screenshot"
                    className="border-2 border-dashed border-slate-200 hover:border-[#0F3460] bg-slate-50 rounded-2xl p-4 flex items-center gap-3 cursor-pointer transition-colors"
                  >
                    <div
                      style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                    >
                      <Camera size={19} strokeWidth={2} />
                    </div>
                    <div className="text-left min-w-0">
                      <p className="text-xs font-bold text-slate-800">Pilih Foto / Screenshot</p>
                      <p className="text-[11px] text-slate-400">JPG, PNG, atau WEBP</p>
                    </div>
                  </label>
                ) : (
                  <div className="relative rounded-2xl overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center max-h-44">
                    <img
                      src={kendalaPreview}
                      alt="Preview Bukti Kendala"
                      className="w-full h-auto max-h-44 object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setKendalaBlob(null)
                        setKendalaPreview(null)
                        setKendalaCompressInfo(null)
                      }}
                      style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                      className="absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center active:scale-90 cursor-pointer"
                      title="Hapus foto"
                    >
                      <Close size={14} strokeWidth={2.5} />
                    </button>
                  </div>
                )}
              </div>

              {/* Deskripsi Kendala */}
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                  Keterangan Kendala <span className="text-[#E94560]">*</span>
                </label>
                <textarea
                  rows="3"
                  value={kendalaDesc}
                  onChange={(e) => setKendalaDesc(e.target.value)}
                  placeholder="Jelaskan kendala singkat (mis. QR tidak terbaca, GPS lambat)..."
                  className="w-full text-xs p-3 border border-slate-200 rounded-xl bg-slate-50 text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#0F3460] outline-none transition-all resize-none"
                />
              </div>

              {/* Error notification */}
              {kendalaError && (
                <div style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="p-3 text-xs font-bold rounded-xl">
                  {kendalaError}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="shrink-0 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] sm:pb-4 bg-slate-50 border-t border-slate-100 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowModalKendala(false)}
                disabled={kendalaSubmitting}
                className="px-4 py-2.5 text-xs font-bold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSubmitKendala}
                disabled={kendalaSubmitting || kendalaCompressing}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="flex-1 py-2.5 px-4 text-xs font-bold hover:opacity-90 active:scale-[0.98] disabled:opacity-40 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                {kendalaSubmitting && (
                  <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                )}
                <span>{kendalaSubmitting ? 'Mengirim...' : 'Kirim Laporan'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal Lightbox Screenshot */}
      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs animate-fade-in cursor-zoom-out"
        >
          <div className="relative max-w-xl max-h-[90vh] bg-transparent flex flex-col items-center">
            <img
              src={lightboxImg}
              alt="Perbesar Screenshot"
              className="max-w-full max-h-[85vh] object-contain rounded-2xl shadow-2xl border border-white/20"
            />
            <p className="text-xs text-white/80 mt-2 font-medium">Klik di mana saja untuk menutup</p>
          </div>
        </div>
      )}
    </div>
  )
}
