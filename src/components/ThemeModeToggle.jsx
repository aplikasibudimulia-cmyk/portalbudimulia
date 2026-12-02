import { useState, useEffect } from 'react'
import { Moon, Sun } from '@coolicons/react'

export function useThemeMode() {
  const [isDark, setIsDark] = useState(() => {
    if (typeof document === 'undefined') return false
    return document.documentElement.classList.contains('dark')
  })

  useEffect(() => {
    const onThemeChange = (e) => {
      if (e?.detail && typeof e.detail.isDark === 'boolean') {
        setIsDark(e.detail.isDark)
      } else {
        setIsDark(document.documentElement.classList.contains('dark'))
      }
    }
    window.addEventListener('app-theme-change', onThemeChange)
    return () => window.removeEventListener('app-theme-change', onThemeChange)
  }, [])

  const toggleTheme = (e) => {
    const nextDark = !isDark
    let x = window.innerWidth / 2
    let y = window.innerHeight / 2

    if (e?.currentTarget) {
      const rect = e.currentTarget.getBoundingClientRect()
      x = rect.left + rect.width / 2
      y = rect.top + rect.height / 2
    }

    const r = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    )

    const applyTheme = () => {
      document.documentElement.classList.toggle('dark', nextDark)
      const themeMeta = document.querySelector('meta[name="theme-color"]')
      if (themeMeta) {
        themeMeta.setAttribute('content', nextDark ? '#1e1e1e' : '#f3f7fc')
      }
      try {
        localStorage.setItem('app_color_mode', nextDark ? 'dark' : 'light')
      } catch {
        // ignore storage error
      }
      setIsDark(nextDark)
      window.dispatchEvent(new CustomEvent('app-theme-change', { detail: { isDark: nextDark } }))
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    if (typeof document !== 'undefined' && typeof document.startViewTransition === 'function' && !prefersReduced) {
      const transition = document.startViewTransition(() => {
        applyTheme()
      })
      transition.ready
        .then(() => {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${r}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 540,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)',
            }
          )
        })
        .catch(() => {})
    } else {
      applyTheme()
    }
  }

  return { isDark, toggleTheme }
}

/**
 * Pill Toggle Switch Dark/Light Mode dengan animasi lingkaran (Circle Wipe View Transition)
 * seperti referensi video sidebar.
 */
export default function ThemeModeToggle({ compact = false, className = '' }) {
  const { isDark, toggleTheme } = useThemeMode()

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        title={isDark ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
        aria-label={isDark ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
        className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-all duration-200 cursor-pointer active:scale-90 border ${
          isDark
            ? 'bg-[#343434] border-white/10 text-amber-300 hover:bg-[#3e3e3e]'
            : 'bg-slate-100/90 border-slate-200/80 text-slate-700 hover:bg-slate-200/80'
        } ${className}`}
      >
        <span className="transition-transform duration-300 ease-out">
          {isDark ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}
        </span>
      </button>
    )
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      onClick={toggleTheme}
      title={isDark ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
      aria-label={isDark ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
      className={`group relative inline-flex items-center p-1 rounded-full w-[68px] h-[34px] transition-colors duration-300 cursor-pointer shrink-0 border select-none ${
        isDark
          ? 'bg-[#1e1e1e] border-white/10 shadow-inner'
          : 'bg-slate-100 border-slate-200/90 shadow-inner'
      } ${className}`}
    >
      {/* Sliding circular thumb */}
      <span
        className={`absolute top-1 left-1 w-[26px] h-[26px] rounded-full shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isDark
            ? 'translate-x-[34px] bg-[#383838] ring-1 ring-white/15'
            : 'translate-x-0 bg-white ring-1 ring-slate-200/70'
        }`}
      />

      {/* Left icon: Sun (Light) */}
      <span
        className={`relative z-10 w-[26px] h-[26px] flex items-center justify-center transition-all duration-300 ${
          !isDark ? 'text-amber-500 scale-100' : 'text-neutral-500 scale-90 opacity-70'
        }`}
      >
        <Sun size={15} strokeWidth={1.9} />
      </span>

      {/* Right icon: Moon (Dark) */}
      <span
        className={`relative z-10 ml-auto w-[26px] h-[26px] flex items-center justify-center transition-all duration-300 ${
          isDark ? 'text-[#0d99ff] scale-100' : 'text-slate-400 scale-90 opacity-75'
        }`}
      >
        <Moon size={15} strokeWidth={1.9} />
      </span>
    </button>
  )
}
