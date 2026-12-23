import { useState, useEffect, useMemo, useRef } from 'react'
import {
  House,
  Grid,
  MoreGrid,
  Users,
  IdBadge,
  FileCheck,
  CalendarEvent,
  Wallet,
  CreditCard,
  Activity,
  QrCode,
  Clock,
  LayoutBento,
  ShieldCheck,
  Pencil,
  ChartPie,
  CirclePlus,
  Award,
  File,
  Shield,
  Slider1,
  ChatCircle,
  Trophy,
  Flag,
  Book,
  ChartBarVertical,
  BookOpen,
  Star,
  Database,
  Newspaper,
  Bell,
  Mail,
  Folder,
  Megaphone,
  LayoutTemplate,
  ClipboardList,
  Settings,
  Font,
  Expand,
  Shrink,
  Robot,
  LogOut,
  Close,
  User,
  Key,
  Reload,
  Check,
  Search,
} from '@coolicons/react'
import { useThemeMode } from './ThemeModeToggle'

const ICON_MAP = {
  home: House,
  dashboard: Grid,
  'more-grid': MoreGrid,
  users: Users,
  'id-card': IdBadge,
  'exam-card': FileCheck,
  calendar: CalendarEvent,
  wallet: Wallet,
  'credit-card': CreditCard,
  activity: Activity,
  qr: QrCode,
  clock: Clock,
  grid: LayoutBento,
  pen: Pencil,
  pie: ChartPie,
  'plus-circle': CirclePlus,
  award: Award,
  'book-law': File,
  file: File,
  shield: Shield,
  'shield-check': ShieldCheck,
  sliders: Slider1,
  chat: ChatCircle,
  trophy: Trophy,
  flag: Flag,
  book: Book,
  'chart-bar': ChartBarVertical,
  'book-open': BookOpen,
  star: Star,
  database: Database,
  news: Newspaper,
  bell: Bell,
  mail: Mail,
  folder: Folder,
  megaphone: Megaphone,
  layout: LayoutTemplate,
  clipboard: ClipboardList,
  cog: Settings,
  type: Font,
  maximize: Expand,
  minimize: Shrink,
  bot: Robot,
  user: User,
  key: Key,
  sync: Reload,
  check: Check,
}

// Curated rich/pekat wondr-by-BNI inspired squircle palette
const TILE_PALETTE = {
  mint: {
    lightBg: '#6EE3D8',
    lightIcon: '#0F172A',
    darkBg: '#163D3B',
    darkIcon: '#5EEAD4',
  },
  periwinkle: {
    lightBg: '#99B4FF',
    lightIcon: '#0F172A',
    darkBg: '#1E2C4F',
    darkIcon: '#93B4FF',
  },
  lavender: {
    lightBg: '#C4A5FF',
    lightIcon: '#0F172A',
    darkBg: '#2F224B',
    darkIcon: '#C4B5FD',
  },
  tangerine: {
    lightBg: '#FF9248',
    lightIcon: '#0F172A',
    darkBg: '#472614',
    darkIcon: '#FB923C',
  },
  lime: {
    lightBg: '#C7F260',
    lightIcon: '#0F172A',
    darkBg: '#2A3B16',
    darkIcon: '#BEF264',
  },
  coral: {
    lightBg: '#FFA0B4',
    lightIcon: '#0F172A',
    darkBg: '#461E2B',
    darkIcon: '#FDA4AF',
  },
  sky: {
    lightBg: '#7CD4FD',
    lightIcon: '#0F172A',
    darkBg: '#163447',
    darkIcon: '#7DD3FC',
  },
  amber: {
    lightBg: '#FFD166',
    lightIcon: '#0F172A',
    darkBg: '#453314',
    darkIcon: '#FCD34D',
  },
}

const ICON_TO_TONE = {
  home: 'mint',
  dashboard: 'mint',
  qr: 'mint',
  check: 'mint',
  clock: 'mint',
  grid: 'mint',
  users: 'periwinkle',
  'chart-bar': 'periwinkle',
  'book-open': 'periwinkle',
  book: 'periwinkle',
  database: 'periwinkle',
  'exam-card': 'lavender',
  'id-card': 'lavender',
  shield: 'lavender',
  'shield-check': 'lavender',
  sliders: 'lavender',
  cog: 'lavender',
  wallet: 'tangerine',
  'credit-card': 'tangerine',
  trophy: 'tangerine',
  flag: 'tangerine',
  award: 'lime',
  'plus-circle': 'lime',
  star: 'lime',
  pie: 'lime',
  news: 'coral',
  bell: 'coral',
  megaphone: 'coral',
  mail: 'coral',
  calendar: 'sky',
  clipboard: 'sky',
  folder: 'sky',
  file: 'sky',
  'book-law': 'sky',
  layout: 'sky',
  chat: 'amber',
  pen: 'amber',
  activity: 'amber',
  user: 'amber',
  key: 'amber',
  bot: 'mint',
  type: 'lavender',
  sync: 'sky',
}

function getTileStyle(iconName, isDark) {
  const toneKey = ICON_TO_TONE[iconName] || 'mint'
  const palette = TILE_PALETTE[toneKey] || TILE_PALETTE.mint
  return isDark
    ? { backgroundColor: palette.darkBg, color: palette.darkIcon }
    : { backgroundColor: palette.lightBg, color: palette.lightIcon }
}

function makeShortTabLabel(label) {
  if (!label) return ''
  const map = {
    'Beranda Utama': 'Beranda',
    'Manajemen Akun': 'Akun',
    'Presensi QR Code': 'Presensi',
    'Presensi Kelas': 'Presensi',
    'Presensi Hari Ini': 'Presensi',
    'Riwayat Presensi': 'Presensi',
    'Data Presensi Siswa': 'Presensi',
    'Leger Nilai': 'Leger',
    'Input Nilai': 'Nilai',
    'Nilai Saya': 'Nilai',
    'Nilai Anak': 'Nilai',
    'Jadwal Pelajaran': 'Jadwal',
    'Kalender Akademik': 'Kalender',
    'Berita & Pengumuman': 'Berita',
    'Berita Sekolah': 'Berita',
    'Penilaian (CBT)': 'CBT',
    'Tabungan Siswa': 'Tabungan',
    'Kas Kelas': 'Kas',
    'Kas Kelas (Petugas)': 'Kas',
    'Tagihan & SPP': 'Tagihan',
    'Tagihan & SPP Siswa': 'Tagihan',
    'Poin Siswa': 'Poin',
    'Poin & Disiplin': 'Poin',
    'Catat Poin': 'Poin',
    'Pengajuan Poin': 'Ajukan',
    'Ajukan Poin Positif': 'Ajukan',
    'Konsultasi BK': 'BK',
    'Kartu Pelajar': 'Kartu',
    'Kartu Ujian': 'Kartu',
    'Rapor Siswa': 'Rapor',
    'Jurnal Mengajar': 'Jurnal',
    'Profil Saya': 'Profil',
  }
  if (map[label]) return map[label]
  const firstWord = label.split(/\s+/)[0]
  return firstWord.length > 9 ? `${firstWord.slice(0, 8)}…` : firstWord
}

function NavIcon({ name, Icon, size = 21, strokeWidth = 1.85, className = '' }) {
  const Comp = Icon || ICON_MAP[name] || File
  return <Comp size={size} strokeWidth={strokeWidth} className={`shrink-0 ${className}`} />
}

export default function MobileBottomNav({
  portalKey = 'default',
  portalTitle = 'Menu',
  portalSubtitle = 'SMP Budi Mulia Jakarta',
  primaryTabs = [],
  menuCategories = [],
  onLogout,
  menuBadge = null,
}) {
  const [sheetOpen, setSheetOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [customizeMode, setCustomizeMode] = useState(false)
  const [draftIds, setDraftIds] = useState([])
  const [savedPinIds, setSavedPinIds] = useState(null)
  const [barWidth, setBarWidth] = useState(360)
  const navBarRef = useRef(null)
  const { isDark } = useThemeMode()

  // Measure floating dock width cleanly for pixel-perfect SVG curved notch
  useEffect(() => {
    const el = navBarRef.current
    if (!el) return
    const update = () => {
      const w = el.getBoundingClientRect().width
      if (w > 0) setBarWidth(w)
    }
    update()
    let ro = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(update)
      ro.observe(el)
    }
    window.addEventListener('resize', update)
    return () => {
      if (ro) ro.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [])

  const storageKey = `ebudimulia_bottom_nav_v1_${portalKey}`

  // Load saved custom pinned menu IDs from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSavedPinIds(parsed.slice(0, 4))
          return
        }
      }
      setSavedPinIds(null)
    } catch {
      setSavedPinIds(null)
    }
  }, [storageKey])

  // Build unified lookup of all navigable items (default primaryTabs + menuCategories)
  const allNavigableMap = useMemo(() => {
    const map = new Map()
    primaryTabs.forEach((t) => {
      if (t && t.id) {
        map.set(t.id, {
          ...t,
          shortLabel: t.shortLabel || makeShortTabLabel(t.label),
        })
      }
    })
    menuCategories.forEach((cat) => {
      ;(cat.items || []).forEach((item) => {
        if (!item || !item.id || String(item.id).startsWith('__action_')) return
        if (!map.has(item.id)) {
          map.set(item.id, {
            ...item,
            shortLabel: item.shortLabel || makeShortTabLabel(item.label),
          })
        } else {
          // Merge badge / isActive if richer
          const existing = map.get(item.id)
          map.set(item.id, {
            ...existing,
            badge: existing.badge || item.badge || null,
            isActive: existing.isActive || item.isActive,
          })
        }
      })
    })
    return map
  }, [primaryTabs, menuCategories])

  // Effective 4 tabs shown on the Bottom Bar (custom if saved, else default primaryTabs)
  const displayedTabs = useMemo(() => {
    const defaults = primaryTabs.slice(0, 4).map((t) => ({
      ...t,
      shortLabel: t.shortLabel || makeShortTabLabel(t.label),
    }))
    if (!savedPinIds || savedPinIds.length === 0) return defaults

    const resolved = savedPinIds
      .map((id) => allNavigableMap.get(id))
      .filter(Boolean)

    // Fill up to 4 with defaults if a saved item is no longer permitted
    for (const def of defaults) {
      if (resolved.length >= 4) break
      if (!resolved.some((r) => r.id === def.id)) {
        resolved.push(def)
      }
    }
    return resolved.slice(0, 4)
  }, [primaryTabs, savedPinIds, allNavigableMap])

  // Categories shown inside Customize Mode (includes Beranda + all navigable menus)
  const customizableCategories = useMemo(() => {
    const cats = []
    const defaultPinItems = primaryTabs
      .filter((t) => t && t.id && !menuCategories.some((c) => (c.items || []).some((i) => i.id === t.id)))
      .map((t) => ({
        ...t,
        shortLabel: t.shortLabel || makeShortTabLabel(t.label),
      }))

    if (defaultPinItems.length > 0) {
      cats.push({
        id: '__utama_pins',
        label: 'Utama',
        items: defaultPinItems,
      })
    }

    menuCategories.forEach((cat) => {
      const items = (cat.items || []).filter(
        (item) => item && item.id && !String(item.id).startsWith('__action_')
      )
      if (items.length > 0) {
        cats.push({ ...cat, items })
      }
    })
    return cats
  }, [primaryTabs, menuCategories])

  // Close on Escape
  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (customizeMode) setCustomizeMode(false)
        else setSheetOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sheetOpen, customizeMode])

  // Reset states when sheet closes
  useEffect(() => {
    if (!sheetOpen) {
      if (searchQuery) setSearchQuery('')
      if (customizeMode) setCustomizeMode(false)
    }
  }, [sheetOpen, searchQuery, customizeMode])

  const totalMenuItems = useMemo(
    () => menuCategories.reduce((sum, cat) => sum + (cat.items?.length || 0), 0),
    [menuCategories]
  )

  const activePrimaryIdx = displayedTabs.findIndex((t) => t.isActive)
  const isMenuTabActive = sheetOpen || activePrimaryIdx === -1
  const slidingIndex = sheetOpen ? 4 : activePrimaryIdx >= 0 ? activePrimaryIdx : 4

  const filteredCategories = useMemo(() => {
    const source = customizeMode ? customizableCategories : menuCategories
    const q = searchQuery.trim().toLowerCase()
    if (!q) return source.filter((c) => c.items && c.items.length > 0)
    return source
      .map((cat) => {
        const catMatch = cat.label?.toLowerCase().includes(q)
        const items = (cat.items || []).filter(
          (item) => catMatch || item.label?.toLowerCase().includes(q)
        )
        return { ...cat, items }
      })
      .filter((cat) => cat.items.length > 0)
  }, [customizeMode, customizableCategories, menuCategories, searchQuery])

  const handleOpenCustomize = () => {
    setDraftIds(displayedTabs.map((t) => t.id))
    setCustomizeMode(true)
  }

  const handleToggleDraftPin = (id) => {
    setDraftIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((x) => x !== id)
      }
      if (prev.length >= 4) {
        // Replace the 4th slot smoothly or keep max 4
        return [...prev.slice(0, 3), id]
      }
      return [...prev, id]
    })
  }

  const handleSaveCustomize = () => {
    if (draftIds.length === 0) return
    try {
      localStorage.setItem(storageKey, JSON.stringify(draftIds))
    } catch {
      // ignore storage quota errors
    }
    setSavedPinIds(draftIds)
    setCustomizeMode(false)
  }

  const handleResetCustomize = () => {
    try {
      localStorage.removeItem(storageKey)
    } catch {
      // ignore
    }
    setSavedPinIds(null)
    setDraftIds(primaryTabs.slice(0, 4).map((t) => t.id))
    setCustomizeMode(false)
  }

  const handleSelectItem = (item) => {
    if (customizeMode) {
      handleToggleDraftPin(item.id)
      return
    }
    setSheetOpen(false)
    if (item.onClick) item.onClick()
  }

  return (
    <>
      {/* Bottom Sheet Grid Menu */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-[70] md:hidden print:hidden flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={portalTitle}
        >
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-[2px] animate-fade-in"
            onClick={() => setSheetOpen(false)}
          />

          {/* Sheet Surface */}
          <div
            className={`mobile-sheet-enter relative z-10 w-full max-h-[86vh] rounded-t-[28px] flex flex-col overflow-hidden shadow-2xl ${
              isDark
                ? 'bg-[#202020] text-[#e3e3e3] border-t border-white/[0.08]'
                : 'bg-white text-slate-900 border-t border-slate-200/80'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drag Handle */}
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <div
                className={`w-10 h-1 rounded-full ${
                  isDark ? 'bg-white/20' : 'bg-slate-300'
                }`}
              />
            </div>

            {/* Sheet Header */}
            <div
              className={`px-5 pt-1.5 pb-3.5 flex items-center justify-between gap-2 shrink-0 border-b ${
                isDark ? 'border-white/[0.07]' : 'border-slate-100'
              }`}
            >
              <div className="min-w-0">
                <h2
                  className={`font-cirrus-display font-bold text-base leading-tight truncate ${
                    isDark ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {customizeMode ? 'Atur Menu Utama' : portalTitle}
                </h2>
                <p
                  className={`text-[11px] font-medium truncate mt-0.5 ${
                    isDark ? 'text-[#9b9b9b]' : 'text-slate-500'
                  }`}
                >
                  {customizeMode
                    ? `Pilih hingga 4 pintasan bar bawah (${draftIds.length}/4)`
                    : portalSubtitle}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {!customizeMode ? (
                  <button
                    type="button"
                    onClick={handleOpenCustomize}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all active:scale-95 ${
                      isDark
                        ? 'bg-[#472614] text-[#FB923C] border border-[#FB923C]/25'
                        : 'bg-[#FFF3E8] text-[#EA580C] border border-[#FDBA74]/60'
                    }`}
                  >
                    Atur Bar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCustomizeMode(false)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all active:scale-95 ${
                      isDark
                        ? 'bg-[#2f2f2f] text-[#cfcfcf]'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    Batal
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setSheetOpen(false)}
                  aria-label="Tutup Menu"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                    isDark
                      ? 'bg-[#2f2f2f] text-[#cfcfcf] hover:bg-[#3a3a3a]'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <Close size={16} strokeWidth={2.2} />
                </button>
              </div>
            </div>

            {/* Live 5-Slot Preview when in Customize Mode */}
            {customizeMode && (
              <div
                className={`px-4 py-3 shrink-0 border-b ${
                  isDark ? 'bg-[#1a1a1a] border-white/[0.07]' : 'bg-slate-50/90 border-slate-100'
                }`}
              >
                <p
                  className={`text-[10px] font-bold uppercase tracking-wider mb-2 px-1 ${
                    isDark ? 'text-[#8e8e8e]' : 'text-slate-400'
                  }`}
                >
                  Pratinjau 5 Menu Bawah
                </p>
                <div className="grid grid-cols-5 gap-1.5">
                  {[0, 1, 2, 3].map((slotIdx) => {
                    const id = draftIds[slotIdx]
                    const item = id ? allNavigableMap.get(id) : null
                    const tileStyle = item ? getTileStyle(item.icon, isDark) : null
                    return (
                      <button
                        key={slotIdx}
                        type="button"
                        disabled={!item}
                        onClick={() => item && handleToggleDraftPin(item.id)}
                        className={`relative flex flex-col items-center gap-1 py-2 px-1 rounded-2xl border transition-all ${
                          item
                            ? isDark
                              ? 'bg-[#252525] border-white/[0.08] active:scale-95'
                              : 'bg-white border-slate-200/80 shadow-2xs active:scale-95'
                            : isDark
                            ? 'bg-[#222222]/50 border-dashed border-white/15'
                            : 'bg-slate-100/60 border-dashed border-slate-300'
                        }`}
                      >
                        {item && (
                          <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center shadow-xs">
                            ×
                          </span>
                        )}
                        <div
                          className="w-9 h-9 rounded-[13px] flex items-center justify-center"
                          style={
                            tileStyle || {
                              backgroundColor: isDark ? '#2a2a2a' : '#e2e8f0',
                              color: isDark ? '#666' : '#94a3b8',
                            }
                          }
                        >
                          {item ? (
                            <NavIcon name={item.icon} Icon={item.Icon} size={18} strokeWidth={1.9} />
                          ) : (
                            <span className="text-xs font-bold">{slotIdx + 1}</span>
                          )}
                        </div>
                        <span
                          className={`text-[9px] font-semibold truncate w-full text-center ${
                            isDark ? 'text-[#d4d4d4]' : 'text-slate-700'
                          }`}
                        >
                          {item ? item.shortLabel : 'Kosong'}
                        </span>
                      </button>
                    )
                  })}

                  {/* Slot 5: Locked Menu Tab */}
                  <div
                    className={`flex flex-col items-center gap-1 py-2 px-1 rounded-2xl border opacity-75 ${
                      isDark
                        ? 'bg-[#252525] border-white/[0.06]'
                        : 'bg-slate-100/80 border-slate-200/70'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-[13px] flex items-center justify-center ${
                        isDark ? 'bg-[#323232] text-[#cfcfcf]' : 'bg-white text-slate-700 border border-slate-200'
                      }`}
                    >
                      <MoreGrid size={18} strokeWidth={1.9} />
                    </div>
                    <span
                      className={`text-[9px] font-semibold truncate w-full text-center ${
                        isDark ? 'text-[#9b9b9b]' : 'text-slate-500'
                      }`}
                    >
                      Menu
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Quick Search Bar (shown for portals with many menus) */}
            {totalMenuItems > 10 && (
              <div
                className={`px-4 py-2.5 shrink-0 border-b ${
                  isDark ? 'border-white/[0.06]' : 'border-slate-100'
                }`}
              >
                <div className="relative">
                  <Search
                    size={15}
                    strokeWidth={1.9}
                    className={`absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                      isDark ? 'text-[#8e8e8e]' : 'text-slate-400'
                    }`}
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari menu cepat..."
                    className={`w-full pl-9 pr-8 py-2 rounded-xl text-xs font-medium outline-none transition-colors ${
                      isDark
                        ? 'bg-[#2a2a2a] text-[#e3e3e3] placeholder-[#7f7f7f] border border-white/[0.08] focus:border-[#5EEAD4]'
                        : 'bg-slate-100/90 text-slate-800 placeholder-slate-400 border border-transparent focus:bg-white focus:border-slate-300'
                    }`}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full ${
                        isDark ? 'text-[#9b9b9b] hover:text-white' : 'text-slate-400 hover:text-slate-600'
                      }`}
                    >
                      <Close size={13} strokeWidth={2.2} />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Compact 4-Column BNI-Style Rich Squircle Grid */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5 overscroll-contain">
              {filteredCategories.length === 0 ? (
                <div className="py-10 text-center">
                  <p className={`text-sm font-semibold ${isDark ? 'text-[#9b9b9b]' : 'text-slate-500'}`}>
                    Menu &ldquo;{searchQuery}&rdquo; tidak ditemukan
                  </p>
                </div>
              ) : (
                filteredCategories.map((cat) => (
                  <div key={cat.id}>
                    <div className="px-1 mb-3 flex items-center justify-between">
                      <p
                        className={`text-[11px] font-bold uppercase tracking-wider ${
                          isDark ? 'text-[#8e8e8e]' : 'text-slate-400'
                        }`}
                      >
                        {cat.label}
                      </p>
                    </div>
                    <div className="grid grid-cols-4 gap-x-2 gap-y-4">
                      {cat.items.map((item, idx) => {
                        const active = !!item.isActive
                        const pinIndex = customizeMode ? draftIds.indexOf(item.id) : -1
                        const isPinned = pinIndex !== -1
                        const tileStyle = getTileStyle(item.icon, isDark)

                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectItem(item)}
                            style={{ animationDelay: `${Math.min(idx, 15) * 16}ms` }}
                            className="mobile-tile-in group flex flex-col items-center justify-start gap-1.5 px-0.5 touch-manipulation active:scale-92 transition-transform"
                          >
                            <div className="relative">
                              <div
                                style={tileStyle}
                                className={`w-[52px] h-[52px] rounded-[18px] flex items-center justify-center transition-all duration-200 ${
                                  isDark ? 'border border-white/[0.08]' : 'shadow-[0_2px_8px_rgba(15,23,42,0.06)]'
                                } ${
                                  customizeMode && isPinned
                                    ? isDark
                                      ? 'ring-2 ring-[#5EEAD4] ring-offset-2 ring-offset-[#202020] scale-[1.03]'
                                      : 'ring-2 ring-slate-900 ring-offset-2 ring-offset-white scale-[1.03]'
                                    : !customizeMode && active
                                    ? isDark
                                      ? 'ring-2 ring-[#38bdf8] ring-offset-2 ring-offset-[#202020]'
                                      : 'ring-2 ring-slate-900 ring-offset-2 ring-offset-white'
                                    : ''
                                }`}
                              >
                                <NavIcon
                                  name={item.icon}
                                  Icon={item.Icon}
                                  size={23}
                                  strokeWidth={1.85}
                                />
                              </div>

                              {/* Customize slot number badge */}
                              {customizeMode && isPinned && (
                                <span
                                  className={`absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center shadow-sm ${
                                    isDark
                                      ? 'bg-[#5EEAD4] text-[#0F172A]'
                                      : 'bg-slate-900 text-white'
                                  }`}
                                >
                                  {pinIndex + 1}
                                </span>
                              )}

                              {/* Notification / Pending badge (normal mode) */}
                              {!customizeMode && item.badge && (
                                <span className="absolute -top-1.5 -right-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-extrabold flex items-center justify-center leading-none ring-2 ring-white dark:ring-[#202020]">
                                  {item.badge}
                                </span>
                              )}
                            </div>

                            <span
                              className={`text-[11px] leading-[1.25] text-center line-clamp-2 w-full px-0.5 ${
                                (!customizeMode && active) || (customizeMode && isPinned)
                                  ? isDark
                                    ? 'font-bold text-white'
                                    : 'font-bold text-slate-900'
                                  : isDark
                                  ? 'font-medium text-[#cfcfcf]'
                                  : 'font-medium text-slate-700'
                              }`}
                            >
                              {item.label}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Sheet Footer: Customize Actions OR Logout */}
            {customizeMode ? (
              <div
                className={`px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] shrink-0 border-t flex items-center gap-2.5 ${
                  isDark ? 'border-white/[0.07] bg-[#1a1a1a]' : 'border-slate-100 bg-slate-50/70'
                }`}
              >
                <button
                  type="button"
                  onClick={handleResetCustomize}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-colors active:scale-95 ${
                    isDark
                      ? 'bg-[#2a2a2a] text-[#cfcfcf] border border-white/[0.08]'
                      : 'bg-white text-slate-600 border border-slate-200'
                  }`}
                >
                  Reset
                </button>
                <button
                  type="button"
                  disabled={draftIds.length === 0}
                  onClick={handleSaveCustomize}
                  className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-bold transition-all active:scale-[0.98] disabled:opacity-40 ${
                    isDark
                      ? 'bg-[#6EE3D8] text-[#0F172A]'
                      : 'bg-slate-900 text-white'
                  }`}
                >
                  Simpan Pintasan ({draftIds.length}/4)
                </button>
              </div>
            ) : (
              onLogout && (
                <div
                  className={`px-4 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)] shrink-0 border-t ${
                    isDark ? 'border-white/[0.07] bg-[#1c1c1c]' : 'border-slate-100 bg-slate-50/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSheetOpen(false)
                      onLogout()
                    }}
                    className={`w-full py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 text-xs font-bold transition-colors active:scale-[0.98] ${
                      isDark
                        ? 'bg-rose-500/12 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20'
                        : 'bg-rose-50 text-rose-600 border border-rose-200/70 hover:bg-rose-100'
                    }`}
                  >
                    <LogOut size={16} strokeWidth={2} />
                    <span>Keluar dari Akun</span>
                  </button>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* Full-Width Docked Curved-Notch Bottom Navigation Bar (Flush to Bottom — No Peeking/Tembus) */}
      {(() => {
        const slotWidth = barWidth / 5
        const activeCx = (slidingIndex + 0.5) * slotWidth
        const c = barWidth
        const notchPath = `M 0 16 L ${c - 44} 16 C ${c - 30} 16, ${c - 28} 49, ${c} 49 C ${c + 28} 49, ${c + 30} 16, ${c + 44} 16 L ${barWidth * 2} 16 L ${barWidth * 2} 80 L 0 80 Z`
        const dockFill = isDark ? '#252525' : '#FFFFFF'
        const activeOrbTab = slidingIndex < 4 ? displayedTabs[slidingIndex] : null
        const orbStyle =
          slidingIndex === 4
            ? isDark
              ? { backgroundColor: '#2F224B', color: '#C4B5FD' }
              : { backgroundColor: '#C4A5FF', color: '#0F172A' }
            : activeOrbTab
            ? getTileStyle(activeOrbTab.icon, isDark)
            : { backgroundColor: '#6EE3D8', color: '#0F172A' }

        return (
          <nav
            aria-label="Navigasi Utama"
            className="cirrus-bottom-nav fixed bottom-0 inset-x-0 z-40 md:hidden print:hidden select-none"
          >
            <div
              ref={navBarRef}
              className="relative w-full h-[64px]"
            >
              {/* Full-Width Solid Dock with Sliding Curved Notch */}
              <div
                aria-hidden="true"
                className="absolute inset-x-0 -top-[16px] bottom-0 overflow-hidden pointer-events-none"
              >
                <svg
                  width={barWidth * 2}
                  height={80}
                  viewBox={`0 0 ${barWidth * 2} 80`}
                  className="block"
                  style={{
                    transform: `translate3d(${activeCx - barWidth}px, 0, 0)`,
                    transition: 'transform 380ms cubic-bezier(0.34, 1.35, 0.64, 1)',
                    willChange: 'transform',
                    filter: isDark
                      ? 'drop-shadow(0 -3px 10px rgba(0, 0, 0, 0.48))'
                      : 'drop-shadow(0 -2px 10px rgba(15, 23, 42, 0.09))',
                  }}
                >
                  <path d={notchPath} fill={dockFill} />
                </svg>
              </div>

              {/* Floating Elevated Solid Circle Orb (Rich/Pekat BNI Colors) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-[21px] left-0 z-20 w-[48px] h-[48px] rounded-full flex items-center justify-center"
                style={{
                  ...orbStyle,
                  boxShadow: isDark
                    ? '0 6px 16px rgba(0, 0, 0, 0.45)'
                    : '0 6px 16px rgba(15, 23, 42, 0.14)',
                  transform: `translate3d(${activeCx - 24}px, 0, 0)`,
                  transition: 'transform 380ms cubic-bezier(0.34, 1.35, 0.64, 1), background-color 220ms ease',
                  willChange: 'transform',
                }}
              >
                <div key={`orb-${slidingIndex}-${activeOrbTab?.id || 'menu'}`} className="mobile-tab-pop">
                  {slidingIndex === 4 ? (
                    <MoreGrid size={22} strokeWidth={2} />
                  ) : activeOrbTab ? (
                    <NavIcon name={activeOrbTab.icon} Icon={activeOrbTab.Icon} size={22} strokeWidth={2} />
                  ) : null}
                </div>
              </div>

              {/* 5 Interactive Tab Buttons (Labels Always Visible) */}
              <div className="relative z-10 grid grid-cols-5 h-full">
                {displayedTabs.map((tab, idx) => {
                  const active = slidingIndex === idx
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setSheetOpen(false)
                        if (tab.onClick) tab.onClick()
                      }}
                      className="relative flex flex-col items-center justify-center gap-1 h-full min-w-0 px-1 touch-manipulation active:scale-90 transition-transform cursor-pointer"
                      aria-label={tab.label}
                    >
                      {!active ? (
                        <>
                          <div className={`relative transition-colors ${isDark ? 'text-[#9b9b9b]' : 'text-slate-500'}`}>
                            <NavIcon name={tab.icon} Icon={tab.Icon} size={20} strokeWidth={1.85} />
                            {tab.badge && (
                              <span
                                style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                                className="absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center leading-none"
                              >
                                {tab.badge}
                              </span>
                            )}
                          </div>
                          <span className={`text-[9.5px] font-semibold leading-none truncate max-w-full ${isDark ? 'text-[#9b9b9b]' : 'text-slate-500'}`}>
                            {tab.shortLabel || tab.label}
                          </span>
                        </>
                      ) : (
                        <span className={`mt-7 text-[9.5px] font-extrabold leading-none truncate max-w-full ${isDark ? 'text-[#F9F7F7]' : 'text-[#0F172A]'}`}>
                          {tab.shortLabel || tab.label}
                        </span>
                      )}
                    </button>
                  )
                })}

                {/* 5th Tab: Menu Grid Sheet Trigger */}
                <button
                  type="button"
                  onClick={() => setSheetOpen((prev) => !prev)}
                  className="relative flex flex-col items-center justify-center gap-1 h-full min-w-0 px-1 touch-manipulation active:scale-90 transition-transform cursor-pointer"
                  aria-label="Menu"
                >
                  {slidingIndex !== 4 ? (
                    <>
                      <div className={`relative transition-colors ${isDark ? 'text-[#9b9b9b]' : 'text-slate-500'}`}>
                        <MoreGrid size={20} strokeWidth={1.85} />
                        {menuBadge && (
                          <span
                            style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                            className="absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center leading-none"
                          >
                            {menuBadge}
                          </span>
                        )}
                      </div>
                      <span className={`text-[9.5px] font-semibold leading-none truncate max-w-full ${isDark ? 'text-[#9b9b9b]' : 'text-slate-500'}`}>
                        Menu
                      </span>
                    </>
                  ) : (
                    <span className={`mt-7 text-[9.5px] font-extrabold leading-none truncate max-w-full ${isDark ? 'text-[#F9F7F7]' : 'text-[#0F172A]'}`}>
                      Menu
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Solid Safe-Area Bottom Extension (Flush to Bottom Edge on iOS/Android) */}
            <div
              aria-hidden="true"
              className="w-full -mt-px"
              style={{
                backgroundColor: dockFill,
                height: 'calc(env(safe-area-inset-bottom, 0px) + 1px)',
              }}
            />
          </nav>
        )
      })()}
    </>
  )
}
