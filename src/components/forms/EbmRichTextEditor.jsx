import React, { useRef, useEffect, useState } from 'react'

const ALLOWED_TAGS = new Set([
  'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'SUB', 'SUP',
  'UL', 'OL', 'LI', 'P', 'BR', 'DIV', 'SPAN',
  'FONT', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'HR',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'COLGROUP', 'COL',
  'IMG'
])

const ALLOWED_STYLE_PROPS = new Set([
  'text-align', 'font-family', 'font-size', 'color', 'background-color',
  'font-weight', 'font-style', 'text-decoration',
  'list-style-type', 'margin-left', 'padding-left',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-collapse',
  'padding', 'width', 'max-width', 'vertical-align'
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
        } else if (tag === 'OL' && (name === 'type' || name === 'start' || name === 'data-list-style')) {
          if (name === 'data-list-style') {
            if (!/^(decimal-paren|lower-alpha-paren|upper-alpha-paren)$/.test(attr.value)) node.removeAttribute(name)
          } else if (!/^[1AaIi0-9]+$/.test(attr.value)) {
            node.removeAttribute(name)
          }
        } else if ((tag === 'TD' || tag === 'TH') && (name === 'colspan' || name === 'rowspan' || name === 'valign')) {
          if (!/^[0-9a-zA-Z]+$/.test(attr.value)) node.removeAttribute(name)
        } else if (tag === 'IMG' && (name === 'src' || name === 'alt' || name === 'width' || name === 'height')) {
          if (name === 'src') {
            const v = attr.value.trim()
            if (!/^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(v)) {
              node.remove()
            }
          }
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
      className={`ebm-rich-content break-words ${className}`}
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

  const findClosestTag = (startNode, tagName) => {
    let node = startNode
    while (node && node !== editorRef.current) {
      if (node.nodeType === 1 && node.tagName === tagName) return node
      node = node.parentNode
    }
    return null
  }

  const setOlStyle = (ol, styleKey) => {
    if (!ol) return
    if (styleKey === 'auto') {
      ol.style.removeProperty('list-style-type')
      ol.removeAttribute('data-list-style')
    } else if (styleKey === 'decimal-paren' || styleKey === 'lower-alpha-paren' || styleKey === 'upper-alpha-paren') {
      ol.style.removeProperty('list-style-type')
      ol.setAttribute('data-list-style', styleKey)
    } else {
      ol.removeAttribute('data-list-style')
      ol.style.listStyleType = styleKey
    }
  }

  const detectAutoListPrefix = (rawPrefix) => {
    const p = rawPrefix.trim()
    if (p === '1.') return { kind: 'ol', style: 'decimal' }
    if (p === '1)') return { kind: 'ol', style: 'decimal-paren' }
    if (p === 'A.') return { kind: 'ol', style: 'upper-alpha' }
    if (p === 'a.') return { kind: 'ol', style: 'lower-alpha' }
    if (p === 'a)') return { kind: 'ol', style: 'lower-alpha-paren' }
    if (p === 'I.') return { kind: 'ol', style: 'upper-roman' }
    if (p === '-' || p === '*') return { kind: 'ul', style: 'disc' }
    return null
  }

  const placeCaretIn = (el) => {
    try {
      const sel = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      sel.removeAllRanges()
      sel.addRange(range)
    } catch {}
  }

  /**
   * Membuat sub-list DOM asli (<ol>/<ul> di dalam <li> sebelumnya) — jauh lebih andal
   * daripada execCommand('indent') yang di Chrome sering menghasilkan <blockquote> bukan sub-list!
   */
  const indentCurrentLiToSubList = (listTag = 'OL', styleKey = 'auto') => {
    const sel = window.getSelection()
    const currentLi = findClosestTag(sel?.anchorNode, 'LI')
    if (!currentLi || !currentLi.previousElementSibling) return false

    const prevLi = currentLi.previousElementSibling
    const tagUpper = listTag.toUpperCase()

    // Cari sub-list terakhir di dalam prevLi jika tipenya sama, atau buat sub-list baru
    let subList = null
    const lastChild = prevLi.lastElementChild
    if (lastChild && lastChild.tagName === tagUpper) {
      subList = lastChild
    } else {
      subList = document.createElement(tagUpper.toLowerCase())
      if (tagUpper === 'OL') setOlStyle(subList, styleKey)
      prevLi.appendChild(subList)
    }

    if (tagUpper === 'OL' && styleKey !== 'auto') {
      setOlStyle(subList, styleKey)
    }

    subList.appendChild(currentLi)
    if (!currentLi.firstChild) {
      currentLi.appendChild(document.createElement('br'))
    }
    placeCaretIn(currentLi)
    emitChange()
    return true
  }

  const outdentCurrentLi = () => {
    const sel = window.getSelection()
    const currentLi = findClosestTag(sel?.anchorNode, 'LI')
    if (!currentLi) return false
    const parentList = currentLi.parentElement
    if (!parentList || (parentList.tagName !== 'OL' && parentList.tagName !== 'UL')) return false
    const grandParentLi = findClosestTag(parentList.parentElement, 'LI')
    if (!grandParentLi || !grandParentLi.parentElement) {
      // Sudah di level teratas -> keluarkan dari list
      exec('outdent')
      return true
    }

    // Pindahkan sibling setelah currentLi ke dalam sub-list di bawah currentLi agar urutan tetap rapi
    const trailingSiblings = []
    let next = currentLi.nextElementSibling
    while (next) {
      trailingSiblings.push(next)
      next = next.nextElementSibling
    }
    if (trailingSiblings.length > 0) {
      const movedSub = document.createElement(parentList.tagName.toLowerCase())
      if (parentList.getAttribute('data-list-style')) {
        movedSub.setAttribute('data-list-style', parentList.getAttribute('data-list-style'))
      }
      if (parentList.style.listStyleType) {
        movedSub.style.listStyleType = parentList.style.listStyleType
      }
      trailingSiblings.forEach(s => movedSub.appendChild(s))
      currentLi.appendChild(movedSub)
    }

    // Sisipkan currentLi tepat setelah grandParentLi
    grandParentLi.parentElement.insertBefore(currentLi, grandParentLi.nextSibling)
    if (parentList.children.length === 0) parentList.remove()
    placeCaretIn(currentLi)
    emitChange()
    return true
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Tab') {
      e.preventDefault()
      if (e.shiftKey) {
        if (!outdentCurrentLi()) exec('outdent')
      } else {
        const sel = window.getSelection()
        const parentList = findClosestTag(sel?.anchorNode, 'LI')?.parentElement
        const tag = parentList?.tagName === 'UL' ? 'UL' : 'OL'
        if (!indentCurrentLiToSubList(tag, 'auto')) {
          exec('indent')
        }
      }
      return
    }

    // Auto-numbering saat mengetik "1. ", "A. ", "a. ", "1) ", "a) ", "I. ", "- " lalu Spasi
    if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const sel = window.getSelection()
      if (!sel || !sel.isCollapsed || !sel.anchorNode) return
      const anchorNode = sel.anchorNode
      if (anchorNode.nodeType !== 3) return

      const textBefore = anchorNode.textContent.slice(0, sel.anchorOffset)
      const currentLi = findClosestTag(anchorNode, 'LI')
      const blockEl = currentLi || findClosestTag(anchorNode, 'DIV') || findClosestTag(anchorNode, 'P') || editorRef.current
      const rangeToStart = document.createRange()
      rangeToStart.setStart(blockEl, 0)
      rangeToStart.setEnd(anchorNode, sel.anchorOffset)
      const fullBefore = rangeToStart.toString()

      // Cek apakah cocok di awal blok ATAU tepat di awal baris baru setelah <br> (Shift+Enter)
      const prevSib = anchorNode.previousSibling
      const isRightAfterBr = Boolean(prevSib && prevSib.nodeType === 1 && prevSib.tagName === 'BR')
      const candidateText = isRightAfterBr ? textBefore : fullBefore

      const matched = detectAutoListPrefix(candidateText)
      if (!matched) return

      e.preventDefault()

      // Hapus teks prefix yang baru diketik (misal "A.", "a.", "1)")
      const delRange = document.createRange()
      delRange.setStart(anchorNode, 0)
      delRange.setEnd(anchorNode, sel.anchorOffset)
      delRange.deleteContents()

      if (currentLi) {
        if (isRightAfterBr) {
          // User menekan Shift+Enter di dalam <li> lalu mengetik "a. " / "A. " / "1) "
          // Hapus <br> di depan lalu buat sub-list DOM asli langsung di dalam currentLi!
          if (prevSib && prevSib.parentNode) prevSib.remove()
          const tagName = matched.kind === 'ul' ? 'ul' : 'ol'
          const subList = document.createElement(tagName)
          if (tagName === 'ol') setOlStyle(subList, matched.style)
          const newLi = document.createElement('li')
          newLi.appendChild(document.createElement('br'))
          subList.appendChild(newLi)
          currentLi.appendChild(subList)
          placeCaretIn(newLi)
          emitChange()
          return
        }

        // User menekan Enter normal -> <li> baru: jika ada item di atasnya, jadikan sub-list DOM asli!
        const hasPrevItem = Boolean(currentLi.previousElementSibling)
        if (hasPrevItem) {
          indentCurrentLiToSubList(matched.kind === 'ul' ? 'UL' : 'OL', matched.style)
          return
        }
        // Item pertama: ubah gaya list ini saja
        if (matched.kind === 'ol') {
          const targetOl = findClosestTag(currentLi, 'OL')
          setOlStyle(targetOl, matched.style)
        }
      } else {
        // Di luar list: jika tepat setelah <br>, hapus <br> & buat list baru setelahnya
        if (isRightAfterBr && prevSib?.parentNode) {
          prevSib.remove()
        }
        document.execCommand(matched.kind === 'ul' ? 'insertUnorderedList' : 'insertOrderedList', false, null)
        if (matched.kind === 'ol') {
          const targetOl = findClosestTag(window.getSelection()?.anchorNode, 'OL')
          setOlStyle(targetOl, matched.style)
        }
      }

      emitChange()
    }
  }

  const applyListStyle = (listStyleType) => {
    if (!editorRef.current) return
    editorRef.current.focus()
    try {
      const sel = window.getSelection()
      const currentLi = findClosestTag(sel?.anchorNode, 'LI')
      let ol = findClosestTag(sel?.anchorNode, 'OL')

      if (!ol) {
        document.execCommand('insertOrderedList', false, null)
        ol = findClosestTag(window.getSelection()?.anchorNode, 'OL')
        setOlStyle(ol, listStyleType)
      } else if (currentLi && currentLi.previousElementSibling && listStyleType !== 'auto') {
        // Buat sub-list DOM asli agar nomor induk (1., 2.) di atasnya TIDAK ikut berubah!
        indentCurrentLiToSubList('OL', listStyleType)
        return
      } else {
        setOlStyle(ol, listStyleType)
      }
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
        <select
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

        {/* Bullet & Numbering + Multilevel Indent/Outdent */}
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
          title="Daftar Bernomor Bertingkat (1. → A. → 1))"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 font-bold text-[11px] flex items-center justify-center cursor-pointer"
        >
          1.
        </button>
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault()
            const sel = window.getSelection()
            const parentList = findClosestTag(sel?.anchorNode, 'LI')?.parentElement
            const tag = parentList?.tagName === 'UL' ? 'UL' : 'OL'
            if (!indentCurrentLiToSubList(tag, 'auto')) exec('indent')
          }}
          title="Tambah Sub-Level / Indent (Tab)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M11 12h9M11 18h9M4 10l4 4-4 4" />
          </svg>
        </button>
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault()
            if (!outdentCurrentLi()) exec('outdent')
          }}
          title="Kurangi Level / Outdent (Shift+Tab)"
          className="w-7 h-7 rounded-lg hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M11 12h9M11 18h9M8 10l-4 4 4 4" />
          </svg>
        </button>
        <select
          title="Gaya Penomoran"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) applyListStyle(e.target.value)
            e.target.value = ''
          }}
          className="h-7 px-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-700 cursor-pointer focus:outline-none"
        >
          <option value="" disabled>1./A.</option>
          <option value="auto">Otomatis (1. → A. → 1))</option>
          <option value="decimal">1. 2. 3.</option>
          <option value="upper-alpha">A. B. C.</option>
          <option value="lower-alpha">a. b. c.</option>
          <option value="decimal-paren">1) 2) 3)</option>
          <option value="lower-alpha-paren">a) b) c)</option>
          <option value="upper-roman">I. II. III.</option>
        </select>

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
          onKeyDown={handleKeyDown}
          onInput={emitChange}
          style={{ minHeight }}
          className="ebm-rich-content w-full px-3.5 py-2.5 text-sm text-slate-800 focus:outline-none break-words"
        />
      </div>
    </div>
  )
}
