import React, { useState } from 'react'

/**
 * Komponen Palet Navigasi Nomor Soal Standar ANBK
 * Warna:
 * 🟦 Biru/Ungu Gradien: Nomor Soal Sedang Dibuka (Aktif - Mac OS Dock Magnification)
 * 🟩 Hijau: Sudah dijawab
 * 🟨 Kuning: Ditandai Ragu-ragu
 * ⬜ Putih/Abu: Belum dijawab
 */
export default function CbtNavigasiNomor({
  questions = [],
  currentIndex = 0,
  answers = {},
  onSelectNomor,
  onOpenSubmitModal
}) {
  const [hoveredIdx, setHoveredIdx] = useState(null)

  const answeredCount = questions.filter(q => {
    const item = answers[q.id]
    const val = typeof item === 'object' && item !== null ? item.jawaban : item
    return val !== undefined && val !== null && val !== ''
  }).length

  const raguCount = questions.filter(q => {
    const item = answers[q.id]
    return item && item.isRagu
  }).length

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
      {/* Header Info Progres */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">
            Daftar Nomor Soal
          </h3>
          <p className="text-[11px] text-slate-500">
            {answeredCount} dari {questions.length} terjawab
          </p>
        </div>
        <div className="text-right">
          <span className="text-xs font-extrabold text-slate-900 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-md">
            {Math.round((answeredCount / (questions.length || 1)) * 100)}%
          </span>
        </div>
      </div>

      {/* Grid Nomor Soal (Flat Solid Pekat eBudiMulia) */}
      <div 
        onMouseLeave={() => setHoveredIdx(null)}
        className="grid grid-cols-5 gap-2 max-h-[360px] overflow-y-auto p-1"
      >
        {questions.map((q, idx) => {
          const item = answers[q.id]
          const val = typeof item === 'object' && item !== null ? item.jawaban : item
          const hasAnswer = val !== undefined && val !== null && val !== ''
          const isRagu = item && item.isRagu
          const isCurrent = idx === currentIndex

          let statusStyle = ''

          if (isCurrent) {
            if (isRagu) {
              statusStyle = 'bg-amber-500 text-slate-950 font-black border-2 border-[#1A1A2E] scale-105 z-20'
            } else if (hasAnswer) {
              statusStyle = 'bg-emerald-600 text-white font-black border-2 border-[#1A1A2E] scale-105 z-20'
            } else {
              statusStyle = 'bg-[#1A1A2E] text-white font-black border-2 border-[#0F3460] scale-105 z-20'
            }
          } else {
            if (isRagu) {
              statusStyle = 'bg-amber-400 text-slate-950 font-bold border border-amber-500 hover:bg-amber-500'
            } else if (hasAnswer) {
              statusStyle = 'bg-emerald-600 text-white font-bold border border-emerald-700 hover:bg-emerald-700'
            } else {
              statusStyle = 'bg-slate-50 text-slate-700 font-semibold border border-slate-200 hover:bg-slate-100 hover:border-slate-400'
            }
          }

          return (
            <button
              key={q.id || idx}
              onClick={() => onSelectNomor(idx)}
              onMouseEnter={() => setHoveredIdx(idx)}
              className={`h-10 rounded-xl text-xs flex flex-col items-center justify-center transition-colors relative cursor-pointer select-none ${statusStyle}`}
            >
              <span className={`leading-none ${isCurrent ? 'font-black text-sm' : 'font-bold'}`}>{idx + 1}</span>
              {isRagu && <span className="text-[9px] leading-none mt-0.5 font-black">?</span>}
              {!isRagu && hasAnswer && <span className="text-[9px] leading-none mt-0.5 font-black">✓</span>}
            </button>
          )
        })}
      </div>

      {/* Keterangan Warna (Flat Solid eBudiMulia) */}
      <div className="pt-2 border-t border-slate-100 space-y-1.5 text-[11px] text-slate-600">
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-md bg-[#1A1A2E] inline-block"></span>
          <span className="font-bold text-slate-900">Sedang Dibuka (Aktif)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-md bg-emerald-600 inline-block"></span>
          <span>Sudah Dijawab ({answeredCount})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-md bg-amber-400 border border-amber-500 inline-block"></span>
          <span>Ragu-Ragu ({raguCount})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-md bg-slate-50 border border-slate-300 inline-block"></span>
          <span>Belum Dijawab ({questions.length - answeredCount})</span>
        </div>
      </div>

      {/* Tombol Kumpulkan Cepat */}
      {onOpenSubmitModal && (
        <button
          onClick={onOpenSubmitModal}
          className="w-full py-2.5 px-4 bg-[#1A1A2E] hover:bg-[#0F3460] active:scale-[0.98] text-white rounded-xl text-xs font-extrabold transition-colors cursor-pointer"
        >
          Selesai &amp; Kumpulkan
        </button>
      )}
    </div>
  )
}

