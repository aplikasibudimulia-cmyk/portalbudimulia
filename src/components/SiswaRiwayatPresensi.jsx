import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { getTodayWIB, getServerNow } from '../utils/dateUtils'

const STATUS_LABELS = { H: 'Hadir', T: 'Terlambat', S: 'Sakit', I: 'Izin', A: 'Alpha', P: 'Pulang' }
const STATUS_COLORS = {
  H: 'text-emerald-600 bg-emerald-50 border-emerald-200',
  T: 'text-amber-600 bg-amber-50 border-amber-200',
  S: 'text-blue-600 bg-blue-50 border-blue-200',
  I: 'text-purple-600 bg-purple-50 border-purple-200',
  A: 'text-rose-600 bg-rose-50 border-rose-200',
  P: 'text-slate-600 bg-slate-50 border-slate-200',
}

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]

const DAY_NAMES = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']

export default function SiswaRiwayatPresensi({ studentData }) {
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [presensiList, setPresensiList] = useState([])
  const [loading, setLoading] = useState(true)

  // Mode Tampilan: 'calendar' atau 'list'
  const [viewMode, setViewMode] = useState('calendar')
  const [currentMonth, setCurrentMonth] = useState(() => getServerNow())

  // Data Hari Tidak Efektif / Libur
  const [holidaysMap, setHolidaysMap] = useState({})

  const [selectedPresensiDate, setSelectedPresensiDate] = useState(null)
  const [noAbsen, setNoAbsen] = useState(1)
  const [selectedPhoto, setSelectedPhoto] = useState(null)
  const [activeSubTipe, setActiveSubTipe] = useState('masuk')

  const pressTimerRef = useRef(null)

  // Fetch data hari libur & tidak efektif dari program_sekolah
  useEffect(() => {
    const fetchHolidays = async () => {
      try {
        const { data } = await supabase
          .from('program_sekolah')
          .select('nama, tanggal_mulai, tanggal_selesai, hari_efektif')

        const map = {}
        if (data) {
          data.forEach(item => {
            const isNonEfektif = item.hari_efektif === false
            if (isNonEfektif && item.tanggal_mulai) {
              const start = new Date(item.tanggal_mulai)
              const end = item.tanggal_selesai ? new Date(item.tanggal_selesai) : new Date(item.tanggal_mulai)
              
              for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                const y = d.getFullYear()
                const m = String(d.getMonth() + 1).padStart(2, '0')
                const day = String(d.getDate()).padStart(2, '0')
                const dateStr = `${y}-${m}-${day}`
                map[dateStr] = item.nama || 'Hari Libur / Tidak Efektif'
              }
            }
          })
        }
        setHolidaysMap(map)
      } catch (err) {
        console.warn('Gagal memuat kalender libur:', err)
      }
    }
    fetchHolidays()
  }, [])

  // Fetch nomor absen siswa secara dinamis
  useEffect(() => {
    const fetchNoAbsen = async () => {
      if (!studentData?.kelas || !studentData?.nisn) return
      try {
        const { data } = await supabase
          .from('siswa_lengkap')
          .select('nisn, nama_lengkap')
          .eq('kelas', studentData.kelas)
          .eq('is_aktif', true)
          .order('nama_lengkap')
        
        if (data) {
          const index = data.findIndex(s => s.nisn === studentData.nisn)
          if (index !== -1) {
            setNoAbsen(index + 1)
          }
        }
      } catch (err) {
        console.error('Gagal memuat nomor absen:', err)
      }
    }
    fetchNoAbsen()
  }, [studentData])

  // Fetch rentang tanggal semester aktif dari admin
  useEffect(() => {
    const fetchSemesterRange = async () => {
      if (!studentData?.tahun_ajaran_id) {
        const y = getServerNow().getFullYear()
        setStartDate(`${y}-01-01`)
        setEndDate(`${y}-12-31`)
        return
      }

      try {
        const { data, error } = await supabase
          .from('semester')
          .select('nomor, tanggal_mulai, tanggal_selesai')
          .eq('tahun_ajaran_id', studentData.tahun_ajaran_id)

        if (!error && data && data.length > 0) {
          const today = getServerNow()
          today.setHours(0, 0, 0, 0)

          let activeSem = data.find(s => {
            const start = new Date(s.tanggal_mulai)
            const end = new Date(s.tanggal_selesai)
            start.setHours(0, 0, 0, 0)
            end.setHours(23, 59, 59, 999)
            return today >= start && today <= end
          })

          if (!activeSem) {
            activeSem = data.find(s => s.nomor === 1) || data[0]
          }

          if (activeSem && activeSem.tanggal_mulai && activeSem.tanggal_selesai) {
            setStartDate(activeSem.tanggal_mulai)
            setEndDate(activeSem.tanggal_selesai)
          } else {
            const y = new Date().getFullYear()
            setStartDate(`${y}-01-01`)
            setEndDate(`${y}-12-31`)
          }
        } else {
          const y = new Date().getFullYear()
          setStartDate(`${y}-01-01`)
          setEndDate(`${y}-12-31`)
        }
      } catch (err) {
        console.error('Gagal memuat rentang tanggal semester:', err)
        const y = new Date().getFullYear()
        setStartDate(`${y}-01-01`)
        setEndDate(`${y}-12-31`)
      }
    }

    fetchSemesterRange()
  }, [studentData?.tahun_ajaran_id])

  useEffect(() => {
    if (startDate && endDate) {
      fetchPresensi()
    }
  }, [startDate, endDate])

  const fetchPresensi = async () => {
    setLoading(true)

    let query = supabase
      .from('presensi_harian')
      .select('status, waktu, tanggal, tipe, selfie_url, keterangan')
      .eq('siswa_nisn', studentData.nisn)
      .order('tanggal', { ascending: false })

    if (startDate) query = query.gte('tanggal', startDate)
    if (endDate) query = query.lte('tanggal', endDate)

    const { data, error } = await query
    if (!error && data) {
      setPresensiList(data)
    }
    setLoading(false)
  }

  // Navigation Kalender
  const prevMonth = () => {
    setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))
  }

  const nextMonth = () => {
    setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))
  }

  const goToToday = () => {
    setCurrentMonth(getServerNow())
  }

  // ── POPUP DETAIL PRESENSI (Solid Pekat & Compact Typography) ──────────────
  const detailPopupModal = selectedPresensiDate
    ? (() => {
        const records = presensiList.filter(r => r.tanggal === selectedPresensiDate)
        const record = records.find(r => r.tipe === activeSubTipe || (!r.tipe && activeSubTipe === 'masuk'))
        const holidayName = holidaysMap[selectedPresensiDate]
        const hasMasuk = records.some(r => r.tipe === 'masuk' || !r.tipe)
        const hasPulang = records.some(r => r.tipe === 'pulang')

        const statusVal = record?.status || (holidayName ? 'LIBUR' : 'KOSONG')
        const statusLabel =
          STATUS_LABELS[statusVal] || (holidayName ? 'Hari Libur' : 'Belum Presensi')

        let statusCardStyle = { backgroundColor: '#16213E', color: '#F9F7F7' }
        let badgeText = 'Tidak Ada Catatan'
        if (statusVal === 'H') {
          statusCardStyle = { backgroundColor: '#7AE582', color: '#0F172A' }
          badgeText = activeSubTipe === 'masuk' ? 'Tepat Waktu' : 'Sudah Pulang'
        } else if (statusVal === 'T') {
          statusCardStyle = { backgroundColor: '#FFD166', color: '#0F172A' }
          badgeText = 'Terlambat'
        } else if (statusVal === 'S') {
          statusCardStyle = { backgroundColor: '#7CD4FD', color: '#0F172A' }
          badgeText = 'Sakit'
        } else if (statusVal === 'I') {
          statusCardStyle = { backgroundColor: '#FF9248', color: '#0F172A' }
          badgeText = 'Izin'
        } else if (statusVal === 'A') {
          statusCardStyle = { backgroundColor: '#E94560', color: '#F9F7F7' }
          badgeText = 'Tanpa Keterangan'
        } else if (holidayName) {
          statusCardStyle = { backgroundColor: '#E94560', color: '#F9F7F7' }
          badgeText = 'Hari Libur Sekolah'
        }

        let descriptionText = 'Belum ada catatan presensi untuk sesi ini.'
        if (holidayName) descriptionText = holidayName
        else if (statusVal === 'H') descriptionText = activeSubTipe === 'masuk' ? 'Siswa hadir tepat waktu.' : 'Siswa telah melakukan presensi pulang.'
        else if (statusVal === 'T') descriptionText = 'Siswa hadir melewati batas jam masuk.'
        else if (statusVal === 'S') descriptionText = 'Siswa tidak hadir karena sakit.'
        else if (statusVal === 'I') descriptionText = 'Siswa tidak hadir karena izin.'
        else if (statusVal === 'A') descriptionText = 'Siswa tidak hadir tanpa keterangan.'

        const coords = record?.keterangan
        const isCoords = coords && /^(-?\d+(\.\d+)?),\s*(-?\d+(\.\d+)?)$/.test(coords)
        const formattedDate = new Date(selectedPresensiDate).toLocaleDateString('id-ID', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })

        return createPortal(
          <div
            onClick={() => setSelectedPresensiDate(null)}
            className="fixed inset-0 z-[95] bg-black/60 flex items-center justify-center p-4 animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-white rounded-2xl overflow-hidden shadow-2xl border border-slate-200"
            >
              {/* Solid Midnight Header */}
              <div
                style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                className="px-4 py-3.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <h3 className="font-bold text-sm leading-tight truncate">Detail Presensi</h3>
                  <p className="text-[11px] opacity-85 truncate mt-0.5">{formattedDate}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPresensiDate(null)}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 hover:opacity-90 cursor-pointer"
                  aria-label="Tutup"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {/* Body */}
              <div className="p-4 space-y-3">
                {/* Switcher Masuk vs Pulang */}
                <div className="flex bg-slate-100 p-1 rounded-xl gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveSubTipe('masuk')}
                    style={activeSubTipe === 'masuk' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      activeSubTipe === 'masuk' ? '' : 'text-slate-600'
                    }`}
                  >
                    Masuk {hasMasuk ? '•' : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSubTipe('pulang')}
                    style={activeSubTipe === 'pulang' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                    className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      activeSubTipe === 'pulang' ? '' : 'text-slate-600'
                    }`}
                  >
                    Pulang {hasPulang ? '•' : ''}
                  </button>
                </div>

                {/* Solid Pekat Status Card */}
                <div
                  style={statusCardStyle}
                  className="rounded-xl p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <span
                      style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                      className="inline-block text-[10px] font-bold px-2 py-0.5 rounded-md mb-1"
                    >
                      {badgeText}
                    </span>
                    <p className="font-extrabold text-sm leading-tight">{statusLabel}</p>
                    <p className="text-[11px] opacity-90 mt-0.5 leading-snug">{descriptionText}</p>
                  </div>
                  {record?.selfie_url && (
                    <button
                      type="button"
                      onClick={() => setSelectedPhoto(record.selfie_url)}
                      className="w-14 h-14 rounded-xl overflow-hidden border-2 border-white shrink-0 cursor-zoom-in"
                      title="Perbesar foto"
                    >
                      <img
                        src={record.selfie_url}
                        alt="Selfie Presensi"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  )}
                </div>

                {/* Info Grid: Waktu (Orange Terang) & Lokasi (Biru Muda Terang) */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div
                    style={{ backgroundColor: '#FF9248', color: '#0F172A' }}
                    className="rounded-xl p-3"
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 block">
                      Waktu Presensi
                    </span>
                    <p className="text-xs font-extrabold mt-1">
                      {record?.waktu ? `${record.waktu} WIB` : '-'}
                    </p>
                  </div>

                  <div
                    style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }}
                    className="rounded-xl p-3 min-w-0"
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 block">
                      Lokasi / Catatan
                    </span>
                    <p className="text-[11px] font-mono font-bold mt-1 truncate">
                      {coords || '-'}
                    </p>
                    {isCoords && (
                      <a
                        href={`https://www.google.com/maps?q=${coords}`}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: '#0F3460' }}
                        className="text-[10px] font-extrabold hover:underline inline-block mt-0.5"
                      >
                        Buka Maps &rarr;
                      </a>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedPresensiDate(null)}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="w-full py-2 rounded-xl text-xs font-bold hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      })()
    : null

  const zoomedPhotoModal = selectedPhoto
    ? createPortal(
        <div
          onClick={() => setSelectedPhoto(null)}
          className="fixed inset-0 z-[100] bg-black/80 flex items-center justify-center p-4 animate-fade-in cursor-zoom-out"
        >
          <div
            className="relative max-w-md w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setSelectedPhoto(null)}
              style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
              className="absolute right-3 top-3 w-8 h-8 rounded-full flex items-center justify-center z-10 cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <img src={selectedPhoto} alt="Zoomed Selfie" className="w-full h-auto max-h-[80vh] object-contain" />
          </div>
        </div>,
        document.body
      )
    : null

  // ── RENDER KALENDER UTAMA & LIST ──────────────────────────────────────────
  const year = currentMonth.getFullYear()
  const month = currentMonth.getMonth()
  const monthName = MONTH_NAMES[month]

  // Hari pertama bulan ini (0 = Sun, 1 = Mon, ..., 6 = Sat)
  const firstDayOfWeek = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const todayStr = getTodayWIB()

  // Generate grid cell
  const calendarCells = []
  for (let i = 0; i < firstDayOfWeek; i++) {
    calendarCells.push({ empty: true, key: `empty-${i}` })
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dayStr = String(d).padStart(2, '0')
    const monthStr = String(month + 1).padStart(2, '0')
    const dateStr = `${year}-${monthStr}-${dayStr}`
    
    const records = presensiList.filter(r => r.tanggal === dateStr)
    const masukRec = records.find(r => r.tipe === 'masuk' || !r.tipe)
    const pulangRec = records.find(r => r.tipe === 'pulang')
    const photoUrl = masukRec?.selfie_url || pulangRec?.selfie_url || null
    const holidayName = holidaysMap[dateStr]
    
    const dateObj = new Date(year, month, d)
    const dayOfWeek = dateObj.getDay()
    const isSunday = dayOfWeek === 0
    const isToday = dateStr === todayStr
    const isPast = dateStr < todayStr

    calendarCells.push({
      empty: false,
      key: dateStr,
      day: d,
      dateStr,
      masukRec,
      pulangRec,
      photoUrl,
      records,
      holidayName,
      isSunday,
      isToday,
      isPast
    })
  }

  return (
    <div className="animate-fade-in max-w-3xl mx-auto">
      {/* Tampilan Kalender Kehadiran Langsung */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-6">
          
          {/* Kalender Header (Month & Year Navigator) */}
          <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <button
                onClick={prevMonth}
                className="w-9 h-9 rounded-2xl bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 text-slate-600 border border-slate-200/80 flex items-center justify-center transition-colors font-bold"
                title="Bulan Sebelumnya"
              >
                ‹
              </button>
              <h4 className="text-base sm:text-lg font-black text-slate-800 min-w-[140px] text-center">
                {monthName} {year}
              </h4>
              <button
                onClick={nextMonth}
                className="w-9 h-9 rounded-2xl bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 text-slate-600 border border-slate-200/80 flex items-center justify-center transition-colors font-bold"
                title="Bulan Berikutnya"
              >
                ›
              </button>
            </div>

            <button
              onClick={goToToday}
              style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
              className="px-3.5 py-1.5 hover:opacity-90 rounded-xl text-xs font-bold transition-all"
            >
              Hari Ini
            </button>
          </div>

          {/* Grid Nama Hari */}
          <div className="grid grid-cols-7 gap-1 pb-2.5 mb-3 border-b border-slate-100 text-center">
            {DAY_NAMES.map((day, idx) => (
              <div
                key={day}
                className={`py-1 text-[11px] font-extrabold uppercase tracking-wider ${idx === 0 ? 'text-[#E94560]' : 'text-slate-500'}`}
              >
                {day}
              </div>
            ))}
          </div>

          {/* Grid Tanggal Kalender (Clean Circular Design + Selfie Thumbnail) */}
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16">
              <div className="w-8 h-8 border-4 border-slate-200 border-t-[#0F3460] rounded-full animate-spin mb-3" />
              <p className="text-xs font-semibold text-slate-400">Memuat kalender presensi...</p>
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-y-2.5 gap-x-1 place-items-center">
              {calendarCells.map(cell => {
                if (cell.empty) {
                  return <div key={cell.key} className="w-10 h-10 sm:w-11 sm:h-11" />
                }

                const { dateStr, day, masukRec, photoUrl, holidayName, isSunday, isToday, isPast } = cell
                const statusVal = masukRec?.status
                const isHadirOrTelat = statusVal === 'H' || statusVal === 'T'
                const showPhoto = Boolean(isHadirOrTelat && photoUrl)

                // Solid pekat circular color mapping
                let circleStyle = undefined
                let textClass = isPast ? 'text-slate-400 font-semibold' : 'text-slate-800 font-bold'
                let ringAccent = '#7AE582'

                if (masukRec) {
                  if (statusVal === 'H') {
                    circleStyle = { backgroundColor: '#7AE582', color: '#0F172A' }
                    textClass = 'font-extrabold'
                    ringAccent = '#7AE582'
                  } else if (statusVal === 'T') {
                    circleStyle = { backgroundColor: '#FFD166', color: '#0F172A' }
                    textClass = 'font-extrabold'
                    ringAccent = '#FFD166'
                  } else if (statusVal === 'S') {
                    circleStyle = { backgroundColor: '#7CD4FD', color: '#0F172A' }
                    textClass = 'font-extrabold'
                  } else if (statusVal === 'I') {
                    circleStyle = { backgroundColor: '#FF9248', color: '#0F172A' }
                    textClass = 'font-extrabold'
                  } else if (statusVal === 'A') {
                    circleStyle = { backgroundColor: '#E94560', color: '#F9F7F7' }
                    textClass = 'font-extrabold'
                  }
                } else if (holidayName) {
                  circleStyle = { backgroundColor: '#E94560', color: '#F9F7F7' }
                  textClass = 'font-extrabold'
                } else if (isSunday) {
                  textClass = 'text-[#E94560] font-bold'
                }

                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => {
                      setSelectedPresensiDate(dateStr)
                      const recs = presensiList.filter(r => r.tanggal === dateStr)
                      const hasM = recs.some(r => r.tipe === 'masuk' || !r.tipe)
                      const hasP = recs.some(r => r.tipe === 'pulang')
                      if (hasM) setActiveSubTipe('masuk')
                      else if (hasP) setActiveSubTipe('pulang')
                      else setActiveSubTipe('masuk')
                    }}
                    title={holidayName ? `${day} ${monthName} — ${holidayName}` : `${day} ${monthName}`}
                    style={showPhoto ? { borderColor: ringAccent } : circleStyle}
                    className={`relative w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-transform active:scale-90 cursor-pointer select-none ${
                      showPhoto
                        ? 'border-[2.5px] p-0 bg-slate-100'
                        : circleStyle
                        ? ''
                        : 'hover:bg-slate-100'
                    } ${textClass} ${isToday ? 'ring-2 ring-offset-2 ring-[#1A1A2E]' : ''}`}
                  >
                    {showPhoto ? (
                      <>
                        <img
                          src={photoUrl}
                          alt={`Presensi ${dateStr}`}
                          loading="lazy"
                          className="w-full h-full object-cover rounded-full"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none'
                          }}
                        />
                        <span
                          style={{ backgroundColor: ringAccent, color: '#0F172A' }}
                          className="absolute -bottom-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[9px] font-black flex items-center justify-center leading-none border border-white"
                        >
                          {day}
                        </span>
                      </>
                    ) : (
                      <span className="text-xs sm:text-sm leading-none">{day}</span>
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {/* Legend / Petunjuk Warna (Clean Circular Solid Dots) */}
          <div className="mt-6 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-[11px] font-bold text-slate-600">
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: '#7AE582' }} />
              <span>Hadir</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: '#FFD166' }} />
              <span>Terlambat</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: '#7CD4FD' }} />
              <span>Sakit</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: '#FF9248' }} />
              <span>Izin</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: '#E94560' }} />
              <span>Alpha / Libur</span>
            </div>
          </div>
        </div>
      {detailPopupModal}
      {zoomedPhotoModal}
    </div>
  )
}
