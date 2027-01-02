import { useState, useEffect, useRef } from 'react'
import { Capacitor } from '@capacitor/core'
import {
  Grid,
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
  ChevronRight,
  ChevronLeft,
  Close,
} from '@coolicons/react'
import ThemeModeToggle, { useThemeMode } from './ThemeModeToggle'
import MobileBottomNav from './MobileBottomNav'

const ICON_MAP = {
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
  shield: Shield,
  sliders: Slider1,
  chat: ChatCircle,
  trophy: Trophy,
  flag: Flag,
  'chart-bar': ChartBarVertical,
  'book-open': BookOpen,
  star: Star,
  database: Database,
  'shield-check': ShieldCheck,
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
}

const SubIcon = ({ name, size = 18 }) => {
  const IconComp = ICON_MAP[name] || File
  return <IconComp size={size} strokeWidth={1.65} className="shrink-0" />
}

export default function CirrusCategorySidebar({
  activeMenu,
  sidebarCollapsed,
  setSidebarCollapsed,
  sidebarOpen,
  closeSidebar,
  onNavigate,
  menuTypes = [],
  pendingPengajuanCount = 0,
  pendingMotivasiCount = 0,
  currentFont,
  cycleFont,
  isNativeFullScreen,
  toggleAppFullScreen,
  handleLogout,
}) {
  const [openCategoryId, setOpenCategoryId] = useState(null)
  const [flyoutPos, setFlyoutPos] = useState({ top: 120, left: 292, arrowTop: 28 })
  const popoverRef = useRef(null)
  const sidebarRef = useRef(null)
  const { isDark } = useThemeMode()

  const fontLabel =
    currentFont === 'jakarta'
      ? 'Plus Jakarta'
      : currentFont === 'ubuntu'
      ? 'Ubuntu'
      : 'Bricolage'

  const categories = [
    {
      id: 'dashboard',
      label: 'Beranda Utama',
      directMenuId: 'dashboard',
      Icon: Grid,
      items: [],
    },
    {
      id: 'pengguna_keuangan',
      label: 'Pengguna & Keuangan',
      Icon: Users,
      items: [
        { id: 'manajemen_akun', label: 'Manajemen Akun', icon: 'users' },
        { id: 'kartu_pelajar', label: 'Kartu Pelajar', icon: 'id-card' },
        { id: 'kartu_ujian', label: 'Kartu Ujian', icon: 'exam-card' },
        { id: 'jadwal_pelajaran', label: 'Jadwal Pelajaran', icon: 'calendar' },
        { id: 'tabungan_siswa', label: 'Tabungan Siswa', icon: 'wallet' },
        { id: 'kas_kelas', label: 'Kas Kelas', icon: 'credit-card' },
        { id: 'tagihan_spp', label: 'Tagihan & SPP Siswa', icon: 'credit-card' },
        { id: 'log_aktivitas', label: 'Log Aktivitas', icon: 'activity' },
      ],
    },
    {
      id: 'kehadiran',
      label: 'Kehadiran & Presensi',
      Icon: QrCode,
      items: [
        { id: 'presensi_qr', label: 'Presensi QR Code', icon: 'qr' },
        { id: 'laporan_keterlambatan', label: 'Laporan Keterlambatan', icon: 'clock' },
        { id: 'denah_kehadiran', label: 'Denah Kehadiran', icon: 'grid' },
      ],
    },
    {
      id: 'kesiswaan_bk',
      label: 'Kesiswaan & BK',
      badge: pendingPengajuanCount > 0 ? (pendingPengajuanCount > 99 ? '99+' : pendingPengajuanCount) : null,
      Icon: ShieldCheck,
      items: [
        { id: 'catat_poin', label: 'Catat Poin', icon: 'pen' },
        { id: 'rekap_poin', label: 'Rekap & Analitik Poin', icon: 'pie' },
        {
          id: 'pengajuan_poin',
          label: 'Pengajuan Poin',
          icon: 'plus-circle',
          badge: pendingPengajuanCount > 0 ? (pendingPengajuanCount > 99 ? '99+' : pendingPengajuanCount) : null,
        },
        { id: 'tantangan_harian', label: 'Tantangan Harian', tag: 'Quest', icon: 'trophy' },
        { id: 'katalog_poin', label: 'Katalog Poin', icon: 'award' },
        { id: 'tata_tertib', label: 'Tata Tertib', icon: 'book-law' },
        { id: 'tahap_pembinaan', label: 'Tahap Pembinaan', icon: 'shield' },
        { id: 'pengaturan_poin', label: 'Pengaturan Poin', icon: 'sliders' },
        { id: 'konsultasi_bk', label: 'Konsultasi BK', icon: 'chat' },
        { id: 'prestasi_siswa', label: 'Prestasi & Lomba', icon: 'trophy' },
        { id: 'pendamping_lomba', label: 'Pendamping Lomba', icon: 'flag' },
      ],
    },
    {
      id: 'akademik_cbt',
      label: 'Akademik & CBT',
      Icon: Book,
      items: [
        { id: 'leger_nilai', label: 'Leger Nilai', tag: 'Live', icon: 'chart-bar' },
        { id: 'master_leger', label: 'Master Leger', tag: 'Full', icon: 'chart-bar' },
        { id: 'rapor_siswa', label: 'Rapor Siswa', tag: 'Cetak', icon: 'book-open' },
        { id: 'erapor_konfirmasi', label: 'Konfirmasi e-Rapor', tag: 'Review', icon: 'shield-check' },
        { id: 'ekskul_nilai', label: 'Nilai Ekstrakurikuler', tag: 'Ekskul', icon: 'star' },
        { id: 'cbt_bank_soal', label: 'Bank Soal CBT', icon: 'database' },
        { id: 'cbt_sesi', label: 'Jadwal & Sesi Ujian', icon: 'calendar', matchIds: ['cbt_sesi', 'cbt_pengawas'] },
        { id: 'cbt_config', label: 'Pengaturan CBT', icon: 'shield-check' },
      ],
    },
    {
      id: 'informasi_laporan',
      label: 'Informasi & Laporan',
      badge: pendingMotivasiCount > 0 ? (pendingMotivasiCount > 99 ? '99+' : pendingMotivasiCount) : null,
      Icon: File,
      items: [
        { id: 'berita_sekolah', label: 'Berita Sekolah', icon: 'news' },
        {
          id: 'motivasi_harian',
          label: 'Motivasi Harian',
          icon: 'star',
          badge: pendingMotivasiCount > 0 ? (pendingMotivasiCount > 99 ? '99+' : pendingMotivasiCount) : null,
        },
        { id: 'budi_mulia_space', label: 'Budi Mulia Space', icon: 'trophy' },
        { id: 'ebm_form', label: 'eBudiMulia Form', tag: 'Baru', icon: 'clipboard' },
        { id: 'notifikasi', label: 'Notifikasi Siswa', icon: 'bell' },
        { id: 'surat_sebaran', label: 'Surat Sebaran', icon: 'mail' },
        { id: 'kumpulan_dokumen', label: 'Kumpulan Dokumen', icon: 'folder' },
        { id: 'dokumen_guru', label: 'Dokumen Guru', icon: 'book-law' },
        { id: 'kelola_pengumuman', label: 'Kelola Pengumuman', icon: 'megaphone' },
        ...menuTypes.map((t) => ({
          id: t.id,
          label: t.nama,
          icon: 'folder',
        })),
        { id: 'dashboard_eksekutif', label: 'Dashboard Eksekutif', icon: 'layout' },
        { id: 'program_sekolah', label: 'Program Sekolah', icon: 'clipboard' },
        { id: 'pengumuman_resmi_kepsek', label: 'Pengumuman Resmi', icon: 'shield-check' },
      ],
    },
    {
      id: 'sistem_tampilan',
      label: 'Sistem & Tampilan',
      Icon: Settings,
      items: [
        { id: 'manajemen_role', label: 'Manajemen Role', icon: 'shield' },
        { id: 'konfigurasi', label: 'Pengaturan Sistem', icon: 'cog' },
        {
          id: '__action_font',
          label: `Font: ${fontLabel}`,
          icon: 'type',
          isAction: true,
          onAction: cycleFont,
        },
        !Capacitor.isNativePlatform() && {
          id: '__action_fullscreen',
          label: isNativeFullScreen ? 'Keluar Layar Penuh' : 'Layar Penuh',
          icon: isNativeFullScreen ? 'minimize' : 'maximize',
          isAction: true,
          onAction: toggleAppFullScreen,
        },
      ].filter(Boolean),
    },
  ]

  const isCategoryActive = (cat) => {
    if (cat.directMenuId) return activeMenu === cat.directMenuId
    return cat.items.some((item) =>
      item.matchIds ? item.matchIds.includes(activeMenu) : item.id === activeMenu
    )
  }

  // Keyboard shortcut: Cmd+B / Ctrl+B toggles sidebar collapse smoothly
  useEffect(() => {
    const handleShortcut = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        setSidebarCollapsed((prev) => !prev)
        setOpenCategoryId(null)
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [setSidebarCollapsed])

  useEffect(() => {
    if (!openCategoryId) return
    const handlePointerDown = (e) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target) &&
        sidebarRef.current &&
        !sidebarRef.current.contains(e.target)
      ) {
        setOpenCategoryId(null)
      }
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpenCategoryId(null)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [openCategoryId])

  const handleCategoryClick = (cat, catIndex, e) => {
    if (cat.directMenuId) {
      setOpenCategoryId(null)
      onNavigate(cat.directMenuId, { categoryIndex: catIndex, itemIndex: 0 })
      return
    }

    if (openCategoryId === cat.id) {
      setOpenCategoryId(null)
      return
    }

    const rect = e.currentTarget.getBoundingClientRect()
    const sidebarRect = sidebarRef.current?.getBoundingClientRect()
    const isTwoCols = cat.items.length >= 7
    const rows = isTwoCols ? Math.ceil(cat.items.length / 2) : cat.items.length
    const estimatedHeight = Math.min(window.innerHeight - 32, 24 + rows * 44)
    const buttonCenterY = rect.top + rect.height / 2

    let top = Math.round(buttonCenterY - estimatedHeight / 2)
    if (top < 16) top = 16
    if (top + estimatedHeight > window.innerHeight - 16) {
      top = Math.max(16, window.innerHeight - estimatedHeight - 16)
    }

    const arrowTop = Math.max(20, Math.min(estimatedHeight - 24, Math.round(buttonCenterY - top)))
    const left = (sidebarRect ? sidebarRect.right : rect.right) + 14

    setFlyoutPos({ top, left, arrowTop })
    setOpenCategoryId(cat.id)
  }

  const handleSubItemClick = (catIndex, item, itemIndex) => {
    if (item.isAction && item.onAction) {
      item.onAction()
      return
    }
    setOpenCategoryId(null)
    onNavigate(item.id, { categoryIndex: catIndex, itemIndex })
  }

  const activePopoverCategoryIndex = categories.findIndex((c) => c.id === openCategoryId)
  const activePopoverCategory =
    activePopoverCategoryIndex >= 0 ? categories[activePopoverCategoryIndex] : null

  const useTwoCols = activePopoverCategory && activePopoverCategory.items.length >= 7

  return (
    <>
      <aside
        ref={sidebarRef}
        className={`cirrus-sidebar cirrus-category-sidebar hidden md:flex fixed inset-y-0 left-0 z-40 h-full bg-white dark:bg-[#252525] flex-col md:static md:translate-x-0 md:z-30 print:hidden md:relative md:overflow-visible overflow-hidden shrink-0 ${
          sidebarCollapsed
            ? 'w-72 md:w-[76px] cirrus-sidebar-collapsed'
            : 'w-72 md:w-[264px] cirrus-sidebar-expanded'
        } ${
          sidebarOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-[150%] md:translate-x-0'
        }`}
      >
        {/* Floating Edge Collapse Toggle Button (Desktop) */}
        <button
          type="button"
          onClick={() => {
            setSidebarCollapsed(!sidebarCollapsed)
            setOpenCategoryId(null)
          }}
          title={sidebarCollapsed ? 'Perlebar Sidebar (⌘B)' : 'Perkecil Sidebar (⌘B)'}
          aria-label={sidebarCollapsed ? 'Perlebar Sidebar' : 'Perkecil Sidebar'}
          className="hidden md:flex absolute -right-3.5 top-7 z-40 w-7 h-7 rounded-full bg-white dark:bg-[#2c2c2c] border border-slate-200/90 dark:border-white/12 shadow-md hover:shadow-lg hover:border-slate-300 dark:hover:border-white/25 text-slate-600 dark:text-neutral-300 hover:text-slate-900 dark:hover:text-white items-center justify-center transition-all duration-200 active:scale-90 cursor-pointer"
        >
          <ChevronLeft
            size={15}
            strokeWidth={2}
            className={`transition-transform duration-300 ease-out ${
              sidebarCollapsed ? 'rotate-180' : 'rotate-0'
            }`}
          />
        </button>

        {/* Brand Header */}
        <div className="p-3.5 pt-[calc(env(safe-area-inset-top,0px)+0.875rem)] border-b border-slate-100 dark:border-white/8 flex items-center justify-between shrink-0 bg-transparent overflow-hidden">
          <div
            onClick={() => {
              setOpenCategoryId(null)
              if (typeof window !== 'undefined' && window.innerWidth < 768) {
                closeSidebar()
              } else {
                setSidebarCollapsed(!sidebarCollapsed)
              }
            }}
            className="flex items-center cursor-pointer hover:opacity-85 transition-opacity gap-3 min-w-0 pl-0.5"
            title="Tutup / Perkecil Sidebar (⌘B)"
          >
            <img
              src="/logo.png?v=1784818000"
              alt="Logo"
              className="w-10 h-10 object-contain shrink-0 drop-shadow-sm"
            />
            <div style={{ '--i': 0 }} className="cirrus-sb-label min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="font-cirrus-display font-bold text-base text-slate-900 dark:text-neutral-100 leading-tight truncate">
                  eBudiMulia
                </h2>
                <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider rounded-full bg-slate-100 dark:bg-[#383838] text-slate-700 dark:text-neutral-300 shrink-0">
                  Admin
                </span>
              </div>
              <p className="text-[11px] font-medium text-slate-400 dark:text-neutral-500 truncate mt-0.5">
                SMP Budi Mulia Jakarta
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeSidebar}
            className="md:hidden w-9 h-9 flex items-center justify-center text-slate-500 dark:text-neutral-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#343434] rounded-xl transition-all cursor-pointer shrink-0"
            aria-label="Tutup Menu"
          >
            <Close size={18} strokeWidth={1.75} />
          </button>
        </div>

        {/* Categorized Main Navigation */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto overflow-x-hidden">
          <div style={{ '--i': 0 }} className="cirrus-sb-label px-2.5 pt-1 pb-1">
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 dark:text-neutral-500 select-none">
              Navigasi
            </p>
          </div>

          {categories.map((cat, catIndex) => {
            const active = isCategoryActive(cat)
            const isOpen = openCategoryId === cat.id
            const CatIcon = cat.Icon

            return (
              <div key={cat.id} className="space-y-1 relative group">
                <button
                  type="button"
                  onClick={(e) => handleCategoryClick(cat, catIndex, e)}
                  className={`w-full flex items-center rounded-2xl text-left transition-all duration-200 cursor-pointer gap-3 px-1.5 py-1.5 ${
                    active
                      ? 'bg-slate-900 dark:bg-[#383838] text-white dark:text-white shadow-[0_8px_20px_-6px_rgba(15,23,42,0.28)] dark:shadow-[0_8px_20px_-6px_rgba(0,0,0,0.45)] dark:ring-1 dark:ring-white/12'
                      : isOpen
                      ? 'bg-slate-100/90 dark:bg-[#323232] text-slate-900 dark:text-white ring-1 ring-slate-200/80 dark:ring-white/10'
                      : 'text-slate-600 dark:text-neutral-300 hover:bg-slate-100/75 dark:hover:bg-[#303030] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <div
                    className={`relative w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${
                      active
                        ? 'bg-white/12 dark:bg-[#0d99ff]/18 text-white dark:text-[#0d99ff]'
                        : isOpen
                        ? 'bg-white dark:bg-[#252525] text-slate-900 dark:text-white shadow-2xs'
                        : 'bg-slate-100/80 dark:bg-[#303030] text-slate-700 dark:text-neutral-300 group-hover:bg-white dark:group-hover:bg-[#3c3c3c] group-hover:text-slate-900 dark:group-hover:text-white'
                    }`}
                  >
                    <CatIcon size={19} strokeWidth={1.65} />
                    {cat.badge && (
                      <span className="absolute -top-1 -right-1 bg-emerald-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full ring-2 ring-white dark:ring-[#252525] leading-none">
                        {cat.badge}
                      </span>
                    )}
                  </div>

                  <span
                    style={{ '--i': catIndex + 1 }}
                    className={`cirrus-sb-label text-[13px] font-semibold leading-tight flex-1 ${
                      active ? 'text-white dark:text-white' : 'text-slate-800 dark:text-neutral-200'
                    }`}
                  >
                    {cat.label}
                  </span>

                  {!cat.directMenuId && (
                    <span style={{ '--i': catIndex + 1 }} className="cirrus-sb-label shrink-0 pr-1">
                      <ChevronRight
                        size={15}
                        strokeWidth={1.75}
                        className={`transition-transform duration-200 ${
                          active ? 'text-slate-300 dark:text-neutral-400' : 'text-slate-400 dark:text-neutral-500'
                        } ${isOpen ? 'rotate-90 md:translate-x-0.5 md:rotate-0' : ''}`}
                      />
                    </span>
                  )}
                </button>

                {/* Crisp Hover Tooltip Pill when Collapsed on Desktop */}
                {sidebarCollapsed && !openCategoryId && (
                  <div className="cirrus-sb-tooltip hidden md:flex items-center fixed left-[96px] -mt-9 z-50 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-[#383838] text-white text-xs font-semibold shadow-lg dark:ring-1 dark:ring-white/12 whitespace-nowrap">
                    {cat.label}
                  </div>
                )}

                {/* Mobile Smooth Accordion Sub-menu with Staggered Cascade */}
                {!cat.directMenuId && (
                  <div className={`md:hidden cirrus-mobile-accordion ${isOpen ? 'is-open' : ''}`}>
                    <div>
                      <div className="ml-3 pl-2.5 pr-1 py-1.5 mt-1 border-l border-slate-200 dark:border-white/10 space-y-0.5">
                        {cat.items.map((item, itemIdx) => {
                          const subActive = item.matchIds
                            ? item.matchIds.includes(activeMenu)
                            : activeMenu === item.id
                          return (
                            <button
                              key={item.id}
                              type="button"
                              style={{ '--sub-i': itemIdx }}
                              onClick={() => handleSubItemClick(catIndex, item, itemIdx)}
                              className={`cirrus-mobile-subitem w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold cursor-pointer active:scale-[0.98] ${
                                subActive
                                  ? 'bg-slate-900 dark:bg-[#383838] text-white shadow-xs dark:ring-1 dark:ring-white/12'
                                  : 'text-slate-700 dark:text-neutral-300 hover:bg-slate-100/90 dark:hover:bg-[#303030] hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span
                                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                    subActive
                                      ? 'bg-white/15 dark:bg-[#0d99ff]/18 text-white dark:text-[#0d99ff]'
                                      : 'bg-slate-100/80 dark:bg-[#303030] text-slate-700 dark:text-neutral-300'
                                  }`}
                                >
                                  <SubIcon name={item.icon} size={16} />
                                </span>
                                <span className="truncate">{item.label}</span>
                              </div>
                              {item.badge && (
                                <span className="bg-emerald-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full">
                                  {item.badge}
                                </span>
                              )}
                              {item.tag && !subActive && (
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-[#383838] text-slate-600 dark:text-neutral-300">
                                  {item.tag}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </nav>

        {/* Footer: Dark/Light Switch (Circle-Wipe Animation) + Logout */}
        <div className="p-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] border-t border-slate-100 dark:border-white/8 bg-transparent shrink-0 overflow-hidden space-y-2">
          {/* Desktop collapsed shows compact icon; mobile & desktop expanded show full pill switch */}
          <div
            className={`flex items-center justify-between px-2 py-1 ${
              sidebarCollapsed ? 'md:justify-center md:px-0' : ''
            }`}
          >
            <span
              style={{ '--i': categories.length + 1 }}
              className={`cirrus-sb-label text-xs font-semibold text-slate-500 dark:text-neutral-400 ${
                sidebarCollapsed ? 'md:hidden' : ''
              }`}
            >
              {isDark ? 'Mode Gelap' : 'Mode Terang'}
            </span>
            <span className={sidebarCollapsed ? 'md:hidden' : ''}>
              <ThemeModeToggle compact={false} />
            </span>
            {sidebarCollapsed && (
              <span className="hidden md:inline-flex">
                <ThemeModeToggle compact={true} />
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleLogout}
            title="Keluar Sesi"
            className="w-full flex items-center rounded-2xl text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50/75 dark:bg-rose-500/10 hover:bg-rose-100/85 dark:hover:bg-rose-500/18 border border-rose-100 dark:border-rose-500/20 transition-all cursor-pointer gap-2.5 px-1.5 py-1.5"
          >
            <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
              <LogOut size={18} strokeWidth={1.7} />
            </span>
            <span style={{ '--i': categories.length + 2 }} className="cirrus-sb-label">
              Keluar Sesi
            </span>
          </button>
        </div>
      </aside>

      {/* Desktop Lightweight Rooted Flyout Menu */}
      {activePopoverCategory && (
        <div
          ref={popoverRef}
          style={{
            top: `${flyoutPos.top}px`,
            left: `${flyoutPos.left}px`,
          }}
          className={`hidden md:block fixed z-50 max-h-[calc(100vh-32px)] bg-white dark:bg-[#2c2c2c] rounded-[22px] border border-slate-200/90 dark:border-white/10 shadow-[0_20px_48px_-14px_rgba(15,23,42,0.16),0_4px_12px_-4px_rgba(15,23,42,0.06)] dark:shadow-[0_24px_56px_-12px_rgba(0,0,0,0.7)] p-2 cirrus-popover-in ${
            useTwoCols ? 'w-[448px]' : 'w-[248px]'
          }`}
        >
          {/* Pointer arrow rooted directly to the clicked category */}
          <div
            style={{ top: `${flyoutPos.arrowTop - 7}px` }}
            className="absolute -left-[7px] w-3.5 h-3.5 bg-white dark:bg-[#2c2c2c] border-l border-b border-slate-200/90 dark:border-white/10 rotate-45 rounded-bl-[4px]"
          />

          <div
            className={`relative z-10 grid gap-1 max-h-[calc(100vh-48px)] overflow-y-auto ${
              useTwoCols ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {activePopoverCategory.items.map((item, itemIdx) => {
              const subActive = item.matchIds
                ? item.matchIds.includes(activeMenu)
                : activeMenu === item.id

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSubItemClick(activePopoverCategoryIndex, item, itemIdx)}
                  className={`group flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-all duration-150 cursor-pointer ${
                    subActive
                      ? 'bg-slate-900 dark:bg-[#3d3d3d] text-white shadow-sm dark:ring-1 dark:ring-white/12'
                      : 'text-slate-700 dark:text-neutral-300 hover:bg-slate-100/85 dark:hover:bg-[#363636] hover:text-slate-900 dark:hover:text-white hover:translate-x-0.5'
                  }`}
                >
                  <span
                    className={`relative w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${
                      subActive
                        ? 'bg-white/15 dark:bg-[#0d99ff]/18 text-white dark:text-[#0d99ff]'
                        : 'bg-slate-100/80 dark:bg-[#363636] text-slate-700 dark:text-neutral-300 group-hover:bg-white dark:group-hover:bg-[#444444] group-hover:text-slate-900 dark:group-hover:text-white'
                    }`}
                  >
                    <SubIcon name={item.icon} size={17} />
                    {item.badge && (
                      <span className="absolute -top-1 -right-1 bg-emerald-500 text-white text-[8px] font-black px-1 py-0.5 rounded-full ring-2 ring-white dark:ring-[#2c2c2c] leading-none">
                        {item.badge}
                      </span>
                    )}
                  </span>

                  <span
                    className={`text-[13px] font-semibold truncate flex-1 ${
                      subActive ? 'text-white' : 'text-slate-800 dark:text-neutral-200'
                    }`}
                  >
                    {item.label}
                  </span>

                  {item.tag && (
                    <span
                      className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wider shrink-0 ${
                        subActive
                          ? 'bg-white/20 dark:bg-[#0d99ff]/20 text-white dark:text-[#52b8ff]'
                          : 'bg-slate-100 dark:bg-[#383838] text-slate-600 dark:text-neutral-300'
                      }`}
                    >
                      {item.tag}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar + Grid Menu Sheet (Android, iOS, Mobile Web) */}
      <MobileBottomNav
        portalKey="admin"
        portalTitle="Menu Admin"
        portalSubtitle="SMP Budi Mulia Jakarta"
        menuBadge={pendingPengajuanCount > 0 ? (pendingPengajuanCount > 99 ? '99+' : pendingPengajuanCount) : null}
        onLogout={handleLogout}
        primaryTabs={[
          {
            id: 'dashboard',
            label: 'Beranda',
            icon: 'home',
            isActive: activeMenu === 'dashboard',
            onClick: () => onNavigate('dashboard', { categoryIndex: 0 }),
          },
          {
            id: 'manajemen_akun',
            label: 'Akun',
            icon: 'users',
            isActive: activeMenu === 'manajemen_akun',
            onClick: () => onNavigate('manajemen_akun', { categoryIndex: 1, itemIndex: 0 }),
          },
          {
            id: 'presensi_qr',
            label: 'Presensi',
            icon: 'qr',
            isActive: activeMenu === 'presensi_qr',
            onClick: () => onNavigate('presensi_qr', { categoryIndex: 2, itemIndex: 0 }),
          },
          {
            id: 'leger_nilai',
            label: 'Akademik',
            icon: 'chart-bar',
            isActive: activeMenu === 'leger_nilai',
            onClick: () => onNavigate('leger_nilai', { categoryIndex: 4, itemIndex: 0 }),
          },
        ]}
        menuCategories={categories
          .filter((c) => !c.directMenuId && c.items && c.items.length > 0)
          .map((cat, catIdx) => ({
            id: cat.id,
            label: cat.label,
            items: cat.items.map((item, itemIdx) => ({
              id: item.id,
              label: item.label,
              icon: item.icon,
              badge: item.badge || null,
              isActive: item.matchIds ? item.matchIds.includes(activeMenu) : activeMenu === item.id,
              onClick: () => handleSubItemClick(catIdx + 1, item, itemIdx),
            })),
          }))}
      />
    </>
  )
}
