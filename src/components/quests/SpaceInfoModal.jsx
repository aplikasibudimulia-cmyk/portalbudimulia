import { createPortal } from 'react-dom'

/**
 * Tombol bulat "i" standar di sisi paling kanan kartu/baris
 */
export function InfoIconButton({ onClick, title = 'Lihat informasi lengkap', dark = false }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      title={title}
      aria-label={title}
      className={`w-6 h-6 rounded-full text-[11px] font-black flex items-center justify-center shrink-0 transition-colors cursor-pointer select-none ${
        dark
          ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
          : 'bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 border border-slate-200'
      }`}
    >
      i
    </button>
  )
}

/**
 * Modal Informasi Detail dengan penomoran bertingkat yang sejajar & rapi
 * Struktur `sections`:
 * [
 *   {
 *     heading: 'Ketentuan Utama',
 *     items: [
 *       { title: 'Judul Poin', text: 'Penjelasan lengkap...' },
 *       ...
 *     ],
 *     table: {
 *       headers: ['Target', 'Hadiah Poin'],
 *       rows: [['5 Hari Berturut-turut', '+2 Poin'], ...]
 *     }
 *   }
 * ]
 */
export default function SpaceInfoModal({ open, onClose, badge = 'Informasi', title, subtitle, sections = [] }) {
  if (!open) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[10010] cbt-fullpage-backdrop flex items-center justify-center p-4 overflow-y-auto"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white w-full max-w-md rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-auto">
        {/* Header Solid */}
        <div
          style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
          className="px-5 py-4 flex items-start justify-between gap-3"
        >
          <div className="min-w-0">
            <span
              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
              className="inline-block px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider"
            >
              {badge}
            </span>
            <h3 className="text-sm sm:text-base font-extrabold text-white mt-1.5 leading-snug">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-sm flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Tutup informasi"
          >
            ✕
          </button>
        </div>

        {/* Isi Detail Bernomor Rapi */}
        <div className="p-5 space-y-5 max-h-[72dvh] overflow-y-auto bg-white">
          {sections.map((sec, sIdx) => (
            <div key={sIdx} className="space-y-2.5">
              {sec.heading && (
                <h4 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  {sec.heading}
                </h4>
              )}

              {Array.isArray(sec.items) && sec.items.length > 0 && (
                <ol className="space-y-2.5">
                  {sec.items.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2.5">
                      <span
                        style={{ backgroundColor: '#0F3460', color: '#FFFFFF' }}
                        className="w-5 h-5 rounded-md text-[11px] font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums"
                      >
                        {idx + 1}
                      </span>
                      <div className="text-xs text-slate-700 leading-relaxed flex-1 min-w-0">
                        {item.title && (
                          <strong className="font-extrabold text-slate-900">{item.title}: </strong>
                        )}
                        <span>{item.text}</span>
                      </div>
                    </li>
                  ))}
                </ol>
              )}

              {sec.table && Array.isArray(sec.table.rows) && sec.table.rows.length > 0 && (
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200">
                        {(sec.table.headers || []).map((h, hIdx) => (
                          <th
                            key={hIdx}
                            className={`px-3 py-2 font-extrabold text-slate-700 ${
                              hIdx === sec.table.headers.length - 1 ? 'text-right' : 'text-left'
                            }`}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sec.table.rows.map((row, rIdx) => (
                        <tr key={rIdx} className={row.reached ? 'bg-emerald-50' : 'bg-white'}>
                          <td className="px-3 py-2 font-bold text-slate-800">{row.col1}</td>
                          <td className="px-3 py-2 font-extrabold text-right text-emerald-700">
                            {row.col2} {row.reached ? '✓' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
            className="px-5 py-2 rounded-xl text-xs font-extrabold hover:opacity-90 cursor-pointer"
          >
            Mengerti
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
