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
  mode = 'full', // 'full' | 'beranda'
  onOpenFullMenu,
  onPointsClaimed,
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

  const fetchDashboard = useCallback(async (silent = false) => {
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
          return
        }
        throw error
      }
      setTableMissing(false)
      setData(res || null)
    } catch (err) {
      setErrorMsg(err?.message || 'Gagal memuat Tantangan Harian.')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [nisn])

  useEffect(() => {
    fetchDashboard(false)
  }, [fetchDashboard])

  const handleStartOrOpenQuiz = async () => {
    if (!data || startingQuiz) return
    const todayQuiz = data?.quiz?.today || {}

    // Jika sudah selesai hari ini, tampilkan modal pembahasan
    if (todayQuiz.state && ['correct', 'wrong', 'timeout'].includes(todayQuiz.state)) {
      setActiveQuizPayload(todayQuiz)
      setQuizModalOpen(true)
      return
    }

    // Jika sedang ongoing atau ready, panggil RPC start_daily_quiz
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
    if (mode === 'beranda') return null
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center space-y-2">
        <p className="text-sm font-extrabold text-slate-800">Tantangan Harian Sedang Disiapkan</p>
        <p className="text-xs text-slate-500">
          Database Tantangan Harian belum diaktifkan oleh Administrator.
        </p>
      </div>
    )
  }

  if (loading && !data) {
    if (mode === 'beranda') return null
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs font-bold text-slate-400">
        Memuat Tantangan Harian...
      </div>
    )
  }

  if (!data || !data.enabled) {
    return null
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

  // ============================================================================
  // MODE RINGKAS DI BERANDA SISWA
  // ============================================================================
  if (mode === 'beranda') {
    if (settings.show_on_student_beranda === false) return null

    return (
      <>
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-base font-black shrink-0"
              >
                🎯
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 leading-tight">
                    Tantangan Harian
                  </h3>
                  {claimable.length > 0 && (
                    <span
                      style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                      className="px-2 py-0.5 rounded-md text-[10px] font-extrabold"
                    >
                      {claimable.length} Hadiah Siap Diklaim!
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 truncate">
                  Disiplin presensi &amp; Kuis Kilat 30 detik berhadiah poin positif
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {settings.quiz_enabled && todayQuiz.state === 'ready' && (
                <button
                  type="button"
                  disabled={startingQuiz}
                  onClick={handleStartOrOpenQuiz}
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-3 py-1.5 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer"
                >
                  {startingQuiz ? 'Memuat...' : '⚡ Kuis 30d'}
                </button>
              )}
              {onOpenFullMenu && (
                <button
                  type="button"
                  onClick={onOpenFullMenu}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer"
                >
                  {claimable.length > 0 ? `Klaim (${claimable.length}) →` : 'Buka →'}
                </button>
              )}
            </div>
          </div>

          <div className="p-4 sm:px-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            {settings.streak_enabled && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span>🔥 Streak Presensi</span>
                  <span className="font-extrabold text-slate-900">
                    {currentStreak} / {streakBarTarget} hari
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden mt-2">
                  <div
                    style={{ width: `${streakBarPct}%`, backgroundColor: '#0F3460' }}
                    className="h-full rounded-full"
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold text-slate-500">
                  <span>❄️ Freeze: {presensi.freeze_stock || 0}/{presensi.freeze_max_stock || 2}</span>
                  <span>+{nextStreakM.poin} poin</span>
                </div>
              </div>
            )}

            {settings.early_bird_enabled && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span>🌅 Pejuang Pagi (&le; {cutoffLabel})</span>
                  <span className="font-extrabold text-slate-900">
                    {ebCount} / {ebBarTarget}×
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden mt-2">
                  <div
                    style={{ width: `${ebBarPct}%`, backgroundColor: '#059669' }}
                    className="h-full rounded-full"
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold text-slate-500">
                  <span>Kumulatif bulan ini</span>
                  <span>+{nextEbM.poin} poin</span>
                </div>
              </div>
            )}

            {settings.quiz_enabled && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span>⚡ Kuis Kilat Hari Ini</span>
                  <span className="text-[10px] font-extrabold text-slate-500">
                    Minggu: {quiz.week_correct_count || 0}/{quiz.week_effective_count || 0}
                  </span>
                </div>
                <div className="mt-2">
                  {todayQuiz.state === 'ready' ? (
                    <span className="text-[11px] font-extrabold text-emerald-700">
                      Tersedia s/d pukul {closeLabel} WIB (+{settings.quiz_daily_poin || 1} poin)
                    </span>
                  ) : todayQuiz.state === 'correct' ? (
                    <span className="text-[11px] font-extrabold text-emerald-700">
                      ✓ Dijawab Benar Hari Ini
                    </span>
                  ) : todayQuiz.state === 'wrong' || todayQuiz.state === 'timeout' ? (
                    <span className="text-[11px] font-bold text-slate-600">
                      Sudah dikerjakan hari ini
                    </span>
                  ) : todayQuiz.state === 'closed_18' ? (
                    <span className="text-[11px] font-bold text-amber-700">
                      Ditutup pukul {closeLabel} WIB
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold text-slate-500">
                      Hari tidak efektif (libur)
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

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
      </>
    )
  }

  // ============================================================================
  // MODE LENGKAP (HALAMAN TANTANGAN HARIAN SISWA)
  // ============================================================================
  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      {/* Toast Feedback */}
      {toast && (
        <div
          style={
            toast.type === 'success'
              ? { backgroundColor: '#059669', color: '#FFFFFF' }
              : { backgroundColor: '#E11D48', color: '#FFFFFF' }
          }
          className="p-3.5 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-between gap-3 shadow-sm"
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
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
          {errorMsg}
        </div>
      )}

      {/* Header & Meter Batas Poin Mingguan/Bulanan */}
      <div
        style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
        className="p-5 sm:p-6 rounded-2xl border border-slate-800 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-2.5 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider"
              >
                Tantangan Harian
              </span>
              <span className="text-xs font-bold text-slate-300">
                {data.today_is_effective ? 'Hari Efektif Sekolah' : 'Hari Tidak Efektif / Libur'}
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white mt-1.5">
              Bangun Disiplin Presensi &amp; Wawasan Setiap Hari
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Selesaikan tantangan lalu klik <strong>Klaim</strong> agar poin positif tercatat ke akunmu.
            </p>
          </div>

          <button
            type="button"
            onClick={() => fetchDashboard(false)}
            className="self-start sm:self-auto px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer shrink-0"
          >
            ↻ Muat Ulang
          </button>
        </div>

        {/* Kuota Klaim Poin */}
        <div className="grid grid-cols-3 gap-2.5 pt-1">
          <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Klaim Minggu Ini</p>
            <p className="text-sm sm:text-base font-black text-white mt-0.5 tabular-nums">
              {points.weekly_claimed || 0} <span className="text-xs font-bold text-slate-400">/ {points.weekly_cap || 10} poin</span>
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Klaim Bulan Ini</p>
            <p className="text-sm sm:text-base font-black text-white mt-0.5 tabular-nums">
              {points.monthly_claimed || 0} <span className="text-xs font-bold text-slate-400">/ {points.monthly_cap || 30} poin</span>
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-900 border border-slate-800">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Poin Quest</p>
            <p className="text-sm sm:text-base font-black text-[#7AE582] mt-0.5 tabular-nums">
              +{points.total_claimed_ta || 0} <span className="text-xs font-bold text-slate-400">poin</span>
            </p>
          </div>
        </div>
      </div>

      {/* KOTAK HADIAH SIAP DIKLAIM (WAJIB KLIK KLAIM MANUAL) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
              🎁 Hadiah Poin Siap Diklaim ({claimable.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Poin tidak masuk otomatis — klik tombol Klaim sebelum batas kedaluwarsa ({settings.claim_expiry_days || 14} hari).
            </p>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          {claimable.length === 0 ? (
            <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <p className="text-xs font-bold text-slate-700">Belum ada hadiah yang menunggu klaim saat ini.</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Capai target Streak Presensi, Pejuang Pagi, atau jawab benar Kuis Kilat hari ini!
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {claimable.map((item) => {
                const uKey = `${item.quest_key}::${item.period_key}`
                const isClaiming = claimingKey === uKey
                return (
                  <div
                    key={uKey}
                    className="p-3.5 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                          className="px-2 py-0.5 rounded-md text-[11px] font-black"
                        >
                          +{item.poin} Poin
                        </span>
                        <p className="text-xs sm:text-sm font-extrabold text-slate-900">{item.title}</p>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {item.subtitle} &bull; Klaim s/d <strong>{formatShortDate(item.expires_date)}</strong>
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(claimingKey)}
                      onClick={() => handleClaim(item)}
                      style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
                      className="px-4 py-2.5 rounded-xl text-xs font-extrabold hover:opacity-90 active:scale-95 transition-all cursor-pointer shrink-0"
                    >
                      {isClaiming ? 'Mengklaim...' : `Klaim +${item.poin} Poin`}
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* KATEGORI A: PRESENSI (2 BAR PROGRES + STREAK FREEZE) */}
      {(settings.streak_enabled || settings.early_bird_enabled) && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                📍 Tantangan Presensi
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Dihitung dari presensi perangkat/piket di hari efektif sekolah (Sakit/Izin resmi tidak memutus streak).
              </p>
            </div>

            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${
                presensi.today_valid_presensi
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : presensi.today_status === 'S' || presensi.today_status === 'I'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-slate-100 border-slate-200 text-slate-600'
              }`}
            >
              {presensi.today_valid_presensi
                ? `Presensi Hari Ini: ${presensi.today_waktu || 'Tercatat'} ✓`
                : presensi.today_status === 'S' || presensi.today_status === 'I'
                ? `Hari Ini Izin/Sakit (${presensi.today_status}) — Streak Aman`
                : data.today_is_effective
                ? 'Belum Presensi Hari Ini'
                : 'Hari Non-Efektif'}
            </span>
          </div>

          <div className="p-5 space-y-5">
            {/* BAR 1: STREAK PRESENSI + STREAK FREEZE */}
            {settings.streak_enabled && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-sm font-extrabold text-slate-900">
                        1. Streak Presensi Berturut-turut
                      </h4>
                      <span
                        style={{ backgroundColor: '#0F3460', color: '#FFFFFF' }}
                        className="px-2 py-0.5 rounded-md text-[10px] font-extrabold"
                      >
                        ❄️ Streak Freeze: {presensi.freeze_stock || 0} / {presensi.freeze_max_stock || 2}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Otomatis dapat +1 Streak Freeze setiap kelipatan {presensi.freeze_every_n_streak || 15} streak (berikutnya di {presensi.next_freeze_at || 15} hari).
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-xl font-black text-slate-900 tabular-nums">{currentStreak}</span>
                    <span className="text-xs font-bold text-slate-500"> / {streakBarTarget} hari</span>
                  </div>
                </div>

                <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    style={{ width: `${streakBarPct}%`, backgroundColor: '#0F3460' }}
                    className="h-full rounded-full transition-all duration-300"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {streakMilestones.map((m) => {
                    const reached = currentStreak >= Number(m.target)
                    return (
                      <span
                        key={m.target}
                        style={
                          reached
                            ? { backgroundColor: '#1A1A2E', color: '#7AE582' }
                            : undefined
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${
                          reached
                            ? 'border-slate-900'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        {m.target} Hari = +{m.poin} Poin {reached ? '✓' : ''}
                      </span>
                    )
                  })}
                </div>
              </div>
            )}

            {/* BAR 2: PEJUANG PAGI (<= 06:40 WIB KUMULATIF BULANAN) */}
            {settings.early_bird_enabled && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="text-sm font-extrabold text-slate-900">
                        2. Pejuang Pagi (Presensi &le; {cutoffLabel} WIB)
                      </h4>
                      {presensi.today_early_bird && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-extrabold">
                          Tercapai Hari Ini ✓
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Jumlah kumulatif presensi maksimal pukul {cutoffLabel} WIB sepanjang bulan ini ({presensi.early_bird_month}).
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-xl font-black text-emerald-700 tabular-nums">{ebCount}</span>
                    <span className="text-xs font-bold text-slate-500"> / {ebBarTarget}× bulan ini</span>
                  </div>
                </div>

                <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    style={{ width: `${ebBarPct}%`, backgroundColor: '#059669' }}
                    className="h-full rounded-full transition-all duration-300"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {ebMilestones.map((m) => {
                    const reached = ebCount >= Number(m.target)
                    return (
                      <span
                        key={m.target}
                        style={
                          reached
                            ? { backgroundColor: '#059669', color: '#FFFFFF' }
                            : undefined
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${
                          reached
                            ? 'border-emerald-700'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        {m.target}× Bulan Ini = +{m.poin} Poin {reached ? '✓' : ''}
                      </span>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* KATEGORI B: KUIS KILAT 30 DETIK (+1 HARIAN & +2 SAPU BERSIH MINGGUAN) */}
      {settings.quiz_enabled && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                ⚡ Kuis Kilat {settings.quiz_duration_sec || 30} Detik
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                1 soal acak berbeda tiap siswa &bull; Benar <strong>+{settings.quiz_daily_poin || 1} poin</strong> &bull; Sapu bersih semua hari efektif sepekan <strong>+{settings.quiz_weekly_perfect_poin || 2} poin</strong>
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-extrabold text-slate-700">
              Batas Pukul {closeLabel} WIB
            </span>
          </div>

          <div className="p-5 space-y-4">
            {/* Kartu Aksi Kuis Hari Ini */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                {todayQuiz.state === 'ready' && (
                  <>
                    <p className="text-sm font-extrabold text-slate-900">
                      Soal Hari Ini Siap Dikerjakan!
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Waktu {settings.quiz_duration_sec || 30} detik langsung berjalan begitu kamu menekan tombol Mulai. Maksimal pukul {closeLabel} WIB.
                    </p>
                  </>
                )}
                {todayQuiz.state === 'ongoing' && (
                  <>
                    <p className="text-sm font-extrabold text-amber-700">
                      Sesi Kuis Sedang Berjalan ({todayQuiz.remaining_sec || 0} detik tersisa)
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Segera lanjutkan dan kirim jawabanmu sebelum waktu habis!
                    </p>
                  </>
                )}
                {todayQuiz.state === 'correct' && (
                  <>
                    <p className="text-sm font-extrabold text-emerald-700">
                      ✓ Kamu Menjawab Benar Hari Ini! (+{settings.quiz_daily_poin || 1} Poin)
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Klaim poinmu di kotak Hadiah Siap Diklaim di atas, atau lihat kembali pembahasan soal.
                    </p>
                  </>
                )}
                {(todayQuiz.state === 'wrong' || todayQuiz.state === 'timeout') && (
                  <>
                    <p className="text-sm font-extrabold text-slate-800">
                      {todayQuiz.state === 'timeout'
                        ? '⏱️ Waktu Kuis Hari Ini Habis'
                        : '💡 Kuis Hari Ini Sudah Dikerjakan (Belum Tepat)'}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Tidak ada pengurangan poin. Lihat kunci jawaban &amp; pembahasan untuk belajar.
                    </p>
                  </>
                )}
                {todayQuiz.state === 'closed_18' && (
                  <>
                    <p className="text-sm font-extrabold text-amber-800">
                      🔒 Kuis Hari Ini Sudah Ditutup (Lewat Pukul {closeLabel} WIB)
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Soal harian hangus bila belum dijawab sebelum pukul {closeLabel} WIB. Coba lagi besok pagi!
                    </p>
                  </>
                )}
                {todayQuiz.state === 'holiday' && (
                  <>
                    <p className="text-sm font-extrabold text-slate-700">
                      🏖️ Hari Ini Bukan Hari Efektif Sekolah
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Kuis Kilat hanya dibuka pada hari efektif sekolah dan tidak memengaruhi target mingguanmu.
                    </p>
                  </>
                )}
              </div>

              {(todayQuiz.state === 'ready' || todayQuiz.state === 'ongoing') && (
                <button
                  type="button"
                  disabled={startingQuiz}
                  onClick={handleStartOrOpenQuiz}
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-5 py-3 rounded-xl text-xs sm:text-sm font-extrabold hover:opacity-90 active:scale-95 transition-all cursor-pointer shrink-0"
                >
                  {startingQuiz
                    ? 'Menyiapkan Soal...'
                    : todayQuiz.state === 'ongoing'
                    ? 'Lanjutkan Kuis →'
                    : `⚡ Mulai Kuis (${settings.quiz_duration_sec || 30}d)`}
                </button>
              )}

              {['correct', 'wrong', 'timeout'].includes(todayQuiz.state) && (
                <button
                  type="button"
                  onClick={handleStartOrOpenQuiz}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="px-4 py-2.5 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer shrink-0"
                >
                  Lihat Pembahasan
                </button>
              )}
            </div>

            {/* Progres Sapu Bersih Hari Efektif Minggu Ini */}
            <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold text-slate-900">
                    Bonus Sapu Bersih Sepekan (+{settings.quiz_weekly_perfect_poin || 2} Poin)
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Otomatis menyesuaikan hari libur: minggu ini memiliki <strong>{quiz.week_effective_count || 0} hari efektif</strong>.
                  </p>
                </div>
                <span className="text-xs font-black text-slate-800">
                  {quiz.week_correct_count || 0} / {quiz.week_effective_count || 0} Benar
                </span>
              </div>

              {Array.isArray(quiz.week_days) && quiz.week_days.length > 0 ? (
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1">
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
                        className={`px-2.5 py-2 rounded-xl border text-center ${pillClass}`}
                      >
                        <div className="text-[11px] font-extrabold">
                          {wd.label} {icon}
                        </div>
                        <div className="text-[10px] opacity-85">{formatShortDate(wd.tanggal)}</div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500">Tidak ada hari efektif terjadwal pada minggu ini.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TANTANGAN KELAS HARI INI (APRESIASI KEKOMPAKAN KELAS — TANPA TAMBAHAN POIN & TANPA PERINGKAT INDIVIDU) */}
      {settings.class_challenge_enabled && classChallenge && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                🏆 Kekompakan Presensi Kelas Hari Ini
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Menampilkan kelas dengan presensi paling lengkap hari ini sebagai apresiasi kekompakan (tanpa tambahan poin).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div
              style={{ backgroundColor: '#0F3460', color: '#FFFFFF' }}
              className="p-4 rounded-xl flex items-center justify-between gap-3"
            >
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
                  Kelas Presensi Terlengkap Hari Ini
                </p>
                <p className="text-lg font-black mt-0.5">
                  {classChallenge.top_kelas ? `Kelas ${classChallenge.top_kelas}` : 'Belum Ada Data Hari Ini'}
                </p>
                {classChallenge.top_kelas && (
                  <p className="text-xs text-slate-200 mt-0.5">
                    {classChallenge.top_hadir} dari {classChallenge.top_total} siswa sudah presensi
                  </p>
                )}
              </div>
              {classChallenge.top_kelas && (
                <span
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-3 py-1.5 rounded-xl text-sm font-black shrink-0"
                >
                  {classChallenge.top_pct}%
                </span>
              )}
            </div>

            {classChallenge.my_kelas && classChallenge.my_kelas !== '-' && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                    Kelengkapan Kelasmu ({classChallenge.my_kelas})
                  </p>
                  <p className="text-lg font-black text-slate-900 mt-0.5">
                    {classChallenge.my_hadir} / {classChallenge.my_total} Siswa
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ajak teman sekelasmu presensi tepat waktu!
                  </p>
                </div>
                <span className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-sm font-black text-slate-900 shrink-0">
                  {classChallenge.my_pct}%
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* RIWAYAT KLAIM POIN TANTANGAN TERAKHIR */}
      {recentClaims.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100">
            <h3 className="text-sm font-extrabold text-slate-900">Riwayat Klaim Tantangan Terakhir</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {recentClaims.map((c) => (
              <div key={c.id} className="px-5 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{c.title}</p>
                  <p className="text-[11px] text-slate-400">
                    Diklaim {formatShortDate(c.claimed_at)}
                  </p>
                </div>
                <span
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-2.5 py-1 rounded-lg text-xs font-black shrink-0"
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
