import { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import {
  MOTIVASI_MIN_LENGTH,
  MOTIVASI_MAX_LENGTH,
  formatMotivasiText,
  formatMotivasiAuthor,
  getMotivasiCycleDateWIB,
  getDeterministicFallbackMotivasi,
  fetchDailyMotivasi,
} from '../utils/motivasiUtils'

export default function MotivasiHariIniCard({ studentData, isOrangTua = false }) {
  const nisn = studentData?.nisn ? String(studentData.nisn) : ''
  const namaSiswa = studentData?.nama_lengkap || studentData?.nama || 'Siswa'
  const kelasSiswa = studentData?.kelas || ''

  const [dailyQuote, setDailyQuote] = useState(() => getDeterministicFallbackMotivasi(getMotivasiCycleDateWIB()))
  const [liked, setLiked] = useState(false)
  const [likesCount, setLikesCount] = useState(0)
  const [likeBusy, setLikeBusy] = useState(false)

  // Modal Pengajuan & Riwayat Motivasi Siswa
  const [modalOpen, setModalOpen] = useState(false)
  const [modalTab, setModalTab] = useState('tulis') // 'tulis' | 'riwayat'
  const [inputText, setInputText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitSuccess, setSubmitSuccess] = useState('')
  const [myQuotes, setMyQuotes] = useState([])
  const [myQuotesLoading, setMyQuotesLoading] = useState(false)
  const [deletingId, setDeletingId] = useState(null)

  const loadDailyQuote = useCallback(async () => {
    const cycleDate = getMotivasiCycleDateWIB()
    const q = await fetchDailyMotivasi(cycleDate)
    setDailyQuote(q)
    setLikesCount(Number(q?.likes_count) || 0)

    if (q?.id && !q.isFallback && nisn && !isOrangTua) {
      try {
        const { data } = await supabase
          .from('motivasi_harian_likes')
          .select('id')
          .eq('motivasi_id', q.id)
          .eq('voter_key', nisn)
          .maybeSingle()
        setLiked(Boolean(data))
      } catch {
        setLiked(false)
      }
    } else {
      setLiked(false)
    }
  }, [nisn, isOrangTua])

  useEffect(() => {
    loadDailyQuote()
  }, [loadDailyQuote])

  const loadMyQuotes = useCallback(async () => {
    if (!nisn || isOrangTua) return
    setMyQuotesLoading(true)
    try {
      const { data, error } = await supabase
        .from('motivasi_harian')
        .select('*')
        .eq('nisn', nisn)
        .order('created_at', { ascending: false })
        .limit(20)
      if (!error) setMyQuotes(data || [])
    } catch {
      // Abaikan jika tabel belum dijalankan
    } finally {
      setMyQuotesLoading(false)
    }
  }, [nisn, isOrangTua])

  const openModal = () => {
    setSubmitError('')
    setSubmitSuccess('')
    setModalTab('tulis')
    setModalOpen(true)
    loadMyQuotes()
  }

  const handleToggleLike = async () => {
    if (isOrangTua || !nisn || !dailyQuote?.id || dailyQuote.isFallback || likeBusy) return
    const nextLiked = !liked
    const prevLiked = liked
    const prevCount = likesCount

    // Optimistic update
    setLiked(nextLiked)
    setLikesCount(Math.max(0, prevCount + (nextLiked ? 1 : -1)))
    setLikeBusy(true)

    try {
      if (nextLiked) {
        const { error } = await supabase
          .from('motivasi_harian_likes')
          .insert({ motivasi_id: dailyQuote.id, voter_key: nisn })
        if (error && !String(error.message || '').toLowerCase().includes('duplicate')) {
          throw error
        }
      } else {
        const { error } = await supabase
          .from('motivasi_harian_likes')
          .delete()
          .eq('motivasi_id', dailyQuote.id)
          .eq('voter_key', nisn)
        if (error) throw error
      }
    } catch (err) {
      // Rollback jika gagal
      setLiked(prevLiked)
      setLikesCount(prevCount)
      console.warn('[Motivasi] Gagal mengubah apresiasi:', err?.message || err)
    } finally {
      setLikeBusy(false)
    }
  }

  const pendingMyCount = myQuotes.filter(q => q.status === 'pending').length
  const formattedPreview = formatMotivasiText(inputText)
  const isMyQuoteFeaturedToday = Boolean(!isOrangTua && nisn && dailyQuote?.nisn && String(dailyQuote.nisn) === nisn)

  const handleSubmitQuote = async (e) => {
    e.preventDefault()
    if (!nisn || isOrangTua) return
    setSubmitError('')
    setSubmitSuccess('')

    const cleaned = formatMotivasiText(inputText)
    if (cleaned.length < MOTIVASI_MIN_LENGTH) {
      setSubmitError(`Kalimat motivasi terlalu singkat (minimal ${MOTIVASI_MIN_LENGTH} karakter).`)
      return
    }
    if (cleaned.length > MOTIVASI_MAX_LENGTH) {
      setSubmitError(`Maksimal ${MOTIVASI_MAX_LENGTH} karakter agar tetap ringkas di Beranda.`)
      return
    }
    if (pendingMyCount >= 2) {
      setSubmitError('Kamu sudah memiliki 2 pengajuan yang menunggu review Admin. Tunggu persetujuan dulu ya.')
      return
    }

    setSubmitting(true)
    try {
      const { error } = await supabase.from('motivasi_harian').insert({
        nisn,
        nama_penulis: namaSiswa,
        kelas: kelasSiswa || null,
        isi_motivasi: cleaned,
        status: 'pending',
      })
      if (error) throw error

      setInputText('')
      setSubmitSuccess('Kata motivasimu berhasil dikirim! Setelah disetujui Admin, motivasimu akan masuk antrean tayang harian.')
      await loadMyQuotes()
      setModalTab('riwayat')
    } catch (err) {
      const msg = err?.message || 'Gagal mengirim motivasi.'
      if (msg.toLowerCase().includes('relation') || msg.toLowerCase().includes('motivasi_harian')) {
        setSubmitError('Fitur Motivasi Harian belum diaktifkan di database oleh Admin.')
      } else {
        setSubmitError(msg)
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancelPending = async (quoteId) => {
    if (!quoteId || deletingId) return
    setDeletingId(quoteId)
    try {
      const { error } = await supabase
        .from('motivasi_harian')
        .delete()
        .eq('id', quoteId)
        .eq('nisn', nisn)
        .eq('status', 'pending')
      if (!error) {
        setMyQuotes(prev => prev.filter(item => item.id !== quoteId))
      }
    } finally {
      setDeletingId(null)
    }
  }

  const renderStatusPill = (status) => {
    if (status === 'approved') {
      return (
        <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-2 py-0.5 rounded-lg text-[10px] font-extrabold">
          Disetujui
        </span>
      )
    }
    if (status === 'rejected') {
      return (
        <span style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="px-2 py-0.5 rounded-lg text-[10px] font-bold">
          Ditolak
        </span>
      )
    }
    return (
      <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-500 text-white">
        Menunggu
      </span>
    )
  }

  return (
    <>
      {/* KARTU MOTIVASI HARI INI (RINGKAS, POSISI ATAS BERANDA, FLAT SOLID KHAS eBUDIMULIA) */}
      <div className="bg-white rounded-2xl border border-slate-200 border-l-4 border-l-[#1A1A2E] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span
              style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
              className="w-6 h-6 rounded-lg inline-flex items-center justify-center shrink-0"
            >
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
              </svg>
            </span>
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
              Motivasi Hari Ini
            </span>
            {isMyQuoteFeaturedToday && (
              <span
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-2 py-0.5 rounded-md text-[10px] font-extrabold"
              >
                Karyamu Tayang!
              </span>
            )}
          </div>

          {!isOrangTua && nisn && (
            <button
              type="button"
              onClick={openModal}
              style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold hover:opacity-90 active:scale-95 transition-all shrink-0 cursor-pointer inline-flex items-center gap-1"
            >
              <span>+</span>
              <span>Ajukan</span>
            </button>
          )}
        </div>

        <p className="text-sm sm:text-[15px] font-semibold text-slate-900 leading-relaxed">
          &ldquo;{dailyQuote?.isi_motivasi}&rdquo;
        </p>

        <div className="mt-2.5 flex items-center justify-between gap-2 flex-wrap">
          <p className="text-xs font-bold text-slate-500">
            — {formatMotivasiAuthor(dailyQuote?.nama_penulis, dailyQuote?.kelas)}
          </p>

          {!dailyQuote?.isFallback && dailyQuote?.id && (
            !isOrangTua && nisn ? (
              <button
                type="button"
                disabled={likeBusy}
                onClick={handleToggleLike}
                style={liked ? { backgroundColor: '#E94560', color: '#F9F7F7' } : undefined}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-60 ${
                  liked ? '' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
                title={liked ? 'Batalkan apresiasi' : 'Sukai motivasi ini'}
              >
                <svg
                  className="w-3.5 h-3.5"
                  fill={liked ? 'currentColor' : 'none'}
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth="2.2"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
                  />
                </svg>
                <span className="tabular-nums">{likesCount}</span>
              </button>
            ) : likesCount > 0 ? (
              <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-100 text-slate-700 inline-flex items-center gap-1.5">
                <svg className="w-3.5 h-3.5 text-[#E94560]" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                </svg>
                <span className="tabular-nums">{likesCount}</span>
              </span>
            ) : null
          )}
        </div>
      </div>

      {/* MODAL AJUKAN MOTIVASI HARI INI (FLAT SOLID eBUDIMULIA) */}
      {modalOpen && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-3 sm:p-5 animate-fade-in"
          onClick={e => e.target === e.currentTarget && !submitting && setModalOpen(false)}
        >
          <div className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="px-5 py-4 bg-white border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Berbagi Semangat
                </span>
                <h3 className="text-slate-900 font-bold text-sm sm:text-[15px] leading-snug mt-0.5">
                  Ajukan Motivasi Hari Ini
                </h3>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 font-bold text-sm flex items-center justify-center cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            {/* Tabs */}
            <div className="px-5 pt-3.5 bg-white shrink-0">
              <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setModalTab('tulis')}
                  style={modalTab === 'tulis' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                  className={`py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    modalTab === 'tulis' ? '' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tulis Motivasi
                </button>
                <button
                  type="button"
                  onClick={() => { setModalTab('riwayat'); loadMyQuotes() }}
                  style={modalTab === 'riwayat' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                  className={`py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    modalTab === 'riwayat' ? '' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Kiriman Saya ({myQuotes.length})
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {submitSuccess && (
                <div className="bg-white border border-slate-200 border-l-4 border-l-[#7AE582] rounded-xl p-3 text-xs font-semibold text-slate-800">
                  {submitSuccess}
                </div>
              )}

              {modalTab === 'tulis' ? (
                <form onSubmit={handleSubmitQuote} className="space-y-4">
                  <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 leading-relaxed">
                    Tulis kalimat positif yang singkat &amp; sopan. Setelah disetujui Admin, kutipanmu akan tampil bergiliran di Beranda seluruh siswa &amp; orang tua disertai namamu.
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label className="text-xs font-bold text-slate-800">
                        Kalimat Motivasimu <span className="text-red-500">*</span>
                      </label>
                      <span
                        className={`text-[11px] font-bold tabular-nums ${
                          formattedPreview.length > MOTIVASI_MAX_LENGTH
                            ? 'text-red-600'
                            : formattedPreview.length >= MOTIVASI_MIN_LENGTH
                            ? 'text-emerald-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {formattedPreview.length}/{MOTIVASI_MAX_LENGTH}
                      </span>
                    </div>
                    <textarea
                      value={inputText}
                      onChange={e => setInputText(e.target.value)}
                      rows={3}
                      maxLength={MOTIVASI_MAX_LENGTH + 20}
                      placeholder="Contoh: Jangan takut gagal. Kegagalan hari ini adalah pelajaran berharga untuk sukses di masa depan."
                      className="w-full px-3.5 py-2.5 border border-slate-300 focus:border-slate-900 rounded-xl text-xs sm:text-sm text-slate-900 outline-none resize-none bg-white"
                      disabled={submitting || pendingMyCount >= 2}
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Huruf kapital awal kalimat &amp; 1 spasi setelah titik akan dirapikan otomatis.
                    </p>
                  </div>

                  {/* Live Pratinjau Hasil Format Otomatis */}
                  {formattedPreview && (
                    <div className="space-y-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                        Pratinjau Tampilan di Beranda
                      </span>
                      <div className="bg-slate-50 border border-slate-200 border-l-4 border-l-[#1A1A2E] rounded-xl p-3.5">
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 leading-relaxed">
                          &ldquo;{formattedPreview}&rdquo;
                        </p>
                        <p className="text-[11px] font-bold text-slate-500 mt-1.5">
                          — {formatMotivasiAuthor(namaSiswa, kelasSiswa)}
                        </p>
                      </div>
                    </div>
                  )}

                  {pendingMyCount >= 2 && (
                    <div className="bg-white border border-slate-200 border-l-4 border-l-amber-500 rounded-xl p-3 text-xs font-semibold text-slate-700">
                      Kamu sudah memiliki 2 pengajuan yang menunggu review Admin. Tunggu disetujui dulu atau batalkan salah satunya di tab Kiriman Saya.
                    </div>
                  )}

                  {submitError && (
                    <div className="bg-white border border-slate-200 border-l-4 border-l-[#E94560] rounded-xl p-3 text-xs font-semibold text-red-700">
                      {submitError}
                    </div>
                  )}

                  <div className="flex gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => setModalOpen(false)}
                      className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 font-bold text-xs rounded-xl cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="submit"
                      disabled={
                        submitting ||
                        pendingMyCount >= 2 ||
                        formattedPreview.length < MOTIVASI_MIN_LENGTH ||
                        formattedPreview.length > MOTIVASI_MAX_LENGTH
                      }
                      style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                      className="flex-1 py-2.5 hover:opacity-90 disabled:opacity-40 font-bold text-xs rounded-xl transition-opacity cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                      {submitting ? (
                        <>
                          <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                          <span>Mengirim...</span>
                        </>
                      ) : (
                        <span>Kirim Motivasi</span>
                      )}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-2.5">
                  {myQuotesLoading ? (
                    <div className="py-10 flex justify-center">
                      <div className="w-6 h-6 border-3 border-slate-200 border-t-slate-900 rounded-full animate-spin" />
                    </div>
                  ) : myQuotes.length === 0 ? (
                    <div className="py-10 text-center text-slate-400 text-xs">
                      Belum ada kata motivasi yang kamu ajukan. Yuk tulis yang pertama!
                    </div>
                  ) : (
                    myQuotes.map(item => (
                      <div
                        key={item.id}
                        className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-900 leading-relaxed flex-1">
                            &ldquo;{item.isi_motivasi}&rdquo;
                          </p>
                          <div className="shrink-0">{renderStatusPill(item.status)}</div>
                        </div>

                        <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-slate-500">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span>
                              {new Date(item.created_at).toLocaleDateString('id-ID', {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              })}
                            </span>
                            {item.status === 'approved' && (
                              <>
                                <span>•</span>
                                <span className="font-semibold text-slate-700">
                                  {item.shown_count > 0 ? `Tayang ${item.shown_count}x` : 'Dalam antrean tayang'}
                                </span>
                                {item.likes_count > 0 && (
                                  <>
                                    <span>•</span>
                                    <span className="font-bold text-[#E94560]">♥ {item.likes_count}</span>
                                  </>
                                )}
                              </>
                            )}
                          </div>

                          {item.status === 'pending' && (
                            <button
                              type="button"
                              disabled={deletingId === item.id}
                              onClick={() => handleCancelPending(item.id)}
                              className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer disabled:opacity-50"
                            >
                              {deletingId === item.id ? 'Membatalkan...' : 'Batalkan'}
                            </button>
                          )}
                        </div>

                        {item.status === 'rejected' && item.catatan_admin && (
                          <p className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                            <span className="font-bold">Catatan Admin:</span> {item.catatan_admin}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
