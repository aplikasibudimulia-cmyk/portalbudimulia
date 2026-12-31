import React, { useEffect, useRef, useState } from 'react'

const PULL_THRESHOLD = 72
const MAX_PULL = 115

function isInsideInteractiveOrModal(target) {
  if (!target || typeof target.closest !== 'function') return false
  if (target.closest('canvas, input, textarea, select, [contenteditable="true"], .no-pull-refresh')) {
    return true
  }
  // Jangan aktifkan jika ada modal / pop-up terbuka
  const modals = document.querySelectorAll('div.fixed.inset-0')
  for (const el of modals) {
    const cls = String(el.className || '')
    if (cls.includes('pointer-events-none')) continue
    if (el.offsetWidth > 0 && el.offsetHeight > 0) {
      const style = window.getComputedStyle(el)
      if (style.display !== 'none' && style.visibility !== 'hidden' && style.pointerEvents !== 'none') {
        return true
      }
    }
  }
  return false
}

function isAtTopOfScroll(target) {
  if ((window.scrollY || document.documentElement.scrollTop || 0) > 2) return false
  let node = target && target.nodeType === 1 ? target : null
  while (node && node !== document.body && node !== document.documentElement) {
    const style = window.getComputedStyle(node)
    const overflowY = style.overflowY
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 2) {
      if (node.scrollTop > 2) return false
    }
    node = node.parentElement
  }
  return true
}

/**
 * Pull-to-Refresh global (tarik ke bawah di puncak layar untuk menyegarkan halaman).
 * Otomatis nonaktif pada halaman ujian CBT, halaman pengisian formulir/tanda tangan,
 * elemen interaktif, dan saat modal terbuka.
 */
export default function PullToRefreshWatcher() {
  const [pullY, setPullY] = useState(0)
  const [refreshing, setRefreshing] = useState(false)

  const startYRef = useRef(0)
  const startXRef = useRef(0)
  const activeRef = useRef(false)
  const pullYRef = useRef(0)
  const refreshingRef = useRef(false)

  useEffect(() => {
    const isBlockedPath = () => {
      const p = window.location.pathname || ''
      return p.startsWith('/cbt/ujian') || p.startsWith('/form/')
    }

    const onTouchStart = (e) => {
      if (refreshingRef.current || e.touches.length !== 1) return
      if (isBlockedPath()) return
      if (isInsideInteractiveOrModal(e.target)) return
      if (!isAtTopOfScroll(e.target)) return

      startYRef.current = e.touches[0].clientY
      startXRef.current = e.touches[0].clientX
      activeRef.current = true
      pullYRef.current = 0
    }

    const onTouchMove = (e) => {
      if (!activeRef.current || refreshingRef.current || e.touches.length !== 1) return
      const dy = e.touches[0].clientY - startYRef.current
      const dx = Math.abs(e.touches[0].clientX - startXRef.current)

      if (dy <= 0 || dx > dy) {
        if (pullYRef.current > 0) {
          pullYRef.current = 0
          setPullY(0)
        }
        if (dy < -8 || dx > 20) activeRef.current = false
        return
      }

      const damped = Math.min(MAX_PULL, Math.round(dy * 0.48))
      pullYRef.current = damped
      setPullY(damped)
    }

    const onTouchEnd = () => {
      if (!activeRef.current) return
      activeRef.current = false
      if (pullYRef.current >= PULL_THRESHOLD) {
        refreshingRef.current = true
        setRefreshing(true)
        setPullY(56)
        setTimeout(() => {
          window.location.reload()
        }, 280)
      } else {
        pullYRef.current = 0
        setPullY(0)
      }
    }

    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', onTouchEnd, { passive: true })

    return () => {
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [])

  if (pullY <= 6 && !refreshing) return null

  const ready = pullY >= PULL_THRESHOLD
  const progress = Math.min(1, pullY / PULL_THRESHOLD)

  return (
    <div
      className="fixed left-1/2 -translate-x-1/2 z-[99980] pointer-events-none transition-transform duration-150"
      style={{
        top: `calc(env(safe-area-inset-top, 0px) + ${Math.max(10, pullY - 22)}px)`,
        opacity: Math.min(1, progress + 0.15)
      }}
    >
      <div className="px-3.5 py-2 rounded-full bg-[#1A1A2E] text-white border border-slate-700 text-[11px] font-extrabold flex items-center gap-2">
        <svg
          className={`w-3.5 h-3.5 text-[#7AE582] ${refreshing ? 'animate-spin' : ''}`}
          style={!refreshing ? { transform: `rotate(${Math.round(progress * 180)}deg)` } : undefined}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
        </svg>
        <span>
          {refreshing
            ? 'Menyegarkan...'
            : ready
              ? 'Lepaskan untuk segarkan'
              : 'Tarik ke bawah untuk segarkan'}
        </span>
      </div>
    </div>
  )
}
