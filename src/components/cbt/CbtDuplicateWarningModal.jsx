import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'

/**
 * CbtDuplicateWarningModal — Modal Peringatan Khusus untuk Butir Soal Duplikat
 * 
 * Menampilkan daftar butir soal yang sama persis (baik internal file maupun terhadap editor),
 * dan memberikan pilihan tindakan:
 * 1. Lewati Duplikat (Hanya impor soal unik)
 * 2. Tetap Impor Semua (Termasuk duplikat)
 * 3. Batal Impor
 */
export default function CbtDuplicateWarningModal({
  isOpen,
  duplicates = [],
  totalUploaded = 0,
  uniqueCount = 0,
  onSkipDuplicates,
  onKeepAll,
  onCancel,
  title = 'Terdeteksi Butir Soal Duplikat!',
  context = 'impor'
}) {
  // Cegah scroll pada body saat modal aktif
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [isOpen])

  // Tutup jika tekan ESC
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && onCancel) {
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onCancel])

  if (!isOpen || !duplicates || duplicates.length === 0) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-4 animate-fade-in font-sans"
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicate-modal-title"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/70 transition-opacity"
        onClick={onCancel}
      />

      {/* Modal Container */}
      <div className="relative bg-white rounded-2xl w-full max-w-xl overflow-hidden animate-slide-up border border-slate-200 flex flex-col max-h-[90vh]">
        
        {/* Header Bagian Atas */}
        <div className="px-6 pt-5 pb-4 flex items-start gap-4 border-b border-slate-200 bg-white">
          <div className="w-11 h-11 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
            <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-amber-500 text-white">
                Peringatan Upload
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">
                {duplicates.length} Soal Duplikat
              </span>
            </div>
            <h3 id="duplicate-modal-title" className="text-base sm:text-lg font-bold text-[#1A1A2E] leading-snug">
              {title}
            </h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Sistem menemukan butir soal yang isinya sama persis. Anda dapat memilih untuk melewati butir duplikat tersebut atau tetap memasukkan semuanya.
            </p>
          </div>

          <button
            type="button"
            onClick={onCancel}
            className="text-slate-400 hover:text-slate-700 p-1.5 rounded-xl hover:bg-slate-100 transition-colors cursor-pointer"
            title="Tutup"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Scrollable Daftar Soal Duplikat */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-3 flex-1 bg-[#F9F7F7]">
          <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wider flex items-center justify-between">
            <span>Rincian Soal yang Sama Persis:</span>
            <span className="text-slate-500 font-medium">
              Total file: {totalUploaded} soal | Unik: {uniqueCount} soal
            </span>
          </div>

          <div className="space-y-2.5">
            {duplicates.map((item, idx) => (
              <div
                key={idx}
                className="p-3.5 bg-white border border-slate-200 rounded-2xl transition-colors space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                  <div className="flex items-center gap-1.5 font-bold">
                    <span className="px-2 py-0.5 bg-rose-600 text-white rounded-md text-[11px]">
                      Soal #{item.nomor}
                    </span>
                    <span className="text-slate-400 text-sm">➔</span>
                    <span className="text-slate-600">
                      Sama dengan{' '}
                      <strong className="text-[#1A1A2E]">
                        Soal #{item.duplicateOfNomor}
                      </strong>{' '}
                      {item.isExisting ? (
                        <span className="text-[#0F3460] font-semibold">(Sudah ada di editor)</span>
                      ) : (
                        <span className="text-slate-500 font-medium">(Di berkas upload)</span>
                      )}
                    </span>
                  </div>

                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${
                      item.type === 'exact'
                        ? 'bg-rose-600 text-white'
                        : 'bg-amber-500 text-white'
                    }`}
                  >
                    {item.type === 'exact' ? 'Sama Persis' : 'Pertanyaan Sama'}
                  </span>
                </div>

                <div className="bg-[#F9F7F7] px-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-700 italic leading-relaxed">
                  "{item.snippet}"
                </div>
              </div>
            ))}
          </div>

          {/* Kotak Saran / Rekomendasi */}
          <div className="p-3.5 bg-white border-2 border-emerald-600 rounded-2xl flex items-start gap-2.5 text-xs text-slate-800">
            <span className="px-2 py-0.5 rounded-md bg-[#7AE582] text-[#0f172a] font-extrabold text-[10px] uppercase shrink-0 mt-0.5">
              Saran
            </span>
            <div className="space-y-0.5">
              <span className="font-bold text-[#1A1A2E]">Rekomendasi Terbaik:</span>
              <p className="text-slate-600 text-[11px] leading-relaxed">
                Pilih <strong>"Lewati Duplikat"</strong> agar hanya <strong>{uniqueCount} butir soal unik</strong> yang dimasukkan. Butir soal ganda akan diabaikan secara otomatis.
              </p>
            </div>
          </div>
        </div>

        {/* Footer Tombol Aksi */}
        <div className="p-4 sm:p-5 border-t border-slate-200 bg-white flex flex-col sm:flex-row items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs transition-colors cursor-pointer text-center"
          >
            Batal
          </button>

          <button
            type="button"
            onClick={onKeepAll}
            className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs transition-colors cursor-pointer text-center"
          >
            Tetap Impor Semua ({totalUploaded} Soal)
          </button>

          <button
            type="button"
            onClick={onSkipDuplicates}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs transition-all cursor-pointer text-center flex items-center justify-center gap-1.5"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>Lewati Duplikat (Impor {uniqueCount} Soal)</span>
          </button>
        </div>

      </div>
    </div>,
    document.body
  )
}
