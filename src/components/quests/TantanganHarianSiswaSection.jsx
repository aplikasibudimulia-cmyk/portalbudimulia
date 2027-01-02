import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../supabaseClient'
import KuisKilatModal from './KuisKilatModal'

function formatShortDate(dateStr) {
  if (!dateStr) return '-'
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return String(dateStr)
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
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

  // Klaim state
  const [claimingKey, setClaimingKey] = useState('')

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
      <div className="bg-white rounded-2xl border border-slate-200 p-5 text-center space-y-1.5">
        <p className="text-xs sm:text-sm font-extrabold text-slate-800">Tantangan Harian Sedang Disiapkan</p>
        <p className="text-[11px] text-slate-500">
          Database Tantangan Harian belum diaktifkan oleh Administrator.
        </p>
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
        Tantangan Harian sedang dinonaktifkan oleh sekolah.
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

  // Hitung target milestone berikutnya untuk Streak Presensi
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

  // Hitung target milestone berikutnya untuk Pejuang Pagi (Kumulatif Bulanan)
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

  return (
    <div className={embeddedInSpace ? 'space-y-3.5' : 'space-y-5 max-w-4xl mx-auto'}>
      {/* Toast Feedback */}
      {toast && (
        <div
          style={
            toast.type === 'success'
              ? { backgroundColor: '#059669', color: '#FFFFFF' }
              : { backgroundColor: '#E11D48', color: '#FFFFFF' }
          }
          className="p-3 rounded-xl text-xs font-extrabold flex items-center justify-between gap-2 shadow-sm"
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-80 hover:opacity-100 font-black cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          {errorMsg}
        </div>
      )}

      {/* Header & Meter Batas Poin Mingguan/Bulanan */}
      <div
        style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
        className="p-4 rounded-2xl border border-slate-800 space-y-3"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider"
              >
                Tantangan Harian
              </span>
              <span className="text-[11px] font-bold text-slate-300">
                {data.today_is_effective ? 'Hari Efektif' : 'Hari Non-Efektif'}
              </span>
            </div>
            <h4 className="text-sm font-extrabold text-white mt-1 leading-snug">
              Disiplin Presensi &amp; Kuis Kilat Berhadiah Poin
            </h4>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Klik <strong>Klaim</strong> setiap menyelesaikan misi agar poin masuk ke akunmu.
            </p>
          </div>

          <button
            type="button"
            onClick={() => fetchDashboard(false)}
            className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold cursor-pointer shrink-0"
            title="Muat ulang progres"
          >
            ↻
          </button>
        </div>

        {/* Kuota Klaim Poin */}
        <div className="grid grid-cols-3 gap-2">
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Minggu Ini</p>
            <p className="text-xs sm:text-sm font-black text-white mt-0.5 tabular-nums">
              {points.weekly_claimed || 0}
              <span className="text-[10px] font-bold text-slate-400">/{points.weekly_cap || 10}</span>
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Bulan Ini</p>
            <p className="text-xs sm:text-sm font-black text-white mt-0.5 tabular-nums">
              {points.monthly_claimed || 0}
              <span className="text-[10px] font-bold text-slate-400">/{points.monthly_cap || 30}</span>
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Total Quest</p>
            <p className="text-xs sm:text-sm font-black text-[#7AE582] mt-0.5 tabular-nums">
              +{points.total_claimed_ta || 0}
            </p>
          </div>
        </div>
      </div>

      {/* KOTAK HADIAH SIAP DIKLAIM (WAJIB KLIK KLAIM MANUAL) */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
            🎁 Hadiah Siap Diklaim ({claimable.length})
          </h4>
          <span className="text-[10px] font-bold text-slate-400">
            Maks {settings.claim_expiry_days || 14} hari
          </span>
        </div>

        {claimable.length === 0 ? (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-center">
            <p className="text-[11px] font-bold text-slate-600">Belum ada hadiah yang menunggu klaim.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {claimable.map((item) => {
              const uKey = `${item.quest_key}::${item.period_key}`
              const isClaiming = claimingKey === uKey
              return (
                <div
                  key={uKey}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                        className="px-1.5 py-0.5 rounded text-[10px] font-black"
                      >
                        +{item.poin}
                      </span>
                      <p className="text-xs font-extrabold text-slate-900 leading-snug">{item.title}</p>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-0.5">
                      Klaim s/d <strong>{formatShortDate(item.expires_date)}</strong>
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(claimingKey)}
                    onClick={() => handleClaim(item)}
                    style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                    className="px-3 py-2 rounded-xl text-[11px] font-extrabold hover:opacity-90 active:scale-95 transition-all cursor-pointer shrink-0"
                  >
                    {isClaiming ? '...' : `Klaim +${item.poin}`}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* KATEGORI B: KUIS KILAT 30 DETIK (+1 HARIAN & +2 SAPU BERSIH MINGGUAN) */}
      {settings.quiz_enabled && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
              ⚡ Kuis Kilat {settings.quiz_duration_sec || 30} Detik
            </h4>
            <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-extrabold text-slate-700">
              Batas {closeLabel} WIB
            </span>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div>
              {todayQuiz.state === 'ready' && (
                <>
                  <p className="text-xs font-extrabold text-slate-900">
                    Soal Acak Hari Ini Siap! (+{settings.quiz_daily_poin || 1} Poin)
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    Tiap siswa mendapat soal berbeda. Waktu {settings.quiz_duration_sec || 30} detik langsung berjalan saat klik Mulai.
                  </p>
                </>
              )}
              {todayQuiz.state === 'ongoing' && (
                <p className="text-xs font-extrabold text-amber-700">
                  Sesi Kuis Sedang Berjalan ({todayQuiz.remaining_sec || 0}d tersisa)
                </p>
              )}
              {todayQuiz.state === 'correct' && (
                <p className="text-xs font-extrabold text-emerald-700">
                  ✓ Kamu Menjawab Benar Hari Ini! (+{settings.quiz_daily_poin || 1} Poin)
                </p>
              )}
              {(todayQuiz.state === 'wrong' || todayQuiz.state === 'timeout') && (
                <p className="text-xs font-extrabold text-slate-800">
                  {todayQuiz.state === 'timeout'
                    ? '⏱️ Waktu Kuis Hari Ini Habis (Tanpa Pengurangan Poin)'
                    : '💡 Kuis Hari Ini Sudah Dikerjakan (Belum Tepat)'}
                </p>
              )}
              {todayQuiz.state === 'closed_18' && (
                <p className="text-xs font-extrabold text-amber-800">
                  🔒 Ditutup Pukul {closeLabel} WIB (Hangus untuk hari ini)
                </p>
              )}
              {todayQuiz.state === 'holiday' && (
                <p className="text-xs font-bold text-slate-600">
                  🏖️ Hari tidak efektif — Kuis Kilat libur hari ini.
                </p>
              )}
            </div>

            {(todayQuiz.state === 'ready' || todayQuiz.state === 'ongoing') && (
              <button
                type="button"
                disabled={startingQuiz}
                onClick={handleStartOrOpenQuiz}
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="w-full py-2.5 px-3 rounded-xl text-xs font-extrabold hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
              >
                {startingQuiz
                  ? 'Menyiapkan Soal...'
                  : todayQuiz.state === 'ongoing'
                  ? 'Lanjutkan Kuis Sekarang →'
                  : `⚡ Mulai Kuis Kilat (${settings.quiz_duration_sec || 30} Detik) →`}
              </button>
            )}

            {['correct', 'wrong', 'timeout'].includes(todayQuiz.state) && (
              <button
                type="button"
                onClick={handleStartOrOpenQuiz}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="w-full py-2 px-3 rounded-xl text-[11px] font-extrabold hover:opacity-90 cursor-pointer"
              >
                Lihat Kunci &amp; Pembahasan
              </button>
            )}
          </div>

          {/* Progres Sapu Bersih Sepekan */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-extrabold text-slate-700">
                Sapu Bersih Sepekan (+{settings.quiz_weekly_perfect_poin || 2} Poin)
              </span>
              <span className="font-black text-slate-900">
                {quiz.week_correct_count || 0}/{quiz.week_effective_count || 0} hari efektif
              </span>
            </div>

            {Array.isArray(quiz.week_days) && quiz.week_days.length > 0 && (
              <div className="grid grid-cols-5 gap-1.5">
                {quiz.week_days.map((wd) => {
                  let pillClass = 'bg-slate-50 border-slate-200 text-slate-600'
                  let icon = '•'
                  if (wd.status === 'correct') {
                    pillClass = 'bg-emerald-600 border-emerald-700 text-white'
                    icon = '✓'
                  } else if (wd.status === 'wrong' || wd.status === 'timeout') {
                    pillClass = 'bg-rose-600 border-rose-700 text-white'
                    icon = '✕'
                  } else if (wd.status === 'missed') {
                    pillClass = 'bg-amber-100 border-amber-300 text-amber-900'
                    icon = '–'
                  }
                  return (
                    <div
                      key={wd.tanggal}
                      className={`px-1.5 py-1.5 rounded-lg border text-center ${pillClass}`}
                    >
                      <div className="text-[10px] font-extrabold leading-tight">
                        {wd.label} {icon}
                      </div>
                      <div className="text-[9px] opacity-85 mt-0.5">{formatShortDate(wd.tanggal)}</div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* KATEGORI A: PRESENSI (2 BAR PROGRES + STREAK FREEZE) */}
      {(settings.streak_enabled || settings.early_bird_enabled) && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
              📍 Tantangan Presensi
            </h4>
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                presensi.today_valid_presensi
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : presensi.today_status === 'S' || presensi.today_status === 'I'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-slate-100 border-slate-200 text-slate-600'
              }`}
            >
              {presensi.today_valid_presensi
                ? `Hari Ini: ${presensi.today_waktu || 'Tercatat'} ✓`
                : presensi.today_status === 'S' || presensi.today_status === 'I'
                ? `Izin/Sakit (${presensi.today_status}) — Streak Aman`
                : data.today_is_effective
                ? 'Belum Presensi'
                : 'Non-Efektif'}
            </span>
          </div>

          {/* BAR 1: STREAK PRESENSI + STREAK FREEZE */}
          {settings.streak_enabled && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold text-slate-900">1. Streak Presensi</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    ❄️ Freeze: <strong>{presensi.freeze_stock || 0}/{presensi.freeze_max_stock || 2}</strong> (+1 tiap kelipatan {presensi.freeze_every_n_streak || 15})
                  </p>
                </div>
                <span className="text-sm font-black text-slate-900 tabular-nums shrink-0">
                  {currentStreak}/{streakBarTarget} hari
                </span>
              </div>

              <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  style={{ width: `${streakBarPct}%`, backgroundColor: '#0F3460' }}
                  className="h-full rounded-full transition-all duration-300"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {streakMilestones.map((m) => {
                  const reached = currentStreak >= Number(m.target)
                  return (
                    <span
                      key={m.target}
                      style={reached ? { backgroundColor: '#1A1A2E', color: '#7AE582' } : undefined}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                        reached ? 'border-slate-900' : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      {m.target}h (+{m.poin}) {reached ? '✓' : ''}
                    </span>
                  )
                })}
              </div>
            </div>
          )}

          {/* BAR 2: PEJUANG PAGI (<= 06:40 WIB KUMULATIF BULANAN) */}
          {settings.early_bird_enabled && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold text-slate-900">
                    2. Pejuang Pagi (&le; {cutoffLabel} WIB)
                  </p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    Kumulatif bulan ini ({presensi.early_bird_month})
                  </p>
                </div>
                <span className="text-sm font-black text-emerald-700 tabular-nums shrink-0">
                  {ebCount}/{ebBarTarget}×
                </span>
              </div>

              <div className="w-full h-2.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  style={{ width: `${ebBarPct}%`, backgroundColor: '#059669' }}
                  className="h-full rounded-full transition-all duration-300"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {ebMilestones.map((m) => {
                  const reached = ebCount >= Number(m.target)
                  return (
                    <span
                      key={m.target}
                      style={reached ? { backgroundColor: '#059669', color: '#FFFFFF' } : undefined}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                        reached ? 'border-emerald-700' : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      {m.target}× (+{m.poin}) {reached ? '✓' : ''}
                    </span>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TANTANGAN KELAS HARI INI (0 POIN TAMBAHAN & TANPA PERINGKAT INDIVIDU) */}
      {settings.class_challenge_enabled && classChallenge && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 space-y-2.5">
          <div>
            <h4 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
              🏆 Kekompakan Presensi Kelas Hari Ini
            </h4>
            <p className="text-[10px] text-slate-500 mt-0.5">
              Apresiasi kelas dengan presensi terlengkap hari ini (tanpa tambahan poin).
            </p>
          </div>

          <div
            style={{ backgroundColor: '#0F3460', color: '#FFFFFF' }}
            className="p-3 rounded-xl flex items-center justify-between gap-2"
          >
            <div>
              <p className="text-[10px] font-bold uppercase text-slate-300">Terlengkap Hari Ini</p>
              <p className="text-sm font-black mt-0.5">
                {classChallenge.top_kelas ? `Kelas ${classChallenge.top_kelas}` : 'Belum Ada Data'}
              </p>
              {classChallenge.top_kelas && (
                <p className="text-[10px] text-slate-200">
                  {classChallenge.top_hadir}/{classChallenge.top_total} siswa presensi
                </p>
              )}
            </div>
            {classChallenge.top_kelas && (
              <span
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-2.5 py-1 rounded-lg text-xs font-black shrink-0"
              >
                {classChallenge.top_pct}%
              </span>
            )}
          </div>

          {classChallenge.my_kelas && classChallenge.my_kelas !== '-' && (
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700">
                Kelasmu ({classChallenge.my_kelas}): {classChallenge.my_hadir}/{classChallenge.my_total} siswa
              </span>
              <span className="font-black text-slate-900">{classChallenge.my_pct}%</span>
            </div>
          )}
        </div>
      )}

      {/* RIWAYAT KLAIM SINGKAT */}
      {recentClaims.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-slate-100">
            <h4 className="text-xs font-extrabold text-slate-900">Riwayat Klaim Terakhir</h4>
          </div>
          <div className="divide-y divide-slate-100">
            {recentClaims.slice(0, 5).map((c) => (
              <div key={c.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-slate-900 truncate">{c.title}</p>
                  <p className="text-[10px] text-slate-400">{formatShortDate(c.claimed_at)}</p>
                </div>
                <span
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-2 py-0.5 rounded-md text-[11px] font-black shrink-0"
                >
                  +{c.poin}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Kuis Kilat 30 Detik */}
      <KuisKilatModal
        isOpen={quizModalOpen}
        initialAttempt={activeQuizPayload}
        durationSec={Number(settings.quiz_duration_sec) || 30}
        dailyPoin={Number(settings.quiz_daily_poin) || 1}
        onClose={() => {
          setQuizModalOpen(false)
          fetchDashboard(true)
        }}
        onFinished={() => fetchDashboard(true)}
      />
    </div>
  )
}
