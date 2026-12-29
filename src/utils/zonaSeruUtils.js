// Utility komputasi Zona Seru Siswa:
// - Streak Presensi Pagi & Lencana Otomatis
// - Opsi Check-in Mood Pagi
// - Agregasi data eBudiMulia Wrapped (termasuk daftar foto selfie presensi untuk Video Timelapse)

export const MOOD_OPTIONS = [
  {
    id: 'semangat',
    label: 'Semangat',
    emoji: '🔥',
    bg: '#7AE582',
    fg: '#0F172A',
    reply: 'Keren! Pertahankan energi positifmu hari ini — pasti banyak hal hebat yang bisa kamu raih.',
  },
  {
    id: 'santai',
    label: 'Santai',
    emoji: '😌',
    bg: '#7CD4FD',
    fg: '#0F172A',
    reply: 'Tenang dan fokus adalah ritme belajar paling nyaman. Semoga harimu berjalan lancar ya!',
  },
  {
    id: 'capek',
    label: 'Lagi Capek',
    emoji: '😮‍💨',
    bg: '#FF9248',
    fg: '#0F172A',
    reply: 'Wajar kok merasa lelah, kamu sudah berjuang keras. Jangan lupa minum air dan istirahat cukup ya.',
  },
  {
    id: 'butuh_cerita',
    label: 'Butuh Cerita',
    emoji: '🫂',
    bg: '#E94560',
    fg: '#F9F7F7',
    reply: 'Kamu nggak sendirian. Kalau ada yang bikin hati berat, Guru BK selalu siap mendengarkan tanpa menghakimi.',
  },
]

export const MOOD_BY_ID = Object.fromEntries(MOOD_OPTIONS.map(m => [m.id, m]))

/**
 * Hitung statistik streak presensi dari daftar baris presensi_harian (tipe masuk).
 * - status 'H' (Hadir Tepat Waktu) memperpanjang streak.
 * - status 'T' (Terlambat) atau 'A' (Alpha) memutus streak.
 * - status 'S'/'I' (Sakit/Izin resmi) tidak menambah streak namun tidak memutus streak.
 */
export function computePresensiStreak(rows = []) {
  // Deduplikasi per tanggal (ambil 1 presensi masuk per tanggal)
  const byDate = new Map()
  for (const r of rows || []) {
    if (!r?.tanggal) continue
    if (r.tipe && r.tipe !== 'masuk') continue
    const existing = byDate.get(r.tanggal)
    if (!existing || (!existing.selfie_url && r.selfie_url)) {
      byDate.set(r.tanggal, r)
    }
  }

  const sorted = Array.from(byDate.values()).sort((a, b) =>
    String(a.tanggal).localeCompare(String(b.tanggal))
  )

  let longestStreak = 0
  let running = 0
  let totalHadir = 0
  let totalTepatWaktu = 0
  let totalTerlambat = 0
  let earlyBirdCount = 0
  let earliestCheckin = null // { waktu: '06:24', tanggal: '2026-08-12' }

  for (const r of sorted) {
    const st = String(r.status || '').toUpperCase()
    if (st === 'H') {
      totalHadir += 1
      totalTepatWaktu += 1
      running += 1
      if (running > longestStreak) longestStreak = running

      if (r.waktu) {
        const hhmm = String(r.waktu).slice(0, 5)
        if (/^\d{2}:\d{2}$/.test(hhmm)) {
          if (hhmm <= '06:40') earlyBirdCount += 1
          if (!earliestCheckin || hhmm < earliestCheckin.waktu) {
            earliestCheckin = { waktu: hhmm, tanggal: r.tanggal }
          }
        }
      }
    } else if (st === 'T') {
      totalHadir += 1
      totalTerlambat += 1
      running = 0
    } else if (st === 'A') {
      running = 0
    }
  }

  // Hitung currentStreak dari data terbaru mundur ke belakang
  let currentStreak = 0
  for (let i = sorted.length - 1; i >= 0; i--) {
    const st = String(sorted[i].status || '').toUpperCase()
    if (st === 'H') {
      currentStreak += 1
    } else if (st === 'T' || st === 'A') {
      break
    }
    // S / I dilewati tanpa memutus
  }

  // Kumpulkan daftar foto selfie valid (urut kronologis untuk Timelapse)
  const selfieEntries = sorted
    .filter(r => r.selfie_url && /^https?:\/\//i.test(String(r.selfie_url)))
    .map(r => ({
      tanggal: r.tanggal,
      waktu: r.waktu ? String(r.waktu).slice(0, 5) : '',
      status: r.status,
      url: String(r.selfie_url),
    }))

  return {
    currentStreak,
    longestStreak,
    totalHadir,
    totalTepatWaktu,
    totalTerlambat,
    earlyBirdCount,
    earliestCheckin,
    selfieEntries,
  }
}

/**
 * Hitung koleksi lencana otomatis siswa (100% dari data riil tanpa beban input Admin)
 */
export function computeStudentBadges({
  streakStats,
  totalPositifPoin = 0,
  nilai100Count = 0,
  approvedMotivasiCount = 0,
}) {
  const longest = streakStats?.longestStreak || 0
  const early = streakStats?.earlyBirdCount || 0

  return [
    {
      id: 'streak_5',
      name: 'Api Disiplin',
      icon: '🔥',
      desc: 'Tepat waktu 5 hari beruntun',
      unlocked: longest >= 5,
      progress: `${Math.min(longest, 5)}/5 hari`,
    },
    {
      id: 'streak_20',
      name: 'Legenda Pagi',
      icon: '👑',
      desc: 'Tepat waktu 20 hari beruntun',
      unlocked: longest >= 20,
      progress: `${Math.min(longest, 20)}/20 hari`,
    },
    {
      id: 'early_bird',
      name: 'Early Bird',
      icon: '🌅',
      desc: 'Datang sebelum 06:40 (3x)',
      unlocked: early >= 3,
      progress: `${Math.min(early, 3)}/3 kali`,
    },
    {
      id: 'kolektor_100',
      name: 'Kolektor 100',
      icon: '💯',
      desc: 'Raih nilai 100 minimal 3x',
      unlocked: nilai100Count >= 3,
      progress: `${Math.min(nilai100Count, 3)}/3 nilai`,
    },
    {
      id: 'bintang_poin',
      name: 'Bintang Positif',
      icon: '⭐',
      desc: 'Kumpulkan +30 poin positif',
      unlocked: totalPositifPoin >= 30,
      progress: `${Math.min(totalPositifPoin, 30)}/30 poin`,
    },
    {
      id: 'penulis_inspiratif',
      name: 'Inspirator',
      icon: '✍️',
      desc: 'Motivasi disetujui Admin',
      unlocked: approvedMotivasiCount >= 1,
      progress: approvedMotivasiCount >= 1 ? `${approvedMotivasiCount} karya` : '0/1 karya',
    },
  ]
}
