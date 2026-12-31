import React, { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  IconX,
  IconEye,
  IconArrowLeft,
  IconArrowRight,
  IconSend,
  IconRefresh,
  IconCheck,
  IconCircleCheck,
  IconUpload,
  IconTrash,
  IconEraser,
  IconFile,
  IconShieldLock,
  IconEdit
} from '@tabler/icons-react'
import { EbmRichTextViewer, stripRichHtml } from './EbmRichTextEditor'

const SAMPLE_REGISTERED_WA = '0812-3456-7890'

function countDigits(val) {
  return String(val || '').replace(/\D/g, '').length
}

function PreviewSignaturePad({ value, onChange }) {
  const canvasRef = useRef(null)
  const drawingRef = useRef(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    if (value) {
      const img = new Image()
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      }
      img.src = value
    }
  }, [value])

  const getPoint = (e) => {
    const canvas = canvasRef.current
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / rect.width
    const scaleY = canvas.height / rect.height
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    }
  }

  const handlePointerDown = (e) => {
    const canvas = canvasRef.current
    if (!canvas) return
    e.preventDefault()
    canvas.setPointerCapture?.(e.pointerId)
    drawingRef.current = true
    const ctx = canvas.getContext('2d')
    const pt = getPoint(e)
    ctx.strokeStyle = '#0f172a'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(pt.x, pt.y)
  }

  const handlePointerMove = (e) => {
    if (!drawingRef.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    e.preventDefault()
    const ctx = canvas.getContext('2d')
    const pt = getPoint(e)
    ctx.lineTo(pt.x, pt.y)
    ctx.stroke()
  }

  const handlePointerUp = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    const canvas = canvasRef.current
    if (canvas) {
      onChange(canvas.toDataURL('image/png'))
    }
  }

  const handleClear = () => {
    const canvas = canvasRef.current
    if (canvas) {
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    onChange('')
  }

  return (
    <div className="space-y-2">
      <div className="rounded-xl border border-slate-300 bg-white overflow-hidden">
        <canvas
          ref={canvasRef}
          width={560}
          height={160}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className="w-full h-36 sm:h-40 touch-none cursor-crosshair block bg-white"
        />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-500">
          {value ? 'Tanda tangan tergambar (simulasi lokal).' : 'Goreskan tanda tangan di area putih di atas.'}
        </span>
        <button
          type="button"
          onClick={handleClear}
          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
        >
          <IconEraser className="w-3.5 h-3.5" />
          Hapus TTD
        </button>
      </div>
    </div>
  )
}

export default function EbmFormPreviewModal({ form, onClose }) {
  const sections = useMemo(() => {
    if (Array.isArray(form?.sections) && form.sections.length > 0) {
      return form.sections
    }
    return [{ id: 'sec_default', title: 'Bagian 1', description: '' }]
  }, [form?.sections])

  const questions = useMemo(() => {
    return Array.isArray(form?.questions) ? form.questions : []
  }, [form?.questions])

  const [currentSectionId, setCurrentSectionId] = useState(() => sections[0]?.id || 'sec_default')
  const [sectionHistory, setSectionHistory] = useState([])
  const [answers, setAnswers] = useState({})
  const [waModes, setWaModes] = useState({})
  const [simulateWaHasData, setSimulateWaHasData] = useState(true)
  const [missingErrors, setMissingErrors] = useState({})
  const [submitted, setSubmitted] = useState(false)
  const scrollContainerRef = useRef(null)

  // Body scroll lock
  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [])

  // Reset if form changes
  useEffect(() => {
    setCurrentSectionId(sections[0]?.id || 'sec_default')
    setSectionHistory([])
    setAnswers({})
    setWaModes({})
    setSimulateWaHasData(true)
    setMissingErrors({})
    setSubmitted(false)
  }, [form, sections])

  if (!form) return null

  const previewRegisteredWa = simulateWaHasData ? SAMPLE_REGISTERED_WA : ''

  const headerColor = form.header_color || '#1A1A2E'
  const currentSectionIdx = Math.max(
    0,
    sections.findIndex((s) => s.id === currentSectionId)
  )
  const currentSection = sections[currentSectionIdx] || sections[0]
  const currentQuestions = questions.filter((q) =>
    sections.length === 1
      ? true
      : q.sectionId === currentSection.id || (!q.sectionId && currentSectionIdx === 0)
  )

  const clearFieldError = (qId) => {
    setMissingErrors((prev) => {
      if (!prev[qId]) return prev
      const next = { ...prev }
      delete next[qId]
      return next
    })
  }

  const setAnswer = (qId, val) => {
    setAnswers((prev) => ({ ...prev, [qId]: val }))
    clearFieldError(qId)
  }

  const toggleCheckbox = (qId, optLabel) => {
    setAnswers((prev) => {
      const curr = Array.isArray(prev[qId]) ? prev[qId] : []
      const next = curr.includes(optLabel)
        ? curr.filter((item) => item !== optLabel)
        : [...curr, optLabel]
      return { ...prev, [qId]: next }
    })
    clearFieldError(qId)
  }

  const handleToggleSimulateWa = () => {
    setSimulateWaHasData((prev) => {
      const nextHasData = !prev
      setWaModes({})
      setAnswers((ansPrev) => {
        const nextAns = { ...ansPrev }
        questions.forEach((q) => {
          if (q.type === 'wa_confirm') delete nextAns[q.id]
        })
        return nextAns
      })
      setMissingErrors((errPrev) => {
        const nextErr = { ...errPrev }
        questions.forEach((q) => {
          if (q.type === 'wa_confirm') delete nextErr[q.id]
        })
        return nextErr
      })
      return nextHasData
    })
  }

  const isAnswered = (q, val) => {
    if (val === null || val === undefined) return false
    if (q.type === 'checkbox') return Array.isArray(val) && val.length > 0
    if (q.type === 'file_upload') return Boolean(val && val.name)
    if (q.type === 'linear_scale') return val !== '' && val !== null && val !== undefined
    if (q.type === 'wa_confirm') return countDigits(val) >= 9
    return String(val).trim() !== ''
  }

  const getQuestionError = (q, val) => {
    if (q.type === 'wa_confirm') {
      const raw = String(val || '').trim()
      if (!raw) {
        return q.required ? 'Wajib diisi' : ''
      }
      if (countDigits(raw) < 9) {
        return 'Nomor WA minimal 9 digit'
      }
      return ''
    }
    if (q.required && !isAnswered(q, val)) {
      return 'Wajib diisi'
    }
    return ''
  }

  const validateCurrentSection = () => {
    const errs = {}
    let firstMissingId = null
    for (let i = 0; i < currentQuestions.length; i++) {
      const q = currentQuestions[i]
      const errMsg = getQuestionError(q, answers[q.id])
      if (errMsg) {
        errs[q.id] = errMsg
        if (!firstMissingId) firstMissingId = q.id
      }
    }
    setMissingErrors(errs)
    if (firstMissingId) {
      document.getElementById('ebm-q-' + firstMissingId)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      })
      return false
    }
    return true
  }

  const resolveNextTarget = () => {
    // Cek percabangan dari pertanyaan multiple_choice atau dropdown di bagian aktif
    for (let i = currentQuestions.length - 1; i >= 0; i--) {
      const q = currentQuestions[i]
      if (q.type === 'multiple_choice' || q.type === 'dropdown') {
        const selectedVal = answers[q.id]
        if (!selectedVal) continue
        const matchedOpt = (q.options || []).find((o) => {
          const lbl = typeof o === 'string' ? o : o.label
          return lbl === selectedVal
        })
        if (matchedOpt && typeof matchedOpt === 'object' && matchedOpt.jumpSectionId) {
          return matchedOpt.jumpSectionId
        }
      }
    }

    if (currentSectionIdx < sections.length - 1) {
      return sections[currentSectionIdx + 1].id
    }
    return '__SUBMIT__'
  }

  const handleNextOrSubmit = () => {
    if (!validateCurrentSection()) {
      return
    }
    const target = resolveNextTarget()
    if (target === '__SUBMIT__') {
      setSubmitted(true)
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    const exists = sections.some((s) => s.id === target)
    if (exists) {
      setSectionHistory((prev) => [...prev, currentSection.id])
      setCurrentSectionId(target)
      setMissingErrors({})
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
    } else {
      setSubmitted(true)
    }
  }

  const handleBack = () => {
    if (sectionHistory.length === 0) return
    const prevId = sectionHistory[sectionHistory.length - 1]
    setSectionHistory((prev) => prev.slice(0, -1))
    setCurrentSectionId(prevId)
    setMissingErrors({})
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleResetPreview = () => {
    setAnswers({})
    setWaModes({})
    setSectionHistory([])
    setCurrentSectionId(sections[0]?.id || 'sec_default')
    setMissingErrors({})
    setSubmitted(false)
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const nextTargetPreview = resolveNextTarget()
  const isFinalStep = nextTargetPreview === '__SUBMIT__'
  const answeredCount = questions.filter((q) => isAnswered(q, answers[q.id])).length

  return createPortal(
    <div className="fixed inset-0 z-[10000] bg-slate-950/60 cbt-fullpage-backdrop flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-3xl h-[92vh] bg-[#F9F7F7] rounded-2xl border border-slate-200 flex flex-col overflow-hidden shadow-2xl">
        {/* Flat solid preview banner */}
        <div className="bg-amber-500 text-slate-950 px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0 border-b border-amber-600">
          <div className="flex items-center gap-2 text-xs font-extrabold">
            <IconEye className="w-4 h-4 shrink-0" />
            <span>MODE PRATINJAU — Tidak ada data yang disimpan</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <IconX className="w-3.5 h-3.5" />
            Tutup Pratinjau
          </button>
        </div>

        {/* Scrollable Respondent View */}
        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-2xl mx-auto space-y-5 pb-6">
            {/* Form Header Card */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="px-5 sm:px-6 py-5 text-white" style={{ backgroundColor: headerColor }}>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className="px-2.5 py-0.5 rounded-md bg-white/20 text-white text-[11px] font-bold">
                    eBudiMulia Form
                  </span>
                  {form.is_anonymous && (
                    <span className="px-2.5 py-0.5 rounded-md bg-slate-950 text-white text-[11px] font-bold inline-flex items-center gap-1">
                      <IconShieldLock className="w-3 h-3" />
                      Anonim
                    </span>
                  )}
                  {sections.length > 1 && !submitted && (
                    <span className="px-2.5 py-0.5 rounded-md bg-white text-slate-900 text-[11px] font-extrabold">
                      Bagian {currentSectionIdx + 1} dari {sections.length}
                    </span>
                  )}
                </div>
                <h1 className="text-lg sm:text-xl font-extrabold leading-snug">
                  {form.judul?.trim() || 'Judul Formulir (Belum Diisi)'}
                </h1>
              </div>

              {stripRichHtml(form.deskripsi) && (
                <div className="px-5 sm:px-6 py-4 border-t border-slate-200 text-sm text-slate-700 leading-relaxed">
                  <EbmRichTextViewer html={form.deskripsi} />
                </div>
              )}
            </div>

            {submitted ? (
              /* Local Simulated Submission Card */
              <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-[#7AE582] text-[#0f172a] flex items-center justify-center mx-auto">
                  <IconCircleCheck className="w-8 h-8" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-lg font-extrabold text-slate-900">
                    Simulasi Pengiriman Berhasil!
                  </h2>
                  <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                    Ini hanya simulasi pratinjau. Tidak ada jawaban yang dikirim atau disimpan ke database ({answeredCount} dari {questions.length} pertanyaan terisi).
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleResetPreview}
                    className="px-4 py-2.5 rounded-xl bg-[#1A1A2E] hover:bg-[#0F3460] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <IconRefresh className="w-4 h-4" />
                    Ulangi Pratinjau
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    Tutup Pratinjau
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Section Banner Card (if multi-section or has description/image) */}
                {(sections.length > 1 ||
                  stripRichHtml(currentSection.description) ||
                  currentSection.imageUrl) && (
                  <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                    <div
                      className="px-5 py-3 text-white text-sm font-extrabold"
                      style={{ backgroundColor: headerColor }}
                    >
                      {currentSection.title || `Bagian ${currentSectionIdx + 1}`}
                    </div>
                    {(stripRichHtml(currentSection.description) || currentSection.imageUrl) && (
                      <div className="p-5 space-y-3">
                        {stripRichHtml(currentSection.description) && (
                          <EbmRichTextViewer
                            html={currentSection.description}
                            className="text-sm text-slate-700 leading-relaxed"
                          />
                        )}
                        {currentSection.imageUrl && (
                          <div className="rounded-xl border border-slate-200 bg-[#F9F7F7] p-2">
                            <img
                              src={currentSection.imageUrl}
                              alt={currentSection.title || 'Gambar bagian'}
                              className="max-h-72 mx-auto rounded-lg object-contain"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Questions List */}
                {currentQuestions.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs font-semibold text-slate-500">
                    Belum ada pertanyaan pada bagian ini.
                  </div>
                ) : (
                  currentQuestions.map((q, idx) => {
                    const val = answers[q.id]
                    const fieldErr = missingErrors[q.id] || ''
                    const hasErr = Boolean(fieldErr)
                    const options = Array.isArray(q.options) ? q.options : []
                    const scaleMin = q.scaleMin === 0 ? 0 : 1
                    const scaleMax = Math.min(10, Math.max(3, Number(q.scaleMax) || 5))
                    const scaleNumbers = []
                    for (let n = scaleMin; n <= scaleMax; n++) scaleNumbers.push(n)

                    return (
                      <div
                        key={q.id}
                        id={`ebm-q-${q.id}`}
                        className={`rounded-2xl p-5 space-y-3.5 transition-colors ${
                          hasErr
                            ? 'border-2 border-rose-500 bg-rose-50'
                            : 'border border-slate-200 bg-white'
                        }`}
                      >
                        {/* Question Label & Description */}
                        <div className="space-y-1.5">
                          <div className="flex items-start gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-extrabold shrink-0 mt-0.5">
                              {idx + 1}
                            </span>
                            <div className="flex-1 min-w-0 text-sm font-bold text-slate-900">
                              {stripRichHtml(q.label) ? (
                                <EbmRichTextViewer html={q.label} />
                              ) : (
                                <span className="text-slate-400 italic">
                                  Pertanyaan #{idx + 1} (belum diisi)
                                </span>
                              )}
                            </div>
                            {hasErr && (
                              <span className="bg-rose-600 text-white text-[11px] font-extrabold px-2.5 py-0.5 rounded-lg shrink-0">
                                {fieldErr}
                              </span>
                            )}
                            {q.required && (
                              <span
                                className="text-rose-600 font-black text-sm shrink-0"
                                title="Wajib diisi"
                              >
                                *
                              </span>
                            )}
                          </div>

                          {stripRichHtml(q.description) && (
                            <div className="pl-7 text-xs text-slate-600 leading-relaxed">
                              <EbmRichTextViewer html={q.description} />
                            </div>
                          )}
                        </div>

                        {/* Question Image */}
                        {q.imageUrl && (
                          <div className="rounded-xl border border-slate-200 bg-[#F9F7F7] p-2">
                            <img
                              src={q.imageUrl}
                              alt={`Gambar pertanyaan ${idx + 1}`}
                              className="max-h-72 mx-auto rounded-lg object-contain"
                            />
                          </div>
                        )}

                        {/* Field Input by Type */}
                        {q.type === 'short_text' && (
                          <input
                            type="text"
                            value={val || ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            placeholder="Ketik jawaban singkat Anda..."
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 focus:outline-none focus:border-[#0F3460] ${
                              hasErr ? 'border-rose-500 bg-white' : 'border-slate-200 bg-[#F9F7F7]'
                            }`}
                          />
                        )}

                        {q.type === 'paragraph' && (
                          <textarea
                            rows={4}
                            value={val || ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            placeholder="Ketik jawaban uraian Anda..."
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-sm text-slate-900 focus:outline-none focus:border-[#0F3460] ${
                              hasErr ? 'border-rose-500 bg-white' : 'border-slate-200 bg-[#F9F7F7]'
                            }`}
                          />
                        )}

                        {q.type === 'multiple_choice' && (
                          <div className="space-y-2">
                            {options.map((opt, oIdx) => {
                              const optLabel = typeof opt === 'string' ? opt : opt.label
                              const optImg = typeof opt === 'object' ? opt.imageUrl : ''
                              const selected = val === optLabel
                              return (
                                <button
                                  key={opt.id || oIdx}
                                  type="button"
                                  onClick={() => setAnswer(q.id, optLabel)}
                                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer flex flex-col gap-2 ${
                                    selected
                                      ? 'bg-[#1A1A2E] text-white border-[#1A1A2E]'
                                      : 'bg-[#F9F7F7] text-slate-800 border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5">
                                    <span
                                      className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                        selected ? 'border-[#7AE582] bg-[#7AE582]' : 'border-slate-400 bg-white'
                                      }`}
                                    >
                                      {selected && <span className="w-1.5 h-1.5 rounded-full bg-[#1A1A2E]" />}
                                    </span>
                                    <span className="text-xs sm:text-sm font-semibold">{optLabel}</span>
                                  </div>
                                  {optImg && (
                                    <img
                                      src={optImg}
                                      alt={optLabel}
                                      className="max-h-40 rounded-lg border border-slate-200 bg-white object-contain self-start ml-6"
                                    />
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        )}

                        {q.type === 'checkbox' && (
                          <div className="space-y-2">
                            {options.map((opt, oIdx) => {
                              const optLabel = typeof opt === 'string' ? opt : opt.label
                              const optImg = typeof opt === 'object' ? opt.imageUrl : ''
                              const checked = Array.isArray(val) && val.includes(optLabel)
                              return (
                                <button
                                  key={opt.id || oIdx}
                                  type="button"
                                  onClick={() => toggleCheckbox(q.id, optLabel)}
                                  className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer flex flex-col gap-2 ${
                                    checked
                                      ? 'bg-[#0F3460] text-white border-[#0F3460]'
                                      : 'bg-[#F9F7F7] text-slate-800 border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5">
                                    <span
                                      className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 ${
                                        checked
                                          ? 'border-[#7AE582] bg-[#7AE582] text-[#0f172a]'
                                          : 'border-slate-400 bg-white'
                                      }`}
                                    >
                                      {checked && <IconCheck className="w-3 h-3 stroke-[3]" />}
                                    </span>
                                    <span className="text-xs sm:text-sm font-semibold">{optLabel}</span>
                                  </div>
                                  {optImg && (
                                    <img
                                      src={optImg}
                                      alt={optLabel}
                                      className="max-h-40 rounded-lg border border-slate-200 bg-white object-contain self-start ml-6"
                                    />
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        )}

                        {q.type === 'dropdown' && (
                          <select
                            value={val || ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460] ${
                              hasErr ? 'border-rose-500 bg-white' : 'border-slate-200 bg-[#F9F7F7]'
                            }`}
                          >
                            <option value="">-- Pilih jawaban --</option>
                            {options.map((opt, oIdx) => {
                              const optLabel = typeof opt === 'string' ? opt : opt.label
                              return (
                                <option key={opt.id || oIdx} value={optLabel}>
                                  {optLabel}
                                </option>
                              )
                            })}
                          </select>
                        )}

                        {q.type === 'linear_scale' && (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              {scaleNumbers.map((num) => {
                                const active = Number(val) === num && val !== '' && val !== undefined
                                return (
                                  <button
                                    key={num}
                                    type="button"
                                    onClick={() => setAnswer(q.id, num)}
                                    className={`w-10 h-10 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                                      active
                                        ? 'bg-[#1A1A2E] text-white border-[#1A1A2E]'
                                        : 'bg-[#F9F7F7] text-slate-800 border-slate-200 hover:bg-slate-200'
                                    }`}
                                  >
                                    {num}
                                  </button>
                                )
                              })}
                            </div>
                            {(q.scaleMinLabel || q.scaleMaxLabel) && (
                              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                                <span>
                                  {scaleMin}: {q.scaleMinLabel || ''}
                                </span>
                                <span>
                                  {scaleMax}: {q.scaleMaxLabel || ''}
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {q.type === 'date' && (
                          <input
                            type="date"
                            value={val || ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className={`w-full sm:w-64 px-3.5 py-2.5 rounded-xl border text-sm font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460] ${
                              hasErr ? 'border-rose-500 bg-white' : 'border-slate-200 bg-[#F9F7F7]'
                            }`}
                          />
                        )}

                        {q.type === 'time' && (
                          <input
                            type="time"
                            value={val || ''}
                            onChange={(e) => setAnswer(q.id, e.target.value)}
                            className={`w-full sm:w-52 px-3.5 py-2.5 rounded-xl border text-sm font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460] ${
                              hasErr ? 'border-rose-500 bg-white' : 'border-slate-200 bg-[#F9F7F7]'
                            }`}
                          />
                        )}

                        {q.type === 'file_upload' && (
                          <div className="space-y-2">
                            {val?.name ? (
                              <div className="p-3 rounded-xl bg-[#F9F7F7] border border-slate-200 flex items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  {val.previewUrl ? (
                                    <img
                                      src={val.previewUrl}
                                      alt={val.name}
                                      className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                                    />
                                  ) : (
                                    <div className="w-10 h-10 rounded-lg bg-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                                      <IconFile className="w-5 h-5" />
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-slate-900 truncate">
                                      {val.name}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      Simulasi lampiran lokal (tidak diunggah)
                                    </div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setAnswer(q.id, null)}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                                >
                                  <IconTrash className="w-3.5 h-3.5" />
                                  Hapus
                                </button>
                              </div>
                            ) : (
                              <label className="flex items-center justify-center gap-2 px-4 py-4 rounded-xl bg-[#F9F7F7] border border-dashed border-slate-300 hover:border-[#0F3460] text-xs font-bold text-slate-700 cursor-pointer transition-colors">
                                <IconUpload className="w-4 h-4 text-[#0F3460]" />
                                <span>Pilih Foto / File (Simulasi Lokal)</span>
                                <input
                                  type="file"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0]
                                    if (!file) return
                                    const isImage = file.type.startsWith('image/')
                                    if (isImage) {
                                      const reader = new FileReader()
                                      reader.onload = () => {
                                        setAnswer(q.id, {
                                          name: file.name,
                                          previewUrl: reader.result
                                        })
                                      }
                                      reader.readAsDataURL(file)
                                    } else {
                                      setAnswer(q.id, { name: file.name, previewUrl: '' })
                                    }
                                    e.target.value = ''
                                  }}
                                />
                              </label>
                            )}
                          </div>
                        )}

                        {q.type === 'signature' && (
                          <PreviewSignaturePad
                            value={val || ''}
                            onChange={(dataUrl) => setAnswer(q.id, dataUrl)}
                          />
                        )}

                        {q.type === 'wa_confirm' && (() => {
                          const mode = waModes[q.id] || ''
                          const isConfirmed = mode === 'confirm' && val === previewRegisteredWa && Boolean(previewRegisteredWa)
                          const isCustom = mode === 'custom'
                          return (
                            <div className="space-y-3">
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={handleToggleSimulateWa}
                                  className="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-[11px] font-bold cursor-pointer transition-colors"
                                >
                                  Simulasi: {simulateWaHasData ? 'Data Ada' : 'Kosong'} (Ubah)
                                </button>
                              </div>

                              {previewRegisteredWa ? (
                                <>
                                  <div className="p-3.5 rounded-xl bg-[#F9F7F7] border border-slate-200">
                                    <div className="text-[11px] font-bold text-slate-500">
                                      Nomor WhatsApp terdaftar di database
                                    </div>
                                    <div className="mt-1 font-mono font-extrabold text-base text-[#1A1A2E] tracking-wide">
                                      {previewRegisteredWa}
                                    </div>
                                  </div>

                                  <div className="space-y-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setWaModes((prev) => ({ ...prev, [q.id]: 'confirm' }))
                                        setAnswer(q.id, previewRegisteredWa)
                                      }}
                                      className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2.5 transition-colors cursor-pointer ${
                                        isConfirmed
                                          ? 'bg-emerald-600 text-white border-emerald-600'
                                          : 'bg-white text-slate-800 border-slate-300 hover:bg-[#F9F7F7]'
                                      }`}
                                    >
                                      <span
                                        className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 ${
                                          isConfirmed
                                            ? 'border-white bg-white text-emerald-700'
                                            : 'border-slate-400 bg-white'
                                        }`}
                                      >
                                        {isConfirmed && <IconCheck className="w-3 h-3 stroke-[3]" />}
                                      </span>
                                      <span>Nomor WhatsApp di atas sudah benar</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        setWaModes((prev) => ({ ...prev, [q.id]: 'custom' }))
                                        if (val === previewRegisteredWa) {
                                          setAnswer(q.id, '')
                                        } else {
                                          clearFieldError(q.id)
                                        }
                                      }}
                                      className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2.5 transition-colors cursor-pointer ${
                                        isCustom
                                          ? 'bg-[#0F3460] text-white border-[#0F3460]'
                                          : 'bg-white text-slate-800 border-slate-300 hover:bg-[#F9F7F7]'
                                      }`}
                                    >
                                      <IconEdit className="w-4 h-4 shrink-0" />
                                      <span>Ganti / Perbarui Nomor WhatsApp</span>
                                    </button>
                                  </div>

                                  {isCustom && (
                                    <div className="space-y-1">
                                      <input
                                        type="tel"
                                        inputMode="tel"
                                        value={val || ''}
                                        onChange={(e) => setAnswer(q.id, e.target.value)}
                                        placeholder="Contoh: 0812-3456-7890"
                                        className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460] ${
                                          hasErr ? 'border-rose-500 bg-white' : 'border-slate-300 bg-white'
                                        }`}
                                      />
                                      <p className="text-[11px] text-slate-500">
                                        Masukkan nomor WhatsApp aktif minimal 9 digit.
                                      </p>
                                    </div>
                                  )}
                                </>
                              ) : (
                                <div className="space-y-2.5">
                                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950">
                                    Nomor WhatsApp belum tercatat di database — mohon isi nomor aktif Anda
                                  </div>
                                  <input
                                    type="tel"
                                    inputMode="tel"
                                    value={val || ''}
                                    onChange={(e) => setAnswer(q.id, e.target.value)}
                                    placeholder="Contoh: 0812-3456-7890"
                                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460] ${
                                      hasErr ? 'border-rose-500 bg-white' : 'border-slate-300 bg-white'
                                    }`}
                                  />
                                </div>
                              )}
                            </div>
                          )
                        })()}
                      </div>
                    )
                  })
                )}

                {/* Navigation Footer */}
                <div className="flex items-center justify-between gap-3 pt-2">
                  <div>
                    {sectionHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={handleBack}
                        className="px-4 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <IconArrowLeft className="w-4 h-4" />
                        Sebelumnya
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleNextOrSubmit}
                    className={`px-5 py-2.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      isFinalStep
                        ? 'bg-[#7AE582] hover:bg-emerald-400 text-[#0f172a]'
                        : 'bg-[#1A1A2E] hover:bg-[#0F3460] text-white'
                    }`}
                  >
                    {isFinalStep ? (
                      <>
                        <IconSend className="w-4 h-4" />
                        Simulasi Kirim Formulir
                      </>
                    ) : (
                      <>
                        Berikutnya
                        <IconArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
