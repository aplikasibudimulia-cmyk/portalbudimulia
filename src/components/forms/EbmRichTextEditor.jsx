import React, { useRef, useEffect, useState } from 'react'

const ALLOWED_TAGS = new Set([
  'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE',
  'UL', 'OL', 'LI', 'P', 'BR', 'DIV', 'SPAN',
  'FONT', 'H1', 'H2', 'H3', 'BLOCKQUOTE'
])

const ALLOWED_STYLE_PROPS = new Set([
  'text-align', 'font-family', 'font-size', 'color', 'font-weight', 'font-style', 'text-decoration'
])

/**
 * Sanitasi HTML kaya (Rich Text) agar aman dari XSS sambil mempertahankan format MS Word
 * (bold, italic, underline, strikethrough, numbering, bullet, font, warna, rata kiri/tengah/kanan/justify).
 */
export function sanitizeRichHtml(raw) {
  if (!raw || typeof raw !== 'string') return ''
  // Jika teks biasa tanpa tag HTML, kembalikan apa adanya (aman dengan newline -> <br>)
  if (!/[<>]/.test(raw)) {
    return raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>')
  }

  if (typeof DOMParser === 'undefined') {
    return raw.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/on\w+="[^"]*"/gi, '')
  }

  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(`<div>${raw}</div>`, 'text/html')
    const root = doc.body.firstElementChild
    if (!root) return ''

    const cleanNode = (node) => {
      if (node.nodeType === 3) return // TEXT_NODE
      if (node.nodeType !== 1) {
        node.remove()
        return
      }

      const tag = node.tagName.toUpperCase()
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED') {
        node.remove()
        return
      }

      // Bersihkan children terlebih dahulu
      Array.from(node.childNodes).forEach(cleanNode)

      if (!ALLOWED_TAGS.has(tag)) {
        // Ganti tag tak diizinkan dengan isinya saja
        const parent = node.parentNode
        while (node.firstChild) {
          parent.insertBefore(node.firstChild, node)
        }
        node.remove()
        return
      }

      // Filter atribut
      Array.from(node.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase()
        if (name === 'style') {
          const safeStyles = attr.value
            .split(';')
            .map(s => s.trim())
            .filter(Boolean)
            .map(rule => {
              const idx = rule.indexOf(':')
              if (idx === -1) return ''
              const prop = rule.slice(0, idx).trim().toLowerCase()
              const val = rule.slice(idx + 1).trim()
              if (!ALLOWED_STYLE_PROPS.has(prop)) return ''
              if (/url\s*\(|expression\s*\(|javascript:/i.test(val)) return ''
              return `${prop}: ${val}`
            })
            .filter(Boolean)
          if (safeStyles.length > 0) {
            node.setAttribute('style', safeStyles.join('; '))
          } else {
            node.removeAttribute('style')
          }
        } else if (tag === 'FONT' && (name === 'face' || name === 'size' || name === 'color')) {
          if (/javascript:|url\(/i.test(attr.value)) node.removeAttribute(name)
        } else if (name === 'align' && /^(left|center|right|justify)$/i.test(attr.value)) {
          // keep align
        } else {
          node.removeAttribute(attr.name)
        }
      })
    }

    Array.from(root.childNodes).forEach(cleanNode)
    return root.innerHTML
  } catch {
    return raw.replace(/<[^>]+>/g, '')
  }
}

/**
 * Ambil teks polos dari HTML (untuk judul tab, Export Excel, dll.)
 */
export function stripRichHtml(raw) {
  if (!raw || typeof raw !== 'string') return ''
  if (!/[<>]/.test(raw)) return raw.trim()
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(raw, 'text/html')
      return (doc.body.textContent || '').replace(/\s+/g, ' ').trim()
    } catch {}
  }
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Komponen tampilan Rich Text (aman + mendukung list numbering/bullet & alignment).
 */
export function EbmRichTextViewer({ html, className = '' }) {
  const safe = sanitizeRichHtml(html)
  if (!safe) return null
  return (
    <div
      className={`ebm-rich-content break-words [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_blockquote]:border-l-4 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:italic [&_p]:my-1 ${className}`}
      dangerouslySetInnerHTML={{ __html: safe }}
    />
  )
}

const FONT_OPTIONS = [
  { label: 'Default', value: 'Plus Jakarta Sans, sans-serif' },
  { label: 'Arial', value: 'Arial, sans-serif' },
  { label: 'Georgia (Serif)', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: 'Times New Roman, serif' },
  { label: 'Monospace', value: 'ui-monospace, monospace' }
]

const SIZE_OPTIONS = [
  { label: 'Kecil', value: '2' },
  { label: 'Normal', value: '3' },
  { label: 'Sedang', value: '4' },
  { label: 'Besar', value: '5' },
  { label: 'Judul', value: '6' }
]

const COLOR_OPTIONS = [
  { label: 'Hitam', value: '#0f172a' },
  { label: 'Abu', value: '#475569' },
  { label: 'Biru Navy', value: '#0F3460' },
  { label: 'Hijau', value: '#059669' },
  { label: 'Oranye', value: '#D97706' },
  { label: 'Merah', value: '#E11D48' }
]

/**
 * Editor Rich Text ala MS Word (flat solid eBudiMulia style).
 * Mendukung Bold, Italic, Underline, Strikethrough, Font, Ukuran, Warna Teks,
 * Rata Kiri/Tengah/Kanan/Justify, Bullet List, Numbering, dan Bersihkan Format.
 */
export default function EbmRichTextEditor({
  value = '',
  onChange,
  placeholder = 'Ketik teks di sini...',
  minHeight = '76px',
  compact = false
}) {
  const editorRef = useRef(null)
  const lastHtmlRef = useRef(value || '')
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    const nextVal = value || ''
    if (nextVal !== lastHtmlRef.current && el.innerHTML !== nextVal) {
      el.innerHTML = sanitizeRichHtml(nextVal)
      lastHtmlRef.current = nextVal
    }
  }, [value])

  // Initial mount populate
  useEffect(() => {
    if (editorRef.current && value) {
      editorRef.current.innerHTML = sanitizeRichHtml(value)
      lastHtmlRef.current = value
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const emitChange = () => {
    if (!editorRef.current) return
    const html = editorRef.current.innerHTML
    const plain = (editorRef.current.textContent || '').trim()
    const clean = plain === '' && !html.includes('<img') ? '' : html
    lastHtmlRef.current = clean
    onChange?.(clean)
  }

  const exec = (cmd, arg = null) => {
    if (!editorRef.current) return
    editorRef.current.focus()
    try {
      document.execCommand(cmd, false, arg)
    } catch {}
    emitChange()
  }

  const isEmpty = !stripRichHtml(value)

  return (
    <div
      className={`rounded-xl border transition-colors bg-white overflow-hidden ${
        focused ? 'border-[#1A1A2E]' : 'border-slate-200'
      }`}
    >
      {/* MS Word-style Flat Toolbar */}
      <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 bg-slate-50 border-b border-slate-200 text-xs">
        {/* Font Family */}
        {!compact && (
          <select
            type="button"
            title="Jenis Huruf (Font)"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) exec('fontName', e.target.value)
              e.target.value = ''
            }}
            className="h-7 px-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 cursor-pointer focus:outline-none"
          >
            <option value="" disabled>Font</option>
            {FONT_OPTIONS.map(f => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
        )}

        {/* Font Size */}
        <select
          title="Ukuran Huruf"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) exec('fontSize', e.target.value)
            e.target.value = ''
          }}
          className="h-7 px-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 cursor-pointer focus:outline-none"
        >
          <option value="" disabled>Ukuran</option>
          {SIZE_OPTIONS.map(s => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>

        <span className="w-px h-4 bg-slate-200 mx-0.5" />

        {/* B / I / U / S */}
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('bold') }}
          title="Tebal (Bold)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-800 font-black text-xs flex items-center justify-center cursor-pointer"
        >
          B
        </button>
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('italic') }}
          title="Miring (Italic)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-800 italic font-serif font-bold text-xs flex items-center justify-center cursor-pointer"
        >
          I
        </button>
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('underline') }}
          title="Garis Bawah (Underline)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-800 underline font-bold text-xs flex items-center justify-center cursor-pointer"
        >
          U
        </button>
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('strikeThrough') }}
          title="Coret (Strikethrough)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-800 line-through font-bold text-xs flex items-center justify-center cursor-pointer"
        >
          S
        </button>

        <span className="w-px h-4 bg-slate-200 mx-0.5" />

        {/* Alignment */}
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('justifyLeft') }}
          title="Rata Kiri"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path strokeLinecap="round" d="M4 6h16M4 12h10M4 18h14" />
          </svg>
        </button>
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('justifyCenter') }}
          title="Rata Tengah"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path strokeLinecap="round" d="M4 6h16M7 12h10M5 18h14" />
          </svg>
        </button>
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('justifyRight') }}
          title="Rata Kanan"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path strokeLinecap="round" d="M4 6h16M10 12h10M6 18h14" />
          </svg>
        </button>
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('justifyFull') }}
          title="Rata Kiri-Kanan (Justify)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path strokeLinecap="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        <span className="w-px h-4 bg-slate-200 mx-0.5" />

        {/* Bullet & Numbering */}
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('insertUnorderedList') }}
          title="Daftar Poin (Bullet)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path strokeLinecap="round" d="M9 6h11M9 12h11M9 18h11" />
            <circle cx="4.5" cy="6" r="1.2" fill="currentColor" />
            <circle cx="4.5" cy="12" r="1.2" fill="currentColor" />
            <circle cx="4.5" cy="18" r="1.2" fill="currentColor" />
          </svg>
        </button>
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('insertOrderedList') }}
          title="Daftar Bernomor (Numbering 1. 2. 3.)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 font-bold text-[11px] flex items-center justify-center cursor-pointer"
        >
          1.
        </button>

        <span className="w-px h-4 bg-slate-200 mx-0.5" />

        {/* Text Color Swatches */}
        <div className="flex items-center gap-1 px-1">
          {COLOR_OPTIONS.map(c => (
            <button
              key={c.value}
              type="button"
              title={`Warna ${c.label}`}
              onMouseDown={(e) => { e.preventDefault(); exec('foreColor', c.value) }}
              style={{ backgroundColor: c.value }}
              className="w-4 h-4 rounded-full border border-white cursor-pointer hover:scale-110 transition-transform"
            />
          ))}
        </div>

        {/* Clear Formatting */}
        <button
          type="button"
          onMouseDown={(e) => { e.preventDefault(); exec('removeFormat') }}
          title="Bersihkan Format"
          className="ml-auto px-2 h-7 rounded-lg hover:bg-slate-200 text-slate-500 text-[10.5px] font-bold cursor-pointer"
        >
          Reset
        </button>
      </div>

      {/* Editable Content Area */}
      <div className="relative">
        {isEmpty && !focused && (
          <div className="pointer-events-none absolute top-2.5 left-3.5 text-xs text-slate-400">
            {placeholder}
          </div>
        )}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); emitChange() }}
          onInput={emitChange}
          style={{ minHeight }}
          className="w-full px-3.5 py-2.5 text-sm text-slate-800 focus:outline-none break-words [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5"
        />
      </div>
    </div>
  )
}
