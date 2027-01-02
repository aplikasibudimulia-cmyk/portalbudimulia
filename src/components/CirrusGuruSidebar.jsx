import { useState, useEffect, useRef } from 'react'
import { Capacitor } from '@capacitor/core'
import {
  Grid,
  Users,
  CalendarEvent,
  Wallet,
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
  Folder,
  LayoutTemplate,
  ClipboardList,
  Settings,
  Font,
  Expand,
  Shrink,
  LogOut,
  ChevronRight,
  ChevronLeft,
  Close,
  User,
  Key,
  Reload,
  Check,
} from '@coolicons/react'
import ThemeModeToggle, { useThemeMode } from './ThemeModeToggle'
import MobileBottomNav from './MobileBottomNav'

const ICON_MAP = {
  users: Users,
  check: Check,
  grid: LayoutBento,
  'chart-bar': ChartBarVertical,
  'book-open': BookOpen,
  book: Book,
  star: Star,
  calendar: CalendarEvent,
  clipboard: ClipboardList,
  wallet: Wallet,
  database: Database,
  qr: QrCode,
  clock: Clock,
  file: File,
  news: Newspaper,
  bell: Bell,
  folder: Folder,
  award: Award,
  shield: Shield,
  'shield-check': ShieldCheck,
  pen: Pencil,
  sliders: Slider1,
  pie: ChartPie,
  'plus-circle': CirclePlus,
  chat: ChatCircle,
  trophy: Trophy,
  flag: Flag,
  layout: LayoutTemplate,
  user: User,
  key: Key,
  activity: Activity,
  cog: Settings,
  type: Font,
  maximize: Expand,
  minimize: Shrink,
  sync: Reload,
}

const SubIcon = ({ name, size = 17 }) => {
  const IconComp = ICON_MAP[name] || File
  return <IconComp size={size} strokeWidth={1.65} className="shrink-0" />
}

export default function CirrusGuruSidebar({
  session,
  fitur,
  activeMenu,
  setActiveMenu,
  sidebarCollapsed,
  setSidebarCollapsed,
  sidebarOpen,
  closeSidebar,
  menuTypes = [],
  isAdminUser,
  isKurikulumUser,
  canAccessRapor,
  canAccessEkskul,
  canAccessCbt,
  showCalendarGuru,
  showTabunganWaliKelas,
  showKasKelasWaliKelas = true,
  currentFont,
  cycleFont,
  isNativeFullScreen,
  hideSidebar,
  toggleAppFullScreen,
  handleSyncDataGuru,
  isSyncing,
  unreadNotifCount = 0,
  setShowNotifPanel,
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

  const isBKRole = session?.roles?.some(
    (r) => r.nama?.toLowerCase() === 'bk' || r.nama?.toLowerCase().includes('bimbingan')
  )
  const isAdminRole = session?.roles?.some(
    (r) => r.nama?.toLowerCase() === 'admin' || r.nama?.toLowerCase().includes('admin')
  )

  const akademikItems = [
    fitur.has('lihat_data_siswa') && session.kelas?.length > 0 && {
      id: 'siswa_wali',
      label: 'Siswa Wali Kelas',
      icon: 'users',
    },
    session.kelas?.length > 0 && {
      id: 'presensi_kelas',
      label: 'Presensi Kelas',
      icon: 'check',
    },
    fitur.has('lihat_data_siswa') && session.kelas?.length > 0 && {
      id: 'pengacak_duduk',
      label: 'Pengacak Tempat Duduk',
      icon: 'grid',
    },
    (fitur.has('lihat_data_siswa') || isAdminUser) && {
      id: 'siswa_mapel',
      label: 'Siswa Mapel',
      icon: 'users',
    },
    (fitur.has('input_nilai') || isAdminUser) && {
      id: 'input_nilai',
      label: 'Input Nilai',
      icon: 'chart-bar',
    },
    isKurikulumUser && {
      id: 'leger_nilai',
      label: 'Leger Nilai',
      icon: 'chart-bar',
    },
    isKurikulumUser && {
      id: 'master_leger',
      label: 'Master Leger',
      icon: 'chart-bar',
    },
    canAccessRapor && {
      id: 'rapor_siswa',
      label: 'Rapor Siswa',
      icon: 'book-open',
    },
    canAccessEkskul && {
      id: 'ekskul_nilai',
      label: 'Nilai Ekstrakurikuler',
      icon: 'star',
    },
    (showCalendarGuru || fitur.has('kelola_kalender_akademik')) && {
      id: 'program_sekolah',
      label: 'Program Sekolah',
      icon: 'clipboard',
    },
    { id: 'jadwal_pelajaran', label: 'Jadwal Pelajaran', icon: 'calendar' },
    { id: 'jurnal_mengajar', label: 'Jurnal Mengajar', icon: 'book' },
    fitur.has('akses_denah_kehadiran') && {
      id: 'denah_kehadiran',
      label: 'Denah Kehadiran',
      icon: 'grid',
    },
    (isAdminUser ||
      (showTabunganWaliKelas !== false &&
        (fitur.has('kelola_presensi_sekolah') || session.kelas?.length > 0))) && {
      id: 'tabungan_siswa',
      label: 'Tabungan Siswa',
      icon: 'wallet',
    },
    (isAdminUser ||
      (showKasKelasWaliKelas !== false &&
        (fitur.has('kelola_presensi_sekolah') || session.kelas?.length > 0))) && {
      id: 'kas_kelas',
      label: 'Kas Kelas',
      icon: 'wallet',
    },
  ].filter(Boolean)

  const cbtItems = canAccessCbt
    ? [
        { id: 'cbt_bank_soal', label: 'Bank Soal CBT', icon: 'database' },
        {
          id: 'cbt_sesi',
          label: 'Jadwal & Sesi Ujian',
          icon: 'calendar',
          matchIds: ['cbt_sesi', 'cbt_pengawas'],
        },
      ]
    : []

  const kehadiranItems = [
    fitur.has('kelola_presensi_sekolah') && {
      id: 'data_presensi_siswa',
      label: 'Data Presensi Siswa',
      icon: 'file',
    },
    fitur.has('kelola_presensi_sekolah') && {
      id: 'laporan_keterlambatan',
      label: 'Laporan Keterlambatan',
      icon: 'clock',
    },
    fitur.has('akses_presensi_qr') && {
      id: 'presensi_qr',
      label: 'Presensi QR Code',
      icon: 'qr',
    },
  ].filter(Boolean)

  const kesiswaanItems = [
    fitur.has('lihat_tata_tertib') && { id: 'tata_tertib', label: 'Tata Tertib', icon: 'file' },
    fitur.has('lihat_katalog_poin') && { id: 'katalog_poin', label: 'Katalog Poin', icon: 'award' },
    fitur.has('lihat_tahap_pembinaan') && {
      id: 'tahap_pembinaan',
      label: 'Tahap Pembinaan',
      icon: 'shield',
    },
    fitur.has('catat_poin') && { id: 'catat_poin', label: 'Catat Poin', icon: 'award' },
    fitur.has('kelola_poin_siswa') && {
      id: 'pengaturan_poin',
      label: 'Pengaturan Poin',
      icon: 'sliders',
    },
    fitur.has('akses_rekap_poin') && {
      id: 'rekap_poin',
      label: 'Rekap & Analitik Poin',
      icon: 'pie',
    },
    (fitur.has('kelola_pengajuan_poin') || fitur.has('lihat_pengajuan_poin')) && {
      id: 'pengajuan_poin',
      label: 'Pengajuan Poin',
      icon: 'plus-circle',
    },
    (fitur.has('kelola_tantangan_harian') || isAdminRole) && {
      id: 'tantangan_harian',
      label: 'Tantangan Harian',
      tag: 'Quest',
      icon: 'trophy',
    },
    isBKRole && { id: 'konsultasi_bk', label: 'Konsultasi BK', icon: 'chat' },
    (fitur.has('kelola_prestasi_lomba') || isAdminRole) && {
      id: 'prestasi_siswa',
      label: 'Prestasi & Lomba',
      icon: 'trophy',
    },
    (fitur.has('pendamping_lomba') || isAdminUser || isAdminRole) && {
      id: 'pendamping_lomba',
      label: 'Pendamping Lomba',
      icon: 'flag',
    },
  ].filter(Boolean)

  const informasiItems = [
    {
      id: 'ebm_form',
      label: 'eBudiMulia Form',
      tag: 'Baru',
      icon: 'clipboard',
    },
    fitur.has('kelola_berita_sekolah') && {
      id: 'berita_sekolah',
      label: 'Berita Sekolah',
      icon: 'news',
    },
    fitur.has('kirim_notifikasi_siswa') && {
      id: 'notifikasi',
      label: 'Notifikasi Siswa',
      icon: 'bell',
    },
    ...((fitur.has('lihat_dokumen') || fitur.has('kelola_pengumuman'))
      ? menuTypes.map((t) => ({ id: t.id, label: t.nama, icon: 'folder' }))
      : []),
    (fitur.has('upload_dokumen_guru') || fitur.has('kelola_dokumen_guru')) && {
      id: 'dokumen_guru',
      label: 'Dokumen Guru',
      icon: 'file',
    },
    fitur.has('akses_dashboard_eksekutif') && {
      id: 'dashboard_eksekutif',
      label: 'Dashboard Eksekutif',
      icon: 'layout',
    },
    fitur.has('akses_pengumuman_resmi_kepsek') && {
      id: 'pengumuman_resmi_kepsek',
      label: 'Pengumuman Resmi',
      icon: 'shield-check',
    },
  ].filter(Boolean)

  const akunSistemItems = [
    { id: 'profil', label: 'Profil Saya', icon: 'user' },
    { id: 'password', label: 'Ubah Sandi', icon: 'key' },
    fitur.has('kelola_akun_pengguna') && {
      id: 'manajemen_akun',
      label: 'Manajemen Akun',
      icon: 'users',
    },
    fitur.has('kelola_role_akses') && {
      id: 'manajemen_role',
      label: 'Manajemen Role',
      icon: 'shield',
    },
    fitur.has('lihat_log_aktivitas') && {
      id: 'log_aktivitas',
      label: 'Log Aktivitas',
      icon: 'activity',
    },
    fitur.has('kelola_konfigurasi_sistem') && {
      id: 'konfigurasi',
      label: 'Pengaturan Sistem',
      icon: 'cog',
    },
    {
      id: '__action_notif',
      label: unreadNotifCount > 0 ? `Notifikasi (${unreadNotifCount})` : 'Notifikasi',
      icon: 'bell',
      isAction: true,
      onAction: () => {
        setOpenCategoryId(null)
        setShowNotifPanel(true)
      },
    },
    {
      id: '__action_sync',
      label: isSyncing ? 'Menyinkronkan...' : 'Sinkronkan Data',
      icon: 'sync',
      isAction: true,
      onAction: handleSyncDataGuru,
    },
    {
      id: '__action_font',
      label: `Font: ${fontLabel}`,
      icon: 'type',
      isAction: true,
      onAction: cycleFont,
    },
    !Capacitor.isNativePlatform() && {
      id: '__action_fullscreen',
      label: isNativeFullScreen && !hideSidebar ? 'Keluar Layar Penuh' : 'Layar Penuh',
      icon: isNativeFullScreen && !hideSidebar ? 'minimize' : 'maximize',
      isAction: true,
      onAction: toggleAppFullScreen,
    },
  ].filter(Boolean)

  const categories = [
    {
      id: 'dashboard',
      label: 'Beranda',
      directMenuId: 'dashboard',
      Icon: Grid,
      items: [],
    },
    akademikItems.length > 0 && {
      id: 'akademik',
      label: 'Akademik & Kelas',
      Icon: Book,
      items: akademikItems,
    },
    cbtItems.length > 0 && {
      id: 'cbt',
      label: 'Penilaian CBT',
      Icon: Database,
      items: cbtItems,
    },
    kehadiranItems.length > 0 && {
      id: 'kehadiran',
      label: 'Kehadiran & Presensi',
      Icon: QrCode,
      items: kehadiranItems,
    },
    kesiswaanItems.length > 0 && {
      id: 'kesiswaan',
      label: 'Kesiswaan & BK',
      Icon: ShieldCheck,
      items: kesiswaanItems,
    },
    informasiItems.length > 0 && {
      id: 'informasi',
      label: 'Informasi & Dokumen',
      Icon: File,
      items: informasiItems,
    },
    {
      id: 'akun_tampilan',
      label: 'Akun & Tampilan',
      badge: unreadNotifCount > 0 ? (unreadNotifCount > 99 ? '99+' : unreadNotifCount) : null,
      Icon: Settings,
      items: akunSistemItems,
    },
  ].filter(Boolean)

  const isCategoryActive = (cat) => {
    if (cat.directMenuId) return activeMenu === cat.directMenuId
    return cat.items.some((item) =>
      item.matchIds ? item.matchIds.includes(activeMenu) : item.id === activeMenu
    )
  }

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

  const handleCategoryClick = (cat, e) => {
    if (cat.directMenuId) {
      setOpenCategoryId(null)
      setActiveMenu(cat.directMenuId)
      closeSidebar()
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

  const handleSubItemClick = (item) => {
    if (item.isAction && item.onAction) {
      item.onAction()
      return
    }
    setOpenCategoryId(null)
    setActiveMenu(item.id)
    closeSidebar()
  }

  const activePopoverCategory = categories.find((c) => c.id === openCategoryId) || null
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
                  Guru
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
                  onClick={(e) => handleCategoryClick(cat, e)}
                  className={`w-full flex items-center rounded-2xl text-left transition-all duration-200 cursor-pointer gap-3 px-1.5 py-1.5 ${
                    active
                      ? 'bg-slate-900 dark:bg-[#383838] text-white shadow-[0_8px_20px_-6px_rgba(15,23,42,0.28)] dark:shadow-[0_8px_20px_-6px_rgba(0,0,0,0.45)] dark:ring-1 dark:ring-white/12'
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
                      <span className="absolute -top-1 -right-1 bg-rose-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full ring-2 ring-white dark:ring-[#252525] leading-none">
                        {cat.badge}
                      </span>
                    )}
                  </div>

                  <span
                    style={{ '--i': catIndex + 1 }}
                    className={`cirrus-sb-label text-[13px] font-semibold leading-tight flex-1 ${
                      active ? 'text-white' : 'text-slate-800 dark:text-neutral-200'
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

                {sidebarCollapsed && !openCategoryId && (
                  <div className="cirrus-sb-tooltip hidden md:flex items-center fixed left-[96px] -mt-9 z-50 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-[#383838] text-white text-xs font-semibold shadow-lg dark:ring-1 dark:ring-white/12 whitespace-nowrap">
                    {cat.label}
                  </div>
                )}

                {/* Mobile Smooth Accordion */}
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
                              onClick={() => handleSubItemClick(item)}
                              className={`cirrus-mobile-subitem w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-semibold cursor-pointer active:scale-[0.98] ${
                                subActive
                                  ? 'bg-slate-900 dark:bg-[#383838] text-white shadow-xs dark:ring-1 dark:ring-white/12'
                                  : 'text-slate-700 dark:text-neutral-300 hover:bg-slate-100/90 dark:hover:bg-[#303030] hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              <span
                                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                  subActive
                                    ? 'bg-white/15 dark:bg-[#0d99ff]/18 text-white dark:text-[#0d99ff]'
                                    : 'bg-slate-100/80 dark:bg-[#303030] text-slate-700 dark:text-neutral-300'
                                }`}
                              >
                                <SubIcon name={item.icon} size={15} />
                              </span>
                              <span className="truncate">{item.label}</span>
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

        {/* Clean Footer: Profile + Theme Switch + Logout */}
        <div className="p-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] border-t border-slate-100 dark:border-white/8 bg-transparent shrink-0 overflow-hidden space-y-2">
          <button
            type="button"
            onClick={() => {
              setActiveMenu('profil')
              closeSidebar()
            }}
            title="Profil Saya"
            className={`w-full flex items-center gap-2.5 p-1.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-slate-50/70 dark:bg-[#2c2c2c] hover:bg-slate-100 dark:hover:bg-[#343434] transition-all cursor-pointer ${
              sidebarCollapsed ? 'md:justify-center' : ''
            }`}
          >
            <div className="w-8 h-8 rounded-xl bg-slate-200 dark:bg-[#383838] text-slate-700 dark:text-neutral-200 font-bold flex items-center justify-center shrink-0 overflow-hidden text-xs">
              {session.foto_url ? (
                <img src={session.foto_url} alt="Profile" className="w-full h-full object-cover" />
              ) : (
                session.nama_guru?.charAt(0) || 'G'
              )}
            </div>
            <div style={{ '--i': categories.length + 1 }} className="cirrus-sb-label text-left min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 dark:text-neutral-100 truncate leading-tight">
                {session.nama_guru}
              </p>
              <p className="text-[10px] font-medium text-slate-400 dark:text-neutral-500 truncate mt-0.5">
                {session.roles?.map((r) => r.nama).join(', ') || 'Guru'}
              </p>
            </div>
          </button>

          <div
            className={`flex items-center justify-between px-2 py-0.5 ${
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
          <div
            style={{ top: `${flyoutPos.arrowTop - 7}px` }}
            className="absolute -left-[7px] w-3.5 h-3.5 bg-white dark:bg-[#2c2c2c] border-l border-b border-slate-200/90 dark:border-white/10 rotate-45 rounded-bl-[4px]"
          />

          <div
            className={`relative z-10 grid gap-1 max-h-[calc(100vh-48px)] overflow-y-auto ${
              useTwoCols ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {activePopoverCategory.items.map((item) => {
              const subActive = item.matchIds
                ? item.matchIds.includes(activeMenu)
                : activeMenu === item.id

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSubItemClick(item)}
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
                  </span>
                  <span
                    className={`text-[13px] font-semibold truncate flex-1 ${
                      subActive ? 'text-white' : 'text-slate-800 dark:text-neutral-200'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar + Grid Menu Sheet (Android, iOS, Mobile Web) */}
      {(() => {
        const presensiTab = session?.kelas?.length > 0
          ? { id: 'presensi_kelas', label: 'Presensi', icon: 'check' }
          : fitur.has('kelola_presensi_sekolah')
          ? { id: 'data_presensi_siswa', label: 'Presensi', icon: 'qr' }
          : fitur.has('akses_presensi_qr')
          ? { id: 'presensi_qr', label: 'Presensi', icon: 'qr' }
          : { id: 'jurnal_mengajar', label: 'Jurnal', icon: 'book' }

        const nilaiTab = (fitur.has('input_nilai') || isAdminUser)
          ? { id: 'input_nilai', label: 'Nilai', icon: 'chart-bar' }
          : isKurikulumUser
          ? { id: 'leger_nilai', label: 'Leger', icon: 'chart-bar' }
          : fitur.has('catat_poin')
          ? { id: 'catat_poin', label: 'Poin', icon: 'award' }
          : { id: 'profil', label: 'Profil', icon: 'user' }

        const primaryTabs = [
          {
            id: 'dashboard',
            label: 'Beranda',
            icon: 'home',
            isActive: activeMenu === 'dashboard',
            onClick: () => setActiveMenu('dashboard'),
          },
          {
            ...presensiTab,
            isActive: activeMenu === presensiTab.id,
            onClick: () => setActiveMenu(presensiTab.id),
          },
          {
            ...nilaiTab,
            isActive: activeMenu === nilaiTab.id,
            onClick: () => setActiveMenu(nilaiTab.id),
          },
          {
            id: 'jadwal_pelajaran',
            label: 'Jadwal',
            icon: 'calendar',
            isActive: activeMenu === 'jadwal_pelajaran',
            onClick: () => setActiveMenu('jadwal_pelajaran'),
          },
        ]

        return (
          <MobileBottomNav
            portalKey="guru"
            portalTitle="Menu Guru & Staff"
            portalSubtitle={session?.nama_guru || 'SMP Budi Mulia Jakarta'}
            onLogout={handleLogout}
            primaryTabs={primaryTabs}
            menuCategories={categories
              .filter((c) => !c.directMenuId && c.items && c.items.length > 0)
              .map((cat) => ({
                id: cat.id,
                label: cat.label,
                items: cat.items.map((item) => ({
                  id: item.id,
                  label: item.label,
                  icon: item.icon,
                  isActive: item.matchIds ? item.matchIds.includes(activeMenu) : activeMenu === item.id,
                  onClick: () => handleSubItemClick(item),
                })),
              }))}
          />
        )
      })()}
    </>
  )
}
