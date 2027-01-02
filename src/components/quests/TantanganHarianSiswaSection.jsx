import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../supabaseClient'
import KuisKilatModal from './KuisKilatModal'
import SpaceInfoModal, { InfoIconButton } from './SpaceInfoModal'

const BULAN_INDO = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

function formatShortDate(dateStr) {
  if (!dateStr) return '-'
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return String(dateStr)
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
}

function formatMonthLabel(yyyyMm) {
  if (!yyyyMm || !/^\d{4}-\d{2}$/.test(yyyyMm)) return 'Bulan Ini'
  const [y, m] = yyyyMm.split('-').map(Number)
  return `${BULAN_INDO[m - 1] || ''} ${y}`
}

export default function TantanganHarianSiswaSection({
  studentData,
  embeddedInSpace = false,
  onPointsClaimed,
  onSummaryChange,
}) {
  const nisn = studentData?.nisn ? String(studentData.nisn).trim() : ''

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [tableMissing, setTableMissing] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [toast, setToast] = useState(null)

  // Klaim & Info Modal state
  const [claimingKey, setClaimingKey] = useState('')
  const [infoTopic, setInfoTopic] = useState(null) // null | 'umum' | 'kuis' | 'streak' | 'pejuang_pagi' | 'kelas'

  // Kuis Kilat Modal state
  const [startingQuiz, setStartingQuiz] = useState(false)
  const [quizModalOpen, setQuizModalOpen] = useState(false)
  const [activeQuizPayload, setActiveQuizPayload] = useState(null)

  const showToast = (type, text) => {
    setToast({ type, text })
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev))
    }, 4500)
  }

  const emitSummary = useCallback(
    (payload) => {
      if (!onSummaryChange) return
      if (!payload) {
        onSummaryChange({ enabled: false, claimableCount: 0, quizReady: false })
        return
      }
      const claimList = Array.isArray(payload.claimable) ? payload.claimable : []
      const qState = payload?.quiz?.today?.state
      const quizReady = Boolean(payload?.settings?.quiz_enabled && (qState === 'ready' || qState === 'ongoing'))
      onSummaryChange({
        enabled: Boolean(payload.enabled),
        claimableCount: claimList.length,
        quizReady,
      })
    },
    [onSummaryChange]
  )

  const fetchDashboard = useCallback(
    async (silent = false) => {
      if (!nisn) return
      if (!silent) setLoading(true)
      setErrorMsg('')
      try {
        const { data: res, error } = await supabase.rpc('fn_quest_get_student_dashboard', {
          p_nisn: nisn,
        })
        if (error) {
          const msg = String(error.message || '')
          if (
            error.code === '42883' ||
            error.code === '42P01' ||
            msg.includes('fn_quest_get_student_dashboard') ||
            msg.includes('quest_settings')
          ) {
            setTableMissing(true)
            emitSummary(null)
            return
          }
          throw error
        }
        setTableMissing(false)
        setData(res || null)
        emitSummary(res || null)
      } catch (err) {
        setErrorMsg(err?.message || 'Gagal memuat Tantangan Harian.')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [nisn, emitSummary]
  )

  useEffect(() => {
    fetchDashboard(false)
  }, [fetchDashboard])

  const handleStartOrOpenQuiz = async () => {
    if (!data || startingQuiz) return
    const todayQuiz = data?.quiz?.today || {}

    if (todayQuiz.state && ['correct', 'wrong', 'timeout'].includes(todayQuiz.state)) {
      setActiveQuizPayload(todayQuiz)
      setQuizModalOpen(true)
      return
    }

    setStartingQuiz(true)
    try {
      const { data: quizRes, error } = await supabase.rpc('fn_quest_start_daily_quiz')
      if (error) throw error
      setActiveQuizPayload({ ...quizRes, state: 'ongoing' })
      setQuizModalOpen(true)
      fetchDashboard(true)
    } catch (err) {
      showToast('error', err?.message || 'Tidak dapat memulai Kuis Kilat.')
      fetchDashboard(true)
    } finally {
      setStartingQuiz(false)
    }
  }

  const handleClaim = async (item) => {
    if (!item || claimingKey) return
    const uniqueKey = `${item.quest_key}::${item.period_key}`
    setClaimingKey(uniqueKey)
    try {
      const { data: claimRes, error } = await supabase.rpc('fn_quest_claim_reward', {
        p_quest_type: item.quest_type,
        p_quest_key: item.quest_key,
        p_period_key: item.period_key,
      })
      if (error) throw error
      showToast('success', `Berhasil klaim +${claimRes?.poin_added || item.poin} poin: ${item.title}!`)
      await fetchDashboard(true)
      if (onPointsClaimed) onPointsClaimed()
    } catch (err) {
      showToast('error', err?.message || 'Gagal melakukan klaim poin.')
    } finally {
      setClaimingKey('')
    }
  }

  if (tableMissing) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-5 text-center space-y-1">
        <p className="text-xs font-extrabold text-slate-800">Tantangan Harian Sedang Disiapkan</p>
        <p className="text-[11px] text-slate-500">Database Tantangan Harian belum diaktifkan Admin.</p>
      </div>
    )
  }

  if (loading && !data) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-xs font-bold text-slate-400">
        Memuat Tantangan Harian...
      </div>
    )
  }

  if (!data || !data.enabled) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-5 text-center text-xs font-bold text-slate-500">
        Tantangan Harian sedang tidak aktif.
      </div>
    )
  }

  const settings = data.settings || {}
  const presensi = data.presensi || {}
  const quiz = data.quiz || {}
  const todayQuiz = quiz.today || {}
  const points = data.points || {}
  const claimable = Array.isArray(data.claimable) ? data.claimable : []
  const recentClaims = Array.isArray(data.recent_claims) ? data.recent_claims : []
  const classChallenge = data.class_challenge || null

  const streakMilestones = Array.isArray(settings.streak_milestones)
    ? [...settings.streak_milestones].sort((a, b) => Number(a.target) - Number(b.target))
    : []
  const currentStreak = Number(presensi.current_streak) || 0
  const nextStreakM =
    streakMilestones.find((m) => Number(m.target) > currentStreak) ||
    streakMilestones[streakMilestones.length - 1] ||
    { target: 5, poin: 2 }
  const streakBarTarget = Math.max(1, Number(nextStreakM.target) || 5)
  const streakBarPct = Math.min(100, Math.round((currentStreak / streakBarTarget) * 100))

  const ebMilestones = Array.isArray(settings.early_bird_milestones)
    ? [...settings.early_bird_milestones].sort((a, b) => Number(a.target) - Number(b.target))
    : []
  const ebCount = Number(presensi.early_bird_count) || 0
  const nextEbM =
    ebMilestones.find((m) => Number(m.target) > ebCount) ||
    ebMilestones[ebMilestones.length - 1] ||
    { target: 3, poin: 1 }
  const ebBarTarget = Math.max(1, Number(nextEbM.target) || 3)
  const ebBarPct = Math.min(100, Math.round((ebCount / ebBarTarget) * 100))

  const cutoffLabel = data?.student?.early_bird_cutoff || settings.early_bird_cutoff || '06:40'
  const closeLabel = settings.quiz_close_time || '18:00'
  const durationSec = Number(settings.quiz_duration_sec) || 30
  const dailyQuizPoin = Number(settings.quiz_daily_poin) || 1
  const weeklyQuizPoin = Number(settings.quiz_weekly_perfect_poin) || 2
  const weekEffCount = Number(quiz.week_effective_count) || 0
  const weekCorCount = Number(quiz.week_correct_count) || 0

  // Konfigurasi konten detail untuk setiap tombol (i)
  const getInfoModalConfig = () => {
    if (infoTopic === 'umum') {
      return {
        badge: 'Panduan Umum',
        title: 'Cara Kerja & Aturan Klaim Poin',
        subtitle: 'Ketentuan perolehan poin positif dari Tantangan Harian eBudiMulia.',
        sections: [
          {
            heading: 'Ketentuan Klaim & Batas Poin',
            items: [
              {
                title: 'Wajib Klaim Manual',
                text: 'Poin tidak masuk secara otomatis. Setiap tantangan yang selesai akan masuk ke daftar Hadiah Siap Diklaim dan wajib kamu klik Klaim.',
              },
              {
                title: 'Masa Berlaku Hadiah',
                text: `Hadiah yang belum diklaim memiliki batas waktu ${settings.claim_expiry_days || 14} hari sejak tanggal tercapai sebelum hangus.`,
              },
              {
                title: 'Batas Poin Mingguan & Bulanan',
                text: `Untuk menjaga keseimbangan poin sekolah, klaim dibatasi maksimal ${points.weekly_cap || 10} poin per minggu dan ${points.monthly_cap || 30} poin per bulan.`,
              },
              {
                title: 'Mengikuti Hari Efektif Sekolah',
                text: 'Hari Sabtu/Minggu serta tanggal libur atau hari tidak efektif yang ditetapkan sekolah otomatis dilewati dan tidak merugikan progresmu.',
              },
              {
                title: 'Tercatat Resmi di Poin Positif',
                text: 'Setiap poin yang berhasil diklaim langsung tercatat pada riwayat Catatan Poin Siswa di tahun ajaran berjalan.',
              },
            ],
          },
        ],
      }
    }

    if (infoTopic === 'kuis') {
      return {
        badge: 'Detail Tantangan',
        title: `Kuis Kilat ${durationSec} Detik`,
        subtitle: 'Uji wawasan harian dengan soal acak yang berbeda untuk setiap siswa.',
        sections: [
          {
            heading: 'Aturan Pengerjaan & Poin',
            items: [
              {
                title: 'Soal Berbeda Tiap Siswa',
                text: 'Setiap siswa mendapatkan 1 pertanyaan acak sesuai jenjang kelasnya setiap hari efektif sekolah.',
              },
              {
                title: `Waktu ${durationSec} Detik`,
                text: `Hitung mundur ${durationSec} detik langsung berjalan di server saat kamu menekan tombol Mulai.`,
              },
              {
                title: `Batas Pukul ${closeLabel} WIB`,
                text: `Kuis Kilat hanya dapat dikerjakan maksimal pukul ${closeLabel} WIB (jam 6 sore). Jika terlewat, kuis hari tersebut otomatis hangus.`,
              },
              {
                title: `Poin Harian (+${dailyQuizPoin} Poin)`,
                text: `Setiap jawaban yang benar menghasilkan hadiah +${dailyQuizPoin} poin positif yang siap diklaim.`,
              },
              {
                title: `Bonus Sapu Bersih Sepekan (+${weeklyQuizPoin} Poin)`,
                text: `Jika kamu menjawab benar di seluruh hari efektif pada minggu tersebut, kamu mendapat tambahan +${weeklyQuizPoin} poin. Jika dalam seminggu ada hari libur (misal hanya 3 hari efektif), cukup 3 hari efektif itu saja yang dihitung.`,
              },
              {
                title: 'Tanpa Pengurangan Poin',
                text: 'Jawaban yang belum tepat atau kehabisan waktu tidak pernah mengurangi poinmu. Kamu juga dapat melaporkan soal ke Admin bila menemukan kekeliruan.',
              },
            ],
          },
        ],
      }
    }

    if (infoTopic === 'streak') {
      return {
        badge: 'Tantangan Presensi',
        title: 'Streak Presensi & Streak Freeze',
        subtitle: 'Konsistensi presensi berturut-turut pada hari efektif sekolah.',
        sections: [
          {
            heading: 'Aturan Perhitungan Streak',
            items: [
              {
                title: 'Hari Efektif Berturut-turut',
                text: 'Streak bertambah +1 setiap kamu melakukan presensi pada hari efektif sekolah. Hari libur otomatis dilewati tanpa memutus streak.',
              },
              {
                title: 'Perangkat Presensi Sah',
                text: 'Presensi wajib dilakukan melalui perangkatmu sendiri (Geofence / Scan QR) atau melalui perangkat Petugas Piket sekolah.',
              },
              {
                title: 'Sakit (S) & Izin (I) Resmi',
                text: 'Apabila berhalangan karena Sakit atau Izin resmi yang tercatat di sekolah, hari tersebut tidak menambah streak namun TIDAK memutus streak-mu.',
              },
              {
                title: 'Pelindung Streak Freeze',
                text: `Setiap mencapai streak kelipatan ${presensi.freeze_every_n_streak || 15} hari (15, 30, 45, dst.), kamu otomatis mendapat +1 Streak Freeze (maksimal simpan ${presensi.freeze_max_stock || 2}). Freeze otomatis terpakai melindungi streak jika suatu hari kamu lupa/gagal presensi.`,
              },
              {
                title: 'Kendala Teknis Perangkat',
                text: 'Jika ponsel atau GPS bermasalah saat di sekolah, lapor ke petugas piket/Admin agar tanggal tersebut dapat dipulihkan.',
              },
            ],
          },
          {
            heading: 'Tabel Target & Hadiah Poin Streak',
            table: {
              headers: ['Target Streak Presensi', 'Hadiah Poin'],
              rows: streakMilestones.map((m) => ({
                col1: `${m.target} Hari Berturut-turut`,
                col2: `+${m.poin} Poin`,
                reached: currentStreak >= Number(m.target),
              })),
            },
          },
        ],
      }
    }

    if (infoTopic === 'pejuang_pagi') {
      return {
        badge: 'Tantangan Presensi',
        title: `Pejuang Pagi (Presensi ≤ ${cutoffLabel} WIB)`,
        subtitle: `Rekap kumulatif presensi pagi sepanjang ${formatMonthLabel(presensi.early_bird_month)}.`,
        sections: [
          {
            heading: 'Aturan Pejuang Pagi',
            items: [
              {
                title: `Batas Waktu Pukul ${cutoffLabel} WIB`,
                text: `Walaupun batas akhir presensi sekolah pukul 06:50 WIB, tantangan ini melatih kedisiplinan agar sudah presensi maksimal pukul ${cutoffLabel} WIB.`,
              },
              {
                title: 'Dihitung Kumulatif Per Bulan',
                text: 'Tidak harus berturut-turut. Seluruh hari di bulan berjalan saat kamu presensi ≤ ' + cutoffLabel + ' WIB dijumlahkan dan direset setiap awal bulan baru.',
              },
              {
                title: 'Perangkat Presensi Sah',
                text: 'Sama seperti Streak Presensi, hanya menghitung presensi sah dari perangkat siswa atau perangkat Petugas Piket.',
              },
            ],
          },
          {
            heading: `Tabel Hadiah Bulan ${formatMonthLabel(presensi.early_bird_month)}`,
            table: {
              headers: ['Jumlah Presensi ≤ ' + cutoffLabel, 'Hadiah Poin'],
              rows: ebMilestones.map((m) => ({
                col1: `${m.target} Kali dalam Sebulan`,
                col2: `+${m.poin} Poin`,
                reached: ebCount >= Number(m.target),
              })),
            },
          },
        ],
      }
    }

    if (infoTopic === 'kelas') {
      return {
        badge: 'Kekompakan Kelas',
        title: 'Presensi Kelas Terlengkap Hari Ini',
        subtitle: 'Apresiasi solidaritas dan ketertiban presensi satu kelas.',
        sections: [
          {
            heading: 'Ketentuan Kekompakan Kelas',
            items: [
              {
                title: 'Persentase Presensi Kelas',
                text: 'Menampilkan kelas dengan persentase siswa yang sudah melakukan presensi paling lengkap pada hari ini.',
              },
              {
                title: 'Tanpa Tambahan Poin',
                text: 'Fitur ini murni sebagai papan apresiasi kekompakan kelas dan tidak memberikan poin tambahan.',
              },
              {
                title: 'Tanpa Peringkat Individu',
                text: 'Tidak ada papan peringkat antar individu siswa sehingga setiap siswa fokus pada perkembangan dirinya masing-masing.',
              },
            ],
          },
        ],
      }
    }

    return null
  }

  const activeInfoConfig = getInfoModalConfig()

  // Label ringkas untuk status Kuis Kilat hari ini
  const getQuizStatusText = () => {
    if (todayQuiz.state === 'ready') return `Tersedia s/d ${closeLabel} WIB (+${dailyQuizPoin} poin)`
    if (todayQuiz.state === 'ongoing') return `Sedang berjalan (${todayQuiz.remaining_sec || 0}d tersisa)`
    if (todayQuiz.state === 'correct') return `Dijawab benar hari ini (+${dailyQuizPoin} poin)`
    if (todayQuiz.state === 'timeout') return 'Waktu habis hari ini'
    if (todayQuiz.state === 'wrong') return 'Sudah dikerjakan hari ini'
    if (todayQuiz.state === 'closed_18') return `Ditutup pukul ${closeLabel} WIB`
    return 'Libur hari tidak efektif'
  }

  return (
    <div className={embeddedInSpace ? 'space-y-3' : 'space-y-4 max-w-2xl mx-auto'}>
      {/* Toast Feedback */}
      {toast && (
        <div
          style={
            toast.type === 'success'
              ? { backgroundColor: '#059669', color: '#FFFFFF' }
              : { backgroundColor: '#E11D48', color: '#FFFFFF' }
          }
          className="px-3.5 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-between gap-2"
        >
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} className="font-black cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          {errorMsg}
        </div>
      )}

      {/* 1. HEADER RINGKAS KUOTA POIN + TOMBOL (i) */}
      <div
        style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
        className="p-3.5 rounded-2xl border border-slate-800 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
              className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider shrink-0"
            >
              Kuota Klaim
            </span>
            <span className="text-[11px] font-bold text-slate-300 truncate">
              {data.today_is_effective ? 'Hari Efektif' : 'Hari Non-Efektif'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => fetchDashboard(false)}
              title="Segarkan"
              className="w-6 h-6 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-bold flex items-center justify-center cursor-pointer"
            >
              ↻
            </button>
            <InfoIconButton
              dark={true}
              title="Aturan klaim & batas poin"
              onClick={() => setInfoTopic('umum')}
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="py-2 px-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[9px] font-bold uppercase text-slate-400">Minggu Ini</p>
            <p className="text-xs font-black text-white mt-0.5 tabular-nums">
              {points.weekly_claimed || 0}/{points.weekly_cap || 10}
            </p>
          </div>
          <div className="py-2 px-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[9px] font-bold uppercase text-slate-400">Bulan Ini</p>
            <p className="text-xs font-black text-white mt-0.5 tabular-nums">
              {points.monthly_claimed || 0}/{points.monthly_cap || 30}
            </p>
          </div>
          <div className="py-2 px-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[9px] font-bold uppercase text-slate-400">Terkumpul</p>
            <p className="text-xs font-black text-[#7AE582] mt-0.5 tabular-nums">
              +{points.total_claimed_ta || 0}
            </p>
          </div>
        </div>
      </div>

      {/* 2. HADIAH SIAP DIKLAIM (HANYA MUNCUL PENUH BILA ADA HADIAH, ATAU 1 BARIS TIPIS BILA 0) */}
      {claimable.length > 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-900">
              🎁 Hadiah Siap Diklaim ({claimable.length})
            </span>
            <InfoIconButton onClick={() => setInfoTopic('umum')} />
          </div>

          <div className="space-y-2">
            {claimable.map((item) => {
              const uKey = `${item.quest_key}::${item.period_key}`
              const isClaiming = claimingKey === uKey
              return (
                <div
                  key={uKey}
                  className="px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-slate-900 truncate">{item.title}</p>
                    <p className="text-[10px] text-slate-500">
                      s/d {formatShortDate(item.expires_date)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(claimingKey)}
                    onClick={() => handleClaim(item)}
                    style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-black hover:opacity-90 cursor-pointer shrink-0"
                  >
                    {isClaiming ? '...' : `Klaim +${item.poin}`}
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-slate-700">🎁 Hadiah Siap Diklaim</span>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-400">0 hadiah</span>
            <InfoIconButton onClick={() => setInfoTopic('umum')} />
          </div>
        </div>
      )}

      {/* 3. KUIS KILAT 30 DETIK — SIMPEL & RAPI DENGAN TOMBOL (i) DI KANAN */}
      {settings.quiz_enabled && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-xs font-extrabold text-slate-900">
                ⚡ Kuis Kilat {durationSec} Detik
              </h4>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">{getQuizStatusText()}</p>
            </div>
            <InfoIconButton
              title="Detail aturan Kuis Kilat"
              onClick={() => setInfoTopic('kuis')}
            />
          </div>

          {(todayQuiz.state === 'ready' || todayQuiz.state === 'ongoing') && (
            <button
              type="button"
              disabled={startingQuiz}
              onClick={handleStartOrOpenQuiz}
              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
              className="w-full py-2.5 px-3 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer"
            >
              {startingQuiz
                ? 'Menyiapkan Soal...'
                : todayQuiz.state === 'ongoing'
                ? 'Lanjutkan Kuis →'
                : `Mulai Kuis (${durationSec} Detik) →`}
            </button>
          )}

          {['correct', 'wrong', 'timeout'].includes(todayQuiz.state) && (
            <button
              type="button"
              onClick={handleStartOrOpenQuiz}
              style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
              className="w-full py-2 px-3 rounded-xl text-[11px] font-extrabold hover:opacity-90 cursor-pointer"
            >
              Lihat Pembahasan Soal Hari Ini
            </button>
          )}

          {/* Baris Tipis Progres Sapu Bersih Minggu Ini */}
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-600">
              Bonus Sepekan (+{weeklyQuizPoin})
            </span>

            {weekEffCount > 0 && Array.isArray(quiz.week_days) ? (
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-1">
                  {quiz.week_days.map((wd) => {
                    let dotClass = 'bg-slate-200 text-slate-600'
                    if (wd.status === 'correct') dotClass = 'bg-emerald-600 text-white'
                    else if (wd.status === 'wrong' || wd.status === 'timeout') dotClass = 'bg-rose-600 text-white'
                    else if (wd.status === 'missed') dotClass = 'bg-amber-200 text-amber-900'
                    return (
                      <span
                        key={wd.tanggal}
                        title={`${wd.label} (${wd.tanggal})`}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold ${dotClass}`}
                      >
                        {wd.label.slice(0, 2)}
                      </span>
                    )
                  })}
                </div>
                <span className="text-[11px] font-extrabold text-slate-900 tabular-nums">
                  {weekCorCount}/{weekEffCount}
                </span>
              </div>
            ) : (
              <span className="text-[11px] font-bold text-slate-400">Minggu Libur</span>
            )}
          </div>
        </div>
      )}

      {/* 4. TANTANGAN PRESENSI — 2 BAR BERSIH TANPA TUMPUKAN CHIP, TOMBOL (i) DI PALING KANAN */}
      {(settings.streak_enabled || settings.early_bird_enabled) && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-3">
          {/* Bar 1: Streak Presensi */}
          {settings.streak_enabled && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-extrabold text-slate-900 truncate">
                    🔥 Streak Presensi
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700 shrink-0">
                    ❄️ {presensi.freeze_stock || 0}/{presensi.freeze_max_stock || 2}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-black text-slate-900 tabular-nums">
                    {currentStreak}/{streakBarTarget} hari
                  </span>
                  <InfoIconButton
                    title="Informasi lengkap Streak Presensi & tabel poin"
                    onClick={() => setInfoTopic('streak')}
                  />
                </div>
              </div>

              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  style={{ width: `${streakBarPct}%`, backgroundColor: '#0F3460' }}
                  className="h-full rounded-full transition-all duration-300"
                />
              </div>
            </div>
          )}

          {settings.streak_enabled && settings.early_bird_enabled && (
            <div className="border-t border-slate-100" />
          )}

          {/* Bar 2: Pejuang Pagi */}
          {settings.early_bird_enabled && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900 truncate">
                  🌅 Pejuang Pagi (&le; {cutoffLabel})
                </span>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-black text-emerald-700 tabular-nums">
                    {ebCount}/{ebBarTarget}×
                  </span>
                  <InfoIconButton
                    title="Informasi lengkap Pejuang Pagi & tabel poin"
                    onClick={() => setInfoTopic('pejuang_pagi')}
                  />
                </div>
              </div>

              <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  style={{ width: `${ebBarPct}%`, backgroundColor: '#059669' }}
                  className="h-full rounded-full transition-all duration-300"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. KEKOMPAKAN PRESENSI KELAS HARI INI — RINGKAS 1 KARTU + TOMBOL (i) DI KANAN */}
      {settings.class_challenge_enabled && classChallenge && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-900">
              🏆 Presensi Kelas Terlengkap
            </span>
            <InfoIconButton
              title="Informasi kekompakan presensi kelas"
              onClick={() => setInfoTopic('kelas')}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-600">
              {classChallenge.top_kelas
                ? `Kelas ${classChallenge.top_kelas} (${classChallenge.top_hadir}/${classChallenge.top_total})`
                : 'Belum ada presensi hari ini'}
            </span>
            {classChallenge.top_kelas && (
              <span
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-2 py-0.5 rounded-md text-[11px] font-black shrink-0"
              >
                {classChallenge.top_pct}%
              </span>
            )}
          </div>

          {classChallenge.my_kelas && classChallenge.my_kelas !== '-' && (
            <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <span>Kelasmu ({classChallenge.my_kelas})</span>
              <span className="font-extrabold text-slate-700">
                {classChallenge.my_hadir}/{classChallenge.my_total} ({classChallenge.my_pct}%)
              </span>
            </div>
          )}
        </div>
      )}

      {/* 6. RIWAYAT KLAIM SINGKAT */}
      {recentClaims.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-slate-100">
            <h4 className="text-xs font-extrabold text-slate-900">Riwayat Klaim Terakhir</h4>
          </div>
          <div className="divide-y divide-slate-100">
            {recentClaims.slice(0, 4).map((c) => (
              <div key={c.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-800 truncate">{c.title}</span>
                <span
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-2 py-0.5 rounded text-[10px] font-black shrink-0"
                >
                  +{c.poin}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Detail Informasi (i) */}
      <SpaceInfoModal
        open={Boolean(activeInfoConfig)}
        onClose={() => setInfoTopic(null)}
        badge={activeInfoConfig?.badge}
        title={activeInfoConfig?.title}
        subtitle={activeInfoConfig?.subtitle}
        sections={activeInfoConfig?.sections || []}
      />

      {/* Modal Kuis Kilat 30 Detik */}
      <KuisKilatModal
        isOpen={quizModalOpen}
        initialAttempt={activeQuizPayload}
        durationSec={durationSec}
        dailyPoin={dailyQuizPoin}
        onClose={() => {
          setQuizModalOpen(false)
          fetchDashboard(true)
        }}
        onFinished={() => fetchDashboard(true)}
      />
    </div>
  )
}
