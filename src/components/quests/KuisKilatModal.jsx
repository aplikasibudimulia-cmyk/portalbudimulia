import { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../../supabaseClient'

const TEMA_LABELS = {
  umum: 'Pengetahuan Umum',
  logika: 'Logika & Hitung Cepat',
  bahasa: 'Bahasa Inggris & KBBI',
  budimulia: 'Etika & Karakter Budi Mulia',
}

export default function KuisKilatModal({
  isOpen,
  initialAttempt,
  durationSec = 30,
  dailyPoin = 1,
  onClose,
  onFinished,
}) {
  const [attempt, setAttempt] = useState(initialAttempt || null)
  const [selectedAns, setSelectedAns] = useState('')
  const [remainingSec, setRemainingSec] = useState(durationSec)
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState(null)
  const [errorMsg, setErrorMsg] = useState('')

  // Laporan soal
  const [showReportForm, setShowReportForm] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [reportSending, setReportSending] = useState(false)
  const [reportSent, setReportSent] = useState(false)

  const autoSubmittedRef = useRef(false)
  const selectedAnsRef = useRef('')

  useEffect(() => {
    selectedAnsRef.current = selectedAns
  }, [selectedAns])

  useEffect(() => {
    if (!isOpen || !initialAttempt) return
    setAttempt(initialAttempt)
    setErrorMsg('')
    setShowReportForm(false)
    setReportReason('')
    setReportSent(Boolean(initialAttempt.reported))
    autoSubmittedRef.current = false

    if (initialAttempt.state && initialAttempt.state !== 'ongoing' && initialAttempt.jawaban_benar) {
      // Mode lihat pembahasan soal hari ini yang sudah selesai
      setSelectedAns(initialAttempt.jawaban || '')
      setResult({
        status: initialAttempt.state,
        is_correct: Boolean(initialAttempt.is_correct),
        jawaban: initialAttempt.jawaban || null,
        jawaban_benar: initialAttempt.jawaban_benar,
        pembahasan: initialAttempt.pembahasan || '',
      })
      setRemainingSec(0)
    } else {
      setSelectedAns('')
      setResult(null)
      const initRem =
        typeof initialAttempt.remaining_sec === 'number'
          ? Math.min(durationSec, Math.max(0, initialAttempt.remaining_sec))
          : durationSec
      setRemainingSec(initRem)
    }
  }, [isOpen, initialAttempt, durationSec])

  const submitAnswer = useCallback(
    async (answerToSend) => {
      if (submitting || result) return
      setSubmitting(true)
      setErrorMsg('')
      try {
        const { data, error } = await supabase.rpc('fn_quest_submit_daily_quiz', {
          p_jawaban: answerToSend || 'TIMEOUT',
        })
        if (error) throw error
        setResult(data)
        if (onFinished) onFinished(data)
      } catch (err) {
        setErrorMsg(err?.message || 'Gagal mengirim jawaban Kuis Kilat.')
      } finally {
        setSubmitting(false)
      }
    },
    [submitting, result, onFinished]
  )

  // Hitung mundur 30 detik presisi
  useEffect(() => {
    if (!isOpen || !attempt || result) return

    const startedClientMs = Date.now()
    const baseRem =
      typeof attempt.remaining_sec === 'number'
        ? Math.min(durationSec, Math.max(0, attempt.remaining_sec))
        : durationSec
    const targetEndMs = startedClientMs + baseRem * 1000

    const tick = () => {
      const left = Math.max(0, Math.ceil((targetEndMs - Date.now()) / 1000))
      setRemainingSec(left)
      if (left <= 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true
        // Jika siswa sudah mengetuk pilihan jawaban tapi belum sempat menekan Kirim, tetap kirim pilihannya!
        const fallbackAns = selectedAnsRef.current || 'TIMEOUT'
        submitAnswer(fallbackAns)
      }
    }

    tick()
    const timer = setInterval(tick, 250)
    return () => clearInterval(timer)
  }, [isOpen, attempt, result, durationSec, submitAnswer])

  const handleReportSubmit = async (e) => {
    e.preventDefault()
    if (!attempt?.question_id || reportSending || reportReason.trim().length < 4) return
    setReportSending(true)
    setErrorMsg('')
    try {
      const { error } = await supabase.rpc('fn_quest_report_question', {
        p_question_id: attempt.question_id,
        p_alasan: reportReason.trim(),
      })
      if (error) throw error
      setReportSent(true)
      setShowReportForm(false)
    } catch (err) {
      setErrorMsg(err?.message || 'Gagal mengirim laporan soal.')
    } finally {
      setReportSending(false)
    }
  }

  if (!isOpen || !attempt) return null

  const options = Array.isArray(attempt.opsi) ? attempt.opsi : []
  const pctLeft = durationSec > 0 ? Math.max(0, Math.min(100, Math.round((remainingSec / durationSec) * 100))) : 0
  const isUrgent = !result && remainingSec <= 8

  return createPortal(
    <div
      className="fixed inset-0 z-[9995] cbt-fullpage-backdrop flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={(e) => {
        // Saat sedang berlangsung (30 detik berjalan), cegah klik luar menutup modal tanpa sengaja
        if (result && e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div className="bg-white w-full max-w-xl rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto">
        {/* Header Solid */}
        <div
          style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
          className="px-5 py-4 flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider"
              >
                Kuis Kilat {durationSec} Detik
              </span>
              <span className="text-[11px] font-bold text-slate-300">
                {TEMA_LABELS[attempt.tema] || 'Pengetahuan Umum'}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-extrabold text-white mt-1">
              {result ? 'Hasil Kuis Kilat Hari Ini' : 'Jawab Tepat Sebelum Waktu Habis!'}
            </h3>
          </div>

          {!result ? (
            <div
              style={{
                backgroundColor: isUrgent ? '#E11D48' : '#0F3460',
                color: '#FFFFFF',
              }}
              className="px-3.5 py-2 rounded-xl text-center shrink-0 min-w-[68px]"
            >
              <div className="text-lg font-black tabular-nums leading-none">{remainingSec}d</div>
              <div className="text-[9px] font-bold uppercase tracking-wider opacity-85 mt-0.5">Sisa</div>
            </div>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm flex items-center justify-center cursor-pointer shrink-0"
              aria-label="Tutup"
            >
              ✕
            </button>
          )}
        </div>

        {/* Bar Waktu 30 Detik */}
        {!result && (
          <div className="w-full h-2 bg-slate-200">
            <div
              style={{
                width: `${pctLeft}%`,
                backgroundColor: isUrgent ? '#E11D48' : '#10B981',
                transition: 'width 250ms linear',
              }}
              className="h-full"
            />
          </div>
        )}

        {/* Isi Pertanyaan & Pilihan */}
        <div className="p-5 sm:p-6 space-y-4 max-h-[78dvh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
              {errorMsg}
            </div>
          )}

          {/* Banner Hasil setelah Submit */}
          {result && (
            <div
              style={
                result.is_correct
                  ? { backgroundColor: '#059669', color: '#FFFFFF' }
                  : { backgroundColor: '#1E293B', color: '#F8FAFC' }
              }
              className="p-4 rounded-xl flex items-start justify-between gap-3"
            >
              <div>
                <p className="text-sm font-extrabold">
                  {result.is_correct
                    ? `🎉 Jawaban Benar! Hadiah +${dailyPoin} Poin Siap Diklaim`
                    : result.status === 'timeout'
                    ? '⏱️ Waktu Habis (30 Detik Berakhir)'
                    : '💡 Jawaban Belum Tepat'}
                </p>
                <p className="text-xs opacity-90 mt-1 leading-relaxed">
                  {result.is_correct
                    ? 'Jangan lupa klik tombol "Klaim Poin" pada daftar Hadiah Siap Diklaim agar poin masuk ke catatan poinmu.'
                    : 'Tenang, tidak ada pengurangan poin. Coba lagi di Kuis Kilat hari efektif berikutnya!'}
                </p>
              </div>
            </div>
          )}

          {/* Teks Soal */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-sm sm:text-base font-bold text-slate-900 leading-relaxed select-none">
              {attempt.pertanyaan}
            </p>
          </div>

          {/* Pilihan A / B / C / D */}
          <div className="space-y-2.5">
            {options.map((opt) => {
              const optId = String(opt?.id || '').toUpperCase()
              const isPicked = selectedAns === optId
              const isCorrectAns = result && String(result.jawaban_benar || '').toUpperCase() === optId
              const isWrongPicked = result && result.jawaban === optId && !result.is_correct

              let cardClass = 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
              let badgeStyle = { backgroundColor: '#F1F5F9', color: '#334155' }
              let cardStyle = undefined

              if (result) {
                if (isCorrectAns) {
                  cardClass = 'border-emerald-600 text-slate-900'
                  cardStyle = { backgroundColor: '#ECFDF5' }
                  badgeStyle = { backgroundColor: '#059669', color: '#FFFFFF' }
                } else if (isWrongPicked) {
                  cardClass = 'border-rose-600 text-slate-900'
                  cardStyle = { backgroundColor: '#FFF1F2' }
                  badgeStyle = { backgroundColor: '#E11D48', color: '#FFFFFF' }
                } else {
                  cardClass = 'bg-white border-slate-200 text-slate-500'
                }
              } else if (isPicked) {
                cardClass = 'border-slate-900 text-white'
                cardStyle = { backgroundColor: '#1A1A2E', color: '#F9F7F7' }
                badgeStyle = { backgroundColor: '#7AE582', color: '#0F172A' }
              }

              return (
                <button
                  key={optId}
                  type="button"
                  disabled={Boolean(result) || submitting}
                  onClick={() => setSelectedAns(optId)}
                  style={cardStyle}
                  className={`w-full p-3.5 rounded-xl border text-left flex items-center gap-3 transition-colors ${
                    result ? 'cursor-default' : 'cursor-pointer'
                  } ${cardClass}`}
                >
                  <span
                    style={badgeStyle}
                    className="w-7 h-7 rounded-lg text-xs font-black flex items-center justify-center shrink-0"
                  >
                    {optId}
                  </span>
                  <span className="text-xs sm:text-sm font-bold leading-snug flex-1">{opt?.text}</span>
                  {result && isCorrectAns && (
                    <span className="text-[11px] font-extrabold text-emerald-700 shrink-0">Kunci ✓</span>
                  )}
                  {result && isWrongPicked && (
                    <span className="text-[11px] font-extrabold text-rose-700 shrink-0">Pilihanmu ✕</span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Pembahasan setelah selesai */}
          {result && result.pembahasan && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Pembahasan Singkat
              </p>
              <p className="text-xs text-slate-700 leading-relaxed font-medium">{result.pembahasan}</p>
            </div>
          )}

          {/* Aksi Kirim Jawaban ATAU Tutup & Laporkan Soal */}
          {!result ? (
            <div className="pt-1 flex items-center justify-between gap-3">
              <p className="text-[11px] text-slate-500 font-medium">
                Soal bersifat acak &amp; berbeda untuk setiap siswa.
              </p>
              <button
                type="button"
                disabled={!selectedAns || submitting}
                onClick={() => submitAnswer(selectedAns)}
                style={
                  selectedAns && !submitting
                    ? { backgroundColor: '#7AE582', color: '#0F172A' }
                    : undefined
                }
                className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition-all shrink-0 ${
                  selectedAns && !submitting
                    ? 'hover:opacity-90 active:scale-95 cursor-pointer'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                }`}
              >
                {submitting ? 'Memeriksa...' : 'Kirim Jawaban →'}
              </button>
            </div>
          ) : (
            <div className="pt-2 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                {reportSent ? (
                  <span className="text-xs font-bold text-emerald-700">
                    ✓ Laporan koreksi soal telah dikirim ke Admin
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowReportForm((prev) => !prev)}
                    className="text-xs font-bold text-slate-500 hover:text-slate-800 underline cursor-pointer"
                  >
                    {showReportForm ? 'Batal Laporkan Soal' : 'Ada kekeliruan di soal ini? Laporkan Soal'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="px-5 py-2.5 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer ml-auto"
                >
                  Selesai &amp; Kembali
                </button>
              </div>

              {showReportForm && !reportSent && (
                <form onSubmit={handleReportSubmit} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <label className="block text-xs font-bold text-slate-700">
                    Jelaskan singkat bagian soal/kunci yang perlu diperiksa Admin:
                  </label>
                  <input
                    type="text"
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="Contoh: Pilihan jawaban B dan C kembar / salah ketik angka..."
                    maxLength={350}
                    className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-xs text-slate-800 focus:outline-none focus:border-slate-900"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={reportSending || reportReason.trim().length < 4}
                      className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:bg-slate-300 text-slate-950 text-xs font-extrabold cursor-pointer"
                    >
                      {reportSending ? 'Mengirim...' : 'Kirim Laporan'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
