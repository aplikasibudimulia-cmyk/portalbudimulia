import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../../supabaseClient'
import CbtSoalRenderer, { renderFormattedMath } from './CbtSoalRenderer'
import CbtNavigasiNomor from './CbtNavigasiNomor'

const shuffleArray = (arr) => {
  const copy = [...arr]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

const parseOpsiSafe = (rawOpsi) => {
  if (!rawOpsi) return []
  if (Array.isArray(rawOpsi)) return rawOpsi
  try {
    const parsed = JSON.parse(rawOpsi)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

const normalizeKeyArray = (raw) => {
  if (!raw) return []
  if (Array.isArray(raw)) return raw.map(x => String(x).trim().toUpperCase()).filter(Boolean).sort()
  const str = String(raw).trim()
  if (str.startsWith('[')) {
    try {
      const parsed = JSON.parse(str)
      if (Array.isArray(parsed)) {
        return parsed.map(x => String(x).trim().toUpperCase()).filter(Boolean).sort()
      }
    } catch {
      // fallthrough
    }
  }
  return str.split(/[,;|]/).map(s => s.trim().toUpperCase()).filter(Boolean).sort()
}

const formatCountdown = (totalSeconds) => {
  const sec = Math.max(0, totalSeconds)
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export default function CbtSimulasiSiswaModal({ sesi, onClose }) {
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [resolvedSesi, setResolvedSesi] = useState(sesi || null)

  // Raw questions & keys (read-only from DB)
  const [rawQuestions, setRawQuestions] = useState([])
  const [kunciMap, setKunciMap] = useState({})

  // Active simulation state (100% React state, ZERO DB writes)
  const [questions, setQuestions] = useState([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [answers, setAnswers] = useState({}) // { [soalId]: { jawaban, isRagu } }
  const [fontSize, setFontSize] = useState('normal')
  const [remainingSeconds, setRemainingSeconds] = useState((sesi?.durasi_menit || 90) * 60)
  const [isFinished, setIsFinished] = useState(false)
  const [zoomImage, setZoomImage] = useState(null)

  const buildSimulationQuestions = useCallback((sourceList, activeSesi) => {
    const shouldShuffleQ = Boolean(activeSesi?.acak_soal)
    const shouldShuffleOpsi = Boolean(activeSesi?.acak_opsi)

    let prepared = sourceList.map(q => {
      const parsedOpsi = parseOpsiSafe(q.opsi)
      if (shouldShuffleOpsi && (q.tipe_soal === 'pg' || q.tipe_soal === 'pg_kompleks') && parsedOpsi.length > 1) {
        return { ...q, opsi: shuffleArray(parsedOpsi) }
      }
      return { ...q, opsi: parsedOpsi }
    })

    if (shouldShuffleQ && prepared.length > 1) {
      prepared = shuffleArray(prepared)
    }
    return prepared
  }, [])

  // Load questions & answer keys (read-only)
  useEffect(() => {
    let active = true
    const loadSimulationData = async () => {
      setLoading(true)
      setErrorMsg('')
      try {
        let targetSesi = sesi
        if (!targetSesi?.bank_soal_id && targetSesi?.id) {
          const { data: sRow, error: sErr } = await supabase
            .from('cbt_sesi_ujian')
            .select('*')
            .eq('id', targetSesi.id)
            .single()
          if (sErr) throw sErr
          targetSesi = sRow
        }

        if (!active) return
        setResolvedSesi(targetSesi)

        if (!targetSesi?.bank_soal_id) {
          setErrorMsg('Sesi ujian belum memiliki bank soal yang terhubung.')
          return
        }

        const { data: qData, error: qErr } = await supabase
          .from('cbt_soal')
          .select('id, nomor_urut, tipe_soal, pertanyaan, opsi, bobot')
          .eq('bank_soal_id', targetSesi.bank_soal_id)
          .order('nomor_urut', { ascending: true })

        if (qErr) throw qErr
        const list = qData || []
        const soalIds = list.map(q => q.id)

        const kMap = {}
        if (soalIds.length > 0) {
          const { data: kData } = await supabase
            .from('cbt_soal_kunci')
            .select('soal_id, kunci_jawaban, pembahasan')
            .in('soal_id', soalIds)

          ;(kData || []).forEach(k => {
            kMap[k.soal_id] = k
          })
        }

        if (!active) return
        setRawQuestions(list)
        setKunciMap(kMap)
        setQuestions(buildSimulationQuestions(list, targetSesi))
        setRemainingSeconds((Number(targetSesi.durasi_menit) || 90) * 60)
        setCurrentIndex(0)
        setAnswers({})
        setIsFinished(false)
      } catch (err) {
        if (!active) return
        setErrorMsg('Gagal memuat soal simulasi: ' + err.message)
      } finally {
        if (active) setLoading(false)
      }
    }

    loadSimulationData()
    return () => { active = false }
  }, [sesi, buildSimulationQuestions])

  // Countdown timer lokal
  useEffect(() => {
    if (loading || isFinished || questions.length === 0) return
    const timer = setInterval(() => {
      setRemainingSeconds(prev => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [loading, isFinished, questions.length])

  const currentSoal = questions[currentIndex] || null
  const currentEntry = currentSoal ? answers[currentSoal.id] : null

  const handleAnswerChange = (newValue) => {
    if (!currentSoal) return
    setAnswers(prev => ({
      ...prev,
      [currentSoal.id]: {
        jawaban: newValue,
        isRagu: prev[currentSoal.id]?.isRagu || false
      }
    }))
  }

  const handleToggleRagu = (checked) => {
    if (!currentSoal) return
    setAnswers(prev => ({
      ...prev,
      [currentSoal.id]: {
        jawaban: prev[currentSoal.id]?.jawaban ?? '',
        isRagu: checked
      }
    }))
  }

  const handleRestartSimulation = () => {
    setQuestions(buildSimulationQuestions(rawQuestions, resolvedSesi))
    setAnswers({})
    setCurrentIndex(0)
    setRemainingSeconds((Number(resolvedSesi?.durasi_menit) || 90) * 60)
    setIsFinished(false)
  }

  // Hitung pratinjau skor lokal terhadap kunci jawaban (ZERO DB writes)
  const localScoreSummary = useMemo(() => {
    let totalBobot = 0
    let earnedBobot = 0
    let benarCount = 0
    let salahCount = 0
    let manualCount = 0
    let kosongCount = 0

    const details = questions.map((q, idx) => {
      const bobot = Number(q.bobot || 1)
      totalBobot += bobot
      const entry = answers[q.id]
      const ans = entry?.jawaban
      const kunciObj = kunciMap[q.id] || {}
      const kunciRaw = kunciObj.kunci_jawaban || ''

      const hasAnswer =
        ans !== undefined &&
        ans !== null &&
        ans !== '' &&
        !(Array.isArray(ans) && ans.length === 0)

      let status = 'kosong' // 'benar' | 'salah' | 'manual' | 'kosong'
      let skor = 0

      if (!hasAnswer) {
        kosongCount++
        status = 'kosong'
      } else if (q.tipe_soal === 'uraian') {
        manualCount++
        status = 'manual'
      } else if (q.tipe_soal === 'pg' || q.tipe_soal === 'benar_salah') {
        const isMatch = String(ans).trim().toUpperCase() === String(kunciRaw).trim().toUpperCase()
        if (isMatch) {
          benarCount++
          status = 'benar'
          skor = bobot
        } else {
          salahCount++
          status = 'salah'
        }
      } else if (q.tipe_soal === 'pg_kompleks') {
        const studentKeys = normalizeKeyArray(ans)
        const expectedKeys = normalizeKeyArray(kunciRaw)
        const isExact =
          expectedKeys.length > 0 &&
          studentKeys.length === expectedKeys.length &&
          studentKeys.every((k, i) => k === expectedKeys[i])
        if (isExact) {
          benarCount++
          status = 'benar'
          skor = bobot
        } else {
          salahCount++
          status = 'salah'
        }
      } else if (q.tipe_soal === 'isian') {
        const studentNorm = String(ans).trim().toLowerCase()
        const validKeys = String(kunciRaw)
          .split(/[;|]/)
          .map(s => s.trim().toLowerCase())
          .filter(Boolean)
        if (validKeys.includes(studentNorm)) {
          benarCount++
          status = 'benar'
          skor = bobot
        } else {
          salahCount++
          status = 'salah'
        }
      } else {
        manualCount++
        status = 'manual'
      }

      earnedBobot += skor
      return {
        soal: q,
        displayNo: idx + 1,
        studentAnswer: hasAnswer ? (Array.isArray(ans) ? ans.join(', ') : String(ans)) : null,
        kunci: kunciRaw,
        pembahasan: kunciObj.pembahasan || '',
        status,
        skor,
        bobot
      }
    })

    const finalScore = totalBobot > 0
      ? Math.min(100, Math.round((earnedBobot / totalBobot) * 10000) / 100)
      : 0

    return {
      totalBobot: Math.round(totalBobot * 100) / 100,
      earnedBobot: Math.round(earnedBobot * 100) / 100,
      finalScore,
      benarCount,
      salahCount,
      manualCount,
      kosongCount,
      details
    }
  }, [questions, answers, kunciMap])

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-slate-950/60 cbt-fullpage-backdrop flex items-center justify-center p-3 sm:p-5">
      <div className="bg-[#F9F7F7] w-full max-w-6xl h-[92vh] rounded-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* TOP SIMULATION BANNER (FLAT SOLID) */}
        <div className="bg-amber-500 text-slate-950 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0 border-b border-amber-600">
          <div className="flex items-center gap-2 text-xs font-black tracking-wide uppercase">
            <span>MODE SIMULASI — Tidak ada data yang disimpan</span>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-extrabold">
            {resolvedSesi?.acak_soal && (
              <span className="px-2 py-0.5 rounded-md bg-[#1A1A2E] text-white">Acak Soal: ON</span>
            )}
            {resolvedSesi?.acak_opsi && (
              <span className="px-2 py-0.5 rounded-md bg-[#0F3460] text-white">Acak Opsi: ON</span>
            )}
          </div>
        </div>

        {/* MODAL HEADER */}
        <div className="bg-white border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-slate-900 truncate">
              {resolvedSesi?.judul || 'Simulasi Ujian Siswa'}
            </h2>
            <p className="text-xs text-slate-500 font-semibold">
              {resolvedSesi?.mapel || '-'} • {questions.length} Butir Soal • Durasi {resolvedSesi?.durasi_menit || 90} Menit
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {!isFinished && (
              <div className="px-3.5 py-2 rounded-xl bg-[#1A1A2E] text-white text-xs font-mono font-extrabold">
                ⏱ {formatCountdown(remainingSeconds)}
              </div>
            )}
            {!isFinished && questions.length > 0 && (
              <button
                type="button"
                onClick={() => setIsFinished(true)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer"
              >
                Selesai &amp; Cek Skor
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center justify-center font-extrabold text-sm cursor-pointer"
              title="Tutup Simulasi"
            >
              ✕
            </button>
          </div>
        </div>

        {/* BODY */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
              <div className="w-8 h-8 border-4 border-slate-300 border-t-[#1A1A2E] rounded-full animate-spin" />
              <p className="text-xs font-bold">Menyiapkan lembar ujian simulasi...</p>
            </div>
          ) : errorMsg ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
              <p className="text-sm font-extrabold text-rose-600">{errorMsg}</p>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-[#1A1A2E] text-white text-xs font-extrabold cursor-pointer"
              >
                Tutup
              </button>
            </div>
          ) : questions.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm font-bold text-slate-600">
              Bank soal untuk sesi ini masih kosong.
            </div>
          ) : isFinished ? (
            /* LOCAL SCORE PREVIEW */
            <div className="space-y-5">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="px-2.5 py-0.5 rounded-md bg-[#7AE582] text-[#0f172a] text-[11px] font-extrabold uppercase">
                    Pratinjau Hasil Simulasi (Lokal)
                  </span>
                  <h3 className="text-lg font-extrabold text-slate-900 mt-1.5">
                    Skor Simulasi: {localScoreSummary.finalScore} / 100
                  </h3>
                  <p className="text-xs text-slate-500 font-semibold mt-0.5">
                    Poin otomatis: {localScoreSummary.earnedBobot} / {localScoreSummary.totalBobot} • Tidak disimpan ke database.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsFinished(false)}
                    className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-extrabold cursor-pointer"
                  >
                    Kembali ke Soal
                  </button>
                  <button
                    type="button"
                    onClick={handleRestartSimulation}
                    className="px-4 py-2 rounded-xl bg-[#0F3460] hover:bg-[#1A1A2E] text-white text-xs font-extrabold cursor-pointer"
                  >
                    Ulangi Simulasi
                  </button>
                </div>
              </div>

              {/* Stat Pills */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-emerald-600 text-white rounded-2xl p-4 text-center">
                  <div className="text-2xl font-black">{localScoreSummary.benarCount}</div>
                  <div className="text-xs font-bold">Benar</div>
                </div>
                <div className="bg-rose-600 text-white rounded-2xl p-4 text-center">
                  <div className="text-2xl font-black">{localScoreSummary.salahCount}</div>
                  <div className="text-xs font-bold">Salah</div>
                </div>
                <div className="bg-amber-500 text-slate-950 rounded-2xl p-4 text-center">
                  <div className="text-2xl font-black">{localScoreSummary.manualCount}</div>
                  <div className="text-xs font-bold">Koreksi Manual</div>
                </div>
                <div className="bg-[#1A1A2E] text-white rounded-2xl p-4 text-center">
                  <div className="text-2xl font-black">{localScoreSummary.kosongCount}</div>
                  <div className="text-xs font-bold">Kosong</div>
                </div>
              </div>

              {/* Per-Question Key Verification */}
              <div className="space-y-3">
                {localScoreSummary.details.map(item => {
                  const statusBadge =
                    item.status === 'benar'
                      ? 'bg-emerald-600 text-white'
                      : item.status === 'salah'
                        ? 'bg-rose-600 text-white'
                        : item.status === 'manual'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-200 text-slate-700'

                  const statusLabel =
                    item.status === 'benar'
                      ? `Benar (+${item.skor})`
                      : item.status === 'salah'
                        ? 'Salah (0)'
                        : item.status === 'manual'
                          ? 'Koreksi Manual'
                          : 'Kosong (0)'

                  return (
                    <div
                      key={item.soal.id}
                      className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                        <div className="flex items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-lg bg-[#1A1A2E] text-white text-xs font-extrabold">
                            No. {item.displayNo}
                          </span>
                          <span className="text-[11px] font-bold text-slate-500 uppercase">
                            (Asli #{item.soal.nomor_urut} • {item.soal.tipe_soal})
                          </span>
                        </div>
                        <span className={`px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold ${statusBadge}`}>
                          {statusLabel}
                        </span>
                      </div>

                      <div
                        className="text-xs sm:text-sm text-slate-900 leading-relaxed"
                        dangerouslySetInnerHTML={{ __html: renderFormattedMath(item.soal.pertanyaan) }}
                      />

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                          <span className="block text-[11px] font-bold text-slate-500 mb-0.5">
                            Jawaban Simulasi Anda:
                          </span>
                          <span className="font-extrabold text-slate-900 whitespace-pre-wrap">
                            {item.studentAnswer || 'Tidak dijawab'}
                          </span>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 border-l-4 border-l-emerald-600">
                          <span className="block text-[11px] font-bold text-slate-500 mb-0.5">
                            Kunci Jawaban:
                          </span>
                          <span className="font-extrabold text-slate-900 whitespace-pre-wrap">
                            {item.kunci || '(Belum ada kunci)'}
                          </span>
                        </div>
                      </div>

                      {item.pembahasan && (
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                          <span className="block text-[11px] font-extrabold text-slate-600 mb-0.5">
                            Pembahasan:
                          </span>
                          <div
                            className="text-slate-700 leading-relaxed"
                            dangerouslySetInnerHTML={{ __html: renderFormattedMath(item.pembahasan) }}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            /* LIVE EXAM SIMULATION VIEW */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-8">
                <CbtSoalRenderer
                  soal={currentSoal}
                  currentIndex={currentIndex}
                  totalSoal={questions.length}
                  currentJawaban={currentEntry?.jawaban ?? ''}
                  isRagu={Boolean(currentEntry?.isRagu)}
                  onAnswerChange={handleAnswerChange}
                  onToggleRagu={handleToggleRagu}
                  onPrev={() => setCurrentIndex(i => Math.max(0, i - 1))}
                  onNext={() => setCurrentIndex(i => Math.min(questions.length - 1, i + 1))}
                  hasPrev={currentIndex > 0}
                  hasNext={currentIndex < questions.length - 1}
                  onSubmit={() => setIsFinished(true)}
                  fontSize={fontSize}
                  onFontSizeChange={setFontSize}
                  onImageClick={(src, alt) => setZoomImage({ src, alt })}
                />
              </div>

              <div className="lg:col-span-4 lg:sticky lg:top-0">
                <CbtNavigasiNomor
                  questions={questions}
                  currentIndex={currentIndex}
                  answers={answers}
                  onSelectNomor={(idx) => setCurrentIndex(idx)}
                  onOpenSubmitModal={() => setIsFinished(true)}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* IMAGE ZOOM PREVIEW MODAL */}
      {zoomImage && (
        <div
          onClick={() => setZoomImage(null)}
          className="fixed inset-0 z-[10000] bg-slate-950/80 cbt-fullpage-backdrop flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-slate-200 p-3 max-w-3xl max-h-[90vh] flex flex-col gap-2"
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-extrabold text-slate-800 truncate">{zoomImage.alt}</span>
              <button
                type="button"
                onClick={() => setZoomImage(null)}
                className="px-2.5 py-1 rounded-lg bg-[#1A1A2E] text-white text-xs font-extrabold cursor-pointer"
              >
                Tutup
              </button>
            </div>
            <img
              src={zoomImage.src}
              alt={zoomImage.alt}
              className="max-h-[78vh] w-auto object-contain rounded-xl border border-slate-200"
            />
          </div>
        </div>
      )}
    </div>,
    document.body
  )
}
