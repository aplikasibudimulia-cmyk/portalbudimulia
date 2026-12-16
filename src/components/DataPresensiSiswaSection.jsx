import React, { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Capacitor } from '@capacitor/core'
import { supabase } from '../supabaseClient'
import { useConfirm } from '../utils/useConfirm'
import ExportKontakModal from './ExportKontakModal'
import { getTodayWIB, getDayIndexWIB, getCurrentTimeWIB } from '../utils/dateUtils'
import PresensiMatriksRekapSection from './PresensiMatriksRekapSection'
import { sortKelasList, fetchHiddenKelasSet, isHiddenKelas } from '../utils/kelasHelper'
import { useThemeMode } from './ThemeModeToggle'

export default function DataPresensiSiswaSection({ session, activeTa, isFullScreen, toggleFullScreen }) {
  const { isDark } = useThemeMode()
  const [showPiketMenu, setShowPiketMenu] = useState(false)
  const [viewMode, setViewMode] = useState('daily') // 'daily' | 'matrix'
  const [showExportKontakModal, setShowExportKontakModal] = useState(false)
  const [tanggal, setTanggal] = useState(getTodayWIB())
  const [semuaKelas, setSemuaKelas] = useState([])
  const [semuaSiswa, setSemuaSiswa] = useState([])
  const [presensiHariIni, setPresensiHariIni] = useState([])
  const [loading, setLoading] = useState(true)

  const [selectedKelas, setSelectedKelas] = useState('Semua Siswa')
  const [studentsInClass, setStudentsInClass] = useState([])
  const [presensiData, setPresensiData] = useState({})
  const [searchDetail, setSearchDetail] = useState('')

  const [sesiAktif, setSesiAktif] = useState(false)
  const [linkGrupGuru, setLinkGrupGuru] = useState('')
  const [showSettingsModal, setShowSettingsModal] = useState(false)
  const [tempLinkGrup, setTempLinkGrup] = useState('')
  const [jadwalOtomatisAktif, setJadwalOtomatisAktif] = useState(false)
  const [jamMulaiPresensi, setJamMulaiPresensi] = useState('')
  const [hariAktifPresensi, setHariAktifPresensi] = useState('1,2,3,4,5')
  const [jamBatasPulang, setJamBatasPulang] = useState('')
  const [isUnlocked, setIsUnlocked] = useState(false)
  const [activeTipe, setActiveTipe] = useState('masuk') // 'masuk' | 'pulang'
  const [statusFilter, setStatusFilter] = useState('all') // 'all' | 'H' | 'T' | 'S' | 'I' | 'A' | 'belum' | 'kendala'
  const [metodeFilter, setMetodeFilter] = useState('all') // 'all' | 'gps' | 'qr' | 'piket'
  const manualEndedRef = React.useRef({})

  // Laporan Kendala Presensi & Sanksi States
  const [laporanKendala, setLaporanKendala] = useState([])
  const [showBulkPenaltyModal, setShowBulkPenaltyModal] = useState(false)
  const [penaltyPoints, setPenaltyPoints] = useState(5)
  const [penaltyReason, setPenaltyReason] = useState('Kelalaian presensi mandiri (tidak presensi & tanpa laporan kendala)')
  const [isProcessingPenalty, setIsProcessingPenalty] = useState(false)
  const [lightboxKendalaImg, setLightboxKendalaImg] = useState(null)

  const waliClassesForActiveTa = React.useMemo(() => {
    if (!session?.kelas || session.kelas.length === 0) return []
    if (activeTa?.id) {
      const filtered = session.kelas.filter(k => k.tahun_ajaran_id == activeTa.id)
      if (filtered.length > 0) return filtered.map(k => k.kelas).filter(Boolean)
    }
    return session.kelas.map(k => k.kelas).filter(Boolean)
  }, [session, activeTa])

  const isWaliOnly = React.useMemo(() => {
    if (waliClassesForActiveTa.length === 0) return false
    const roleStr = String(session?.role || session?.app_role || '').toLowerCase()
    if (roleStr.includes('admin') || roleStr.includes('superadmin')) return false

    const hasAdminOrPiketRole = session?.roles?.some(r => {
      const n = String(r.nama || r || '').toLowerCase()
      return n.includes('admin') || n.includes('superadmin') || n.includes('piket') || n.includes('tata usaha')
    })

    return !hasAdminOrPiketRole
  }, [session, waliClassesForActiveTa])

  const isAdminOrPiket = React.useMemo(() => {
    const roleStr = String(session?.role || session?.app_role || '').toLowerCase()
    if (roleStr.includes('admin') || roleStr.includes('superadmin')) return true

    const hasAdminOrPiketRole = session?.roles?.some(r => {
      const n = String(r.nama || r || '').toLowerCase()
      return n.includes('admin') || n.includes('superadmin') || n.includes('piket') || n.includes('tata usaha')
    })
    return !!hasAdminOrPiketRole
  }, [session])

  // Audit Presensi Bolong States (Per Hari)
  const [showAuditModal, setShowAuditModal] = useState(false)
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditDaysData, setAuditDaysData] = useState([])
  const [auditStrayDates, setAuditStrayDates] = useState([])
  const [showStrayDatesPanel, setShowStrayDatesPanel] = useState(false)
  const [auditKelasFilter, setAuditKelasFilter] = useState('Semua Siswa')
  const [auditMonthFilter, setAuditMonthFilter] = useState('all')
  const [selectedAuditDate, setSelectedAuditDate] = useState('')
  const [auditFilterOnlyMissing, setAuditFilterOnlyMissing] = useState(true)
  const [auditSearch, setAuditSearch] = useState('')
  const [auditSavingCell, setAuditSavingCell] = useState(null)
  const [incompleteDays, setIncompleteDays] = useState([])
  const [isBannerDismissed, setIsBannerDismissed] = useState(false)
  const [isControlsCollapsed, setIsControlsCollapsed] = useState(false)

  const isEditLocked = React.useMemo(() => {
    const hasRecord = presensiHariIni.some(r => r.tipe === activeTipe || (!r.tipe && activeTipe === 'masuk'))
    return !sesiAktif && hasRecord && !isUnlocked
  }, [sesiAktif, presensiHariIni, isUnlocked, activeTipe])

  const isRowLocked = React.useCallback((nisn, tipe) => {
    const t = tipe || activeTipe
    const pd = presensiData[nisn]?.[t]
    const isQrOrMandiri = pd?.metode === 'qr_scan' || pd?.metode === 'manual_piket'

    // Jika kunci dibuka secara manual (PIN terverifikasi) -> Semua bebas diedit
    if (isUnlocked) return false

    // Presensi QR / Mandiri selalu terkunci jika belum dimasukkan PIN
    if (isQrOrMandiri) return true

    // Jika sesi presensi sudah ditutup (tidak aktif)
    if (!sesiAktif) {
      // Jika sudah terisi -> Terkunci
      // Jika belum terisi -> Bisa diisi (setelah diisi otomatis terkunci)
      return !!pd?.status
    }

    // Jika sesi aktif, entri manual bebas diubah
    return false
  }, [isUnlocked, sesiAktif, presensiData, activeTipe])

  const [isSaving, setIsSaving] = useState(false)
  const [sendingLineNisn, setSendingLineNisn] = useState(null)
  const { requestConfirm, ConfirmModalComponent } = useConfirm()

  const handleKirimNotifLineSiswa = async (student) => {
    const pd = presensiData[student.nisn]?.[activeTipe]
    if (!pd || !pd.status) {
      alert(`Siswa ${student.nama_lengkap} belum memiliki status presensi ${activeTipe} hari ini.`)
      return
    }

    const rec = presensiHariIni.find(r => r.siswa_nisn === student.nisn && r.tipe === activeTipe)
    let jamStr = pd.time || rec?.waktu
    if (!jamStr && rec?.created_at) {
      try {
        jamStr = new Date(rec.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).replace('.', ':')
      } catch { }
    }
    if (!jamStr) {
      jamStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).replace('.', ':')
    }

    setSendingLineNisn(student.nisn)
    try {
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
      const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

      const res = await fetch(`${supabaseUrl}/functions/v1/line-notify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${supabaseAnonKey}`,
          'apikey': supabaseAnonKey,
        },
        body: JSON.stringify({
          nisn: student.nisn,
          nama: student.nama_lengkap,
          kelas: student.kelas || selectedKelas || '-',
          status: pd.status,
          waktu: jamStr,
          tipe: activeTipe,
          fotoUrl: pd.selfie_url || rec?.selfie_url || null,
          keterangan: rec?.keterangan || '-'
        }),
      })

      const data = await res.json().catch(() => null)
      if (res.ok && data?.success) {
        alert(`✅ Notifikasi LINE (${activeTipe.toUpperCase()}) berhasil dikirimkan ke HP orang tua dari ${student.nama_lengkap}!`)
      } else {
        alert(`⚠️ Gagal mengirim notifikasi LINE: ${data?.reason || data?.error || 'Tidak ada penautan LINE aktif atau token belum diset.'}`)
      }
    } catch (err) {
      alert(`❌ Terjadi kesalahan saat mengirim notifikasi LINE: ${err.message}`)
    } finally {
      setSendingLineNisn(null)
    }
  }

  useEffect(() => {
    fetchDashboardData()
    setIsUnlocked(false)
  }, [tanggal, activeTa?.id])

  const latestFetchRef = React.useRef(null)
  React.useEffect(() => {
    latestFetchRef.current = fetchDashboardData
  })

  useEffect(() => {
    const channel = supabase.channel(`realtime_presensi_harian_${tanggal}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'presensi_harian' }, (payload) => {
        const record = payload.new || payload.old
        if (record && record.tanggal === tanggal) {
          latestFetchRef.current?.(true)
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'laporan_kendala_presensi' }, (payload) => {
        const record = payload.new || payload.old
        if (record && record.tanggal === tanggal) {
          latestFetchRef.current?.(true)
        }
      })
      .subscribe()
    return () => supabase.removeChannel(channel)
  }, [tanggal])

  // Backup heartbeat poll (60s) — jaring pengaman pasif jika websocket sempat disconnect
  useEffect(() => {
    const poll = setInterval(() => {
      latestFetchRef.current?.(true)
    }, 60000)
    return () => clearInterval(poll)
  }, [tanggal])

  const isHariAktifHariIni = React.useMemo(() => {
    if (!jadwalOtomatisAktif) return true
    const dateObj = new Date(tanggal)
    const dow = dateObj.getDay()
    const activeDays = (hariAktifPresensi || '1,2,3,4,5').split(',').map(Number)
    return activeDays.includes(dow)
  }, [tanggal, jadwalOtomatisAktif, hariAktifPresensi])

  const isSebelumMulai = React.useMemo(() => {
    if (!jadwalOtomatisAktif || !jamMulaiPresensi) return false
    const dateObj = new Date(tanggal)
    const dow = dateObj.getDay()
    const activeDays = (hariAktifPresensi || '1,2,3,4,5').split(',').map(Number)
    if (!activeDays.includes(dow)) return false

    const todayStr = getTodayWIB()
    if (tanggal !== todayStr) return false

    const [mh, mm] = jamMulaiPresensi.split(':').map(Number)
    const currentTimeStr = getCurrentTimeWIB()
    const [nh, nm] = currentTimeStr.split(':').map(Number)
    return nh < mh || (nh === mh && nm < mm)
  }, [tanggal, jadwalOtomatisAktif, jamMulaiPresensi, hariAktifPresensi])

  // Auto-start session when start time is reached on scheduled active days
  useEffect(() => {
    if (loading || sesiAktif || !jadwalOtomatisAktif || !jamMulaiPresensi) return

    const checkAndAutoStart = async () => {
      const todayDateStr = getTodayWIB()
      if (tanggal !== todayDateStr) return // Only auto-start for today's date

      // Jangan auto-start jika sesi hari ini sudah diakhiri/diselesaikan
      const isEnded = manualEndedRef.current[todayDateStr] || localStorage.getItem(`sesi_selesai_${todayDateStr}`) === 'true'
      if (isEnded) return

      const todayDow = getDayIndexWIB()
      const activeDays = (hariAktifPresensi || '1,2,3,4,5').split(',').map(Number)
      if (!activeDays.includes(todayDow)) return

      const [mh, mm] = jamMulaiPresensi.split(':').map(Number)
      const currentTimeStr = getCurrentTimeWIB()
      const [nh, nm] = currentTimeStr.split(':').map(Number)
      const timeHasArrived = nh > mh || (nh === mh && nm >= mm)

      // Only auto-start if we haven't crossed the end time yet
      let timeIsOver = false
      if (jamBatasPulang) {
        const [bh, bm] = jamBatasPulang.split(':').map(Number)
        timeIsOver = nh > bh || (nh === bh && nm >= bm)
      }

      if (timeHasArrived && !timeIsOver) {
        console.log('Jadwal otomatis aktif: Memulai sesi presensi hari ini...')
        const { error } = await supabase
          .from('sesi_presensi')
          .upsert({ tanggal: todayDateStr, dibuka_oleh: session?.id }, { onConflict: 'tanggal' })
        if (!error) {
          setSesiAktif(true)
          try {
            await supabase.functions.invoke('presensi-reminder', {
              body: { action: 'session_started' }
            })
          } catch (err) {
            console.warn('Gagal mengirim notif sesi dimulai:', err)
          }
        }
      }
    }

    checkAndAutoStart()
    const interval = setInterval(checkAndAutoStart, 60000)
    return () => clearInterval(interval)
  }, [loading, sesiAktif, jadwalOtomatisAktif, jamMulaiPresensi, jamBatasPulang, hariAktifPresensi, tanggal, session?.id])

  // Auto-end session when jam_batas_pulang is reached
  useEffect(() => {
    if (loading || !sesiAktif || !jadwalOtomatisAktif || !jamBatasPulang) return

    const checkAndAutoEnd = async () => {
      const todayDateStr = getTodayWIB()
      if (tanggal !== todayDateStr) return

      const todayDow = getDayIndexWIB()
      const activeDays = (hariAktifPresensi || '1,2,3,4,5').split(',').map(Number)
      if (!activeDays.includes(todayDow)) return

      const [bh, bm] = jamBatasPulang.split(':').map(Number)
      const currentTimeStr = getCurrentTimeWIB()
      const [nh, nm] = currentTimeStr.split(':').map(Number)
      const timeHasPassed = nh > bh || (nh === bh && nm >= bm)

      if (timeHasPassed) {
        console.log('Jadwal otomatis aktif: Waktu batas pulang tercapai. Mengakhiri sesi presensi otomatis...')
        const { error } = await supabase.from('sesi_presensi').delete().eq('tanggal', todayDateStr)
        if (!error) {
          manualEndedRef.current[todayDateStr] = true
          localStorage.setItem(`sesi_selesai_${todayDateStr}`, 'true')
          setSesiAktif(false)
        }
      }
    }

    checkAndAutoEnd()
    const interval = setInterval(checkAndAutoEnd, 60000)
    return () => clearInterval(interval)
  }, [loading, sesiAktif, jadwalOtomatisAktif, jamBatasPulang, hariAktifPresensi, tanggal, session?.id])

  const lastFiltersRef = React.useRef({
    activeTaId: null,
    siswaData: []
  })

  const fetchDashboardData = async (isRealtime = false) => {
    if (!isRealtime) setLoading(true)
    try {
      const activeTaId = activeTa?.id
      const filtersChanged =
        lastFiltersRef.current.activeTaId !== activeTaId ||
        lastFiltersRef.current.siswaData.length === 0

      let siswaData = []
      if (filtersChanged) {
        let query = supabase
          .from('siswa_lengkap')
          .select('nisn, nama_lengkap, kelas, tahun_ajaran_id')
          .eq('is_aktif', true)

        if (activeTaId) {
          query = query.eq('tahun_ajaran_id', activeTaId)
        }

        const [{ data }, hiddenSet] = await Promise.all([
          query.order('nama_lengkap'),
          fetchHiddenKelasSet(supabase, activeTaId)
        ])

        siswaData = (data || []).filter(s => !isHiddenKelas(s.kelas, hiddenSet))

        lastFiltersRef.current = {
          activeTaId,
          siswaData
        }
      } else {
        siswaData = lastFiltersRef.current.siswaData
      }

      const waliClasses = isWaliOnly ? waliClassesForActiveTa : null
      const displaySiswa = waliClasses ? siswaData.filter(s => waliClasses.includes(s.kelas)) : siswaData

      if (displaySiswa.length > 0) {
        setSemuaSiswa(displaySiswa)
        const uniqueClasses = sortKelasList([...new Set(displaySiswa.map(s => s.kelas).filter(Boolean))])
        if (waliClasses && waliClasses.length > 0) {
          setSemuaKelas(uniqueClasses)
          if (!selectedKelas || !uniqueClasses.includes(selectedKelas)) {
            setSelectedKelas(uniqueClasses[0])
          }
        } else {
          setSemuaKelas(['Semua Siswa', ...uniqueClasses])
          if (!selectedKelas) {
            setSelectedKelas('Semua Siswa')
          }
        }

        if (!isRealtime && (studentsInClass.length === 0 || waliClasses)) {
          const currentK = selectedKelas || (waliClasses ? uniqueClasses[0] : 'Semua Siswa')
          const targetKName = (currentK === 'Semua Siswa' || !currentK) ? null : currentK
          const initialStudents = targetKName ? displaySiswa.filter(s => s.kelas === targetKName) : displaySiswa
          setStudentsInClass(initialStudents)
        }

        // Cek hari-hari aktif yang belum lengkap untuk banner atas (hanya saat load awal/filter ganti, bukan saat polling realtime)
        if (isAdminOrPiket && !isRealtime) {
          checkIncompleteDays(displaySiswa, selectedKelas)
        }
      }

      const { data: sesiData } = await supabase
        .from('sesi_presensi')
        .select('*')
        .eq('tanggal', tanggal)
        .maybeSingle()
      setSesiAktif(!!sesiData)

      const { data: pengDataList } = await supabase
        .from('pengaturan_sekolah')
        .select('setting_key, setting_value')
        .in('setting_key', ['link_grup_guru', 'jadwal_otomatis_aktif', 'jam_mulai_presensi', 'hari_aktif_presensi', 'jam_batas_pulang', `sesi_selesai_${tanggal}`])
      if (pengDataList) {
        const map = {}
        pengDataList.forEach(p => { map[p.setting_key] = p.setting_value })
        if (map['link_grup_guru'] !== undefined && !isRealtime) {
          setLinkGrupGuru(map['link_grup_guru'] || '')
          setTempLinkGrup(map['link_grup_guru'] || '')
        }
        if (map[`sesi_selesai_${tanggal}`] === 'true') {
          manualEndedRef.current[tanggal] = true
          localStorage.setItem(`sesi_selesai_${tanggal}`, 'true')
        }
        if (map['jadwal_otomatis_aktif'] !== undefined) {
          setJadwalOtomatisAktif(map['jadwal_otomatis_aktif'] === 'true' || map['jadwal_otomatis_aktif'] === '1')
        }
        if (map['jam_mulai_presensi']) {
          setJamMulaiPresensi(map['jam_mulai_presensi'])
        }
        if (map['hari_aktif_presensi'] !== undefined) {
          setHariAktifPresensi(map['hari_aktif_presensi'])
        }
        if (map['jam_batas_pulang'] !== undefined) {
          setJamBatasPulang(map['jam_batas_pulang'])
        }
      }

      const { data: presensiDataDB } = await supabase
        .from('presensi_harian')
        .select('*')
        .eq('tanggal', tanggal)

      try {
        const { data: kendalaDB } = await supabase
          .from('laporan_kendala_presensi')
          .select('*')
          .eq('tanggal', tanggal)
        if (kendalaDB) {
          setLaporanKendala(kendalaDB)
        }
      } catch (kErr) {
        console.warn('Gagal memuat laporan_kendala_presensi:', kErr)
      }

      if (presensiDataDB) {
        setPresensiHariIni(presensiDataDB)

        // Sync presensiData (state form) jika sedang membuka kelas
        if (selectedKelas && siswaData) {
          const targetKelas = selectedKelas === 'Semua Siswa' ? null : selectedKelas;
          const classStudents = targetKelas ? siswaData.filter(s => s.kelas === targetKelas) : siswaData;
          setPresensiData(prev => {
            const newData = isRealtime ? { ...prev } : {}
            classStudents.forEach(s => {
              const masukRec = presensiDataDB.find(r => r.siswa_nisn === s.nisn && (!r.tipe || r.tipe === 'masuk'))
              const pulangRec = presensiDataDB.find(r => r.siswa_nisn === s.nisn && r.tipe === 'pulang')

              if (!newData[s.nisn]) {
                newData[s.nisn] = { masuk: null, pulang: null }
              } else {
                // Ensure structural integrity
                newData[s.nisn] = {
                  masuk: newData[s.nisn].masuk || null,
                  pulang: newData[s.nisn].pulang || null
                }
              }

              if (masukRec) {
                if (!isRealtime || masukRec.metode === 'qr_scan' || !newData[s.nisn].masuk) {
                  newData[s.nisn].masuk = { status: masukRec.status, time: masukRec.waktu || null, metode: masukRec.metode }
                }
              } else if (!isRealtime) {
                newData[s.nisn].masuk = null
              }

              if (pulangRec) {
                if (!isRealtime || pulangRec.metode === 'qr_scan' || !newData[s.nisn].pulang) {
                  newData[s.nisn].pulang = { status: pulangRec.status, time: pulangRec.waktu || null, metode: pulangRec.metode }
                }
              } else if (!isRealtime) {
                newData[s.nisn].pulang = null
              }
            })
            return newData
          })
        }
      }

    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  const loadKelasDetail = async (kelasName) => {
    setSelectedKelas(kelasName)
    setSearchDetail('')
    // statusFilter sengaja tidak di-reset agar filter pilihan pengguna tetap aktif saat berpindah kelas

    const targetKelas = kelasName === 'Semua Siswa' ? null : kelasName;
    const classStudents = targetKelas ? semuaSiswa.filter(s => s.kelas === targetKelas) : semuaSiswa;

    if (classStudents) {
      setStudentsInClass(classStudents)
      const dataMap = {}
      classStudents.forEach(s => {
        const masukRec = presensiHariIni.find(r => r.siswa_nisn === s.nisn && (!r.tipe || r.tipe === 'masuk'))
        const pulangRec = presensiHariIni.find(r => r.siswa_nisn === s.nisn && r.tipe === 'pulang')
        dataMap[s.nisn] = {
          masuk: masukRec ? { status: masukRec.status, time: masukRec.waktu || null, metode: masukRec.metode } : null,
          pulang: pulangRec ? { status: pulangRec.status, time: pulangRec.waktu || null, metode: pulangRec.metode } : null
        }
      })
      setPresensiData(dataMap)

      if (isAdminOrPiket) {
        checkIncompleteDays(semuaSiswa, kelasName)
      }
    }
  }

  const handleRequestUnlock = async () => {
    try {
      const { data: codeSetting, error: getErr } = await supabase
        .from('pengaturan_sekolah')
        .select('setting_value')
        .eq('setting_key', 'kode_pembatalan_presensi')
        .maybeSingle()

      if (getErr) throw getErr

      const expectedCode = codeSetting?.setting_value || '123456'

      const pinInput = window.prompt('Masukkan KODE VERIFIKASI ADMIN untuk membuka kunci edit presensi:')
      if (pinInput === null) return false

      if (pinInput !== expectedCode) {
        alert('Kode verifikasi salah! Akses edit ditolak.')
        return false
      }

      setIsUnlocked(true)
      alert('🔓 Akses edit berhasil dibuka secara manual!')
      return true
    } catch (err) {
      console.error(err)
      alert('Gagal memverifikasi kode: ' + err.message)
      return false
    }
  }

  const handleStatusChange = async (nisn, status) => {
    const tipe = activeTipe
    if (isRowLocked(nisn, tipe)) {
      const unlocked = await handleRequestUnlock()
      if (!unlocked) return
    }
    const currentMetode = presensiData[nisn]?.[tipe]?.metode
    if ((currentMetode === 'qr_scan' || currentMetode === 'manual_piket') && !isUnlocked) {
      alert('Presensi QR Code / Mandiri Siswa tidak dapat diubah manual. Silakan buka kunci edit terlebih dahulu.')
      return
    }

    const isTogglingOff = presensiData[nisn]?.[tipe]?.status === status;

    if (isTogglingOff) {
      setPresensiData(prev => {
        const newData = { ...prev }
        if (newData[nisn]) {
          newData[nisn][tipe] = null
        }
        return newData
      })
      try {
        setIsSaving(true)
        const { error } = await supabase.from('presensi_harian')
          .delete()
          .eq('tanggal', tanggal)
          .eq('siswa_nisn', nisn)
          .eq('tipe', tipe)
        if (error) throw error

        // Hapus juga laporan kendala jika ada untuk tipe & tanggal ini agar statusnya bersih total
        await supabase.from('laporan_kendala_presensi')
          .delete()
          .eq('tanggal', tanggal)
          .eq('siswa_nisn', nisn)
          .eq('tipe', tipe)
        setLaporanKendala(prev => prev.filter(k => !(k.siswa_nisn === nisn && k.tanggal === tanggal && k.tipe === tipe)))
      } catch (e) {
        console.error(e)
        alert('Gagal membatalkan: ' + e.message)
      } finally {
        setIsSaving(false)
      }
      return
    }

    const now = new Date().toTimeString().slice(0, 5)
    const recDb = presensiHariIni.find(r => r.siswa_nisn === nisn && r.tipe === tipe)
    let existingTime = presensiData[nisn]?.[tipe]?.time || recDb?.waktu
    if (!existingTime && recDb?.created_at) {
      try {
        existingTime = new Date(recDb.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).replace('.', ':')
      } catch { }
    }
    // Pertahankan jam presensi asli siswa jika sudah ada, atau gunakan jam saat ini jika belum pernah ada
    const newTime = existingTime || now

    setPresensiData(prev => {
      const newData = { ...prev }
      if (!newData[nisn]) {
        newData[nisn] = { masuk: null, pulang: null }
      }
      newData[nisn][tipe] = { status, time: newTime, metode: 'manual' }
      return newData
    })

    // Autosave
    try {
      setIsSaving(true)
      const stdObj = semuaSiswa.find(s => s.nisn === nisn)
      const actualKelas = (stdObj?.kelas && !stdObj.kelas.toLowerCase().includes('semua'))
        ? stdObj.kelas
        : (selectedKelas && !selectedKelas.toLowerCase().includes('semua') ? selectedKelas : '-')

      const record = {
        tanggal,
        tahun_ajaran_id: activeTa?.id || null,
        kelas: actualKelas,
        siswa_nisn: nisn,
        status,
        waktu: newTime,
        metode: 'manual',
        tipe,
        diinput_oleh: session.id,
        diedit_oleh: session.id,
        updated_at: new Date().toISOString()
      }
      const { error } = await supabase.from('presensi_harian').upsert([record], { onConflict: 'tanggal,siswa_nisn,tipe' })
      if (error) throw error
    } catch (e) {
      console.error(e)
      alert('Gagal menyimpan presensi otomatis: ' + e.message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleTimeChange = async (nisn, time) => {
    const tipe = activeTipe
    if (isRowLocked(nisn, tipe)) {
      const unlocked = await handleRequestUnlock()
      if (!unlocked) return
    }
    const currentMetode = presensiData[nisn]?.[tipe]?.metode
    if ((currentMetode === 'qr_scan' || currentMetode === 'manual_piket') && !isUnlocked) {
      alert('Presensi QR Code / Mandiri Siswa tidak dapat diubah manual. Silakan buka kunci edit terlebih dahulu.')
      return
    }

    setPresensiData(prev => {
      const newData = { ...prev }
      if (newData[nisn] && newData[nisn][tipe]) {
        newData[nisn][tipe] = { ...newData[nisn][tipe], time }
      }
      return newData
    })

    // Autosave
    try {
      setIsSaving(true)
      const pd = presensiData[nisn]?.[tipe]
      if (!pd) return
      const stdObj = semuaSiswa.find(s => s.nisn === nisn)
      const actualKelas = (stdObj?.kelas && !stdObj.kelas.toLowerCase().includes('semua'))
        ? stdObj.kelas
        : (selectedKelas && !selectedKelas.toLowerCase().includes('semua') ? selectedKelas : '-')

      const record = {
        tanggal,
        tahun_ajaran_id: activeTa?.id || null,
        kelas: actualKelas,
        siswa_nisn: nisn,
        status: pd.status,
        waktu: time,
        metode: 'manual',
        tipe,
        diinput_oleh: session.id,
        diedit_oleh: session.id,
        updated_at: new Date().toISOString()
      }
      const { error } = await supabase.from('presensi_harian').upsert([record], { onConflict: 'tanggal,siswa_nisn,tipe' })
      if (error) throw error
    } catch (e) {
      console.error(e)
      alert('Gagal menyimpan perubahan waktu otomatis: ' + e.message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleBulkPresensi = async (status) => {
    const tipe = activeTipe
    const confirmed = await requestConfirm({
      title: 'Set Status Semua Siswa?',
      message: `Set semua siswa yang tampil menjadi ${status === 'kosong' ? 'KOSONG (hapus presensi)' : status}?`,
      confirmLabel: status === 'kosong' ? 'Kosongkan' : `Set ${status}`,
      confirmColor: status === 'kosong' ? 'red' : 'indigo',
      icon: status === 'kosong' ? 'danger' : 'warning',
    })
    if (!confirmed) return
    const newData = { ...presensiData }
    const recordsToUpsert = []
    const nisnsToDelete = []

    filteredStudents.forEach(s => {
      if (isRowLocked(s.nisn, tipe)) return // Lewati siswa yang barisnya terkunci
      if (status === 'kosong') {
        if (newData[s.nisn]) {
          newData[s.nisn][tipe] = null
        }
        nisnsToDelete.push(s.nisn)
      } else {
        if (!newData[s.nisn]) {
          newData[s.nisn] = { masuk: null, pulang: null }
        }
        const recDb = presensiHariIni.find(r => r.siswa_nisn === s.nisn && r.tipe === tipe)
        const preservedTime = newData[s.nisn]?.[tipe]?.time || recDb?.waktu || null
        newData[s.nisn][tipe] = { status, time: preservedTime, metode: 'manual' }
        const actualKelas = (s.kelas && !s.kelas.toLowerCase().includes('semua'))
          ? s.kelas
          : (selectedKelas && !selectedKelas.toLowerCase().includes('semua') ? selectedKelas : '-')

        recordsToUpsert.push({
          tanggal,
          tahun_ajaran_id: activeTa?.id || null,
          kelas: actualKelas,
          siswa_nisn: s.nisn,
          status,
          waktu: preservedTime,
          metode: 'manual',
          tipe,
          diinput_oleh: session.id,
          diedit_oleh: session.id,
          updated_at: new Date().toISOString()
        })
      }
    })
    setPresensiData(newData)

    // Autosave Massal
    try {
      setIsSaving(true)
      if (status === 'kosong' && nisnsToDelete.length > 0) {
        const { error } = await supabase.from('presensi_harian')
          .delete()
          .eq('tanggal', tanggal)
          .eq('tipe', tipe)
          .in('siswa_nisn', nisnsToDelete)
        if (error) throw error

        await supabase.from('laporan_kendala_presensi')
          .delete()
          .eq('tanggal', tanggal)
          .eq('tipe', tipe)
          .in('siswa_nisn', nisnsToDelete)
        setLaporanKendala(prev => prev.filter(k => !(nisnsToDelete.includes(k.siswa_nisn) && k.tanggal === tanggal && k.tipe === tipe)))
      } else if (recordsToUpsert.length > 0) {
        const { error } = await supabase.from('presensi_harian').upsert(recordsToUpsert, { onConflict: 'tanggal,siswa_nisn,tipe' })
        if (error) throw error
      }
    } catch (e) {
      console.error(e)
      alert('Gagal menyimpan otomatis: ' + e.message)
    } finally {
      setIsSaving(false)
    }
  }

  const getInitials = (name) => {
    return name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase()
  }

  const handleMulaiSesi = async () => {
    setIsSaving(true)
    manualEndedRef.current[tanggal] = false
    try {
      localStorage.removeItem(`sesi_selesai_${tanggal}`)
      await supabase.from('pengaturan_sekolah').delete().eq('setting_key', `sesi_selesai_${tanggal}`)
    } catch (e) {
      console.warn('Gagal hapus status sesi selesai:', e)
    }

    const { error } = await supabase
      .from('sesi_presensi')
      .upsert({ tanggal, dibuka_oleh: session.id }, { onConflict: 'tanggal' })
    if (!error) {
      setSesiAktif(true)
      try {
        await supabase.functions.invoke('presensi-reminder', {
          body: { action: 'session_started' }
        })
      } catch (err) {
        console.warn('Gagal mengirim notif sesi dimulai:', err)
      }
    } else {
      alert('Gagal memulai sesi: ' + error.message)
    }
    setIsSaving(false)
  }

  const handleAkhiriSesi = async () => {
    const confirmed = await requestConfirm({
      title: 'Selesaikan Presensi Hari Ini',
      message: 'Apakah Anda yakin ingin menyelesaikan sesi presensi hari ini? Ini tidak menghapus data presensi yang sudah diinput, namun fitur presensi dan QR Scan siswa akan ditutup.',
      confirmLabel: 'Akhiri Sesi',
      confirmColor: 'red',
      icon: 'warning'
    })

    if (!confirmed) return;

    setIsSaving(true)
    manualEndedRef.current[tanggal] = true
    try {
      localStorage.setItem(`sesi_selesai_${tanggal}`, 'true')
      await supabase.from('pengaturan_sekolah').upsert({
        setting_key: `sesi_selesai_${tanggal}`,
        setting_value: 'true'
      }, { onConflict: 'setting_key' })
    } catch (e) {
      console.warn('Gagal simpan status sesi selesai:', e)
    }

    const { error } = await supabase.from('sesi_presensi').delete().eq('tanggal', tanggal)
    if (!error) {
      setSesiAktif(false)
    } else {
      alert('Gagal mengakhiri sesi: ' + error.message)
    }
    setIsSaving(false)
  }

  const handleBatalkanPresensi = async () => {
    try {
      const { data: codeSetting, error: getErr } = await supabase
        .from('pengaturan_sekolah')
        .select('setting_value')
        .eq('setting_key', 'kode_pembatalan_presensi')
        .maybeSingle()

      if (getErr) throw getErr

      const expectedCode = codeSetting?.setting_value || '123456'

      const pinInput = window.prompt('Masukkan KODE VERIFIKASI ADMIN untuk membatalkan seluruh presensi hari ini:')
      if (pinInput === null) return // Batal

      if (pinInput !== expectedCode) {
        alert('Kode verifikasi salah! Pembatalan ditolak.')
        return
      }

      const confirmed = window.confirm('🚨 PERINGATAN: Tindakan ini akan MENGHAPUS PERMANEN seluruh data presensi siswa hari ini. Apakah Anda yakin?')
      if (!confirmed) return

      setIsSaving(true)

      // Dapatkan daftar file selfie hari ini dari database sebelum menghapus
      const { data: recordsForToday } = await supabase.from('presensi_harian')
        .select('selfie_url')
        .eq('tanggal', tanggal)

      const filesToDelete = (recordsForToday || [])
        .map(r => r.selfie_url)
        .filter(Boolean)
        .map(url => {
          const urlParts = url.split('/')
          return urlParts[urlParts.length - 1].split('?')[0] // remove query parameters if any
        })

      // Hapus data presensi harian hari ini
      const { error: delPresensiErr } = await supabase
        .from('presensi_harian')
        .delete()
        .eq('tanggal', tanggal)

      if (delPresensiErr) throw delPresensiErr

      // Hapus file-file selfie dari storage jika ada
      if (filesToDelete.length > 0) {
        await supabase.storage.from('selfie-presensi').remove(filesToDelete)
      }

      // Hapus sesi presensi hari ini jika ada
      await supabase.from('sesi_presensi').delete().eq('tanggal', tanggal)

      alert('✅ Seluruh data presensi hari ini berhasil dibatalkan dan dihapus bersih!')
      await fetchDashboardData()
    } catch (err) {
      console.error(err)
      alert('Gagal membatalkan presensi: ' + err.message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleSaveSettings = async () => {
    setIsSaving(true)
    const { error } = await supabase
      .from('pengaturan_sekolah')
      .update({ setting_value: tempLinkGrup, updated_at: new Date().toISOString() })
      .eq('setting_key', 'link_grup_guru')
    if (!error) {
      setLinkGrupGuru(tempLinkGrup)
      setShowSettingsModal(false)
    } else {
      alert('Gagal menyimpan pengaturan: ' + error.message)
    }
    setIsSaving(false)
  }

  const getActiveTaDateBounds = () => {
    const nama = String(activeTa?.nama || '')
    const m = nama.match(/(\d{4})\s*\/\s*(\d{4})/)
    if (m) {
      return { start: `${m[1]}-07-01`, end: `${m[2]}-06-30` }
    }
    return null
  }

  const fetchAllPresensiRecords = async (targetKelas = null) => {
    const PAGE_SIZE = 1000
    const bounds = getActiveTaDateBounds()

    const applyFilters = (q) => {
      q = q.or('tipe.eq.masuk,tipe.is.null')
      if (bounds) {
        q = q.gte('tanggal', bounds.start).lte('tanggal', bounds.end)
      }
      if (targetKelas) {
        q = q.eq('kelas', targetKelas)
      }
      return q
    }

    // 1. Cek total baris secara cepat (head: true) agar bisa fetch paralel per batch
    const { count, error: countErr } = await applyFilters(
      supabase.from('presensi_harian').select('id', { count: 'exact', head: true })
    )

    if (!countErr && typeof count === 'number' && count > 0) {
      const totalPages = Math.ceil(count / PAGE_SIZE)
      const allRecords = []
      const CONCURRENCY = 6

      for (let startPage = 0; startPage < totalPages; startPage += CONCURRENCY) {
        const batchPromises = []
        for (let p = startPage; p < Math.min(totalPages, startPage + CONCURRENCY); p++) {
          const from = p * PAGE_SIZE
          const to = from + PAGE_SIZE - 1
          batchPromises.push(
            applyFilters(
              supabase
                .from('presensi_harian')
                .select('id, tanggal, siswa_nisn, tipe')
                .order('id', { ascending: true })
                .range(from, to)
            )
          )
        }
        const results = await Promise.all(batchPromises)
        for (const res of results) {
          if (!res.error && res.data) {
            allRecords.push(...res.data)
          }
        }
      }
      return allRecords
    }

    // Fallback sekuensial jika count tidak tersedia
    let allRecords = []
    let page = 0
    while (true) {
      const { data, error } = await applyFilters(
        supabase
          .from('presensi_harian')
          .select('id, tanggal, siswa_nisn, tipe')
          .order('id', { ascending: true })
          .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1)
      )
      if (error || !data || data.length === 0) break
      allRecords.push(...data)
      if (data.length < PAGE_SIZE) break
      page++
    }
    return allRecords
  }

  const checkIncompleteDays = async (targetSiswa = semuaSiswa, currentKelas = selectedKelas) => {
    if (!isAdminOrPiket || !targetSiswa || targetSiswa.length === 0) return
    try {
      const targetKelas = currentKelas === 'Semua Siswa' ? null : currentKelas
      const targetSiswaList = targetKelas ? targetSiswa.filter(s => s.kelas === targetKelas) : targetSiswa

      if (targetSiswaList.length === 0) {
        setIncompleteDays([])
        return
      }

      const allPresensiData = await fetchAllPresensiRecords(null)
      const masukRecords = (allPresensiData || []).filter(r => !r.tipe || r.tipe === 'masuk')

      const visibleNisnSet = new Set(targetSiswa.map(s => s.nisn))
      const dateRecordsMap = {}
      masukRecords.forEach(r => {
        if (!r.tanggal || !r.siswa_nisn) return
        if (!visibleNisnSet.has(r.siswa_nisn)) return
        if (!dateRecordsMap[r.tanggal]) dateRecordsMap[r.tanggal] = new Set()
        dateRecordsMap[r.tanggal].add(r.siswa_nisn)
      })

      // Samakan dengan Export Excel Rapor: Hari Efektif Sekolah = minimal 10% siswa aktif sekolah (min 5 siswa)
      const minStudentsForEffectiveDay = Math.max(5, Math.floor(targetSiswa.length * 0.1))
      const activeDates = []
      const strayDates = []
      Object.entries(dateRecordsMap).forEach(([dateStr, nisnSet]) => {
        if (nisnSet.size >= minStudentsForEffectiveDay) {
          activeDates.push(dateStr)
        } else if (nisnSet.size > 0) {
          const dateObj = new Date(dateStr + 'T00:00:00')
          strayDates.push({
            date: dateStr,
            formattedDate: dateObj.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
            count: nisnSet.size
          })
        }
      })
      activeDates.sort((a, b) => b.localeCompare(a))
      strayDates.sort((a, b) => b.date.localeCompare(a.date))

      // Sekaligus isi cache Audit Presensi agar saat modal Cek Hari Bolong dibuka langsung instan!
      const cachedDaysList = activeDates.map(dateStr => {
        const recordedNisns = dateRecordsMap[dateStr] || new Set()
        const missingStudents = targetSiswa.filter(s => !recordedNisns.has(s.nisn))
        const dateObj = new Date(dateStr + 'T00:00:00')
        return {
          date: dateStr,
          monthKey: dateStr.slice(0, 7),
          formattedDate: dateObj.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
          totalStudents: targetSiswa.length,
          presentCount: targetSiswa.length - missingStudents.length,
          missingStudents,
          missingCount: missingStudents.length
        }
      })
      setAuditDaysData(cachedDaysList)
      setAuditStrayDates(strayDates)

      const incList = []
      activeDates.forEach(dateStr => {
        const recordedNisns = dateRecordsMap[dateStr] || new Set()
        const missingCount = targetSiswaList.filter(s => !recordedNisns.has(s.nisn)).length

        if (missingCount > 0) {
          const dateObj = new Date(dateStr + 'T00:00:00')
          const formattedShortDate = dateObj.toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' })
          const formattedFullDate = dateObj.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

          incList.push({
            date: dateStr,
            formattedShortDate,
            formattedFullDate,
            totalStudents: targetSiswaList.length,
            missingCount
          })
        }
      })

      setIncompleteDays(incList)
    } catch (e) {
      console.warn('Gagal cek hari presensi belum lengkap:', e)
    }
  }

  const runAuditPresensi = async () => {
    setAuditLoading(true)
    setAuditKelasFilter(selectedKelas || 'Semua Siswa')
    try {
      const allPresensiData = await fetchAllPresensiRecords(null)
      const masukRecords = (allPresensiData || []).filter(r => !r.tipe || r.tipe === 'masuk')

      const visibleNisnSet = new Set(semuaSiswa.map(s => s.nisn))
      // Map presensi per tanggal (seluruh siswa aktif sekolah): tanggal => Set(siswa_nisn)
      const dateRecordsMap = {}
      masukRecords.forEach(r => {
        if (!r.tanggal || !r.siswa_nisn) return
        if (!visibleNisnSet.has(r.siswa_nisn)) return
        if (!dateRecordsMap[r.tanggal]) dateRecordsMap[r.tanggal] = new Set()
        dateRecordsMap[r.tanggal].add(r.siswa_nisn)
      })

      // Samakan persis dengan Export Excel Rapor:
      // Hari Efektif Sekolah = tanggal dengan minimal 10% total siswa aktif (min 5 siswa)
      const minStudentsForEffectiveDay = Math.max(5, Math.floor(semuaSiswa.length * 0.1))

      const effectiveDates = []
      const strayDates = []
      Object.entries(dateRecordsMap).forEach(([dateStr, nisnSet]) => {
        if (nisnSet.size >= minStudentsForEffectiveDay) {
          effectiveDates.push(dateStr)
        } else if (nisnSet.size > 0) {
          const dateObj = new Date(dateStr + 'T00:00:00')
          strayDates.push({
            date: dateStr,
            formattedDate: dateObj.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
            count: nisnSet.size
          })
        }
      })

      effectiveDates.sort((a, b) => b.localeCompare(a))
      strayDates.sort((a, b) => b.date.localeCompare(a.date))
      setAuditStrayDates(strayDates)

      const daysList = effectiveDates.map(dateStr => {
        const recordedNisns = dateRecordsMap[dateStr] || new Set()
        const missingStudents = semuaSiswa.filter(s => !recordedNisns.has(s.nisn))
        const presentCount = semuaSiswa.length - missingStudents.length

        const dateObj = new Date(dateStr + 'T00:00:00')
        const formattedDate = dateObj.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

        return {
          date: dateStr,
          monthKey: dateStr.slice(0, 7),
          formattedDate,
          totalStudents: semuaSiswa.length,
          presentCount,
          missingStudents,
          missingCount: missingStudents.length
        }
      })

      setAuditDaysData(daysList)

      if (daysList.length > 0) {
        const firstWithMissing = daysList.find(d => d.missingCount > 0)
        setSelectedAuditDate(firstWithMissing ? firstWithMissing.date : daysList[0].date)
      } else {
        setSelectedAuditDate('')
      }
    } catch (err) {
      console.error('Gagal audit presensi:', err)
      alert('Gagal memuat audit presensi: ' + err.message)
    } finally {
      setAuditLoading(false)
    }
  }

  const handleDeleteStrayDate = async (dateStr) => {
    const ok = window.confirm(`Hapus semua data presensi pada tanggal ${dateStr}? Gunakan ini hanya jika tanggal tersebut adalah hari libur yang tidak sengaja terisi 1–2 salah input.`)
    if (!ok) return
    setAuditLoading(true)
    try {
      const { error } = await supabase
        .from('presensi_harian')
        .delete()
        .eq('tanggal', dateStr)
      if (error) throw error
      setAuditStrayDates(prev => prev.filter(d => d.date !== dateStr))
    } catch (err) {
      alert('Gagal menghapus data salah input: ' + err.message)
    } finally {
      setAuditLoading(false)
    }
  }

  const handleFillAuditPresensi = async (student, dateStr, status) => {
    const key = `${student.nisn}-${dateStr}`
    setAuditSavingCell(key)
    try {
      const record = {
        tanggal: dateStr,
        tahun_ajaran_id: activeTa?.id || null,
        kelas: student.kelas || '-',
        siswa_nisn: student.nisn,
        status,
        waktu: status === 'H' ? '07:00:00' : (status === 'T' ? '07:30:00' : null),
        metode: 'manual_piket',
        tipe: 'masuk',
        diinput_oleh: session?.id,
        diedit_oleh: session?.id,
        keterangan: 'Presensi Susulan (Audit Presensi Bolong)',
        updated_at: new Date().toISOString()
      }

      const { error } = await supabase.from('presensi_harian').upsert([record], { onConflict: 'tanggal,siswa_nisn,tipe' })
      if (error) throw error

      setAuditDaysData(prev => {
        return prev.map(d => {
          if (d.date === dateStr) {
            const nextMissing = d.missingStudents.filter(s => s.nisn !== student.nisn)
            return {
              ...d,
              missingStudents: nextMissing,
              missingCount: nextMissing.length,
              presentCount: d.totalStudents - nextMissing.length
            }
          }
          return d
        })
      })

      if (dateStr === tanggal) {
        setPresensiData(prev => ({
          ...prev,
          [student.nisn]: {
            ...(prev[student.nisn] || {}),
            masuk: { status, time: record.waktu, metode: 'manual_piket' }
          }
        }))
        setPresensiHariIni(prev => {
          const filtered = prev.filter(r => !(r.siswa_nisn === student.nisn && (!r.tipe || r.tipe === 'masuk')))
          return [...filtered, record]
        })
      }
    } catch (err) {
      console.error('Gagal simpan presensi susulan:', err)
      alert('Gagal menyimpan presensi susulan: ' + err.message)
    } finally {
      setAuditSavingCell(null)
    }
  }

  const handleBulkFillAuditDate = async (dateStr, status, targetMissingStudents = null) => {
    const dayItem = auditDaysData.find(d => d.date === dateStr)
    const studentsToFill = Array.isArray(targetMissingStudents) ? targetMissingStudents : (dayItem?.missingStudents || [])
    if (!dayItem || studentsToFill.length === 0) return

    setAuditLoading(true)
    try {
      const records = studentsToFill.map(student => ({
        tanggal: dateStr,
        tahun_ajaran_id: activeTa?.id || null,
        kelas: student.kelas || '-',
        siswa_nisn: student.nisn,
        status,
        waktu: status === 'H' ? '07:00:00' : (status === 'T' ? '07:30:00' : null),
        metode: 'manual_piket',
        tipe: 'masuk',
        diinput_oleh: session?.id,
        diedit_oleh: session?.id,
        keterangan: 'Presensi Susulan Massal (Audit Presensi Bolong)',
        updated_at: new Date().toISOString()
      }))

      const { error } = await supabase.from('presensi_harian').upsert(records, { onConflict: 'tanggal,siswa_nisn,tipe' })
      if (error) throw error

      const filledNisns = new Set(studentsToFill.map(s => s.nisn))
      setAuditDaysData(prev => {
        return prev.map(d => {
          if (d.date === dateStr) {
            const nextMissing = d.missingStudents.filter(s => !filledNisns.has(s.nisn))
            return {
              ...d,
              missingStudents: nextMissing,
              missingCount: nextMissing.length,
              presentCount: d.totalStudents - nextMissing.length
            }
          }
          return d
        })
      })

      if (dateStr === tanggal) {
        fetchDashboardData(true)
      }
    } catch (err) {
      console.error('Gagal simpan presensi massal:', err)
      alert('Gagal simpan presensi massal: ' + err.message)
    } finally {
      setAuditLoading(false)
    }
  }

  const generateWA = async (semua = false) => {
    let text = `*Laporan Presensi ${activeTipe === 'masuk' ? 'Masuk' : 'Pulang'} Siswa*\nTanggal: ${new Date(tanggal).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}\n\n`

    const rawTargetClasses = semua ? semuaKelas : (selectedKelas ? [selectedKelas] : [])
    const targetClasses = rawTargetClasses.filter(c => c !== 'Semua Siswa')

    if (targetClasses.length === 0) {
      alert('Pilih kelas terlebih dahulu atau pilih laporan seluruh kelas.')
      return
    }

    // Ambil data akumulasi keterlambatan untuk tipe masuk
    const lateCounts = {}
    if (activeTipe === 'masuk' && activeTa?.id) {
      try {
        const { data: allLates, error } = await supabase
          .from('presensi_harian')
          .select('siswa_nisn')
          .eq('status', 'T')
          .eq('tahun_ajaran_id', activeTa.id)
        if (!error && allLates) {
          allLates.forEach(r => {
            lateCounts[r.siswa_nisn] = (lateCounts[r.siswa_nisn] || 0) + 1
          })
        }
      } catch (e) {
        console.error('Gagal mengambil histori keterlambatan:', e)
      }
    }

    targetClasses.forEach(kelas => {
      text += `*Kelas ${kelas}*\n`
      const classStudentsList = semuaSiswa.filter(s => s.kelas === kelas)

      const terlambat = []
      const tidakHadir = []
      const belumPresensi = []

      classStudentsList.forEach(s => {
        // Cari dari database hari ini
        const dbRec = presensiHariIni.find(r => r.siswa_nisn === s.nisn && r.tipe === activeTipe)

        let status = null
        if (dbRec) {
          status = dbRec.status
        } else if (selectedKelas === kelas || selectedKelas === 'Semua Siswa') {
          status = presensiData[s.nisn]?.[activeTipe]?.status
        }

        if (!status) {
          belumPresensi.push(s.nama_lengkap)
        } else {
          if (activeTipe === 'masuk') {
            if (status === 'T') {
              const count = lateCounts[s.nisn] || 1
              terlambat.push(`${s.nama_lengkap} (${count} kali terlambat)`)
            } else if (status === 'S') {
              tidakHadir.push(`${s.nama_lengkap} (Sakit)`)
            } else if (status === 'I') {
              tidakHadir.push(`${s.nama_lengkap} (Izin)`)
            } else if (status === 'A') {
              tidakHadir.push(`${s.nama_lengkap} (Alpha)`)
            }
          } else {
            // activeTipe === 'pulang'
            if (status === 'S') {
              tidakHadir.push(`${s.nama_lengkap} (Pulang Cepat - Sakit)`)
            } else if (status === 'I') {
              tidakHadir.push(`${s.nama_lengkap} (Pulang Cepat - Izin)`)
            } else if (status === 'A') {
              tidakHadir.push(`${s.nama_lengkap} (Alpha / Membolos)`)
            }
          }
        }
      })

      const hasIssues = terlambat.length > 0 || tidakHadir.length > 0 || belumPresensi.length > 0

      if (!hasIssues) {
        text += `Semua siswa hadir tanpa terlambat\n`
      } else {
        if (terlambat.length > 0) {
          text += `Terlambat:\n`
          terlambat.forEach(item => {
            text += `- ${item}\n`
          })
        }
        if (tidakHadir.length > 0) {
          text += `Tidak hadir:\n`
          tidakHadir.forEach(item => {
            text += `- ${item}\n`
          })
        }
        if (belumPresensi.length > 0) {
          text += `Belum mengisi presensi:\n`
          belumPresensi.forEach(item => {
            text += `- ${item}\n`
          })
        }
      }
      text += '\n'
    })

    navigator.clipboard.writeText(text).then(() => {
      if (linkGrupGuru) {
        if (Capacitor.isNativePlatform()) {
          window.location.href = linkGrupGuru
        } else {
          window.open(linkGrupGuru, '_blank')
        }
      } else {
        alert('Teks berhasil disalin ke clipboard! (Link Grup Guru belum diatur, silakan paste manual)')
      }
    }).catch(err => {
      alert('Gagal menyalin teks otomatis, beri izin clipboard pada browser Anda.')
      console.error(err)
    })
  }

  const kendalaMap = React.useMemo(() => {
    const map = {}
    laporanKendala.forEach(l => {
      if (l.tipe === activeTipe) {
        map[l.siswa_nisn] = l
      }
    })
    return map
  }, [laporanKendala, activeTipe])

  const statusCounts = React.useMemo(() => {
    const counts = {
      all: studentsInClass.length,
      H: 0,
      T: 0,
      S: 0,
      I: 0,
      A: 0,
      belum: 0,
      belumTanpaLaporan: 0,
      kendala: 0,
      kendalaPending: 0
    }
    studentsInClass.forEach(s => {
      const st = presensiData[s.nisn]?.[activeTipe]?.status
      const k = kendalaMap[s.nisn]

      if (k) {
        counts.kendala++
        if (k.status === 'pending') counts.kendalaPending++
      }

      if (!st) {
        counts.belum++
        if (!k || k.status === 'ditolak') {
          counts.belumTanpaLaporan++
        }
      } else if (counts[st] !== undefined) {
        counts[st]++
      } else if (st === 'P') {
        counts.H++
      }
    })
    return counts
  }, [studentsInClass, presensiData, activeTipe, kendalaMap])

  // Helper untuk menentukan metode presensi siswa
  const getStudentMetode = React.useCallback((nisn) => {
    const m = presensiData[nisn]?.[activeTipe]?.metode
    const rec = presensiHariIni.find(r => r.siswa_nisn === nisn && (r.tipe === activeTipe || (!r.tipe && activeTipe === 'masuk')))
    const coords = rec?.keterangan
    const isCoords = coords && /^(-?\d+(\.\d+)?),\s*(-?\d+(\.\d+)?)$/.test(String(coords).trim())

    if (m === 'geofence' || isCoords) return 'gps'
    if (m === 'qr_scan') return 'qr'
    if (m === 'manual_piket' || m === 'manual' || m === 'manual_walikelas' || m === 'susulan_piket') return 'piket'
    return null
  }, [presensiData, activeTipe, presensiHariIni])

  // Hitung jumlah siswa per metode presensi
  const metodeCounts = React.useMemo(() => {
    const counts = { all: studentsInClass.length, gps: 0, qr: 0, piket: 0 }
    studentsInClass.forEach(s => {
      const m = getStudentMetode(s.nisn)
      if (m === 'gps') counts.gps++
      else if (m === 'qr') counts.qr++
      else if (m === 'piket') counts.piket++
    })
    return counts
  }, [studentsInClass, getStudentMetode])

  const filteredStudents = React.useMemo(() => {
    return studentsInClass.filter(s => {
      const matchesSearch = s.nama_lengkap.toLowerCase().includes(searchDetail.toLowerCase()) || s.nisn.includes(searchDetail)
      if (!matchesSearch) return false

      const st = presensiData[s.nisn]?.[activeTipe]?.status
      const k = kendalaMap[s.nisn]

      // 1. Filter Status Kehadiran
      if (statusFilter === 'kendala') {
        if (!k) return false
      } else if (statusFilter === 'belum_tanpa_laporan') {
        if (!(!st && (!k || k.status === 'ditolak'))) return false
      } else if (statusFilter === 'belum') {
        if (st) return false
      } else if (statusFilter === 'H') {
        if (st !== 'H' && st !== 'P') return false
      } else if (statusFilter !== 'all') {
        if (st !== statusFilter) return false
      }

      // 2. Filter Metode Presensi
      if (metodeFilter !== 'all') {
        const studentMetode = getStudentMetode(s.nisn)
        if (studentMetode !== metodeFilter) return false
      }

      return true
    })
  }, [studentsInClass, searchDetail, presensiData, activeTipe, statusFilter, metodeFilter, kendalaMap, getStudentMetode])

  // === HANDLER KENDALA PRESENSI & SANKSI KELALAIAN ===
  const handleSetHadirKendala = async (student, kendalaItem) => {
    const confirmed = await requestConfirm({
      title: 'Setujui Kendala Presensi?',
      message: `Setujui laporan kendala siswa "${student.nama_lengkap}" dan tandai status presensi ${activeTipe} sebagai HADIR (Bebas Poin)?`,
      confirmLabel: 'Ya, Set Hadir',
      confirmColor: 'emerald',
      icon: 'question'
    })
    if (!confirmed) return

    try {
      setIsSaving(true)
      const currentTimeStr = getCurrentTimeWIB()
      const nowIso = new Date().toISOString()
      const actualKelas = (student.kelas && !student.kelas.toLowerCase().includes('semua'))
        ? student.kelas
        : (selectedKelas && !selectedKelas.toLowerCase().includes('semua') ? selectedKelas : '-')

      // 1. Update presensi_harian
      const { error: prErr } = await supabase.from('presensi_harian').upsert([{
        tanggal,
        tahun_ajaran_id: activeTa?.id || null,
        kelas: actualKelas,
        siswa_nisn: student.nisn,
        status: 'H',
        waktu: currentTimeStr,
        metode: 'laporan_kendala',
        keterangan: `Hadir divalidasi laporan kendala presensi (${kendalaItem?.deskripsi || '-'})`,
        diinput_oleh: session.id,
        diedit_oleh: session.id,
        tipe: activeTipe,
        updated_at: nowIso
      }], { onConflict: 'tanggal,siswa_nisn,tipe' })
      if (prErr) throw prErr

      // 2. Update laporan_kendala_presensi
      const { error: kErr } = await supabase
        .from('laporan_kendala_presensi')
        .update({
          status: 'disetujui',
          reviewed_by: session?.nama_lengkap || session?.username || 'Petugas Piket',
          reviewed_at: nowIso
        })
        .eq('id', kendalaItem.id)
      if (kErr) throw kErr

      if (latestFetchRef.current) latestFetchRef.current(true)
    } catch (e) {
      console.error(e)
      alert('Gagal menyetujui kendala: ' + e.message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleTolakKendala = async (kendalaItem) => {
    const confirmed = await requestConfirm({
      title: 'Tolak Laporan Kendala?',
      message: `Tolak laporan kendala presensi ini?`,
      confirmLabel: 'Ya, Tolak',
      confirmColor: 'red',
      icon: 'danger'
    })
    if (!confirmed) return

    try {
      setIsSaving(true)
      const { error } = await supabase
        .from('laporan_kendala_presensi')
        .update({
          status: 'ditolak',
          reviewed_by: session?.nama_lengkap || session?.username || 'Petugas Piket',
          reviewed_at: new Date().toISOString()
        })
        .eq('id', kendalaItem.id)
      if (error) throw error
      if (latestFetchRef.current) latestFetchRef.current(true)
    } catch (e) {
      console.error(e)
      alert('Gagal menolak kendala: ' + e.message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleHapusKendala = async (kendalaItem) => {
    const confirmed = await requestConfirm({
      title: 'Hapus Laporan Kendala?',
      message: `Hapus laporan kendala untuk siswa ini sehingga statusnya bersih kembali seperti belum pernah melapor?`,
      confirmLabel: 'Ya, Hapus',
      confirmColor: 'red',
      icon: 'danger'
    })
    if (!confirmed) return

    try {
      setIsSaving(true)
      const { error } = await supabase
        .from('laporan_kendala_presensi')
        .delete()
        .eq('id', kendalaItem.id)
      if (error) throw error
      setLaporanKendala(prev => prev.filter(k => k.id !== kendalaItem.id))
      if (latestFetchRef.current) latestFetchRef.current(true)
    } catch (e) {
      console.error(e)
      alert('Gagal menghapus kendala: ' + e.message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleSetHadirSemuaKendala = async () => {
    const pendingList = studentsInClass
      .map(s => ({ student: s, kendala: kendalaMap[s.nisn] }))
      .filter(item => item.kendala && item.kendala.status === 'pending')

    if (pendingList.length === 0) {
      alert('Tidak ada laporan kendala pending yang perlu disetujui.')
      return
    }

    const confirmed = await requestConfirm({
      title: 'Set Hadir Semua Laporan Kendala?',
      message: `Setujui seluruh ${pendingList.length} laporan kendala yang pending dan ubah status presensi mereka menjadi HADIR (Bebas Poin)?`,
      confirmLabel: 'Setujui Semua (Bebas Poin)',
      confirmColor: 'emerald',
      icon: 'question'
    })
    if (!confirmed) return

    try {
      setIsSaving(true)
      const currentTimeStr = getCurrentTimeWIB()
      const nowIso = new Date().toISOString()
      const reviewer = session?.nama_lengkap || session?.username || 'Petugas Piket'

      const presensiRecords = pendingList.map(({ student, kendala }) => {
        const actualKelas = (student.kelas && !student.kelas.toLowerCase().includes('semua'))
          ? student.kelas
          : (selectedKelas && !selectedKelas.toLowerCase().includes('semua') ? selectedKelas : '-')
        return {
          tanggal,
          tahun_ajaran_id: activeTa?.id || null,
          kelas: actualKelas,
          siswa_nisn: student.nisn,
          status: 'H',
          waktu: currentTimeStr,
          metode: 'laporan_kendala',
          keterangan: `Hadir divalidasi laporan kendala presensi`,
          diinput_oleh: session.id,
          diedit_oleh: session.id,
          tipe: activeTipe,
          updated_at: nowIso
        }
      })

      const kendalaIds = pendingList.map(item => item.kendala.id)

      const { error: prErr } = await supabase
        .from('presensi_harian')
        .upsert(presensiRecords, { onConflict: 'tanggal,siswa_nisn,tipe' })
      if (prErr) throw prErr

      const { error: kErr } = await supabase
        .from('laporan_kendala_presensi')
        .update({
          status: 'disetujui',
          reviewed_by: reviewer,
          reviewed_at: nowIso
        })
        .in('id', kendalaIds)
      if (kErr) throw kErr

      alert(`Berhasil! ${pendingList.length} siswa yang melapor kendala telah diset HADIR tanpa pengurangan poin.`)
      if (latestFetchRef.current) latestFetchRef.current(true)
    } catch (e) {
      console.error(e)
      alert('Gagal menyetujui laporan kendala massal: ' + e.message)
    } finally {
      setIsSaving(false)
    }
  }

  const handleExecutePenalty = async () => {
    const targetStudents = studentsInClass.filter(s => {
      const st = presensiData[s.nisn]?.[activeTipe]?.status
      const k = kendalaMap[s.nisn]
      return !st && (!k || k.status === 'ditolak')
    })

    if (targetStudents.length === 0) {
      alert('Tidak ada siswa yang belum presensi tanpa laporan kendala.')
      return
    }

    const poinNum = Number(penaltyPoints)
    if (isNaN(poinNum) || poinNum <= 0) {
      alert('Jumlah pengurangan poin harus berupa angka lebih dari 0.')
      return
    }

    setIsProcessingPenalty(true)
    try {
      const currentTimeStr = getCurrentTimeWIB()
      const nowIso = new Date().toISOString()
      const currentSemester = activeTa?.semester || 1
      const activeTaId = activeTa?.id || null
      const petugasName = session?.nama_lengkap || session?.username || 'Petugas Piket'

      // 1. Records for presensi_harian: Semua di-set HADIR (H)
      const presensiRecords = targetStudents.map(s => {
        const actualKelas = (s.kelas && !s.kelas.toLowerCase().includes('semua'))
          ? s.kelas
          : (selectedKelas && !selectedKelas.toLowerCase().includes('semua') ? selectedKelas : '-')
        return {
          tanggal,
          tahun_ajaran_id: activeTaId,
          kelas: actualKelas,
          siswa_nisn: s.nisn,
          status: 'H',
          waktu: currentTimeStr,
          metode: 'manual_piket',
          keterangan: `Hadir (Sanksi kelalaian presensi mandiri: -${poinNum} poin)`,
          diinput_oleh: session.id,
          diedit_oleh: session.id,
          tipe: activeTipe,
          updated_at: nowIso
        }
      })

      // 2. Records for point_records: Catat pengurangan poin
      const pointRecords = targetStudents.map(s => {
        const actualKelas = (s.kelas && !s.kelas.toLowerCase().includes('semua'))
          ? s.kelas
          : (selectedKelas && !selectedKelas.toLowerCase().includes('semua') ? selectedKelas : '-')
        return {
          nisn: s.nisn,
          nama_siswa: s.nama_lengkap,
          kelas: actualKelas,
          tahun_ajaran_id: activeTaId,
          semester: currentSemester,
          kode_katalog: 'PRESENSI-LALAI',
          jenis: 'pelanggaran',
          poin_diberikan: -poinNum,
          keterangan: penaltyReason || `Kelalaian presensi mandiri tgl ${tanggal} (-${poinNum} poin)`,
          dicatat_oleh: petugasName,
          tanggal,
          created_at: nowIso
        }
      })

      // Upsert presensi_harian
      const { error: prErr } = await supabase
        .from('presensi_harian')
        .upsert(presensiRecords, { onConflict: 'tanggal,siswa_nisn,tipe' })
      if (prErr) throw prErr

      // Insert point_records & update student_points jika activeTaId ada
      if (activeTaId) {
        const { error: ptErr } = await supabase
          .from('point_records')
          .insert(pointRecords)
        if (ptErr) console.warn('Gagal mencatat point_records:', ptErr)

        for (const s of targetStudents) {
          try {
            const { data: spData } = await supabase
              .from('student_points')
              .select('*')
              .eq('nisn', s.nisn)
              .eq('tahun_ajaran_id', activeTaId)
              .eq('semester', currentSemester)
              .maybeSingle()

            const defaultPoin = spData?.poin_default ?? 100
            const currentPoin = spData?.total_poin ?? defaultPoin
            const newPoin = currentPoin - poinNum

            await supabase
              .from('student_points')
              .upsert({
                nisn: s.nisn,
                tahun_ajaran_id: activeTaId,
                semester: currentSemester,
                total_poin: newPoin,
                poin_default: defaultPoin,
                updated_at: nowIso
              }, { onConflict: 'nisn,tahun_ajaran_id,semester' })
          } catch (spErr) {
            console.warn(`Gagal update student_points untuk ${s.nisn}:`, spErr)
          }
        }
      }

      setShowBulkPenaltyModal(false)
      alert(`Berhasil! Sebanyak ${targetStudents.length} siswa telah di-set HADIR (H) dan masing-masing dikenakan pengurangan ${poinNum} poin.`)
      if (latestFetchRef.current) latestFetchRef.current(true)
    } catch (err) {
      console.error(err)
      alert('Gagal menerapkan sanksi: ' + err.message)
    } finally {
      setIsProcessingPenalty(false)
    }
  }

  if (loading && semuaKelas.length === 0) {
    return <div className="flex justify-center items-center h-full"><div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div></div>
  }

  return (
    <div className="animate-fade-in font-sans text-slate-800 flex-1 flex flex-col min-h-0 h-full">
      {ConfirmModalComponent}

      {/* Top Header Removed, controls merged into Pilih Kelas section below */}

      {showSettingsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-fade-in">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-xl overflow-hidden flex flex-col">
            <div className="p-6 border-b border-slate-100">
              <h3 className="font-bold text-lg text-slate-800">Pengaturan WhatsApp Grup</h3>
              <p className="text-sm text-slate-500 mt-1">Atur link invite grup guru untuk laporan otomatis.</p>
            </div>
            <div className="p-6">
              <label className="block text-sm font-bold text-slate-700 mb-2">Link Invite Grup WhatsApp</label>
              <input
                type="text"
                placeholder="https://chat.whatsapp.com/..."
                value={tempLinkGrup}
                onChange={e => setTempLinkGrup(e.target.value)}
                className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-slate-700 font-medium"
              />
            </div>
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-3">
              <button onClick={() => setShowSettingsModal(false)} className="px-4 py-2 font-bold text-slate-600 hover:bg-slate-200 rounded-xl transition-colors">Batal</button>
              <button onClick={handleSaveSettings} disabled={isSaving} className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-colors shadow-sm">{isSaving ? 'Menyimpan...' : 'Simpan'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Audit Presensi Bolong (Per Hari) — Full-Screen Portal */}
      {showAuditModal && typeof document !== 'undefined' && createPortal((() => {
        const isClassScoped = auditKelasFilter && auditKelasFilter !== 'Semua Siswa'
        const scopedTotalStudents = isClassScoped
          ? semuaSiswa.filter(s => s.kelas === auditKelasFilter).length
          : semuaSiswa.length

        const availableMonthKeys = [...new Set(auditDaysData.map(d => d.monthKey || d.date.slice(0, 7)))].sort((a, b) => b.localeCompare(a))
        const formatMonthLabel = (mk) => {
          const [y, m] = mk.split('-')
          const d = new Date(Number(y), Number(m) - 1, 1)
          return d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
        }

        // Proyeksikan daftar hari sesuai filter kelas & bulan yang dipilih di dalam modal
        const scopedDaysData = auditDaysData
          .filter(d => auditMonthFilter === 'all' || (d.monthKey || d.date.slice(0, 7)) === auditMonthFilter)
          .map(d => {
            const scopedMissing = isClassScoped
              ? d.missingStudents.filter(s => s.kelas === auditKelasFilter)
              : d.missingStudents
            return {
              ...d,
              totalStudents: scopedTotalStudents,
              missingStudents: scopedMissing,
              missingCount: scopedMissing.length,
              presentCount: Math.max(0, scopedTotalStudents - scopedMissing.length)
            }
          })

        const totalMissingDaysCount = scopedDaysData.filter(d => d.missingCount > 0).length
        const displayedDays = auditFilterOnlyMissing
          ? scopedDaysData.filter(d => d.missingCount > 0)
          : scopedDaysData
        const currentActiveDay = scopedDaysData.find(d => d.date === selectedAuditDate) || displayedDays[0] || null
        const currentMissingStudents = currentActiveDay
          ? currentActiveDay.missingStudents.filter(s => s.nama_lengkap.toLowerCase().includes(auditSearch.toLowerCase()) || s.nisn.includes(auditSearch))
          : []

        return (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 bg-slate-900/55 backdrop-blur-sm animate-fade-in">
            <div className="bg-white rounded-2xl w-full max-w-5xl h-[86vh] shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 100-15 7.5 7.5 0 000 15z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-bold text-base sm:text-lg text-slate-800 flex items-center flex-wrap gap-2">
                      Audit Presensi Per Hari Efektif
                      {auditLoading ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-700">
                          Memindai data...
                        </span>
                      ) : totalMissingDaysCount > 0 ? (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-700 border border-rose-200">
                          {totalMissingDaysCount} Hari Belum Lengkap
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700 border border-emerald-200">
                          Semua Hari Lengkap
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Hari efektif seragam seluruh sekolah (sinkron dengan Export Excel Rapor) • Tampilan: <strong className="text-slate-700">{auditKelasFilter}</strong>
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowAuditModal(false)}
                  className="p-2 text-slate-500 hover:text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors cursor-pointer"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>

              {/* Modal Toolbar */}
              <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2.5 flex-wrap shrink-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    value={auditKelasFilter}
                    onChange={(e) => setAuditKelasFilter(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    title="Filter kelas di dalam modal audit"
                  >
                    {semuaKelas.map(k => (
                      <option key={k} value={k}>{k}</option>
                    ))}
                  </select>

                  <select
                    value={auditMonthFilter}
                    onChange={(e) => setAuditMonthFilter(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    title="Filter bulan"
                  >
                    <option value="all">Semua Bulan ({auditDaysData.length} hari)</option>
                    {availableMonthKeys.map(mk => (
                      <option key={mk} value={mk}>{formatMonthLabel(mk)}</option>
                    ))}
                  </select>

                  <button
                    onClick={() => setAuditFilterOnlyMissing(!auditFilterOnlyMissing)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors border flex items-center gap-1.5 cursor-pointer ${auditFilterOnlyMissing
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                  >
                    <span>{auditFilterOnlyMissing ? 'Hanya Hari Bolong' : 'Semua Hari Efektif'}</span>
                    <span className={`px-1.5 py-0.2 text-[10px] rounded-full font-bold ${auditFilterOnlyMissing ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'}`}>
                      {auditFilterOnlyMissing ? totalMissingDaysCount : scopedDaysData.length}
                    </span>
                  </button>

                  {auditStrayDates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowStrayDatesPanel(!showStrayDatesPanel)}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-bold border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 cursor-pointer"
                      title="Tanggal dengan kurang dari 10% siswa (kemungkinan salah input di hari libur)"
                    >
                      {auditStrayDates.length} Tgl Libur/Salah Input
                    </button>
                  )}
                </div>

                <button
                  onClick={runAuditPresensi}
                  disabled={auditLoading}
                  className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <svg className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                  {auditLoading ? 'Memindai...' : 'Pindai Ulang'}
                </button>
              </div>

              {showStrayDatesPanel && auditStrayDates.length > 0 && (
                <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex flex-col gap-2 shrink-0">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-amber-900">
                      Tanggal di bawah ini otomatis dilewati dari Hari Efektif karena &lt;10% siswa tercatat (kemungkinan salah input di hari libur):
                    </span>
                    <button type="button" onClick={() => setShowStrayDatesPanel(false)} className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer">Tutup</button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {auditStrayDates.map(sd => (
                      <div key={sd.date} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-200 text-[11px]">
                        <span className="font-bold text-slate-700">{sd.formattedDate}</span>
                        <span className="text-amber-700 font-semibold">({sd.count} siswa)</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteStrayDate(sd.date)}
                          className="ml-1 px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold cursor-pointer"
                          title="Hapus salah input pada tanggal ini"
                        >
                          Hapus
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Two-Panel Layout */}
              <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
                {/* Left Panel: Daftar Tanggal Aktif */}
                <div className="w-full md:w-80 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/70 p-3 overflow-y-auto custom-scrollbar shrink-0 max-h-48 md:max-h-none space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-2 py-1">
                    Pilih Hari Aktif Presensi ({displayedDays.length})
                  </div>
                  {auditLoading ? (
                    <div className="py-8 text-center text-xs text-slate-400">Memuat hari...</div>
                  ) : displayedDays.length === 0 ? (
                    <div className="py-8 text-center px-4">
                      <p className="text-xs font-bold text-emerald-600">🎉 Semua Hari Lengkap!</p>
                      <p className="text-[11px] text-slate-400 mt-1">Tidak ada presensi yang bolong.</p>
                    </div>
                  ) : (
                    displayedDays.map(d => {
                      const isSelected = currentActiveDay?.date === d.date
                      const isComplete = d.missingCount === 0

                      return (
                        <button
                          key={d.date}
                          onClick={() => setSelectedAuditDate(d.date)}
                          className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 ${isSelected
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm ring-2 ring-indigo-200'
                            : 'bg-white hover:bg-slate-100/80 border-slate-200/80 text-slate-800'
                            }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold truncate">{d.formattedDate}</p>
                            <p className={`text-[10px] ${isSelected ? 'text-indigo-200' : 'text-slate-400'} font-mono mt-0.5`}>
                              {d.presentCount} dari {d.totalStudents} siswa
                            </p>
                          </div>
                          <span className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold shrink-0 ${isSelected
                            ? (isComplete ? 'bg-emerald-500 text-white' : 'bg-amber-400 text-slate-900')
                            : (isComplete ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200')
                            }`}>
                            {isComplete ? '✅ Lengkap' : `⚠️ ${d.missingCount} Bolong`}
                          </span>
                        </button>
                      )
                    })
                  )}
                </div>

                {/* Right Panel: Daftar Siswa yang Bolong di Tanggal Terpilih */}
                <div className="flex-1 flex flex-col min-h-0 bg-white">
                  {currentActiveDay ? (
                    <>
                      {/* Sub-header of Selected Date */}
                      <div className="p-4 border-b border-slate-100 bg-white flex items-center justify-between gap-3 flex-wrap shrink-0">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-base">📅</span>
                            <h4 className="text-sm sm:text-base font-bold text-slate-800">
                              {currentActiveDay.formattedDate}
                            </h4>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Status: <strong>{currentActiveDay.presentCount}</strong> terisi • <strong>{currentActiveDay.missingCount}</strong> siswa belum ada data presensi.
                          </p>
                        </div>

                        {currentActiveDay.missingCount > 0 && (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleBulkFillAuditDate(currentActiveDay.date, 'H', currentActiveDay.missingStudents)}
                              disabled={auditLoading}
                              className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1 cursor-pointer"
                              title="Set seluruh siswa yang belum presensi di tampilan ini sebagai Hadir"
                            >
                              <span>✅ Set Sisa Hadir ({currentActiveDay.missingCount})</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Search in Date */}
                      {currentActiveDay.missingCount > 0 && (
                        <div className="px-4 py-2 border-b border-slate-100 bg-slate-50/50">
                          <input
                            type="text"
                            placeholder="Cari nama siswa di hari ini..."
                            value={auditSearch}
                            onChange={e => setAuditSearch(e.target.value)}
                            className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      )}

                      {/* Student Rows */}
                      <div className="p-4 overflow-y-auto custom-scrollbar flex-1 space-y-2.5">
                        {currentActiveDay.missingCount === 0 ? (
                          <div className="flex flex-col items-center justify-center py-16 text-center">
                            <div className="w-14 h-14 bg-emerald-50 text-emerald-600 rounded-2xl flex items-center justify-center text-3xl mb-3">
                              🎉
                            </div>
                            <h5 className="font-bold text-sm text-slate-800">Presensi Hari Ini Sudah Lengkap!</h5>
                            <p className="text-xs text-slate-400 mt-1 max-w-xs">
                              Seluruh siswa ({currentActiveDay.totalStudents} siswa) sudah memiliki catatan kehadiran pada {currentActiveDay.formattedDate}.
                            </p>
                          </div>
                        ) : currentMissingStudents.length === 0 ? (
                          <div className="py-8 text-center text-xs text-slate-400">
                            Tidak ditemukan siswa dengan nama "{auditSearch}" yang bolong.
                          </div>
                        ) : (
                          currentMissingStudents.map((s, idx) => {
                            const isCellSaving = auditSavingCell === `${s.nisn}-${currentActiveDay.date}`

                            return (
                              <div
                                key={s.nisn || idx}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-slate-50 transition-all"
                              >
                                <div className="flex items-center gap-3">
                                  <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-700 font-bold text-xs flex items-center justify-center shrink-0">
                                    {s.nama_lengkap.charAt(0)}
                                  </div>
                                  <div>
                                    <p className="text-xs font-bold text-slate-800">{s.nama_lengkap}</p>
                                    <p className="text-[10px] text-slate-400 font-mono">NISN: {s.nisn} • Kelas: {s.kelas}</p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                                  <span className="text-[10px] text-slate-400 font-bold uppercase mr-1">Input:</span>
                                  <button
                                    onClick={() => handleFillAuditPresensi(s, currentActiveDay.date, 'H')}
                                    disabled={isCellSaving}
                                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all disabled:opacity-50"
                                    title="Hadir"
                                  >
                                    H
                                  </button>
                                  <button
                                    onClick={() => handleFillAuditPresensi(s, currentActiveDay.date, 'T')}
                                    disabled={isCellSaving}
                                    className="px-2.5 py-1 bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold rounded-lg shadow-sm transition-all disabled:opacity-50"
                                    title="Terlambat"
                                  >
                                    T
                                  </button>
                                  <button
                                    onClick={() => handleFillAuditPresensi(s, currentActiveDay.date, 'S')}
                                    disabled={isCellSaving}
                                    className="px-2.5 py-1 bg-blue-500 hover:bg-blue-600 text-white text-xs font-bold rounded-lg shadow-sm transition-all disabled:opacity-50"
                                    title="Sakit"
                                  >
                                    S
                                  </button>
                                  <button
                                    onClick={() => handleFillAuditPresensi(s, currentActiveDay.date, 'I')}
                                    disabled={isCellSaving}
                                    className="px-2.5 py-1 bg-purple-500 hover:bg-purple-600 text-white text-xs font-bold rounded-lg shadow-sm transition-all disabled:opacity-50"
                                    title="Izin"
                                  >
                                    I
                                  </button>
                                  <button
                                    onClick={() => handleFillAuditPresensi(s, currentActiveDay.date, 'A')}
                                    disabled={isCellSaving}
                                    className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm transition-all disabled:opacity-50"
                                    title="Alpa"
                                  >
                                    A
                                  </button>
                                </div>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </>
                  ) : auditLoading ? (
                    <div className="flex-1 flex flex-col items-center justify-center p-10 text-slate-500 gap-3">
                      <div className="w-7 h-7 border-2 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
                      <p className="text-xs font-semibold">Sedang memindai data presensi seluruh hari efektif...</p>
                    </div>
                  ) : (
                    <div className="flex-1 flex items-center justify-center p-8 text-slate-400 text-xs font-medium">
                      Pilih salah satu tanggal aktif di sebelah kiri untuk melihat siswa yang belum diabsen.
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
                <span className="text-[11px] text-slate-500">
                  Data otomatis tersimpan atas nama <strong className="text-slate-700">{session?.nama_lengkap || session?.nama_guru || 'Petugas'}</strong>.
                </span>
                <button
                  onClick={() => setShowAuditModal(false)}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition-colors cursor-pointer"
                >
                  Selesai
                </button>
              </div>
            </div>
          </div>
        )
      })(), document.body)}

      <div className={`flex-1 min-h-0 flex flex-col rounded-2xl border overflow-hidden ${isDark ? 'bg-[#202020] border-slate-700/80' : 'bg-white border-slate-200'}`}>
        {/* BARIS 1 (KONTROL UTAMA RINGKAS): Masuk/Pulang + Dropdown Kelas + Tanggal + 1 Menu Aksi */}
        <div className={`shrink-0 border-b px-3 py-2.5 space-y-2 ${isDark ? 'bg-[#1a1a1a] border-slate-700/80' : 'bg-white border-slate-200'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Kiri: Toggle Masuk/Pulang + Dropdown Kelas */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {viewMode === 'daily' && (
                <div className={`p-0.5 rounded-xl flex gap-0.5 ${isDark ? 'bg-[#252525]' : 'bg-slate-100'}`}>
                  <button
                    type="button"
                    onClick={() => setActiveTipe('masuk')}
                    style={activeTipe === 'masuk'
                      ? (isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' })
                      : undefined}
                    className={`px-2.5 py-1.5 text-xs font-extrabold rounded-lg transition cursor-pointer ${activeTipe === 'masuk' ? 'shadow-xs' : (isDark ? 'text-slate-400' : 'text-slate-600')
                      }`}
                  >
                    Masuk
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTipe('pulang')}
                    style={activeTipe === 'pulang'
                      ? (isDark ? { backgroundColor: '#472614', color: '#FB923C' } : { backgroundColor: '#FF9248', color: '#0F172A' })
                      : undefined}
                    className={`px-2.5 py-1.5 text-xs font-extrabold rounded-lg transition cursor-pointer ${activeTipe === 'pulang' ? 'shadow-xs' : (isDark ? 'text-slate-400' : 'text-slate-600')
                      }`}
                  >
                    Pulang
                  </button>
                </div>
              )}

              {/* Dropdown Kelas (Menggantikan 14 pill kelas berjejer!) */}
              <div
                style={selectedKelas !== 'Semua Siswa'
                  ? (isDark ? { backgroundColor: '#2F224B', color: '#C4B5FD' } : { backgroundColor: '#C4A5FF', color: '#0F172A' })
                  : undefined}
                className={`flex items-center px-2.5 py-1.5 rounded-xl text-xs font-extrabold ${selectedKelas !== 'Semua Siswa'
                  ? 'shadow-xs'
                  : (isDark ? 'bg-[#252525] border border-slate-700 text-[#F9F7F7]' : 'bg-slate-100 border border-slate-200 text-[#0F172A]')
                  }`}
              >
                <select
                  value={selectedKelas}
                  onChange={(e) => loadKelasDetail(e.target.value)}
                  className="bg-transparent outline-none cursor-pointer text-xs font-extrabold max-w-[130px] sm:max-w-none"
                >
                  {semuaKelas.map(c => {
                    const isSemua = c === 'Semua Siswa'
                    const total = isSemua ? semuaSiswa.length : semuaSiswa.filter(s => s.kelas === c).length
                    const reported = isSemua
                      ? presensiHariIni.filter(p => p.tipe === activeTipe || (!p.tipe && activeTipe === 'masuk')).length
                      : presensiHariIni.filter(p => p.kelas === c && (p.tipe === activeTipe || (!p.tipe && activeTipe === 'masuk'))).length
                    const pct = total > 0 ? Math.round((reported / total) * 100) : 0
                    const dot = pct === 0 ? '🔴' : pct < 100 ? '🟡' : '🟢'
                    return (
                      <option key={c} value={c} className="text-slate-900">
                        {dot} {isSemua ? `Semua (${total})` : `${c} (${reported}/${total})`}
                      </option>
                    )
                  })}
                </select>
              </div>
            </div>

            {/* Kanan: Tanggal + Autosave dot + 1 Tombol Menu Aksi */}
            <div className="flex items-center gap-1.5 ml-auto">
              <input
                type="date"
                value={tanggal}
                onChange={(e) => setTanggal(e.target.value)}
                className={`px-2 py-1.5 border rounded-xl text-xs font-extrabold outline-none cursor-pointer ${isDark ? 'bg-[#252525] border-slate-700 text-[#F9F7F7]' : 'bg-slate-50 border-slate-200 text-[#0F172A]'
                  }`}
              />

              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${isSaving ? 'bg-[#FFD166] animate-ping' : 'bg-[#7AE582]'}`}
                title={isSaving ? 'Menyimpan...' : 'Autosave aktif'}
              />

              {/* 1 Consolidated Menu Aksi Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowPiketMenu(prev => !prev)}
                  style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                  className="relative px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1 shadow-xs hover:brightness-95 transition cursor-pointer"
                >
                  <span>Aksi</span>
                  {isAdminOrPiket && incompleteDays.length > 0 && (
                    <span className="w-2 h-2 rounded-full bg-[#E94560] shrink-0" />
                  )}
                  <svg className={`w-3.5 h-3.5 transition-transform ${showPiketMenu ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>

                {showPiketMenu && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowPiketMenu(false)} />
                    <div className={`absolute right-0 mt-2 w-64 rounded-2xl border shadow-2xl p-2 z-40 space-y-1 animate-fade-in ${isDark ? 'bg-[#252525] border-slate-700 text-[#F9F7F7]' : 'bg-white border-slate-200 text-[#0F172A]'}`}>
                      {/* Grup 1: Tampilan & Tools */}
                      <p className={`px-2 pt-0.5 pb-1 text-[10px] font-black uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>Alat &amp; Laporan</p>
                      <button
                        type="button"
                        onClick={() => { setShowPiketMenu(false); setViewMode(prev => prev === 'daily' ? 'matrix' : 'daily') }}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${isDark ? 'hover:bg-[#333]' : 'hover:bg-slate-100'}`}
                      >
                        <span>📊 {viewMode === 'matrix' ? 'Kembali ke Mode Harian' : 'Matriks Bulanan'}</span>
                      </button>
                      {isAdminOrPiket && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowPiketMenu(false)
                            setAuditKelasFilter(selectedKelas || 'Semua Siswa')
                            setShowAuditModal(true)
                            if (auditDaysData.length === 0) runAuditPresensi()
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${isDark ? 'hover:bg-[#333]' : 'hover:bg-slate-100'}`}
                        >
                          <span>🔍 Cek Hari Bolong</span>
                          {incompleteDays.length > 0 && (
                            <span style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="px-1.5 py-0.5 rounded-full text-[10px] font-black">
                              {incompleteDays.length}
                            </span>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => { setShowPiketMenu(false); setShowExportKontakModal(true) }}
                        className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${isDark ? 'hover:bg-[#333]' : 'hover:bg-slate-100'}`}
                      >
                        <span>📥 Unduh Kontak Siswa/Ortu</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setShowPiketMenu(false); setShowSettingsModal(true) }}
                        className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${isDark ? 'hover:bg-[#333]' : 'hover:bg-slate-100'}`}
                      >
                        <span>⚙️ Pengaturan Jam &amp; WA</span>
                      </button>
                      {toggleFullScreen && (
                        <button
                          type="button"
                          onClick={() => { setShowPiketMenu(false); toggleFullScreen() }}
                          className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${isDark ? 'hover:bg-[#333]' : 'hover:bg-slate-100'}`}
                        >
                          <span>⛶ {isFullScreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}</span>
                        </button>
                      )}

                      {/* Grup 2: Set Status Massal */}
                      {viewMode === 'daily' && sesiAktif && (
                        <>
                          <div className={`my-1 border-t ${isDark ? 'border-slate-700' : 'border-slate-100'}`} />
                          <p className={`px-2 pt-0.5 pb-1 text-[10px] font-black uppercase tracking-wider ${isDark ? 'text-slate-400' : 'text-slate-400'}`}>Set Massal ({selectedKelas})</p>
                          <div className="grid grid-cols-3 gap-1 px-1">
                            {(activeTipe === 'masuk'
                              ? [
                                { k: 'H', l: 'Hadir', bg: isDark ? '#163D3B' : '#7AE582', fg: isDark ? '#5EEAD4' : '#0F172A' },
                                { k: 'T', l: 'Telat', bg: isDark ? '#453314' : '#FFD166', fg: isDark ? '#FCD34D' : '#0F172A' },
                                { k: 'S', l: 'Sakit', bg: isDark ? '#163447' : '#7CD4FD', fg: isDark ? '#7DD3FC' : '#0F172A' },
                                { k: 'I', l: 'Izin', bg: isDark ? '#2F224B' : '#C4A5FF', fg: isDark ? '#C4B5FD' : '#0F172A' },
                                { k: 'A', l: 'Alpa', bg: '#E94560', fg: '#F9F7F7' },
                                { k: 'kosong', l: 'Kosong', bg: isDark ? '#333' : '#E2E8F0', fg: isDark ? '#F9F7F7' : '#0F172A' }
                              ]
                              : [
                                { k: 'P', l: 'Pulang', bg: isDark ? '#163447' : '#7CD4FD', fg: isDark ? '#7DD3FC' : '#0F172A' },
                                { k: 'S', l: 'Sakit', bg: isDark ? '#163447' : '#7CD4FD', fg: isDark ? '#7DD3FC' : '#0F172A' },
                                { k: 'I', l: 'Izin', bg: isDark ? '#2F224B' : '#C4A5FF', fg: isDark ? '#C4B5FD' : '#0F172A' },
                                { k: 'A', l: 'Alpa', bg: '#E94560', fg: '#F9F7F7' },
                                { k: 'kosong', l: 'Kosong', bg: isDark ? '#333' : '#E2E8F0', fg: isDark ? '#F9F7F7' : '#0F172A' }
                              ]
                            ).map(item => (
                              <button
                                key={item.k}
                                type="button"
                                onClick={() => { setShowPiketMenu(false); handleBulkPresensi(item.k) }}
                                style={{ backgroundColor: item.bg, color: item.fg }}
                                className="py-1.5 rounded-lg text-[11px] font-black hover:brightness-95 transition cursor-pointer"
                              >
                                {item.l}
                              </button>
                            ))}
                          </div>
                        </>
                      )}

                      {/* Grup 3: Lapor WA & Sesi */}
                      {viewMode === 'daily' && (
                        <>
                          <div className={`my-1 border-t ${isDark ? 'border-slate-700' : 'border-slate-100'}`} />
                          <div className="grid grid-cols-2 gap-1 px-1">
                            <button
                              type="button"
                              onClick={() => { setShowPiketMenu(false); generateWA(false) }}
                              style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                              className="py-1.5 px-2 rounded-lg text-[11px] font-black hover:brightness-95 cursor-pointer"
                            >
                              💬 Lapor Kelas
                            </button>
                            <button
                              type="button"
                              onClick={() => { setShowPiketMenu(false); generateWA(true) }}
                              style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                              className="py-1.5 px-2 rounded-lg text-[11px] font-black hover:brightness-95 cursor-pointer"
                            >
                              💬 Lapor Semua
                            </button>
                          </div>
                          <div className="px-1 pt-1">
                            {sesiAktif ? (
                              <button
                                type="button"
                                onClick={() => { setShowPiketMenu(false); handleAkhiriSesi() }}
                                style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                                className="w-full py-1.5 rounded-lg text-[11px] font-black hover:brightness-95 cursor-pointer"
                              >
                                🛑 Selesaikan Sesi Hari Ini
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => { setShowPiketMenu(false); handleMulaiSesi() }}
                                style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                                className="w-full py-1.5 rounded-lg text-[11px] font-black hover:brightness-95 cursor-pointer"
                              >
                                ▶️ Lanjutkan Sesi
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* BARIS 2 (CARI + METODE + PILL STATUS SOLID PEKAT 1 BARIS) */}
          {viewMode === 'daily' && (sesiAktif || presensiHariIni.length > 0) && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    type="text"
                    placeholder="Cari nama siswa / NISN..."
                    value={searchDetail}
                    onChange={e => setSearchDetail(e.target.value)}
                    className={`w-full pl-3 pr-7 py-1.5 border rounded-xl text-xs font-semibold outline-none ${isDark ? 'bg-[#252525] border-slate-700 text-[#F9F7F7] placeholder-slate-500' : 'bg-slate-50 border-slate-200 text-[#0F172A] placeholder-slate-400'
                      }`}
                  />
                  {searchDetail && (
                    <button type="button" onClick={() => setSearchDetail('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold cursor-pointer">✕</button>
                  )}
                </div>

                {/* Dropdown Metode Ringkas */}
                <select
                  value={metodeFilter}
                  onChange={(e) => setMetodeFilter(e.target.value)}
                  style={metodeFilter !== 'all'
                    ? (isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' })
                    : undefined}
                  className={`px-2 py-1.5 rounded-xl text-xs font-extrabold outline-none cursor-pointer shrink-0 ${metodeFilter !== 'all'
                    ? 'shadow-xs'
                    : (isDark ? 'bg-[#252525] border border-slate-700 text-slate-200' : 'bg-slate-100 border border-slate-200 text-[#0F172A]')
                    }`}
                  title="Filter Metode Presensi"
                >
                  <option value="all" className="text-slate-900">Semua Metode</option>
                  <option value="gps" className="text-slate-900">📍 GPS ({metodeCounts.gps})</option>
                  <option value="qr" className="text-slate-900">📷 QR ({metodeCounts.qr})</option>
                  <option value="piket" className="text-slate-900">👮 Piket ({metodeCounts.piket})</option>
                </select>
              </div>

              {/* Pill Filter Status 1 Baris Horizontal Solid Pekat */}
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide pb-0.5">
                {[
                  { k: 'all', l: `Semua ${statusCounts.all}`, bg: isDark ? '#163447' : '#7CD4FD', fg: isDark ? '#7DD3FC' : '#0F172A' },
                  { k: 'H', l: `H ${statusCounts.H}`, bg: isDark ? '#163D3B' : '#7AE582', fg: isDark ? '#5EEAD4' : '#0F172A' },
                  { k: 'T', l: `T ${statusCounts.T}`, bg: isDark ? '#453314' : '#FFD166', fg: isDark ? '#FCD34D' : '#0F172A' },
                  { k: 'S', l: `S ${statusCounts.S}`, bg: isDark ? '#163447' : '#7CD4FD', fg: isDark ? '#7DD3FC' : '#0F172A' },
                  { k: 'I', l: `I ${statusCounts.I}`, bg: isDark ? '#2F224B' : '#C4A5FF', fg: isDark ? '#C4B5FD' : '#0F172A' },
                  { k: 'A', l: `A ${statusCounts.A}`, bg: '#E94560', fg: '#F9F7F7' },
                  { k: 'belum', l: `Belum ${statusCounts.belum}`, bg: isDark ? '#333' : '#CBD5E1', fg: isDark ? '#F9F7F7' : '#0F172A' },
                  { k: 'kendala', l: `🚨 ${statusCounts.kendala}`, bg: isDark ? '#472614' : '#FF9248', fg: isDark ? '#FB923C' : '#0F172A' }
                ].map(pill => {
                  const isActive = statusFilter === pill.k
                  return (
                    <button
                      key={pill.k}
                      type="button"
                      onClick={() => setStatusFilter(pill.k)}
                      style={isActive ? { backgroundColor: pill.bg, color: pill.fg } : undefined}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-black whitespace-nowrap shrink-0 transition cursor-pointer ${isActive
                        ? (isDark ? 'ring-1 ring-white shadow-xs' : 'ring-1 ring-[#0F172A] shadow-xs')
                        : (isDark ? 'bg-[#252525] text-slate-300 hover:bg-[#303030]' : 'bg-slate-100 text-slate-700 hover:bg-slate-200')
                        }`}
                    >
                      {pill.l}
                    </button>
                  )
                })}
              </div>

              {/* 1 Bar Aksi Cepat Penting (hanya muncul saat diperlukan!) */}
              {((statusFilter === 'belum' || statusFilter === 'all') && statusCounts.belumTanpaLaporan > 0) && (
                <button
                  type="button"
                  onClick={() => setShowBulkPenaltyModal(true)}
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                  className="w-full py-1.5 px-3 rounded-xl text-xs font-black flex items-center justify-between shadow-xs hover:brightness-95 transition cursor-pointer"
                >
                  <span>⚠️ {statusCounts.belumTanpaLaporan} Belum Presensi</span>
                  <span className="px-2 py-0.5 rounded-lg bg-black/20 text-[10px]">Set Hadir &amp; Kurangi Poin →</span>
                </button>
              )}

              {statusFilter === 'kendala' && statusCounts.kendalaPending > 0 && (
                <button
                  type="button"
                  onClick={handleSetHadirSemuaKendala}
                  style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="w-full py-1.5 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-xs hover:brightness-95 transition cursor-pointer"
                >
                  <span>✅ Set Hadir Semua Kendala ({statusCounts.kendalaPending})</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Detail Area */}
        {viewMode === 'matrix' ? (
          <div className="flex-1 overflow-y-auto p-4 custom-scrollbar">
            <PresensiMatriksRekapSection
              session={session}
              activeTa={activeTa}
              initialKelas={selectedKelas === 'Semua Siswa' || selectedKelas === 'Semua Kelas' ? '' : selectedKelas}
              onDataChanged={() => latestFetchRef.current?.(true)}
            />
          </div>
        ) : selectedKelas ? (
          <div className="flex-1 flex flex-col min-h-0">
            {!sesiAktif && presensiHariIni.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
                {isHariAktifHariIni ? (
                  isSebelumMulai ? (
                    <>
                      <div style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }} className="w-14 h-14 rounded-2xl flex items-center justify-center mb-3 shadow-xs">
                        <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                      </div>
                      <h3 className={`text-base font-black mb-1 ${isDark ? 'text-[#F9F7F7]' : 'text-[#0F172A]'}`}>Presensi Belum Mulai</h3>
                      <p className={`text-xs mb-5 max-w-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Dijadwalkan pukul <strong>{jamMulaiPresensi}</strong>.</p>
                      <button onClick={handleMulaiSesi} disabled={isSaving} style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }} className="px-5 py-2.5 text-xs font-black rounded-xl shadow-xs cursor-pointer">
                        {isSaving ? 'Memulai...' : 'Mulai Presensi Manual'}
                      </button>
                    </>
                  ) : (
                    <>
                      <div style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }} className="w-14 h-14 rounded-2xl flex items-center justify-center mb-3 shadow-xs">
                        <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.4"><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6m0 0v6m0-6h6m-6 0H6" /></svg>
                      </div>
                      <h3 className={`text-base font-black mb-1 ${isDark ? 'text-[#F9F7F7]' : 'text-[#0F172A]'}`}>Sesi Presensi Belum Dimulai</h3>
                      <p className={`text-xs mb-5 max-w-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Mulai sesi hari ini agar siswa dapat presensi.</p>
                      <button onClick={handleMulaiSesi} disabled={isSaving} style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }} className="px-5 py-2.5 text-xs font-black rounded-xl shadow-xs cursor-pointer">
                        {isSaving ? 'Memulai...' : 'Mulai Presensi Hari Ini'}
                      </button>
                    </>
                  )
                ) : (
                  <>
                    <div style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }} className="w-14 h-14 rounded-2xl flex items-center justify-center mb-3 shadow-xs">
                      <span className="text-2xl select-none">🏖️</span>
                    </div>
                    <h3 className={`text-base font-black mb-1 ${isDark ? 'text-[#F9F7F7]' : 'text-[#0F172A]'}`}>Hari Bebas Presensi</h3>
                    <p className={`text-xs mb-5 max-w-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Presensi otomatis tidak dijadwalkan hari ini.</p>
                    <button onClick={handleMulaiSesi} disabled={isSaving} style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }} className="px-5 py-2.5 text-xs font-black rounded-xl shadow-xs cursor-pointer">
                      {isSaving ? 'Memulai...' : 'Mulai Presensi Manual'}
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="flex-1 flex flex-col min-h-0 animate-fade-in">
                <div className="flex-1 overflow-y-auto custom-scrollbar">
                  {!sesiAktif && (
                    <div
                      style={isEditLocked
                        ? (isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' })
                        : (isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' })}
                      className="px-3 py-2.5 mx-2.5 mt-2.5 md:mx-4 md:mt-3 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-base shrink-0">{isEditLocked ? '🔒' : '🔓'}</span>
                        <h4 className="font-black text-xs sm:text-sm truncate">
                          {isEditLocked ? 'Sesi Presensi Selesai (Terkunci)' : 'Akses Edit Dibuka'}
                        </h4>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        {isEditLocked ? (
                          <button
                            type="button"
                            onClick={handleRequestUnlock}
                            style={isDark ? { backgroundColor: '#0F172A', color: '#FCD34D' } : { backgroundColor: '#0F172A', color: '#F9F7F7' }}
                            className="px-2.5 py-1.5 font-extrabold rounded-xl text-[11px] hover:brightness-95 transition flex items-center gap-1 cursor-pointer"
                          >
                            <span>🔓 Buka Kunci</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setIsUnlocked(false)}
                            style={{ backgroundColor: '#0F172A', color: '#F9F7F7' }}
                            className="px-2.5 py-1.5 font-extrabold rounded-xl text-[11px] hover:brightness-95 transition cursor-pointer"
                          >
                            🔒 Kunci
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleMulaiSesi}
                          style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                          className="px-2.5 py-1.5 font-extrabold rounded-xl text-[11px] hover:brightness-95 transition cursor-pointer"
                        >
                          Lanjutkan
                        </button>
                        <button
                          type="button"
                          onClick={handleBatalkanPresensi}
                          style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                          className="px-2.5 py-1.5 font-extrabold rounded-xl text-[11px] hover:brightness-95 transition cursor-pointer"
                        >
                          Batalkan
                        </button>
                      </div>
                    </div>
                  )}
                  {/* MOBILE VIEW: Kartu Siswa 2 Baris Ramah Jempol (5 Tombol H/T/S/I/A Sejajar Penuh, Tanpa Scroll Samping!) */}
                  <div className="block md:hidden p-2.5 space-y-2">
                    {filteredStudents.length === 0 ? (
                      <div className={`py-12 text-center text-xs font-bold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Siswa tidak ditemukan.</div>
                    ) : filteredStudents.map((s) => {
                      const pd = presensiData[s.nisn]?.[activeTipe]
                      const status = pd?.status
                      const m = pd?.metode
                      const k = kendalaMap[s.nisn]
                      const isLocked = isRowLocked(s.nisn, activeTipe)
                      const opts = activeTipe === 'masuk' ? ['H', 'T', 'S', 'I', 'A'] : ['P', 'S', 'I', 'A']
                      const showTimePicker = (activeTipe === 'masuk' && status === 'T') || (activeTipe === 'pulang' && (status === 'P' || status === 'S' || status === 'I'))

                      const solidActiveMap = {
                        H: isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' },
                        T: isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' },
                        S: isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' },
                        I: isDark ? { backgroundColor: '#2F224B', color: '#C4B5FD' } : { backgroundColor: '#C4A5FF', color: '#0F172A' },
                        A: { backgroundColor: '#E94560', color: '#F9F7F7' },
                        P: isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }
                      }

                      return (
                        <div
                          key={s.nisn}
                          className={`p-2.5 rounded-2xl border space-y-2 ${isDark ? 'bg-[#252525] border-slate-700/80' : 'bg-white border-slate-200'}`}
                        >
                          {/* Baris Atas: Avatar + Nama + Metode + LINE */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div
                                style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                                className="w-9 h-9 rounded-full font-black text-xs flex items-center justify-center shrink-0 overflow-hidden relative"
                              >
                                <div className="absolute inset-0 flex items-center justify-center">{getInitials(s.nama_lengkap)}</div>
                                <img
                                  src={`https://res.cloudinary.com/dwyhpysp5/image/upload/c_fill,w_100,h_100/SKL-BM/FOTO_${s.nisn}_${activeTa?.id}`}
                                  alt={s.nama_lengkap}
                                  className="w-full h-full object-cover relative z-10"
                                  onError={(e) => { e.target.style.display = 'none' }}
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className={`font-extrabold text-xs truncate ${isDark ? 'text-[#F9F7F7]' : 'text-[#0F172A]'}`}>
                                  {s.nama_lengkap}
                                </p>
                                <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                  {s.kelas && (
                                    <span
                                      style={isDark ? { backgroundColor: '#2F224B', color: '#C4B5FD' } : { backgroundColor: '#C4A5FF', color: '#0F172A' }}
                                      className="px-1.5 py-0.2 rounded text-[9px] font-black"
                                    >
                                      {s.kelas}
                                    </span>
                                  )}
                                  {m === 'geofence' && (
                                    <span style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }} className="px-1.5 py-0.2 rounded text-[9px] font-black">📍 GPS</span>
                                  )}
                                  {m === 'qr_scan' && (
                                    <span style={isDark ? { backgroundColor: '#2F224B', color: '#C4B5FD' } : { backgroundColor: '#C4A5FF', color: '#0F172A' }} className="px-1.5 py-0.2 rounded text-[9px] font-black">📷 QR</span>
                                  )}
                                  {(m === 'manual_piket' || m === 'manual' || m === 'manual_walikelas' || m === 'susulan_piket') && (
                                    <span style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }} className="px-1.5 py-0.2 rounded text-[9px] font-black">👮 Piket</span>
                                  )}
                                  {showTimePicker && (
                                    <input
                                      type="time"
                                      value={pd?.time || ''}
                                      onChange={(e) => handleTimeChange(s.nisn, e.target.value)}
                                      disabled={isLocked}
                                      className={`px-1.5 py-0.2 text-[10px] font-mono font-bold border rounded-md outline-none ${isDark ? 'bg-[#1a1a1a] border-slate-600 text-[#F9F7F7]' : 'bg-slate-50 border-slate-300 text-[#0F172A]'}`}
                                    />
                                  )}
                                </div>
                              </div>
                            </div>

                            {status && (
                              <button
                                type="button"
                                onClick={() => handleKirimNotifLineSiswa(s)}
                                disabled={sendingLineNisn === s.nisn}
                                style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                                className="px-2.5 py-1 rounded-xl text-[10px] font-black shrink-0 shadow-xs active:scale-95 disabled:opacity-50 cursor-pointer"
                                title="Kirim kartu notifikasi LINE"
                              >
                                {sendingLineNisn === s.nisn ? '...' : '📱 LINE'}
                              </button>
                            )}
                          </div>

                          {/* Kendala Bar jika ada */}
                          {k && (
                            <div
                              style={isDark ? { backgroundColor: '#472614', color: '#FB923C' } : { backgroundColor: '#FF9248', color: '#0F172A' }}
                              className="px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-[10px] font-bold"
                            >
                              <span className="truncate">🚨 {k.deskripsi || 'Lapor Kendala'}</span>
                              <div className="flex items-center gap-1 shrink-0">
                                {k.bukti_url && (
                                  <button type="button" onClick={() => setLightboxKendalaImg(k.bukti_url)} className="px-1.5 py-0.5 rounded bg-black/15 font-black cursor-pointer">Foto</button>
                                )}
                                {k.status === 'pending' && (
                                  <>
                                    <button type="button" onClick={() => handleSetHadirKendala(s, k)} style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-1.5 py-0.5 rounded font-black cursor-pointer">✓ ACC</button>
                                    <button type="button" onClick={() => handleTolakKendala(k)} style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="px-1.5 py-0.5 rounded font-black cursor-pointer">✕</button>
                                  </>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Baris Bawah: 5 Tombol H/T/S/I/A Sejajar Penuh */}
                          <div className={`grid gap-1.5 ${opts.length === 5 ? 'grid-cols-5' : 'grid-cols-4'}`}>
                            {opts.map(opt => {
                              const isActive = status === opt
                              return (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => handleStatusChange(s.nisn, opt)}
                                  disabled={isLocked}
                                  style={isActive ? solidActiveMap[opt] : undefined}
                                  className={`py-2 rounded-xl text-xs font-black transition active:scale-95 cursor-pointer ${isActive
                                    ? 'shadow-xs'
                                    : (isDark ? 'bg-[#1a1a1a] text-slate-400 hover:bg-[#303030]' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')
                                    } ${isLocked ? 'opacity-50 cursor-not-allowed' : ''}`}
                                >
                                  {opt}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* DESKTOP VIEW: Tabel Solid Pekat */}
                  <table className="hidden md:table w-full text-left text-sm whitespace-nowrap">
                    <thead className={`sticky top-0 z-10 border-b text-xs ${isDark ? 'bg-[#1a1a1a] border-slate-700 text-slate-300' : 'bg-slate-100 border-slate-200 text-[#0F172A]'}`}>
                      <tr>
                        <th className="px-5 py-3 font-extrabold w-12 text-center">No</th>
                        <th className="px-5 py-3 font-extrabold">Nama Siswa</th>
                        <th className="px-5 py-3 font-extrabold">NISN</th>
                        <th className="px-5 py-3 font-extrabold text-center">Status Kehadiran (Pilih)</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                      {filteredStudents.length === 0 ? (
                        <tr><td colSpan="4" className="px-6 py-12 text-center text-slate-500 text-sm">Siswa tidak ditemukan.</td></tr>
                      ) : filteredStudents.map((s, idx) => (
                        <tr key={s.nisn} className={`transition-colors ${isDark ? 'hover:bg-[#262626] bg-[#202020]' : 'hover:bg-slate-50 bg-white'}`}>
                          <td className={`px-5 py-3 text-center font-bold text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{idx + 1}</td>
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-3">
                              <div
                                style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                                className="w-9 h-9 rounded-full font-black text-xs flex items-center justify-center shrink-0 overflow-hidden relative"
                              >
                                <div className="absolute inset-0 flex items-center justify-center">
                                  {getInitials(s.nama_lengkap)}
                                </div>
                                <img
                                  src={`https://res.cloudinary.com/dwyhpysp5/image/upload/c_fill,w_100,h_100/SKL-BM/FOTO_${s.nisn}_${activeTa?.id}`}
                                  alt={s.nama_lengkap}
                                  className="w-full h-full object-cover relative z-10"
                                  onError={(e) => {
                                    e.target.style.display = 'none';
                                  }}
                                />
                              </div>
                              <div className="flex flex-col">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className={`font-extrabold ${isDark ? 'text-[#F9F7F7]' : 'text-[#0F172A]'}`}>{s.nama_lengkap}</span>
                                  {kendalaMap[s.nisn] && (
                                    <span
                                      style={
                                        kendalaMap[s.nisn].status === 'disetujui'
                                          ? (isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' })
                                          : kendalaMap[s.nisn].status === 'ditolak'
                                            ? { backgroundColor: '#E94560', color: '#F9F7F7' }
                                            : (isDark ? { backgroundColor: '#472614', color: '#FB923C' } : { backgroundColor: '#FF9248', color: '#0F172A' })
                                      }
                                      className="px-2 py-0.5 rounded-full text-[9px] font-black"
                                      title={kendalaMap[s.nisn].deskripsi}
                                    >
                                      🚨 {kendalaMap[s.nisn].status === 'disetujui' ? 'Disetujui' : kendalaMap[s.nisn].status === 'ditolak' ? 'Ditolak' : 'Lapor Kendala'}
                                    </span>
                                  )}
                                </div>
                                {kendalaMap[s.nisn]?.deskripsi && (
                                  <span className="text-[11px] text-slate-400 italic truncate max-w-xs" title={kendalaMap[s.nisn].deskripsi}>
                                    &ldquo;{kendalaMap[s.nisn].deskripsi}&rdquo;
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className={`px-5 py-3 font-mono font-semibold text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{s.nisn}</td>

                          <td className="px-5 py-2.5">
                            <div className="flex justify-center relative">
                              <div className="flex items-center gap-1.5 w-[380px]">
                                {((activeTipe === 'masuk') ? ['H', 'T', 'S', 'I', 'A'] : ['P', 'S', 'I', 'A']).map(opt => {
                                  const pd = presensiData[s.nisn]?.[activeTipe]
                                  const isActive = pd?.status === opt
                                  const isLocked = isRowLocked(s.nisn, activeTipe)
                                  const activeStyle = {
                                    H: isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' },
                                    T: isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' },
                                    S: isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' },
                                    I: isDark ? { backgroundColor: '#2F224B', color: '#C4B5FD' } : { backgroundColor: '#C4A5FF', color: '#0F172A' },
                                    A: { backgroundColor: '#E94560', color: '#F9F7F7' },
                                    P: isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }
                                  }[opt]

                                  return (
                                    <button
                                      key={opt}
                                      onClick={() => handleStatusChange(s.nisn, opt)}
                                      disabled={isLocked}
                                      style={isActive ? activeStyle : undefined}
                                      className={`w-9 h-8 rounded-xl text-xs font-black transition-all shrink-0 cursor-pointer ${isActive
                                        ? 'shadow-xs scale-[1.03]'
                                        : (isDark ? 'bg-[#2a2a2a] text-slate-400 hover:bg-[#353535]' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')
                                        } ${isLocked ? 'opacity-60 cursor-not-allowed' : ''}`}
                                    >
                                      {opt}
                                    </button>
                                  )
                                })}
                                {(() => {
                                  const status = presensiData[s.nisn]?.[activeTipe]?.status
                                  const showTimePicker = (activeTipe === 'masuk' && status === 'T') ||
                                    (activeTipe === 'pulang' && (status === 'P' || status === 'S' || status === 'I'))
                                  if (!showTimePicker) return null
                                  return (
                                    <input
                                      type="time"
                                      value={presensiData[s.nisn]?.[activeTipe]?.time || ''}
                                      onChange={(e) => handleTimeChange(s.nisn, e.target.value)}
                                      disabled={isRowLocked(s.nisn, activeTipe)}
                                      className={`ml-1.5 px-2 py-1 text-xs border rounded-xl font-mono font-bold outline-none w-24 shrink-0 disabled:opacity-60 ${isDark ? 'bg-[#1a1a1a] border-slate-700 text-[#F9F7F7]' : 'bg-slate-50 border-slate-200 text-[#0F172A]'}`}
                                    />
                                  )
                                })()}
                                {/* Badge Indikator Metode Presensi (Solid Pekat) */}
                                {(() => {
                                  const m = presensiData[s.nisn]?.[activeTipe]?.metode
                                  const rec = presensiHariIni.find(r => r.siswa_nisn === s.nisn && (r.tipe === activeTipe || (!r.tipe && activeTipe === 'masuk')))
                                  const coords = rec?.keterangan
                                  const isCoords = coords && /^(-?\d+(\.\d+)?),\s*(-?\d+(\.\d+)?)$/.test(String(coords).trim())

                                  if (m === 'qr_scan') {
                                    return (
                                      <span style={isDark ? { backgroundColor: '#2F224B', color: '#C4B5FD' } : { backgroundColor: '#C4A5FF', color: '#0F172A' }} className="ml-1.5 px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0">
                                        📷 QR
                                      </span>
                                    )
                                  }
                                  if (m === 'geofence' || isCoords) {
                                    return isCoords ? (
                                      <a
                                        href={`https://www.google.com/maps?q=${String(coords).trim()}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                                        className="ml-1.5 px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0 hover:brightness-95"
                                        title="Buka Google Maps"
                                      >
                                        📍 GPS
                                      </a>
                                    ) : (
                                      <span style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }} className="ml-1.5 px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0">
                                        📍 GPS
                                      </span>
                                    )
                                  }
                                  if (m === 'manual_piket' || m === 'manual' || m === 'manual_walikelas' || m === 'susulan_piket') {
                                    return (
                                      <span style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }} className="ml-1.5 px-2 py-0.5 rounded-lg text-[10px] font-black shrink-0">
                                        👮 Piket
                                      </span>
                                    )
                                  }
                                  return null
                                })()}

                                {/* Indikator Laporan Kendala Siswa */}
                                {(() => {
                                  const k = kendalaMap[s.nisn]
                                  if (!k) return null
                                  return (
                                    <div style={isDark ? { backgroundColor: '#472614', color: '#FB923C' } : { backgroundColor: '#FF9248', color: '#0F172A' }} className="ml-1.5 flex items-center gap-1 shrink-0 px-2 py-0.5 rounded-lg text-[10px] font-black">
                                      <span>🚨</span>
                                      {k.bukti_url && (
                                        <button type="button" onClick={() => setLightboxKendalaImg(k.bukti_url)} className="underline cursor-pointer">Foto</button>
                                      )}
                                      {k.status === 'pending' ? (
                                        <>
                                          <button type="button" onClick={() => handleSetHadirKendala(s, k)} style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-1.5 py-0.2 rounded text-[9px] font-black cursor-pointer">✓</button>
                                          <button type="button" onClick={() => handleTolakKendala(k)} style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="px-1.5 py-0.2 rounded text-[9px] font-black cursor-pointer">✕</button>
                                        </>
                                      ) : (
                                        <button type="button" onClick={() => handleHapusKendala(k)} className="opacity-75 hover:opacity-100 text-[9px] cursor-pointer" title="Reset Kendala">✕</button>
                                      )}
                                    </div>
                                  )
                                })()}

                                {!presensiData[s.nisn]?.[activeTipe]?.status ? (
                                  <span className={`ml-1.5 px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${isDark ? 'bg-[#2a2a2a] text-slate-400' : 'bg-slate-100 text-slate-500'}`}>
                                    Belum
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleKirimNotifLineSiswa(s)}
                                    disabled={sendingLineNisn === s.nisn}
                                    style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                                    className="ml-1.5 px-2.5 py-1 rounded-xl text-[10px] font-black transition hover:brightness-95 shrink-0 shadow-xs active:scale-95 disabled:opacity-50 cursor-pointer"
                                    title="Kirim ulang kartu notifikasi LINE ke HP Orang Tua siswa ini"
                                  >
                                    {sendingLineNisn === s.nisn ? '...' : '📱 Kirim LINE'}
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Legenda Bawah Solid Pekat */}
                <div className={`px-3 py-2 border-t shrink-0 flex flex-wrap items-center justify-center gap-3 text-[10px] font-extrabold ${isDark ? 'bg-[#1a1a1a] border-slate-700/80 text-slate-300' : 'bg-slate-50 border-slate-200 text-[#0F172A]'}`}>
                  <span className="flex items-center gap-1"><span style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }} className="w-5 h-5 rounded-md flex items-center justify-center font-black">H</span> Hadir</span>
                  <span className="flex items-center gap-1"><span style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }} className="w-5 h-5 rounded-md flex items-center justify-center font-black">T</span> Terlambat</span>
                  <span className="flex items-center gap-1"><span style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }} className="w-5 h-5 rounded-md flex items-center justify-center font-black">S</span> Sakit</span>
                  <span className="flex items-center gap-1"><span style={isDark ? { backgroundColor: '#2F224B', color: '#C4B5FD' } : { backgroundColor: '#C4A5FF', color: '#0F172A' }} className="w-5 h-5 rounded-md flex items-center justify-center font-black">I</span> Izin</span>
                  <span className="flex items-center gap-1"><span style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="w-5 h-5 rounded-md flex items-center justify-center font-black">A</span> Alpha</span>
                  <span className="flex items-center gap-1"><span style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }} className="w-5 h-5 rounded-md flex items-center justify-center font-black">P</span> Pulang</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-10 text-slate-500">
            <div className="w-20 h-20 bg-slate-50 border border-slate-100 rounded-full flex items-center justify-center mb-6 shadow-sm">
              <svg className="w-10 h-10 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"></path></svg>
            </div>
            <h3 className="text-xl font-bold text-slate-800 mb-2">Belum Ada Kelas yang Dipilih</h3>
          </div>
        )}
      </div>

      <ExportKontakModal
        isOpen={showExportKontakModal}
        onClose={() => setShowExportKontakModal(false)}
        initialKelas={selectedKelas}
        semuaKelas={isWaliOnly ? waliClassesForActiveTa : semuaKelas}
        allowedClasses={isWaliOnly ? waliClassesForActiveTa : null}
        activeTa={activeTa}
        hideGuru={isWaliOnly}
        modalTitle={isWaliOnly ? `Unduh Kontak Siswa & Ortu (${waliClassesForActiveTa.join(', ')})` : undefined}
      />

      {/* Modal Sanksi Kelalaian Presensi (Set Hadir & Kurangkan Poin) */}
      {showBulkPenaltyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col border border-slate-100">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-rose-50 to-amber-50">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-600 text-white flex items-center justify-center font-bold text-xl shadow-xs shadow-rose-200">
                  ⚠️
                </div>
                <div>
                  <h3 className="font-black text-slate-800 text-base">Set Hadir &amp; Sanksi Kelalaian Presensi</h3>
                  <p className="text-[11px] text-slate-500">Siswa belum presensi &amp; tanpa laporan kendala</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkPenaltyModal(false)}
                className="text-slate-400 hover:text-slate-600 p-2 rounded-full hover:bg-white/80 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto custom-scrollbar">
              {/* Ringkasan Konsep */}
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-[11px] text-rose-900 leading-relaxed flex items-start gap-2.5">
                <span className="text-base shrink-0">📌</span>
                <div>
                  <p className="font-bold">Konsep Sanksi Hadir dengan Pengurangan Poin</p>
                  <p className="text-rose-800 mt-0.5">
                    Siswa-siswa ini tetap hadir di sekolah, sehingga status kehadiran mereka di presensi <strong>tetap diatur menjadi HADIR (H)</strong>. Namun karena lalai tidak melakukan presensi mandiri dan tidak mengirim laporan kendala, masing-masing siswa dikenakan <strong>pengurangan poin disiplin</strong>.
                  </p>
                </div>
              </div>

              {/* Jumlah Siswa Target */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between text-xs">
                <span className="text-slate-600 font-medium">Jumlah siswa yang akan disanksi:</span>
                <span className="font-black text-rose-600 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-xl text-xs">
                  {statusCounts.belumTanpaLaporan} Siswa
                </span>
              </div>

              {/* Input Poin */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Jumlah Pengurangan Poin (X Poin) <span className="text-rose-500">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={penaltyPoints}
                    onChange={e => setPenaltyPoints(e.target.value)}
                    className="w-28 text-sm font-bold text-center p-2.5 border border-slate-200 rounded-xl bg-slate-50 text-slate-800 focus:bg-white focus:ring-2 focus:ring-rose-500 outline-none"
                  />
                  <span className="text-xs font-bold text-slate-500">Poin Pelanggaran</span>
                  <div className="flex gap-1 ml-auto">
                    {[5, 10, 15].map(pt => (
                      <button
                        key={pt}
                        type="button"
                        onClick={() => setPenaltyPoints(pt)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${Number(penaltyPoints) === pt ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                      >
                        -{pt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Input Keterangan */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Keterangan Catatan Poin
                </label>
                <input
                  type="text"
                  value={penaltyReason}
                  onChange={e => setPenaltyReason(e.target.value)}
                  placeholder="Alasan pengurangan poin..."
                  className="w-full text-xs p-3 border border-slate-200 rounded-xl bg-slate-50 text-slate-800 focus:bg-white focus:ring-2 focus:ring-rose-500 outline-none"
                />
              </div>

              {/* Daftar Siswa yang Terdampak */}
              <div>
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                  Daftar Siswa ({statusCounts.belumTanpaLaporan} Siswa):
                </p>
                <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-xl bg-slate-50 p-2 space-y-1 text-xs custom-scrollbar">
                  {studentsInClass
                    .filter(s => !presensiData[s.nisn]?.[activeTipe]?.status && (!kendalaMap[s.nisn] || kendalaMap[s.nisn].status === 'ditolak'))
                    .map((s, i) => (
                      <div key={s.nisn} className="flex items-center justify-between bg-white p-1.5 rounded-lg border border-slate-100">
                        <span className="text-slate-700 font-medium">{i + 1}. {s.nama_lengkap}</span>
                        <span className="text-[10px] text-slate-400 font-mono">{s.kelas || selectedKelas}</span>
                      </div>
                    ))}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowBulkPenaltyModal(false)}
                disabled={isProcessingPenalty}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleExecutePenalty}
                disabled={isProcessingPenalty || statusCounts.belumTanpaLaporan === 0}
                className="px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-95 disabled:bg-rose-300 rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
              >
                {isProcessingPenalty ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                    <span>Memproses Sanksi...</span>
                  </>
                ) : (
                  <>
                    <span>⚠️</span>
                    <span>Terapkan: Set Hadir &amp; Kurangkan -{penaltyPoints} Poin</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Lightbox Screenshot Bukti Kendala */}
      {lightboxKendalaImg && (
        <div
          onClick={() => setLightboxKendalaImg(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs animate-fade-in cursor-zoom-out"
        >
          <div className="relative max-w-xl max-h-[90vh] bg-transparent flex flex-col items-center">
            <img
              src={lightboxKendalaImg}
              alt="Perbesar Screenshot Kendala"
              className="max-w-full max-h-[85vh] object-contain rounded-2xl shadow-2xl border border-white/20"
            />
            <p className="text-xs text-white/80 mt-2 font-medium">Klik di mana saja untuk menutup</p>
          </div>
        </div>
      )}

      <style dangerouslySetInnerHTML={{
        __html: `
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background-color: #cbd5e1;
          border-radius: 10px;
        }
        .custom-scrollbar:hover::-webkit-scrollbar-thumb {
          background-color: #94a3b8;
        }
      `}} />
    </div>
  )
}
