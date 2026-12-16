import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../supabaseClient'
import { getTodayWIB, getCurrentTimeWIB } from '../utils/dateUtils'
import { getPortalBaseUrl } from '../utils/urlHelper'
import { fetchHiddenKelasSet, isHiddenKelas } from '../utils/kelasHelper'
import {
  Monitor,
  User,
  Settings,
  QrCode,
  MapPin,
  Bell,
  Users,
  Plus,
  Close,
  ArrowRight,
  Compass,
  Warning,
} from '@coolicons/react'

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

export default function AdminPresensiConfigSection() {
  const [settings, setSettings] = useState({
    qr_interval_detik: '20',
    jam_mulai_presensi: '05:00',
    jam_batas_hadir: '07:00',
    jam_mulai_pulang: '13:00',
    jam_batas_pulang: '18:00',
    jadwal_otomatis_aktif: 'false',
    hari_aktif_presensi: '1,2,3,4,5',
    presensi_masuk_mode: 'qr',
    presensi_qr_aktif: 'true',
    presensi_pulang_aktif: 'false',
    selfie_required: 'true',
    notif_peringatan_aktif: 'true',
    jam_mulai_notif_belum_presensi: '06:40',
    notif_pengingat_interval_menit: '5',
    // Geofencing
    geofence_aktif: 'false',
    geofence_lat: '',
    geofence_lng: '',
    geofence_radius_meter: '200',
    kode_pembatalan_presensi: '123456',
  })
  const [geofenceAreas, setGeofenceAreas] = useState([]) // multiple areas
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState('')
  const [isDetectingLocation, setIsDetectingLocation] = useState(false)
  const [sesiMasukHariIni, setSesiMasukHariIni] = useState(false)
  const [updatingSesiMasuk, setUpdatingSesiMasuk] = useState(false)
  const [updatingSesiPulang, setUpdatingSesiPulang] = useState(false)
  
  // State untuk Fitur Reset Data Presensi
  const [resetConfirmText, setResetConfirmText] = useState('')
  const [isResetting, setIsResetting] = useState(false)
  const [resetMsg, setResetMsg] = useState('')
  const [isLoggingInAsPiket, setIsLoggingInAsPiket] = useState(false)

  const handleLoginAsPiket = async () => {
    setIsLoggingInAsPiket(true)
    try {
      // Find by code first (cleaner, no spaces)
      let { data: guru, error: errGuru } = await supabase
        .from('guru')
        .select('id, kode, nama_guru, foto_url, guru_role(role_id, roles(nama)), guru_kelas(kelas, tahun_ajaran_id)')
        .eq('kode', 'piketsmpbm135')
        .maybeSingle()

      // If not found, try finding by name
      if (!guru) {
        const { data: guruByName } = await supabase
          .from('guru')
          .select('id, kode, nama_guru, foto_url, guru_role(role_id, roles(nama)), guru_kelas(kelas, tahun_ajaran_id)')
          .eq('nama_guru', 'Petugas Piket')
          .maybeSingle()
        guru = guruByName
      }

      if (!guru) {
        alert('Gagal: Data guru dengan kode "piketsmpbm135" atau nama "Petugas Piket" tidak ditemukan di database.')
        setIsLoggingInAsPiket(false)
        return
      }

      // Find their login account by loading all guru accounts and filtering in memory (same as AdminManajemenAkunSection)
      // Select specific columns to avoid permission denied on sensitive columns (like password)
      const { data: akunList, error: errAkun } = await supabase
        .from('akun_pengguna')
        .select('id, username, role, foreign_id')
        .eq('role', 'guru')

      if (errAkun) throw errAkun

      const akun = akunList?.find(a => String(a.foreign_id) === String(guru.id))

      if (!akun) {
        alert(`Gagal: Data guru ditemukan (ID: ${guru.id}), tetapi akun login portalnya belum dibuat. Silakan buat akun login di Manajemen Akun terlebih dahulu.`)
        setIsLoggingInAsPiket(false)
        return
      }

      // Build session data (same as impersonate flow in AdminManajemenAkunSection.jsx)
      const sessionData = {
        id: guru.id,
        kode: guru.kode,
        nama_guru: guru.nama_guru,
        user_name: guru.user_name,
        foto_url: guru.foto_url,
        roles: guru.guru_role.map(r => ({ id: r.role_id, nama: r.roles?.nama })),
        kelas: guru.guru_kelas,
        akun_id: akun.id,
        app_role: akun.role
      }

      const { data: tokenRecord, error: errToken } = await supabase
        .from('impersonate_tokens')
        .insert({
          role: 'guru',
          session_data: sessionData
        })
        .select('id')
        .single()

      if (errToken) throw errToken
      window.open(`/impersonate?token=${tokenRecord.id}`, '_blank')
    } catch (err) {
      alert('Gagal login sebagai petugas piket: ' + err.message)
    } finally {
      setIsLoggingInAsPiket(false)
    }
  }

  // Daftar siswa
  const [siswaList, setSiswaList] = useState([])
  const [searchSiswa, setSearchSiswa] = useState('')
  
  // Subs state untuk memantau siapa saja yang sudah mengaktifkan notif
  const [activeSubs, setActiveSubs] = useState({ siswa: new Set(), ortu: new Set() })

  const fetchAll = useCallback(async () => {
    setLoading(true)
    let siswa = []
    let from = 0
    let to = 999
    let hasMore = true
    while (hasMore) {
      const { data, error } = await supabase.from('siswa_lengkap')
        .select('nisn, nama_lengkap, kelas')
        .eq('is_aktif', true)
        .order('kelas')
        .order('nama_lengkap')
        .range(from, to)
      if (error) {
        console.error(error)
        break
      }
      if (!data || data.length === 0) {
        hasMore = false
      } else {
        siswa = [...siswa, ...data]
        if (data.length < 1000) {
          hasMore = false
        } else {
          from += 1000
          to += 1000
        }
      }
    }

    const hiddenSet = await fetchHiddenKelasSet(supabase)
    siswa = siswa.filter(s => !isHiddenKelas(s.kelas, hiddenSet))

    const todayStr = getTodayWIB()
    const [{ data: pengaturan }, { data: subsSiswa }, { data: subsOrtu }, { data: sesiToday }] = await Promise.all([
      supabase.from('pengaturan_sekolah').select('setting_key, setting_value').not('setting_key', 'like', 'kartu_%'),
      supabase.from('push_subscriptions').select('nisn'),
      supabase.from('push_subscriptions_ortu').select('nisn_anak'),
      supabase.from('sesi_presensi').select('tanggal, dibuka_pada').eq('tanggal', todayStr).maybeSingle()
    ])
    if (pengaturan) {
      const map = {}
      pengaturan.forEach(p => { map[p.setting_key] = p.setting_value || '' })
      
      // Expire stale pulang status from previous days
      if (map['presensi_pulang_tanggal'] && map['presensi_pulang_tanggal'] !== todayStr) {
        map['presensi_pulang_aktif'] = 'false'
      }

      const isAutoOn = map['jadwal_otomatis_aktif'] === 'true' || map['jadwal_otomatis_aktif'] === '1'
      const batasPulangStr = map['jam_batas_pulang'] || '19:00'
      const [bh, bm] = batasPulangStr.split(':').map(Number)
      const [ch, cm] = getCurrentTimeWIB().split(':').map(Number)
      const isPastCutoff = ch > bh || (ch === bh && cm >= (bm || 0))

      // Jika jadwal otomatis aktif dan sudah melewati jam batas selesai presensi (misal 19:00):
      // Otomatis tutup sesi_presensi yang dibuka pagi/siang tadi agar toggle tidak nyangkut hijau di malam hari!
      let activeSesiToday = !!sesiToday
      if (isAutoOn && isPastCutoff && sesiToday) {
        let openedAfterCutoff = false
        if (sesiToday.dibuka_pada) {
          const [oh, om] = getCurrentTimeWIB(new Date(sesiToday.dibuka_pada)).split(':').map(Number)
          openedAfterCutoff = oh > bh || (oh === bh && om >= (bm || 0))
        }
        if (!openedAfterCutoff) {
          activeSesiToday = false
          supabase.from('sesi_presensi').delete().eq('tanggal', todayStr).then(() => {})
        }
      }
      setSesiMasukHariIni(activeSesiToday)

      // Bersihkan sesi_selesai hari ini jika jadwal otomatis aktif dan belum lewat cutoff agar tidak memblokir jadwal
      if (isAutoOn && !isPastCutoff) {
        if (map[`sesi_selesai_${todayStr}`]) {
          supabase.from('pengaturan_sekolah').delete().eq('setting_key', `sesi_selesai_${todayStr}`).then(() => {})
          delete map[`sesi_selesai_${todayStr}`]
        }
      }

      setSettings(prev => ({ ...prev, ...map }))
      // Load multiple geofence areas
      if (map['geofence_areas']) {
        try { setGeofenceAreas(JSON.parse(map['geofence_areas'])) } catch { setGeofenceAreas([]) }
      }
    } else {
      setSesiMasukHariIni(!!sesiToday)
    }
    setSiswaList(siswa)
    
    // Set status push notification
    const activeSiswaNisns = new Set((subsSiswa || []).map(s => s.nisn))
    const activeOrtuNisns = new Set((subsOrtu || []).map(o => o.nisn_anak))
    setActiveSubs({ siswa: activeSiswaNisns, ortu: activeOrtuNisns })

    setLoading(false)
  }, [])

  useEffect(() => { fetchAll() }, [fetchAll])

  const saveSetting = async (key, value) => {
    const { error } = await supabase.from('pengaturan_sekolah').upsert(
      { setting_key: key, setting_value: String(value) },
      { onConflict: 'setting_key' }
    )
    if (error) {
      console.error(`Gagal menyimpan ${key}:`, error)
      throw error
    }
  }

  const handleToggleSesiMasuk = async () => {
    setUpdatingSesiMasuk(true)
    const todayStr = getTodayWIB()
    const nextVal = !sesiMasukHariIni
    try {
      if (nextVal) {
        await Promise.all([
          supabase.from('sesi_presensi').upsert({ tanggal: todayStr, dibuka_oleh: 'admin', dibuka_pada: new Date().toISOString() }, { onConflict: 'tanggal' }),
          supabase.from('pengaturan_sekolah').delete().eq('setting_key', `sesi_selesai_${todayStr}`)
        ])
      } else {
        await Promise.all([
          supabase.from('sesi_presensi').delete().eq('tanggal', todayStr),
          supabase.from('pengaturan_sekolah').delete().eq('setting_key', `sesi_selesai_${todayStr}`)
        ])
      }
      setSesiMasukHariIni(nextVal)
    } catch (err) {
      alert('Gagal mengubah status sesi masuk: ' + err.message)
    } finally {
      setUpdatingSesiMasuk(false)
    }
  }

  const handleToggleSesiPulang = async (v) => {
    setUpdatingSesiPulang(true)
    const todayStr = getTodayWIB()
    const nextVal = v !== undefined ? v : (settings.presensi_pulang_aktif === 'true' ? 'false' : 'true')
    try {
      if (nextVal === 'true') {
        await Promise.all([
          saveSetting('presensi_pulang_aktif', 'true'),
          saveSetting('presensi_pulang_tanggal', todayStr)
        ])
      } else {
        await saveSetting('presensi_pulang_aktif', 'false')
      }
      setSettings(p => ({ ...p, presensi_pulang_aktif: nextVal }))
    } catch (err) {
      alert('Gagal mengubah status sesi pulang: ' + err.message)
    } finally {
      setUpdatingSesiPulang(false)
    }
  }

  const handleSaveAll = async () => {
    setSaving(true)
    setSaveMsg('')
    const keys = [
      'qr_interval_detik', 'jam_mulai_presensi', 'jam_batas_hadir', 'jam_mulai_pulang', 'jam_batas_pulang',
      'jadwal_otomatis_aktif', 'hari_aktif_presensi', 'presensi_masuk_mode', 'presensi_qr_aktif', 'presensi_pulang_aktif',
      'selfie_required', 'notif_peringatan_aktif', 'jam_mulai_notif_belum_presensi',
      'notif_pengingat_interval_menit',
      'geofence_aktif', 'geofence_lat', 'geofence_lng', 'geofence_radius_meter',
      'kode_pembatalan_presensi'
    ]
    try {
      const todayStr = getTodayWIB()
      const additionalSaves = [
        saveSetting('geofence_areas', JSON.stringify(geofenceAreas))
      ]
      if (settings.presensi_pulang_aktif === 'true') {
        additionalSaves.push(saveSetting('presensi_pulang_tanggal', todayStr))
      }
      if (settings.jadwal_otomatis_aktif === 'true' || settings.jadwal_otomatis_aktif === '1') {
        additionalSaves.push(
          supabase.from('pengaturan_sekolah').delete().eq('setting_key', `sesi_selesai_${todayStr}`)
        )
      }
      await Promise.all([
        ...keys.map(k => saveSetting(k, settings[k])),
        ...additionalSaves
      ])
      setSaving(false)
      setSaveMsg('Pengaturan berhasil disimpan.')
      setTimeout(() => setSaveMsg(''), 3000)
    } catch (err) {
      setSaving(false)
      setSaveMsg('Gagal menyimpan pengaturan: ' + (err.message || 'Error Supabase'))
    }
  }

  // Deteksi lokasi sekolah dari browser admin
  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      alert('Browser tidak mendukung GPS.')
      return
    }
    setIsDetectingLocation(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSettings(prev => ({
          ...prev,
          geofence_lat: pos.coords.latitude.toFixed(7),
          geofence_lng: pos.coords.longitude.toFixed(7),
        }))
        setIsDetectingLocation(false)
      },
      () => {
        alert('Gagal mendapatkan lokasi. Pastikan GPS aktif dan izin lokasi diberikan.')
        setIsDetectingLocation(false)
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  // Hitung jarak preview antara dua titik (untuk validasi)
  const previewJarak = () => {
    const lat = parseFloat(settings.geofence_lat)
    const lng = parseFloat(settings.geofence_lng)
    if (isNaN(lat) || isNaN(lng)) return null
    return { lat, lng }
  }

  const filteredSiswa = siswaList.filter(s =>
    !searchSiswa ||
    s.nama_lengkap.toLowerCase().includes(searchSiswa.toLowerCase()) ||
    s.nisn.includes(searchSiswa) ||
    s.kelas.toLowerCase().includes(searchSiswa.toLowerCase())
  )

  const tvUrl = `${getPortalBaseUrl()}/presensi-tv`

  // Hitung statistik presensi hari ini
  const [statHariIni, setStatHariIni] = useState({ hadir: 0, belum: 0, pulang: 0 })
  useEffect(() => {
    const fetchStat = async () => {
      const today = getTodayWIB()
      const { data } = await supabase.from('presensi_harian').select('siswa_nisn, tipe').eq('tanggal', today)
      if (data) {
        const masukSet = new Set(data.filter(p => !p.tipe || p.tipe === 'masuk').map(p => p.siswa_nisn))
        const pulangSet = new Set(data.filter(p => p.tipe === 'pulang').map(p => p.siswa_nisn))
        setStatHariIni({
          hadir: masukSet.size,
          pulang: pulangSet.size,
          belum: siswaList.length - masukSet.size
        })
      }
    }
    if (siswaList.length > 0) fetchStat()
  }, [siswaList])

  const handleResetPresensi = async () => {
    if (resetConfirmText !== 'RESET') {
      alert('Silakan ketik kata "RESET" dengan huruf kapital untuk mengonfirmasi.')
      return
    }

    const confirmed = window.confirm('PENTING: Apakah Anda benar-benar yakin ingin menghapus SELURUH data presensi harian, sesi aktif, dan log aktivitas? Tindakan ini bersifat permanen dan tidak dapat dibatalkan!')
    if (!confirmed) return

    setIsResetting(true)
    setResetMsg('')

    try {
      // 1. Hapus seluruh data presensi_harian
      const { error: err1 } = await supabase
        .from('presensi_harian')
        .delete()
        .neq('siswa_nisn', '0000000000')
      if (err1) throw err1

      // 2. Hapus seluruh data sesi_presensi
      const { error: err2 } = await supabase
        .from('sesi_presensi')
        .delete()
        .neq('tanggal', '1970-01-01')
      if (err2) throw err2

      // 3. Hapus seluruh data qr_tokens
      const { error: err3 } = await supabase
        .from('qr_tokens')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000')
      if (err3) throw err3

      // 4. Hapus seluruh data activity_log
      const { error: err4 } = await supabase
        .from('activity_log')
        .delete()
        .neq('aksi', 'dummy_xyz')
      if (err4) throw err4

      setResetMsg('✅ Semua data presensi berhasil di-reset bersih!')
      setResetConfirmText('')
      
      // Muat ulang data & statistik
      await fetchAll()
    } catch (err) {
      console.error(err)
      alert('Gagal mereset data: ' + err.message)
    } finally {
      setIsResetting(false)
      setTimeout(() => setResetMsg(''), 5000)
    }
  }

  const ToggleSwitch = ({ value, onChange, disabled = false }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(value === 'true' ? 'false' : 'true')}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
        value === 'true'
          ? 'bg-slate-900 dark:bg-[#0d99ff]'
          : 'bg-slate-300 dark:bg-[#444444]'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
          value === 'true' ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  )

  if (loading) return (
    <div className="flex items-center justify-center py-20">
      <div className="w-7 h-7 border-3 border-slate-200 dark:border-white/15 border-t-slate-900 dark:border-t-[#0d99ff] rounded-full animate-spin" />
    </div>
  )

  const koordinatValid = previewJarak()

  return (
    <div className="animate-fade-in space-y-5 max-w-4xl">
      {/* Header + Quick Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-cirrus-display text-2xl font-bold text-slate-900">Pengaturan Presensi QR</h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">Kelola sesi, jadwal, lokasi geofencing, dan notifikasi presensi.</p>
        </div>
        <button
          type="button"
          onClick={handleSaveAll}
          disabled={saving}
          className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold rounded-full transition-all shadow-sm text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shrink-0"
        >
          {saving ? (
            <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />Menyimpan...</>
          ) : (
            'Simpan Semua Pengaturan'
          )}
        </button>
      </div>

      {saveMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700 text-center">
          {saveMsg}
        </div>
      )}

      {/* Akses Cepat: TV & Petugas Piket (Netral & Simpel) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <Monitor size={19} strokeWidth={1.65} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 truncate">Tampilan TV QR</p>
              <p className="text-[11px] text-slate-500 font-mono truncate">{tvUrl}</p>
            </div>
          </div>
          <a
            href={tvUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-xl transition-colors inline-flex items-center gap-1.5 shrink-0"
          >
            <span>Buka</span>
            <ArrowRight size={14} strokeWidth={1.8} />
          </a>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <User size={19} strokeWidth={1.65} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 truncate">Akun Petugas Piket</p>
              <p className="text-[11px] text-slate-500 truncate">Input manual & kelola kehadiran</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLoginAsPiket}
            disabled={isLoggingInAsPiket}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 text-xs font-semibold rounded-xl transition-colors inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {isLoggingInAsPiket ? (
              <div className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
            ) : (
              <>
                <span>Masuk</span>
                <ArrowRight size={14} strokeWidth={1.8} />
              </>
            )}
          </button>
        </div>
      </div>

      {/* 1. Sesi & Jadwal Presensi */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Settings size={18} strokeWidth={1.7} className="text-slate-600" />
          <h3 className="font-bold text-sm sm:text-base text-slate-900">Sesi & Jadwal Presensi</h3>
        </div>

        {/* Dual Sesi Masuk & Pulang (Monokrom Bersih) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900">Sesi Presensi Masuk</p>
              <p className="text-xs text-slate-500 mt-0.5">
                {sesiMasukHariIni ? 'Aktif hari ini' : 'Nonaktif'}
              </p>
            </div>
            <ToggleSwitch
              value={sesiMasukHariIni ? 'true' : 'false'}
              onChange={handleToggleSesiMasuk}
              disabled={updatingSesiMasuk}
            />
          </div>

          <div className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900">Sesi Presensi Pulang</p>
              <p className="text-xs text-slate-500 mt-0.5">
                {settings.presensi_pulang_aktif === 'true' ? 'Dibuka manual' : 'Mengikuti jadwal otomatis'}
              </p>
            </div>
            <ToggleSwitch
              value={settings.presensi_pulang_aktif}
              onChange={handleToggleSesiPulang}
              disabled={updatingSesiPulang}
            />
          </div>
        </div>

        {/* Interval QR */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-sm font-semibold text-slate-800">Interval Regenerasi QR</label>
            <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800">
              {settings.qr_interval_detik} detik
            </span>
          </div>
          <input
            type="range"
            min="5"
            max="120"
            step="5"
            value={settings.qr_interval_detik}
            onChange={e => setSettings(p => ({ ...p, qr_interval_detik: e.target.value }))}
            className="w-full accent-[#0d99ff]"
          />
          <div className="flex justify-between text-[11px] text-slate-400 mt-1">
            <span>5 detik</span>
            <span>120 detik</span>
          </div>
        </div>

        {/* Jadwal Otomatis Harian */}
        <div className="border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">Jadwal Otomatis Harian</p>
              <p className="text-xs text-slate-500 mt-0.5">Buka dan tutup sesi otomatis sesuai jam di bawah.</p>
            </div>
            <ToggleSwitch
              value={settings.jadwal_otomatis_aktif}
              onChange={v => setSettings(p => ({ ...p, jadwal_otomatis_aktif: v }))}
            />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Mulai Masuk</label>
              <input
                type="time"
                value={settings.jam_mulai_presensi}
                onChange={e => setSettings(p => ({ ...p, jam_mulai_presensi: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Batas Tepat Waktu</label>
              <input
                type="time"
                value={settings.jam_batas_hadir}
                onChange={e => setSettings(p => ({ ...p, jam_batas_hadir: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Mulai Pulang</label>
              <input
                type="time"
                value={settings.jam_mulai_pulang || '13:00'}
                onChange={e => setSettings(p => ({ ...p, jam_mulai_pulang: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Batas Selesai</label>
              <input
                type="time"
                value={settings.jam_batas_pulang}
                onChange={e => setSettings(p => ({ ...p, jam_batas_pulang: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50"
              />
            </div>
          </div>

          <div className="border-t border-slate-100 pt-3.5">
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-2">Hari Aktif</label>
            <div className="flex flex-wrap gap-2">
              {[
                { label: 'Senin', val: '1' },
                { label: 'Selasa', val: '2' },
                { label: 'Rabu', val: '3' },
                { label: 'Kamis', val: '4' },
                { label: 'Jumat', val: '5' },
                { label: 'Sabtu', val: '6' },
                { label: 'Minggu', val: '0' },
              ].map(day => {
                const activeDays = (settings.hari_aktif_presensi || '1,2,3,4,5').split(',')
                const isChecked = activeDays.includes(day.val)
                return (
                  <label
                    key={day.val}
                    className={`flex items-center gap-2 px-3 py-1.5 border rounded-xl cursor-pointer text-xs font-semibold select-none transition-all ${
                      isChecked
                        ? 'bg-slate-900 dark:bg-[#0d99ff] border-slate-900 dark:border-[#0d99ff] text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={(e) => {
                        let newDays = [...activeDays]
                        if (e.target.checked) {
                          if (!newDays.includes(day.val)) newDays.push(day.val)
                        } else {
                          newDays = newDays.filter(d => d !== day.val)
                        }
                        setSettings(p => ({ ...p, hari_aktif_presensi: newDays.join(',') }))
                      }}
                      className="sr-only"
                    />
                    {day.label}
                  </label>
                )
              })}
            </div>
          </div>
        </div>

        {/* Mode Presensi & Selfie & PIN */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <QrCode size={17} strokeWidth={1.7} className="text-slate-600 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900">Scan QR Code TV</p>
                <p className="text-[11px] text-slate-500">Presensi lewat QR layar TV</p>
              </div>
            </div>
            <ToggleSwitch
              value={settings.presensi_qr_aktif}
              onChange={v => setSettings(p => ({ ...p, presensi_qr_aktif: v }))}
            />
          </div>

          <div className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <MapPin size={17} strokeWidth={1.7} className="text-slate-600 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900">Geofencing GPS</p>
                <p className="text-[11px] text-slate-500">Presensi langsung di area sekolah</p>
              </div>
            </div>
            <ToggleSwitch
              value={settings.geofence_aktif}
              onChange={v => setSettings(p => ({
                ...p,
                geofence_aktif: v,
                presensi_masuk_mode: v === 'true'
                  ? (settings.presensi_qr_aktif === 'true' ? 'both' : 'geofence')
                  : 'qr'
              }))}
            />
          </div>
        </div>

        {settings.presensi_qr_aktif !== 'true' && settings.geofence_aktif !== 'true' && (
          <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-xl font-medium">
            Tidak ada mode presensi yang aktif. Aktifkan minimal satu metode di atas.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1 items-center">
          <div className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div>
              <p className="text-sm font-semibold text-slate-900">Wajib Selfie</p>
              <p className="text-xs text-slate-500">Ambil foto saat presensi</p>
            </div>
            <ToggleSwitch
              value={settings.selfie_required}
              onChange={v => setSettings(p => ({ ...p, selfie_required: v }))}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">PIN Pembatalan Presensi</label>
            <input
              type="text"
              placeholder="Contoh: 123456"
              value={settings.kode_pembatalan_presensi || ''}
              onChange={e => setSettings(p => ({ ...p, kode_pembatalan_presensi: e.target.value }))}
              className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50"
            />
          </div>
        </div>
      </div>

      {/* 2. Geofencing Lokasi (Muncul Ringkas Saat Aktif) */}
      {settings.geofence_aktif === 'true' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <MapPin size={18} strokeWidth={1.7} className="text-slate-600" />
              <h3 className="font-bold text-sm sm:text-base text-slate-900">Koordinat & Radius Geofencing</h3>
            </div>
            <button
              type="button"
              onClick={handleDetectLocation}
              disabled={isDetectingLocation}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
            >
              <Compass size={15} strokeWidth={1.7} />
              <span>{isDetectingLocation ? 'Mendeteksi...' : 'Gunakan Lokasi Saya'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Latitude</label>
              <input
                type="text"
                placeholder="-6.1234567"
                value={settings.geofence_lat}
                onChange={e => setSettings(p => ({ ...p, geofence_lat: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono text-slate-800 outline-none bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Longitude</label>
              <input
                type="text"
                placeholder="106.8901234"
                value={settings.geofence_lng}
                onChange={e => setSettings(p => ({ ...p, geofence_lng: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-mono text-slate-800 outline-none bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Radius ({settings.geofence_radius_meter}m)</label>
              <input
                type="number"
                min="1"
                max="5000"
                value={settings.geofence_radius_meter}
                onChange={e => setSettings(p => ({ ...p, geofence_radius_meter: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50"
              />
            </div>
          </div>

          {koordinatValid && (
            <div className="flex items-center justify-between px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
              <span className="font-mono text-slate-600">{koordinatValid.lat}, {koordinatValid.lng}</span>
              <a
                href={`https://www.google.com/maps?q=${koordinatValid.lat},${koordinatValid.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 hover:underline"
              >
                Lihat di Maps →
              </a>
            </div>
          )}

          {/* Area Tambahan */}
          <div className="pt-2 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-600 uppercase">Area Tambahan ({geofenceAreas.length})</p>
              <button
                type="button"
                onClick={() => setGeofenceAreas(prev => [...prev, { nama: '', lat: '', lng: '', radius: 200 }])}
                className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <Plus size={14} strokeWidth={2} />
                <span>Tambah Area</span>
              </button>
            </div>
            {geofenceAreas.map((area, idx) => (
              <div key={idx} className="border border-slate-200 rounded-xl p-3.5 space-y-2.5 bg-slate-50">
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    placeholder={`Nama Area #${idx + 1}`}
                    value={area.nama}
                    onChange={e => setGeofenceAreas(prev => prev.map((a, i) => i === idx ? { ...a, nama: e.target.value } : a))}
                    className="flex-1 px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 outline-none bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => setGeofenceAreas(prev => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-slate-500 hover:text-rose-500 rounded-lg transition-colors cursor-pointer"
                    title="Hapus area"
                  >
                    <Close size={15} strokeWidth={2} />
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="Latitude"
                    value={area.lat}
                    onChange={e => setGeofenceAreas(prev => prev.map((a, i) => i === idx ? { ...a, lat: e.target.value } : a))}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 outline-none bg-white"
                  />
                  <input
                    type="text"
                    placeholder="Longitude"
                    value={area.lng}
                    onChange={e => setGeofenceAreas(prev => prev.map((a, i) => i === idx ? { ...a, lng: e.target.value } : a))}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 outline-none bg-white"
                  />
                  <input
                    type="number"
                    min="1"
                    max="5000"
                    placeholder="Radius (m)"
                    value={area.radius}
                    onChange={e => setGeofenceAreas(prev => prev.map((a, i) => i === idx ? { ...a, radius: parseInt(e.target.value) || 200 } : a))}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 outline-none bg-white"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Pengaturan Notifikasi Pengingat (Tanpa Box Tutorial) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Bell size={18} strokeWidth={1.7} className="text-slate-600" />
            <h3 className="font-bold text-sm sm:text-base text-slate-900">Pengingat Presensi</h3>
          </div>
          <ToggleSwitch
            value={settings.notif_peringatan_aktif}
            onChange={v => setSettings(p => ({ ...p, notif_peringatan_aktif: v }))}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Interval Pengingat</label>
            <select
              value={settings.notif_pengingat_interval_menit || '5'}
              onChange={e => setSettings(p => ({ ...p, notif_pengingat_interval_menit: e.target.value }))}
              className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50 cursor-pointer"
            >
              <option value="1">Setiap 1 Menit</option>
              <option value="2">Setiap 2 Menit</option>
              <option value="3">Setiap 3 Menit</option>
              <option value="5">Setiap 5 Menit</option>
              <option value="10">Setiap 10 Menit</option>
              <option value="15">Setiap 15 Menit</option>
              <option value="30">Setiap 30 Menit</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1.5">Mulai Kirim Jam</label>
            <input
              type="time"
              value={settings.jam_mulai_notif_belum_presensi}
              onChange={e => setSettings(p => ({ ...p, jam_mulai_notif_belum_presensi: e.target.value }))}
              className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50"
            />
          </div>
        </div>
      </div>

      {/* 4. Status Notifikasi Siswa & Orang Tua (Ringkas) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Users size={18} strokeWidth={1.7} className="text-slate-600" />
            <h3 className="font-bold text-sm sm:text-base text-slate-900">Status Notifikasi HP ({siswaList.length})</h3>
          </div>
          <input
            type="text"
            placeholder="Cari nama, NISN, kelas..."
            value={searchSiswa}
            onChange={e => setSearchSiswa(e.target.value)}
            className="px-3.5 py-2 border border-slate-200 rounded-xl text-xs outline-none w-full sm:w-64 bg-slate-50"
          />
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="px-4 py-2.5 text-left">Nama Siswa</th>
                <th className="px-4 py-2.5 text-left w-24">Kelas</th>
                <th className="px-4 py-2.5 text-left">NISN</th>
                <th className="px-4 py-2.5 text-center">Notifikasi HP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredSiswa.length === 0 ? (
                <tr><td colSpan="4" className="px-4 py-8 text-center text-slate-400 text-xs">Tidak ada siswa ditemukan.</td></tr>
              ) : filteredSiswa.map(s => (
                <tr key={s.nisn} className="transition-colors">
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{s.nama_lengkap}</td>
                  <td className="px-4 py-2.5">
                    <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md text-xs font-semibold">{s.kelas}</span>
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 text-xs font-mono">{s.nisn}</td>
                  <td className="px-4 py-2.5 text-center">
                    <div className="flex items-center justify-center gap-1.5">
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                        activeSubs.siswa.has(s.nisn)
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-slate-50 text-slate-400 border-slate-200'
                      }`}>
                        Siswa {activeSubs.siswa.has(s.nisn) ? 'Aktif' : 'Off'}
                      </span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                        activeSubs.ortu.has(s.nisn)
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-slate-50 text-slate-400 border-slate-200'
                      }`}>
                        Ortu {activeSubs.ortu.has(s.nisn) ? 'Aktif' : 'Off'}
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile List */}
        <div className="block md:hidden space-y-2.5">
          {filteredSiswa.length === 0 ? (
            <div className="p-6 text-center text-slate-400 text-xs bg-slate-50 rounded-xl border border-slate-200">Tidak ada siswa ditemukan.</div>
          ) : filteredSiswa.map(s => (
            <div key={s.nisn} className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
              <div className="flex justify-between items-start gap-2">
                <div>
                  <p className="font-semibold text-slate-900 text-sm">{s.nama_lengkap}</p>
                  <p className="text-[11px] text-slate-500 font-mono">{s.nisn}</p>
                </div>
                <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded-md text-[10px] font-semibold shrink-0">{s.kelas}</span>
              </div>
              <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-200">
                <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                  activeSubs.siswa.has(s.nisn)
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-white text-slate-400 border-slate-200'
                }`}>
                  Siswa {activeSubs.siswa.has(s.nisn) ? 'Aktif' : 'Off'}
                </span>
                <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                  activeSubs.ortu.has(s.nisn)
                    ? 'bg-blue-50 text-blue-700 border-blue-200'
                    : 'bg-white text-slate-400 border-slate-200'
                }`}>
                  Ortu {activeSubs.ortu.has(s.nisn) ? 'Aktif' : 'Off'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 5. Reset Data Presensi (Netral & Bersih) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Warning size={18} strokeWidth={1.7} className="text-rose-500" />
          <h3 className="font-bold text-sm sm:text-base text-slate-900">Reset Data Presensi</h3>
        </div>
        <p className="text-xs text-slate-500">
          Menghapus seluruh riwayat presensi harian, sesi aktif, dan log aktivitas. Data akun, siswa, kelas, dan guru tetap aman.
        </p>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <input
            type="text"
            placeholder='Ketik "RESET" untuk konfirmasi'
            value={resetConfirmText}
            onChange={e => setResetConfirmText(e.target.value)}
            className="flex-1 px-3.5 py-2.5 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none bg-slate-50"
          />
          <button
            type="button"
            onClick={handleResetPresensi}
            disabled={isResetting || resetConfirmText !== 'RESET'}
            className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold rounded-xl transition-all text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            {isResetting ? 'Mereset...' : 'Reset Semua Data'}
          </button>
        </div>

        {resetMsg && (
          <p className="text-xs font-semibold text-emerald-600 text-center">{resetMsg}</p>
        )}
      </div>
    </div>
  )
}
