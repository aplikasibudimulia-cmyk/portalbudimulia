import React, { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../../supabaseClient'
import { renderFormattedMath } from './CbtSoalRenderer'

export default function SiswaCbtPembahasanModal({
  pesertaId,
  sesi,
  isOpen,
  onClose
}) {
  const [loading, setLoading] = useState(true)
  const [reviewItems, setReviewItems] = useState([])
  const [selectedNumber, setSelectedNumber] = useState(0)
  const [showMobileGridModal, setShowMobileGridModal] = useState(false)
  const mobilePillRef = useRef(null)

  useEffect(() => {
    if (isOpen && pesertaId && sesi) {
      setSelectedNumber(0)
      fetchReviewData()
    }
  }, [isOpen, pesertaId, sesi])

  // Keyboard navigation (Panah Kiri / Kanan)
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e) => {
      if (e.key === 'ArrowLeft') {
        setSelectedNumber(prev => Math.max(0, prev - 1))
      } else if (e.key === 'ArrowRight') {
        setSelectedNumber(prev => Math.min(reviewItems.length - 1, prev + 1))
      } else if (e.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, reviewItems.length, onClose])

  // Scroll active mobile pill into view smoothly
  useEffect(() => {
    if (mobilePillRef.current) {
      const activeEl = mobilePillRef.current.children[selectedNumber]
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
      }
    }
  }, [selectedNumber])

  const fetchReviewData = async () => {
    setLoading(true)
    try {
      // 1. Utamakan RPC aman fn_cbt_get_student_review (sudah menyertakan pembahasan guru, kunci, & skor)
      const { data: rpcReview, error: rpcErr } = await supabase.rpc('fn_cbt_get_student_review', {
        p_peserta_id: pesertaId
      })

      if (!rpcErr && Array.isArray(rpcReview) && rpcReview.length > 0) {
        setReviewItems(rpcReview)
        return
      }

      // 2. Fallback: Ambil soal & jawaban peserta jika RPC belum dibuat
      const { data: soalList, error: errSoal } = await supabase
        .from('cbt_soal')
        .select(`
          id,
          nomor_urut,
          tipe_soal,
          pertanyaan,
          opsi,
          bobot
        `)
        .eq('bank_soal_id', sesi.bank_soal_id)
        .order('nomor_urut', { ascending: true })

      if (errSoal) throw errSoal

      // Ambil jawaban siswa khusus peserta ini
      const { data: jawabanList, error: errJwb } = await supabase
        .from('cbt_jawaban_siswa')
        .select(`
          id,
          soal_id,
          jawaban_terpilih,
          is_ragu
        `)
        .eq('peserta_id', pesertaId)

      if (errJwb) throw errJwb

      // Ambil hasil penilaian
      const jawabanIds = (jawabanList || []).map(j => j.id).filter(Boolean)
      let nilaiList = []
      if (jawabanIds.length > 0) {
        const { data: nData } = await supabase
          .from('cbt_penilaian_jawaban')
          .select('*')
          .in('jawaban_id', jawabanIds)
        nilaiList = nData || []
      }

      const jwbMap = {}
      jawabanList?.forEach(j => { jwbMap[j.soal_id] = j })
      const nilaiMap = {}
      nilaiList?.forEach(n => { nilaiMap[n.jawaban_id] = n })

      const combined = (soalList || []).map(soal => {
        const jwb = jwbMap[soal.id]
        const pen = jwb ? nilaiMap[jwb.id] : null
        return {
          ...soal,
          jawaban_siswa: jwb?.jawaban_terpilih || null,
          is_correct: pen?.is_correct ?? null,
          skor: pen?.skor ?? 0
        }
      })

      setReviewItems(combined)
    } catch (err) {
      console.error('Gagal memuat pembahasan:', err)
    } finally {
      setLoading(false)
    }
  }

  if (!isOpen) return null

  const currentItem = reviewItems[selectedNumber]

  // Hitung ringkasan statistik
  const totalScore = reviewItems.reduce((acc, curr) => acc + (Number(curr.skor) || 0), 0)
  const totalBobot = reviewItems.reduce((acc, curr) => acc + (Number(curr.bobot) || 1), 0)
  const countBenar = reviewItems.filter(i => i.is_correct === true).length
  const countSalah = reviewItems.filter(i => i.is_correct === false).length
  const percentScore = totalBobot > 0 ? Math.round((totalScore / totalBobot) * 100) : 0

  // Ekstraksi opsi untuk soal pilihan ganda
  const getParsedOptions = (soal) => {
    if (!soal || !soal.opsi) return []
    let opts = soal.opsi
    if (typeof opts === 'string') {
      try {
        opts = JSON.parse(opts)
      } catch (_) {
        return []
      }
    }
    if (Array.isArray(opts)) {
      return opts.map((opt, idx) => {
        const key = opt?.key || String.fromCharCode(65 + idx)
        const text = typeof opt === 'object' ? (opt?.text || opt?.teks || opt?.content || '') : String(opt || '')
        return { key, text }
      })
    }
    if (typeof opts === 'object' && opts !== null) {
      return Object.entries(opts).map(([k, v]) => ({
        key: k,
        text: typeof v === 'object' ? (v?.text || v?.teks || '') : String(v || '')
      }))
    }
    return []
  }

  const parsedOptions = getParsedOptions(currentItem)
  const isPG = currentItem?.tipe_soal === 'pilihan_ganda' || currentItem?.tipe_soal === 'pg' || (!currentItem?.tipe_soal && parsedOptions.length > 0)
  const isPGK = currentItem?.tipe_soal === 'pilihan_ganda_kompleks' || currentItem?.tipe_soal === 'pg_kompleks'
  const isBenarSalah = currentItem?.tipe_soal === 'benar_salah'
  const isIsian = currentItem?.tipe_soal === 'isian_singkat' || currentItem?.tipe_soal === 'isian'
  const isUraian = currentItem?.tipe_soal === 'uraian' || currentItem?.tipe_soal === 'essay'
  const isMenjodohkan = currentItem?.tipe_soal === 'menjodohkan'

  // Parser array kunci/jawaban untuk PG Kompleks (JSON array atau comma-separated)
  const parseMultiKeys = (raw) => {
    if (raw === null || raw === undefined || raw === '') return []
    if (Array.isArray(raw)) {
      return raw.map(v => String(v || '').trim().toUpperCase()).filter(Boolean)
    }
    const str = String(raw).trim()
    if (!str) return []
    if (str.startsWith('[')) {
      try {
        const parsed = JSON.parse(str)
        if (Array.isArray(parsed)) {
          return parsed.map(v => String(v || '').trim().toUpperCase()).filter(Boolean)
        }
      } catch (_) {}
    }
    return str.split(',').map(v => v.trim().toUpperCase()).filter(Boolean)
  }

  // Parser pasangan key-value untuk Benar/Salah multi-pernyataan & Menjodohkan
  // Mendukung: JSON object {"A":"Benar"}, array [{left,right}] / [["A","1"]], atau string "A=Benar, B=Salah"
  const parsePairMap = (raw) => {
    if (raw === null || raw === undefined || raw === '') return {}
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      const out = {}
      Object.entries(raw).forEach(([k, v]) => {
        out[String(k).trim().toUpperCase()] = String(v ?? '').trim()
      })
      return out
    }
    if (Array.isArray(raw)) {
      const out = {}
      raw.forEach((entry, idx) => {
        if (Array.isArray(entry) && entry.length >= 2) {
          out[String(entry[0]).trim().toUpperCase()] = String(entry[1] ?? '').trim()
        } else if (entry && typeof entry === 'object') {
          const k = entry.key || entry.left || entry.premis || entry.id || String.fromCharCode(65 + idx)
          const v = entry.value ?? entry.right ?? entry.respon ?? entry.jawaban ?? entry.answer ?? ''
          out[String(k).trim().toUpperCase()] = String(v).trim()
        }
      })
      return out
    }
    const str = String(raw).trim()
    if (!str) return {}
    if (str.startsWith('{') || str.startsWith('[')) {
      try {
        return parsePairMap(JSON.parse(str))
      } catch (_) {}
    }
    if (str.includes('=')) {
      const out = {}
      str.split(',').forEach(part => {
        const eqIdx = part.indexOf('=')
        if (eqIdx > 0) {
          const k = part.slice(0, eqIdx).trim().toUpperCase()
          const v = part.slice(eqIdx + 1).trim()
          if (k) out[k] = v
        }
      })
      return out
    }
    return {}
  }

  const pgkStudentArr = isPGK ? parseMultiKeys(currentItem?.jawaban_siswa) : []
  const pgkKeyArr = isPGK ? parseMultiKeys(currentItem?.kunci_jawaban) : []
  const bsStudentMap = isBenarSalah ? parsePairMap(currentItem?.jawaban_siswa) : {}
  const bsKeyMap = isBenarSalah ? parsePairMap(currentItem?.kunci_jawaban) : {}
  const isMultiStatementBS = isBenarSalah && (parsedOptions.length > 0 || Object.keys(bsKeyMap).length > 0 || Object.keys(bsStudentMap).length > 0)
  const matchStudentMap = isMenjodohkan ? parsePairMap(currentItem?.jawaban_siswa) : {}
  const matchKeyMap = isMenjodohkan ? parsePairMap(currentItem?.kunci_jawaban) : {}

  return createPortal(
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-0 md:p-4 bg-black/70">
      <div className="bg-white md:rounded-3xl w-full max-w-4xl h-[100dvh] md:h-[94vh] flex flex-col shadow-2xl border-0 md:border border-slate-200 overflow-hidden">
        
        {/* HEADER MODAL PEMBAHASAN */}
        <div className="px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] md:px-6 md:py-4 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap mb-0.5">
              <span style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }} className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                Pembahasan Ujian
              </span>
              <span className="text-[11px] font-bold text-slate-500 truncate">
                {sesi.mapel || 'Mata Pelajaran'}
              </span>
            </div>
            <h3 className="text-sm md:text-base font-extrabold text-slate-900 truncate" title={sesi.judul}>
              {sesi.judul}
            </h3>
          </div>

          {/* Quick Score Badge & Close Button */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-1.5 px-3 py-1 bg-slate-100 rounded-xl text-xs font-bold">
              <span className="text-emerald-600 font-extrabold">{countBenar} Benar</span>
              <span className="text-slate-300">•</span>
              <span className="text-rose-600 font-extrabold">{countSalah} Salah</span>
              <span className="text-slate-300">•</span>
              <span className="text-slate-900 font-extrabold">Nilai: {percentScore}</span>
            </div>

            <button
              onClick={onClose}
              className="w-8 h-8 md:w-9 md:h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition-all active:scale-95 cursor-pointer"
              title="Tutup Pembahasan (Esc)"
            >
              <svg className="w-4 h-4 md:w-5 md:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* STRIP PILIH NOMOR SOAL DI BAGIAN ATAS (Full-Width Horizontal Scroll) */}
        {!loading && reviewItems.length > 0 && (
          <div className="bg-slate-50 border-b border-slate-200 px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2 shrink-0">
            <div 
              ref={mobilePillRef}
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 flex-1"
            >
              {reviewItems.map((item, idx) => {
                let pillStyle = undefined
                let badgeColor = 'bg-slate-200 text-slate-700'
                if (item.is_correct === true) {
                  pillStyle = { backgroundColor: '#7AE582', color: '#0F172A' }
                  badgeColor = ''
                } else if (item.is_correct === false) {
                  pillStyle = { backgroundColor: '#E94560', color: '#F9F7F7' }
                  badgeColor = ''
                }

                const isActive = selectedNumber === idx

                return (
                  <button
                    key={item.id || idx}
                    onClick={() => setSelectedNumber(idx)}
                    style={pillStyle}
                    className={`h-8 min-w-[34px] px-2 rounded-lg text-xs font-extrabold shrink-0 transition-all cursor-pointer ${badgeColor} ${
                      isActive 
                        ? 'ring-2 ring-slate-900 ring-offset-1 scale-105' 
                        : 'opacity-85 hover:opacity-100'
                    }`}
                  >
                    {idx + 1}
                  </button>
                )
              })}
            </div>

            {/* Tombol Grid Popup untuk lompat cepat */}
            <button
              onClick={() => setShowMobileGridModal(true)}
              style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }}
              className="px-2.5 py-1.5 rounded-lg shrink-0 text-xs font-extrabold flex items-center gap-1 cursor-pointer hover:opacity-90"
              title="Buka Semua Nomor"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M4 6h16M4 12h16m-7 6h7" />
              </svg>
              <span className="hidden sm:inline">Semua</span>
            </button>
          </div>
        )}

        {/* BODY UTAMA: KONTEN SOAL & PEMBAHASAN FULL HEIGHT */}
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center p-12 text-center text-slate-400">
            <span className="animate-spin inline-block text-3xl mb-3 text-slate-700">⟳</span>
            <p className="text-sm font-semibold text-slate-600">Memuat lembar pembahasan &amp; evaluasi...</p>
          </div>
        ) : (
          <div className="flex-1 overflow-hidden flex flex-col">
            {/* MAIN CONTENT STAGE: SOAL, OPSI, & PEMBAHASAN GURU (FULL) */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col justify-between">
              {currentItem ? (
                <div className="max-w-3xl mx-auto w-full space-y-6">
                  
                  {/* Top Bar Informasi Butir Soal */}
                  <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="w-8 h-8 rounded-xl bg-indigo-600 text-white font-extrabold text-sm flex items-center justify-center shadow-xs">
                        {selectedNumber + 1}
                      </span>
                      <div>
                        <div className="text-xs font-bold text-slate-800">
                          Soal Nomor {selectedNumber + 1}
                        </div>
                        <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                          {currentItem.tipe_soal ? currentItem.tipe_soal.replace(/_/g, ' ') : 'Pilihan Ganda'}
                        </span>
                      </div>
                    </div>

                    {/* Status Badge & Poin */}
                    <div className="flex items-center gap-2">
                      {currentItem.is_correct === true && (
                        <div className="flex items-center gap-1.5 px-3 py-1 bg-[#7AE582] text-slate-900 rounded-lg text-xs font-extrabold">
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
                          </svg>
                          <span>Benar (+{currentItem.skor ?? currentItem.bobot} Poin)</span>
                        </div>
                      )}

                      {currentItem.is_correct === false && (
                        <div className="flex items-center gap-1.5 px-3 py-1 bg-rose-600 text-white rounded-lg text-xs font-extrabold">
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                          <span>Salah (0 / {currentItem.bobot || 1} Poin)</span>
                        </div>
                      )}

                      {currentItem.is_correct === null && (
                        <div className="flex items-center gap-1.5 px-3 py-1 bg-amber-500 text-slate-950 rounded-lg text-xs font-extrabold">
                          <span>Belum Dinilai ({currentItem.skor || 0} / {currentItem.bobot || 1} Poin)</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* KONTEN TEKS PERTANYAAN (Besar, Jelas, & Math Rendered) */}
                  <div className="bg-white rounded-2xl p-4 md:p-6 border border-slate-200">
                    <div 
                      className="text-sm md:text-base text-slate-900 leading-relaxed font-normal"
                      dangerouslySetInnerHTML={{ __html: renderFormattedMath(currentItem.pertanyaan) }}
                    />
                  </div>

                  {/* PILIHAN JAWABAN PERSIS SEPERTI MODE UJIAN */}
                  {isPG && parsedOptions.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="text-xs font-bold text-slate-700 flex items-center justify-between">
                        <span>Pilihan Jawaban:</span>
                        <span className="text-[11px] font-normal text-slate-400">Status evaluasi pilihan Anda</span>
                      </div>

                      {parsedOptions.map((opt, oIdx) => {
                        const optKey = (opt.key || String.fromCharCode(65 + oIdx)).toUpperCase()
                        const studentPick = String(currentItem.jawaban_siswa || '').trim().toUpperCase()
                        const keyAnswer = String(currentItem.kunci_jawaban || '').trim().toUpperCase()

                        const isStudentPick = studentPick === optKey
                        const isKeyAnswer = keyAnswer ? keyAnswer === optKey : (currentItem.is_correct === true && isStudentPick)

                        let cardClass = 'bg-white border-slate-200 text-slate-700'
                        let badgeLabel = null
                        let badgeClass = ''

                        if (isStudentPick && (isKeyAnswer || currentItem.is_correct === true)) {
                          cardClass = 'bg-white border-2 border-[#7AE582] text-slate-900'
                          badgeLabel = '✓ Jawaban Anda (Benar)'
                          badgeClass = 'bg-[#7AE582] text-[#0f172a]'
                        } else if (isStudentPick && !isKeyAnswer) {
                          cardClass = 'bg-white border-2 border-rose-600 text-slate-900'
                          badgeLabel = '✗ Pilihan Anda (Salah)'
                          badgeClass = 'bg-rose-600 text-white'
                        } else if (!isStudentPick && isKeyAnswer) {
                          cardClass = 'bg-slate-50 border-2 border-[#7AE582] border-dashed text-slate-900'
                          badgeLabel = '✓ Kunci Jawaban Benar'
                          badgeClass = 'bg-[#7AE582] text-[#0f172a]'
                        }

                        return (
                          <div
                            key={optKey}
                            className={`p-3.5 md:p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs md:text-sm transition-all ${cardClass}`}
                          >
                            <div className="flex items-center gap-3 flex-1 min-w-0">
                              <span className={`w-7 h-7 rounded-xl font-extrabold flex items-center justify-center text-xs shrink-0 transition-all ${
                                isStudentPick 
                                  ? (isKeyAnswer || currentItem.is_correct ? 'bg-[#7AE582] text-[#0f172a]' : 'bg-rose-600 text-white')
                                  : (isKeyAnswer ? 'bg-[#7AE582] text-[#0f172a]' : 'bg-slate-100 text-slate-600')
                              }`}>
                                {optKey}
                              </span>
                              <div
                                className="leading-relaxed flex-1 break-words font-medium"
                                dangerouslySetInnerHTML={{ __html: renderFormattedMath(opt.text || opt.teks || opt) }}
                              />
                            </div>

                            {badgeLabel && (
                              <span className={`px-2.5 py-1 rounded-lg text-[10px] md:text-xs font-extrabold shrink-0 ${badgeClass}`}>
                                {badgeLabel}
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {/* PILIHAN GANDA KOMPLEKS (MULTI-SELECT) */}
                  {isPGK && (
                    <div className="space-y-2.5">
                      <div className="text-xs font-bold text-slate-700 flex items-center justify-between flex-wrap gap-2">
                        <span>Pilihan Ganda Kompleks (Multi-Jawaban):</span>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">
                            Pilihan Anda: {pgkStudentArr.length > 0 ? pgkStudentArr.join(', ') : 'Tidak dijawab'}
                          </span>
                          {pgkKeyArr.length > 0 && (
                            <span className="px-2 py-0.5 rounded-md bg-[#7AE582] text-[#0f172a] font-extrabold">
                              Kunci: {pgkKeyArr.join(', ')}
                            </span>
                          )}
                        </div>
                      </div>

                      {parsedOptions.length > 0 ? (
                        parsedOptions.map((opt, oIdx) => {
                          const optKey = (opt.key || String.fromCharCode(65 + oIdx)).toUpperCase()
                          const isStudentPick = pgkStudentArr.includes(optKey)
                          const isKeyAnswer = pgkKeyArr.includes(optKey)

                          let cardClass = 'bg-white border-slate-200 text-slate-700'
                          let boxClass = 'bg-slate-100 text-slate-500 border-slate-300'
                          let badgeLabel = null
                          let badgeClass = ''

                          if (isStudentPick && isKeyAnswer) {
                            cardClass = 'bg-white border-2 border-[#7AE582] text-slate-900'
                            boxClass = 'bg-[#7AE582] text-[#0f172a] border-[#7AE582]'
                            badgeLabel = '✓ Benar Dipilih'
                            badgeClass = 'bg-[#7AE582] text-[#0f172a]'
                          } else if (isStudentPick && !isKeyAnswer) {
                            cardClass = 'bg-white border-2 border-rose-600 text-slate-900'
                            boxClass = 'bg-rose-600 text-white border-rose-600'
                            badgeLabel = '✗ Pilihan Salah'
                            badgeClass = 'bg-rose-600 text-white'
                          } else if (!isStudentPick && isKeyAnswer) {
                            cardClass = 'bg-slate-50 border-2 border-[#7AE582] border-dashed text-slate-900'
                            boxClass = 'bg-white text-[#0f172a] border-[#7AE582]'
                            badgeLabel = '✓ Kunci (Terlewat)'
                            badgeClass = 'bg-[#7AE582] text-[#0f172a]'
                          }

                          return (
                            <div
                              key={optKey}
                              className={`p-3.5 md:p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs md:text-sm ${cardClass}`}
                            >
                              <div className="flex items-center gap-3 flex-1 min-w-0">
                                <span className={`w-6 h-6 rounded-lg border-2 font-extrabold flex items-center justify-center text-xs shrink-0 ${boxClass}`}>
                                  {isStudentPick ? '✓' : ''}
                                </span>
                                <span className="font-extrabold text-slate-700 shrink-0">{optKey}.</span>
                                <div
                                  className="leading-relaxed flex-1 break-words font-medium"
                                  dangerouslySetInnerHTML={{ __html: renderFormattedMath(opt.text || opt.teks || opt) }}
                                />
                              </div>

                              {badgeLabel && (
                                <span className={`px-2.5 py-1 rounded-lg text-[10px] md:text-xs font-extrabold shrink-0 ${badgeClass}`}>
                                  {badgeLabel}
                                </span>
                              )}
                            </div>
                          )
                        })
                      ) : (
                        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs text-slate-600">
                          Jawaban Anda: <strong className="text-slate-900">{pgkStudentArr.join(', ') || '(Tidak dijawab)'}</strong>
                        </div>
                      )}
                    </div>
                  )}

                  {/* BENAR / SALAH (TUNGGAL MAUPUN PER-PERNYATAAN) */}
                  {isBenarSalah && (
                    <div className="space-y-3">
                      <div className="text-xs font-bold text-slate-700 flex items-center justify-between">
                        <span>Evaluasi Benar / Salah:</span>
                        <span className="text-[11px] font-normal text-slate-400">Perbandingan jawaban Anda &amp; kunci</span>
                      </div>

                      {isMultiStatementBS ? (
                        <div className="space-y-2.5">
                          {(parsedOptions.length > 0
                            ? parsedOptions
                            : Array.from(new Set([...Object.keys(bsKeyMap), ...Object.keys(bsStudentMap)])).map(k => ({ key: k, text: `Pernyataan ${k}` }))
                          ).map((opt, idx) => {
                            const key = String(opt.key || String.fromCharCode(65 + idx)).trim().toUpperCase()
                            const studentVal = bsStudentMap[key] || ''
                            const keyVal = bsKeyMap[key] || ''
                            const hasKey = keyVal !== ''
                            const hasStudent = studentVal !== ''
                            const isMatch = hasKey && hasStudent && studentVal.toUpperCase() === keyVal.toUpperCase()

                            let cardBorder = 'border-slate-200 bg-white'
                            let statusBadge = { text: 'Belum Dinilai', cls: 'bg-amber-500 text-slate-950' }
                            if (hasKey && !hasStudent) {
                              cardBorder = 'border-2 border-rose-600 bg-white'
                              statusBadge = { text: 'Tidak Dijawab', cls: 'bg-rose-600 text-white' }
                            } else if (hasKey && isMatch) {
                              cardBorder = 'border-2 border-[#7AE582] bg-white'
                              statusBadge = { text: '✓ Benar', cls: 'bg-[#7AE582] text-[#0f172a]' }
                            } else if (hasKey && !isMatch) {
                              cardBorder = 'border-2 border-rose-600 bg-white'
                              statusBadge = { text: '✗ Salah', cls: 'bg-rose-600 text-white' }
                            }

                            return (
                              <div key={key} className={`p-3.5 md:p-4 rounded-2xl border space-y-2.5 text-xs md:text-sm ${cardBorder}`}>
                                <div className="flex items-start justify-between gap-3">
                                  <div className="flex items-start gap-2.5 flex-1 min-w-0">
                                    <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-800 font-extrabold text-xs flex items-center justify-center shrink-0">
                                      {key}
                                    </span>
                                    <div
                                      className="leading-relaxed text-slate-900 font-medium flex-1 break-words"
                                      dangerouslySetInnerHTML={{ __html: renderFormattedMath(opt.text || opt.teks || '') }}
                                    />
                                  </div>
                                  <span className={`px-2.5 py-1 rounded-lg text-[10px] md:text-xs font-extrabold shrink-0 ${statusBadge.cls}`}>
                                    {statusBadge.text}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-[11px]">
                                  <span className={`px-2.5 py-1 rounded-lg font-extrabold ${
                                    !hasStudent ? 'bg-slate-200 text-slate-700' : (isMatch ? 'bg-[#7AE582] text-[#0f172a]' : 'bg-rose-600 text-white')
                                  }`}>
                                    Jawaban Anda: {studentVal || 'Kosong'}
                                  </span>
                                  {hasKey && (
                                    <span className="px-2.5 py-1 rounded-lg font-extrabold bg-[#0F3460] text-white">
                                      Kunci: {keyVal}
                                    </span>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-3 max-w-md">
                          {['Benar', 'Salah'].map((choice) => {
                            const studentPick = String(currentItem.jawaban_siswa || '').trim().toUpperCase()
                            const keyAnswer = String(currentItem.kunci_jawaban || '').trim().toUpperCase()
                            const normChoice = choice.toUpperCase()
                            const isStudentPick = studentPick === normChoice
                            const isKeyAnswer = keyAnswer ? keyAnswer === normChoice : (currentItem.is_correct === true && isStudentPick)

                            let boxClass = 'bg-white border-slate-200 text-slate-700'
                            let badge = null
                            if (isStudentPick && (isKeyAnswer || currentItem.is_correct === true)) {
                              boxClass = 'bg-[#7AE582] border-2 border-[#7AE582] text-[#0f172a]'
                              badge = '✓ Jawaban Anda (Benar)'
                            } else if (isStudentPick && !isKeyAnswer) {
                              boxClass = 'bg-rose-600 border-2 border-rose-600 text-white'
                              badge = '✗ Pilihan Anda (Salah)'
                            } else if (!isStudentPick && isKeyAnswer) {
                              boxClass = 'bg-white border-2 border-dashed border-[#7AE582] text-slate-900'
                              badge = '✓ Kunci Jawaban'
                            }

                            return (
                              <div key={choice} className={`p-4 rounded-2xl border text-center space-y-1.5 ${boxClass}`}>
                                <div className="text-sm font-black uppercase tracking-wide">{choice}</div>
                                {badge && <div className="text-[10px] font-extrabold">{badge}</div>}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* MENJODOHKAN (PASANGAN PREMIS -> RESPON) */}
                  {isMenjodohkan && (
                    <div className="space-y-3">
                      <div className="text-xs font-bold text-slate-700 flex items-center justify-between">
                        <span>Pasangan Menjodohkan:</span>
                        <span className="text-[11px] font-normal text-slate-400">Pasangan Anda vs Kunci Jawaban</span>
                      </div>

                      {(() => {
                        const premisTextMap = {}
                        parsedOptions.forEach((opt, idx) => {
                          const k = String(opt.key || String.fromCharCode(65 + idx)).trim().toUpperCase()
                          premisTextMap[k] = opt.text || opt.teks || k
                        })
                        const allKeys = Array.from(new Set([
                          ...parsedOptions.map((o, idx) => String(o.key || String.fromCharCode(65 + idx)).trim().toUpperCase()),
                          ...Object.keys(matchKeyMap),
                          ...Object.keys(matchStudentMap)
                        ]))

                        if (allKeys.length === 0) {
                          return (
                            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs text-slate-600 space-y-1.5">
                              <div><strong>Jawaban Anda:</strong> {currentItem.jawaban_siswa ? String(currentItem.jawaban_siswa) : '(Tidak dijawab)'}</div>
                              {currentItem.kunci_jawaban && (
                                <div><strong>Kunci Jawaban:</strong> {String(currentItem.kunci_jawaban)}</div>
                              )}
                            </div>
                          )
                        }

                        return (
                          <div className="space-y-2.5">
                            {allKeys.map((k) => {
                              const studentVal = matchStudentMap[k] || ''
                              const keyVal = matchKeyMap[k] || ''
                              const hasKey = keyVal !== ''
                              const hasStudent = studentVal !== ''
                              const isMatch = hasKey && hasStudent && studentVal.toLowerCase() === keyVal.toLowerCase()

                              let borderClass = 'border-slate-200 bg-white'
                              let statusBadge = { text: 'Belum Dinilai', cls: 'bg-amber-500 text-slate-950' }
                              if (hasKey && !hasStudent) {
                                borderClass = 'border-2 border-rose-600 bg-white'
                                statusBadge = { text: 'Tidak Dijawab', cls: 'bg-rose-600 text-white' }
                              } else if (hasKey && isMatch) {
                                borderClass = 'border-2 border-[#7AE582] bg-white'
                                statusBadge = { text: '✓ Cocok', cls: 'bg-[#7AE582] text-[#0f172a]' }
                              } else if (hasKey && !isMatch) {
                                borderClass = 'border-2 border-rose-600 bg-white'
                                statusBadge = { text: '✗ Salah', cls: 'bg-rose-600 text-white' }
                              }

                              return (
                                <div key={k} className={`p-3.5 md:p-4 rounded-2xl border space-y-2 text-xs md:text-sm ${borderClass}`}>
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-start gap-2.5 flex-1 min-w-0">
                                      <span className="w-6 h-6 rounded-lg bg-[#0F3460] text-white font-extrabold text-xs flex items-center justify-center shrink-0">
                                        {k}
                                      </span>
                                      <div
                                        className="font-semibold text-slate-900 leading-relaxed flex-1 break-words"
                                        dangerouslySetInnerHTML={{ __html: renderFormattedMath(premisTextMap[k] || `Premis ${k}`) }}
                                      />
                                    </div>
                                    <span className={`px-2.5 py-1 rounded-lg text-[10px] md:text-xs font-extrabold shrink-0 ${statusBadge.cls}`}>
                                      {statusBadge.text}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-[11px]">
                                    <span className={`px-2.5 py-1 rounded-lg font-extrabold ${
                                      !hasStudent ? 'bg-slate-200 text-slate-700' : (isMatch ? 'bg-[#7AE582] text-[#0f172a]' : 'bg-rose-600 text-white')
                                    }`}>
                                      Pasangan Anda: {studentVal || 'Kosong'}
                                    </span>
                                    {hasKey && (
                                      <span className="px-2.5 py-1 rounded-lg font-extrabold bg-[#7AE582] text-[#0f172a]">
                                        Kunci: {keyVal}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        )
                      })()}
                    </div>
                  )}

                  {/* JAWABAN ISIAN SINGKAT / URAIAN */}
                  {(isIsian || isUraian) && (
                    <div className="space-y-3">
                      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-1.5 text-xs">
                        <span className="text-slate-600 font-bold block">Jawaban yang Anda Tulis:</span>
                        <div className="font-mono text-sm md:text-base text-slate-900 bg-white p-3 rounded-xl border border-slate-200">
                          {currentItem.jawaban_siswa || <span className="text-slate-400 italic font-sans">(Tidak dijawab)</span>}
                        </div>
                      </div>

                      {currentItem.kunci_jawaban && (
                        <div className="bg-white border-2 border-[#7AE582] rounded-2xl p-4 space-y-1.5 text-xs text-slate-900">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#7AE582] text-[#0f172a] font-extrabold">
                            <span>✓</span>
                            <span>Kunci Jawaban yang Diharapkan</span>
                          </span>
                          <div className="font-mono font-bold text-sm text-slate-900 bg-slate-50 p-3 rounded-xl border border-slate-200">
                            {currentItem.kunci_jawaban}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* KOTAK PEMBAHASAN / SOLUSI DARI GURU (Flat Solid eBudiMulia) */}
                  <div className="bg-slate-50 border border-slate-200 border-l-4 border-l-[#0F3460] rounded-2xl p-5 md:p-6 space-y-2.5">
                    <div className="flex items-center gap-2 text-slate-900 font-extrabold text-xs md:text-sm">
                      <span className="w-6 h-6 rounded-lg bg-[#0F3460] text-white flex items-center justify-center text-xs shrink-0">
                        💡
                      </span>
                      <span>Pembahasan &amp; Penjelasan Guru:</span>
                    </div>

                    {currentItem.pembahasan && currentItem.pembahasan.trim() !== '' ? (
                      <div 
                        className="text-xs md:text-sm text-slate-800 leading-relaxed font-normal bg-white p-4 rounded-xl border border-slate-200"
                        dangerouslySetInnerHTML={{ __html: renderFormattedMath(currentItem.pembahasan) }}
                      />
                    ) : (
                      <div className="text-xs text-slate-500 italic bg-white p-3 rounded-xl border border-slate-200">
                        Belum ada catatan pembahasan khusus yang dimasukkan oleh guru untuk butir soal ini.
                      </div>
                    )}
                  </div>

                </div>
              ) : (
                <div className="text-center text-slate-400 py-16">
                  Pilih salah satu nomor soal untuk menelaah evaluasi.
                </div>
              )}
            </div>
          </div>
        )}

        {/* FOOTER BAR NAVIGASI (Sticky di Bawah) */}
        {!loading && reviewItems.length > 0 && (
          <div className="px-4 py-3 md:px-6 md:py-3.5 bg-white border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
            <button
              onClick={() => setSelectedNumber(prev => Math.max(0, prev - 1))}
              disabled={selectedNumber === 0}
              className="py-2 px-3.5 md:px-4 bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 disabled:opacity-30 disabled:pointer-events-none rounded-xl text-xs md:text-sm font-bold transition-all flex items-center gap-1.5"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M15 19l-7-7 7-7" />
              </svg>
              <span>Sebelumnya</span>
            </button>

            {/* Nomor Aktif & Tombol Buka Sheet di HP */}
            <button
              onClick={() => setShowMobileGridModal(true)}
              className="px-3 py-1.5 rounded-xl hover:bg-slate-100 transition-colors flex items-center gap-1 text-xs md:text-sm font-extrabold text-slate-800"
            >
              <span>Soal {selectedNumber + 1}</span>
              <span className="text-slate-400 font-normal">dari {reviewItems.length}</span>
              <svg className="w-3.5 h-3.5 text-slate-400 ml-1 md:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
              </svg>
            </button>

            <button
              onClick={() => setSelectedNumber(prev => Math.min(reviewItems.length - 1, prev + 1))}
              disabled={selectedNumber === reviewItems.length - 1}
              className="py-2 px-3.5 md:px-4 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white disabled:opacity-30 disabled:pointer-events-none rounded-xl text-xs md:text-sm font-bold transition-all shadow-xs flex items-center gap-1.5"
            >
              <span>Selanjutnya</span>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        )}

        {/* MOBILE BOTTOM SHEET MODAL (PALET SEMUA NOMOR UNTUK HP) */}
        {showMobileGridModal && (
          <div className="fixed inset-0 z-[210] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/75 md:hidden animate-fade-in">
            <div className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-md max-h-[80vh] flex flex-col shadow-2xl overflow-hidden animate-slide-up">
              <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-slate-800">Daftar Nomor Soal</h4>
                  <p className="text-[11px] text-slate-400">Pilih nomor untuk langsung membuka pembahasan</p>
                </div>
                <button
                  onClick={() => setShowMobileGridModal(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center"
                >
                  ✕
                </button>
              </div>

              <div className="p-4 overflow-y-auto max-h-[60vh]">
                <div className="grid grid-cols-5 gap-2">
                  {reviewItems.map((item, idx) => {
                    let badge = 'bg-slate-200 text-slate-700'
                    if (item.is_correct === true) {
                      badge = 'bg-[#7AE582] text-[#0f172a]'
                    } else if (item.is_correct === false) {
                      badge = 'bg-rose-600 text-white'
                    }

                    const isActive = selectedNumber === idx

                    return (
                      <button
                        key={item.id || idx}
                        onClick={() => {
                          setSelectedNumber(idx)
                          setShowMobileGridModal(false)
                        }}
                        className={`h-11 rounded-xl text-xs font-extrabold transition-all ${badge} ${
                          isActive ? 'ring-2 ring-slate-900 ring-offset-2 scale-105' : ''
                        }`}
                      >
                        {idx + 1}
                      </button>
                    )
                  })}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200 flex items-center justify-around text-xs text-slate-600 font-bold">
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-[#7AE582]"></span> Benar ({countBenar})
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full bg-rose-600"></span> Salah ({countSalah})
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>,
    document.body
  )
}
