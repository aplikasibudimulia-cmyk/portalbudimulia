// Utility untuk fitur Info Tugas, PR, Ulangan & Sekretaris Kelas
import { getTodayWIB } from './dateUtils'

export const AGENDA_JENIS_OPTIONS = [
  {
    id: 'tugas',
    label: 'Tugas / PR',
    shortLabel: 'Tugas',
    bg: '#7CD4FD',
    fg: '#0F172A',
    icon: '📝',
    datePrefix: 'Deadline',
    placeholderCatatan: 'Opsional: mis. LKS hal. 42 no. 1–5, kumpulkan di meja guru...',
  },
  {
    id: 'ulangan',
    label: 'Ulangan / PH',
    shortLabel: 'Ulangan',
    bg: '#E94560',
    fg: '#F9F7F7',
    icon: '📌',
    datePrefix: 'Hari / Tanggal',
    placeholderCatatan: 'Opsional: mis. Bawa jangka, bawa tip-ex, open book, materi Bab 2–3...',
  },
  {
    id: 'praktik',
    label: 'Praktik / Proyek',
    shortLabel: 'Praktik',
    bg: '#FF9248',
    fg: '#0F172A',
    icon: '🧪',
    datePrefix: 'Pelaksanaan',
    placeholderCatatan: 'Opsional: mis. Bawa alat tulis warna, karton, atau bahan praktik...',
  },
  {
    id: 'info',
    label: 'Info Kelas Lainnya',
    shortLabel: 'Info Kelas',
    bg: '#FFD84D',
    fg: '#0F172A',
    icon: '📢',
    datePrefix: 'Tanggal',
    placeholderCatatan: 'Tulis detail info kelas: mis. Bawa baju olahraga, kumpul di aula...',
  },
]

export const AGENDA_JENIS_BY_ID = Object.fromEntries(AGENDA_JENIS_OPTIONS.map(o => [o.id, o]))

const HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']
const BULAN_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

/**
 * Selisih hari dari hari ini WIB (0 = Hari Ini, 1 = Besok / H-1, 2 = 2 Hari Lagi / H-2, < 0 = Lewat)
 */
export function getDaysDiffFromTodayWIB(dateStr, todayStr = getTodayWIB()) {
  if (!dateStr || !todayStr) return 999
  const [ty, tm, td] = String(todayStr).slice(0, 10).split('-').map(Number)
  const [dy, dm, dd] = String(dateStr).slice(0, 10).split('-').map(Number)
  if (!ty || !dy) return 999
  const tUtc = Date.UTC(ty, tm - 1, td)
  const dUtc = Date.UTC(dy, dm - 1, dd)
  return Math.round((dUtc - tUtc) / 86400000)
}

/**
 * Tambah N hari dari hari ini WIB (format YYYY-MM-DD)
 */
export function getOffsetDateWIB(offsetDays = 1) {
  const todayStr = getTodayWIB()
  const [y, m, d] = todayStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

/**
 * Format tanggal lengkap bahasa Indonesia: "Rabu, 14 Jan 2027"
 */
export function formatAgendaFullDate(dateStr) {
  if (!dateStr) return '-'
  const parts = String(dateStr).slice(0, 10).split('-').map(Number)
  if (parts.length !== 3 || !parts[0]) return dateStr
  const [y, m, d] = parts
  const dt = new Date(Date.UTC(y, m - 1, d))
  return `${HARI_ID[dt.getUTCDay()]}, ${d} ${BULAN_ID[m - 1]} ${y}`
}

/**
 * Bangun kalimat judul yang rapi & konsisten sesuai jenis
 */
export function buildAgendaHeadline(item) {
  if (!item) return ''
  const mapel = String(item.mapel || '').trim()
  const judul = String(item.judul || '').trim()
  if (item.jenis === 'ulangan') {
    return judul ? `Ulangan ${mapel} — ${judul}` : `Ulangan ${mapel}`
  }
  if (item.jenis === 'tugas') {
    return judul ? `Tugas ${mapel} — ${judul}` : `Tugas ${mapel}`
  }
  if (item.jenis === 'praktik') {
    return judul ? `Praktik ${mapel} — ${judul}` : `Praktik ${mapel}`
  }
  return judul || (mapel && mapel !== 'Umum / Kelas' ? `Info ${mapel}` : 'Info Kelas')
}

/**
 * Badge hitung mundur flat solid sesuai jarak hari & status selesai
 */
export function getCountdownMeta(dateStr, isDone = false) {
  if (isDone) {
    return { label: '✓ Sudah Selesai', bg: '#7AE582', fg: '#0F172A', urgent: false }
  }
  const diff = getDaysDiffFromTodayWIB(dateStr)
  if (diff < 0) {
    return { label: 'Sudah Lewat', bg: '#E2E8F0', fg: '#475569', urgent: false }
  }
  if (diff === 0) {
    return { label: 'HARI INI', bg: '#E94560', fg: '#F9F7F7', urgent: true }
  }
  if (diff === 1) {
    return { label: 'BESOK (H-1)', bg: '#E94560', fg: '#F9F7F7', urgent: true }
  }
  if (diff === 2) {
    return { label: '2 HARI LAGI (H-2)', bg: '#FF9248', fg: '#0F172A', urgent: true }
  }
  return { label: `${diff} Hari Lagi`, bg: '#1A1A2E', fg: '#F9F7F7', urgent: false }
}
