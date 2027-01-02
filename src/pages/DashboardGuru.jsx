import React, { useState, useEffect, useRef, useMemo, useCallback, lazy, Suspense } from 'react'
import { Capacitor } from '@capacitor/core'
import { lazyRetry } from '../utils/lazyRetry'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { logActivity } from '../utils/logger'
import { useConfirm } from '../utils/useConfirm'
import { initNativePushNotifications } from '../utils/pushNotif'
import GuruDashboardBerita from '../components/GuruDashboardBerita'
import CollapsibleSection from '../components/CollapsibleSection'
import GuruDashboardPoinWidget from '../components/GuruDashboardPoinWidget'
import GuruSiswaDetailModal from '../components/GuruSiswaDetailModal'
import ExportKontakModal from '../components/ExportKontakModal'
import ThemeModeToggle, { useThemeMode } from '../components/ThemeModeToggle'
import CirrusGuruSidebar from '../components/CirrusGuruSidebar'
import BrandLoadingScreen from '../components/BrandLoadingScreen'
import { getTodayWIB, getCurrentTimeWIB, getCurrentTimeSecondsWIB, getDayNameWIB } from '../utils/dateUtils'
import { sortKelasList, fetchHiddenKelasSet, isHiddenKelas } from '../utils/kelasHelper'

const lazySection = (loader) => {
  const Comp = lazyRetry(loader)
  return function LazyGuruSection(props) {
    return (
      <Suspense fallback={
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
          <div className="w-8 h-8 border-3 border-slate-200 border-t-indigo-600 rounded-full animate-spin" />
          <span className="text-xs font-semibold">Memuat menu...</span>
        </div>
      }>
        <Comp {...props} />
      </Suspense>
    )
  }
}

const PiketDashboardSection = lazySection(() => import('../components/PiketDashboardSection'))
const DataPresensiSiswaSection = lazySection(() => import('../components/DataPresensiSiswaSection'))
const PresensiMatriksRekapSection = lazySection(() => import('../components/PresensiMatriksRekapSection'))
const TabunganSiswaSection = lazySection(() => import('../components/TabunganSiswaSection'))
const KasKelasSection = lazySection(() => import('../components/KasKelasSection'))
const NilaiGuruSection = lazySection(() => import('../components/NilaiGuruSection'))
const LegerNilaiKurikulumSection = lazySection(() => import('../components/LegerNilaiKurikulumSection'))
const MasterLegerSection = lazySection(() => import('../components/MasterLegerSection'))
const RaporSiswaSection = lazySection(() => import('../components/RaporSiswaSection'))
const AdminEkskulSection = lazySection(() => import('../components/AdminEkskulSection'))
const AdminTataTertibSection = lazySection(() => import('../components/AdminTataTertibSection'))
const AdminKatalogPoinSection = lazySection(() => import('../components/AdminKatalogPoinSection'))
const AdminTahapPembinaanSection = lazySection(() => import('../components/AdminTahapPembinaanSection'))
const AdminCatatPoinSection = lazySection(() => import('../components/AdminCatatPoinSection'))
const AdminPengaturanPoinSection = lazySection(() => import('../components/AdminPengaturanPoinSection'))
const ProgramSekolahSection = lazySection(() => import('../components/ProgramSekolahSection'))
const RekapPoinSiswaSection = lazySection(() => import('../components/RekapPoinSiswaSection'))
const DenahKehadiranSection = lazySection(() => import('../components/DenahKehadiranSection'))
const PengumumanResmiSection = lazySection(() => import('../components/PengumumanResmiSection'))
const DashboardEksekutifSection = lazySection(() => import('../components/DashboardEksekutifSection'))
const AdminManajemenAkunSection = lazySection(() => import('../components/AdminManajemenAkunSection'))
const AdminRoleSection = lazySection(() => import('../components/AdminRoleSection'))
const AdminActivityLogSection = lazySection(() => import('../components/AdminActivityLogSection'))
const AdminBeritaSection = lazySection(() => import('../components/AdminBeritaSection'))
const AdminNotifikasiSection = lazySection(() => import('../components/AdminNotifikasiSection'))
const AdminPresensiConfigSection = lazySection(() => import('../components/AdminPresensiConfigSection'))
const AdminSemesterSection = lazySection(() => import('../components/AdminSemesterSection'))
const AdminBerandaConfigSection = lazySection(() => import('../components/AdminBerandaConfigSection'))
const AdminPersonalisasiSection = lazySection(() => import('../components/AdminPersonalisasiSection'))
const GuruDokumenSection = lazySection(() => import('../components/GuruDokumenSection'))
const AdminTantanganHarianSection = lazySection(() => import('../components/quests/AdminTantanganHarianSection'))
const GuruBKKonsultasiSection = lazySection(() => import('../components/GuruBKKonsultasiSection'))
const BKDashboardSection = lazySection(() => import('../components/BKDashboardSection'))
const SiswaJadwalSection = lazySection(() => import('../components/SiswaJadwalSection'))
const PengacakTempatDudukSection = lazySection(() => import('../components/PengacakTempatDudukSection'))
const JurnalMengajarSection = lazySection(() => import('../components/JurnalMengajarSection'))
const LaporanKeterlambatanSection = lazySection(() => import('../components/LaporanKeterlambatanSection'))
const AdminPengajuanPoinSection = lazySection(() => import('../components/AdminPengajuanPoinSection'))
const AdminPrestasiSection = lazySection(() => import('../components/AdminPrestasiSection'))
const PendampingLombaSection = lazySection(() => import('../components/PendampingLombaSection'))
const CbtBankSoalGuruSection = lazySection(() => import('../components/cbt/CbtBankSoalGuruSection'))
const CbtSesiUjianGuruSection = lazySection(() => import('../components/cbt/CbtSesiUjianGuruSection'))
const EbmFormManagerSection = lazySection(() => import('../components/forms/EbmFormManagerSection'))
const EbmFormDashboardCard = lazySection(() => import('../components/forms/EbmFormDashboardCard'))
const CbtMonitorPengawasSection = lazySection(() => import('../components/cbt/CbtMonitorPengawasSection'))

const UPLOAD_PRESET = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET
const CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME

const IconDashboard = () => <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="7" height="9"></rect><rect x="14" y="3" width="7" height="5"></rect><rect x="14" y="12" width="7" height="9"></rect><rect x="3" y="16" width="7" height="5"></rect></svg>
const IconUsers = () => <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
const IconKey = () => <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"></path></svg>
const IconLogout = () => <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
const IconFile = () => <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>
const IconUser = () => <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
const IconNilai = () => <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" ry="1" /><path d="M9 12h6M9 16h4" /></svg>

const Toggle = ({ value, onChange, disabled, colorOn = 'bg-green-500' }) => (
  <button onClick={() => onChange(!value)} disabled={disabled}
    className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-200 focus:outline-none ${value ? colorOn : 'bg-slate-300'} ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
    <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${value ? 'translate-x-6' : 'translate-x-1'}`} />
  </button>
)

const StudentAvatar = ({ student, fotos, className }) => {
  const DEFAULT_AVATAR = `https://ui-avatars.com/api/?name=${encodeURIComponent(student.nama_lengkap)}&background=eff6ff&color=2563eb&size=150`
  const sPhoto = fotos?.find(f => f.nisn === student.nisn)?.cloudinary_url || DEFAULT_AVATAR

  const [imgSrc, setImgSrc] = useState(sPhoto)

  useEffect(() => {
    setImgSrc(sPhoto)
  }, [sPhoto])

  return (
    <img
      src={imgSrc}
      alt={student.nama_lengkap}
      className={className}
      onError={() => {
        if (imgSrc !== DEFAULT_AVATAR) {
          setImgSrc(DEFAULT_AVATAR)
        }
      }}
    />
  )
}

function GuruAnnouncementSection({ type, students, fitur, fotos, onRefresh }) {
  const clientId = useRef(Math.random().toString(36).substring(7)).current;
  const broadcastChannelRef = useRef(null)
  const manualUploadRef = useRef(null)
  const [targetUploadNisn, setTargetUploadNisn] = useState(null)
  const handleManualUpload = () => {}
  const [showInfo, setShowInfo] = useState(false)
  const [files, setFiles] = useState(new Set())
  const [fileUrls, setFileUrls] = useState({})
  const [fileNames, setFileNames] = useState({})
  const [fileAccess, setFileAccess] = useState({})
  const [search, setSearch] = useState('')
  const [classFilter, setClassFilter] = useState('all')
  const [fileReqs, setFileReqs] = useState({})
  const [actualKodes, setActualKodes] = useState({})
  const [activityLogs, setActivityLogs] = useState([])
  const [toggling, setToggling] = useState(null)
  const [previewPdf, setPreviewPdf] = useState(null)
  const [isGlobalAdmin, setIsGlobalAdmin] = useState(fitur.has('kelola_pengumuman'))
  const { requestConfirm, ConfirmModalComponent } = useConfirm()

  useEffect(() => {
    if (previewPdf) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = 'unset'
    }
    return () => { document.body.style.overflow = 'unset' }
  }, [previewPdf])

  const canKelola = fitur.has('kelola_pengumuman')
  const canLihat = fitur.has('lihat_dokumen')

  // Filter students based on roles
  const session = JSON.parse(localStorage.getItem('guru_session') || '{}')
  const allowedClasses = canKelola ? null : (session.kelas || []).map(k => k.kelas)
  const displayStudents = allowedClasses ? students.filter(s => allowedClasses.includes(s.kelas)) : students

  const uniqueClasses = sortKelasList([...new Set(displayStudents.map(s => s.kelas).filter(Boolean))])

  useEffect(() => {
    fetchFiles()
    fetchActivityLogs()

    // Supabase Realtime — menggantikan polling setInterval 2 detik untuk activity_log
    const channel = supabase.channel(`guru-activity-log-${type.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'activity_log' },
        (payload) => {
          // Hanya refresh jika log baru/terhapus terkait dengan dokumen ini
          const detail = payload.new?.detail || payload.old?.detail || ''
          if (detail.includes(type.nama)) {
            fetchActivityLogs()
          }
        }
      )
      .subscribe()
    // Listener untuk sync realtime antar perangkat admin/guru
    broadcastChannelRef.current = supabase.channel('dashboard-updates-all')
      .on('broadcast', { event: 'berkas_updated' }, (payload) => {
        if (payload.payload && payload.payload.senderId === clientId) return;
        console.log('[REALTIME SYNC] Berkas updated by other user, refetching...')
        fetchFiles()
      })
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
      if (broadcastChannelRef.current) supabase.removeChannel(broadcastChannelRef.current)
    }
  }, [type.id])

  const fetchActivityLogs = async () => {
    const { data } = await supabase.from('activity_log')
      .select('*')
      .eq('aksi', 'Unduh Dokumen')
      .ilike('detail', `%${type.nama}%`)
    setActivityLogs(data || [])
  }

  const fetchFiles = async () => {
    const { data } = await supabase.from('berkas_pengumuman')
      .select('kode_siswa, file_name, file_url, is_accessible, persyaratan_terpenuhi')
      .eq('kode_jenis', type.dokumen_kode_jenis || type.kode_jenis)
    
    if (!data || data.length === 0) {
      setFiles(new Set()); setFileUrls({}); setFileNames({}); setFileAccess({}); setFileReqs({}); setActualKodes({});
      return;
    }
    
    const kodes = data.map(d => d.kode_siswa);
    const enrData = [];
    
    // Batch processing for Guru (might have more students)
    for (let i = 0; i < kodes.length; i += 100) {
      const batch = kodes.slice(i, i + 100);
      const { data: eKode } = await supabase.from('enrollment').select('kode, nisn').in('kode', batch);
      const { data: eNisn } = await supabase.from('enrollment').select('kode, nisn').in('nisn', batch);
      if (eKode) enrData.push(...eKode);
      if (eNisn) enrData.push(...eNisn);
    }
    
    const kodeToNisn = new Map(enrData.map(e => [String(e.kode), String(e.nisn)]));
    const nisnToKode = new Map(enrData.map(e => [String(e.nisn), String(e.kode)]));

    const filesSet = new Set();
    const urls = {};
    const names = {};
    const access = {};
    const reqs = {};
    const actKodes = {};
    
    data.forEach(f => {
      const fKodeStr = String(f.kode_siswa);
      const nisn = kodeToNisn.get(fKodeStr) || fKodeStr;
      const kode = nisnToKode.get(nisn) || fKodeStr;
      const strNisn = String(nisn);
      const strKode = String(kode);
      
      if (f.file_url && f.file_url !== '-') {
        filesSet.add(strNisn);
        filesSet.add(strKode);
        filesSet.add(fKodeStr);
        urls[strNisn] = f.file_url;
        urls[strKode] = f.file_url;
        urls[fKodeStr] = f.file_url;
      }
      names[strNisn] = f.file_name;
      names[strKode] = f.file_name;
      names[fKodeStr] = f.file_name;
      if (f.is_accessible !== undefined) {
        access[strNisn] = f.is_accessible;
        access[strKode] = f.is_accessible;
        access[fKodeStr] = f.is_accessible;
      }
      if (f.persyaratan_terpenuhi !== undefined) {
        reqs[strNisn] = f.persyaratan_terpenuhi || {};
        reqs[strKode] = f.persyaratan_terpenuhi || {};
        reqs[fKodeStr] = f.persyaratan_terpenuhi || {};
      }
      actKodes[strNisn] = f.kode_siswa;
      actKodes[strKode] = f.kode_siswa;
      actKodes[fKodeStr] = f.kode_siswa;
    });
    
    setFiles(filesSet);
    setFileUrls(urls);
    setFileNames(names);
    setFileAccess(access);
    setFileReqs(reqs);
    setActualKodes(actKodes);
  }

  const handleToggleReq = async (nisn, reqId) => {
    const student = students.find(s => String(s.nisn) === String(nisn));
    const defaultKode = student?.kode || nisn;
    const kode = actualKodes[nisn] || defaultKode;
    const currentReqs = fileReqs[nisn] || {}
    const newStatus = !currentReqs[reqId]
    const updatedReqs = { ...currentReqs, [reqId]: newStatus }

    setToggling(`${kode}_req_${reqId}`)

    const { error: upsertErr } = await supabase.from('berkas_pengumuman').upsert({
      kode_siswa: kode,
      kode_jenis: type.dokumen_kode_jenis || type.kode_jenis,
      persyaratan_terpenuhi: updatedReqs,
      file_name: fileNames[nisn] || '-',
      file_url: fileUrls[nisn] || '-'
    }, { onConflict: 'kode_siswa,kode_jenis' })

    if (upsertErr) {
      alert('Gagal: ' + upsertErr.message)
    } else {
      setFileReqs(prev => ({ ...prev, [nisn]: updatedReqs, [kode]: updatedReqs }))
    }

    if (broadcastChannelRef.current) { broadcastChannelRef.current.send({ type: 'broadcast', event: 'berkas_updated', payload: { kode_siswa: kode || 'all', senderId: clientId } }) }
    setToggling(null)
  }

  const handleMassToggleReq = async (reqId, targetStatus) => {
    const confirmed = await requestConfirm({
      title: targetStatus ? 'Centang Semua Syarat?' : 'Hapus Centang Semua?',
      message: `Anda yakin ingin ${targetStatus ? 'mencentang' : 'menghapus centang'} syarat ini untuk semua siswa yang tampil di bawah?`,
      confirmLabel: targetStatus ? 'Ya, Centang Semua' : 'Ya, Hapus Centang',
      confirmColor: targetStatus ? 'green' : 'red',
      icon: 'warning',
    })
    if (!confirmed) return
    const validStudents = filteredStudents.filter(s => s.nisn)
    if (validStudents.length === 0) return
    setToggling(`mass_req_${reqId}`)

    const upserts = validStudents.map(s => {
      const nisn = String(s.nisn);
      const kode = actualKodes[nisn] || s.kode || nisn;
      const currentReqs = fileReqs[nisn] || {}
      return {
        kode_siswa: kode,
        kode_jenis: type.dokumen_kode_jenis || type.kode_jenis,
        persyaratan_terpenuhi: { ...currentReqs, [reqId]: targetStatus },
        file_name: fileNames[nisn] || '-',
        file_url: fileUrls[nisn] || '-'
      }
    })

    const { error } = await supabase.from('berkas_pengumuman').upsert(upserts, { onConflict: 'kode_siswa,kode_jenis' })
    if (error) {
      alert('Gagal mengubah massal: ' + error.message)
    } else {
      const newReqs = {}
      for (const s of filteredStudents) {
        if (!files.has(s.nisn)) continue;
        newReqs[s.nisn] = { ...(fileReqs[s.nisn] || {}), [reqId]: targetStatus };
      }
      setFileReqs(prev => ({ ...prev, ...newReqs }))
    }
    if (broadcastChannelRef.current) { broadcastChannelRef.current.send({ type: 'broadcast', event: 'berkas_updated', payload: { kode_siswa: 'all', senderId: clientId } }) }
    setToggling(null)
  }

  const handleToggleFileAccess = async (kodeParam, fileName) => {
    const nisn = kodeParam; // the UI calls this with s.nisn
    const student = students.find(s => String(s.nisn) === String(nisn));
    const defaultKode = student?.kode || nisn;
    const kode = actualKodes[nisn] || defaultKode;
    const currentStatus = fileAccess[nisn]
    setToggling(nisn)
    const { error } = await supabase.from('berkas_pengumuman')
      .update({ is_accessible: !currentStatus })
      .match({ kode_siswa: kode, kode_jenis: type.dokumen_kode_jenis || type.kode_jenis })
    if (error) {
      alert('Gagal mengubah akses: ' + error.message)
    } else {
      setFileAccess(prev => ({ ...prev, [nisn]: !currentStatus }))
      const session = JSON.parse(localStorage.getItem('guru_session') || '{}')
      logActivity({
        userId: session.id,
        userRole: session.role || 'Guru',
        action: 'Toggle Akses File',
        details: `${!currentStatus ? 'Membuka' : 'Menutup'} akses dokumen ${fileName}`
      })
    }
    if (broadcastChannelRef.current) { broadcastChannelRef.current.send({ type: 'broadcast', event: 'berkas_updated', payload: { kode_siswa: kode || 'all', senderId: clientId } }) }
    setToggling(null)
  }

  const handlePreview = (student) => {
    const fileName = `${student.kode}${type.kode_jenis}.pdf`
    const url = fileUrls[fileName]
    if (!url) { alert('File tidak ditemukan untuk ' + student.nama_lengkap); return }
    setPreviewPdf({ url, student })
  }

  const handleResetStatusUnduh = async (nama_lengkap) => {
    const confirmed = await requestConfirm({
      title: 'Reset Status Unduh?',
      message: `Yakin ingin mereset status unduh untuk ${nama_lengkap}?`,
      confirmLabel: 'Reset',
      confirmColor: 'indigo',
      icon: 'warning',
    })
    if (!confirmed) return

    const { error } = await supabase.from('activity_log')
      .delete()
      .match({ aksi: 'Unduh Dokumen' })
      .ilike('detail', `%${type.nama}%`)
      .ilike('detail', `%${nama_lengkap}%`)

    if (error) {
      alert('Gagal mereset status: ' + error.message)
    } else {
      fetchActivityLogs()
      const session = JSON.parse(localStorage.getItem('guru_session') || '{}')
      logActivity({
        userId: session.id,
        userRole: session.role || 'Guru',
        action: 'Reset Status Unduh',
        details: `Mereset status unduh dokumen ${type.nama} untuk siswa ${nama_lengkap}.`
      })
    }
  }

  let filteredStudents = displayStudents
  if (classFilter !== 'all') filteredStudents = filteredStudents.filter(s => s.kelas === classFilter)
  if (search) {
    const query = search.toLowerCase()
    filteredStudents = filteredStudents.filter(s => s.nama_lengkap.toLowerCase().includes(query) || s.nisn.includes(query))
  }
  
  filteredStudents.sort((a, b) => (a.nama_lengkap || '').localeCompare(b.nama_lengkap || ''))

  return (
    <div className="animate-slide-up flex flex-col h-[calc(100vh-2rem)] md:h-[calc(100vh-3rem)]">
      {ConfirmModalComponent}
      <div className="mb-6 flex flex-col md:flex-row md:items-end justify-between gap-4 shrink-0 hidden">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">{type.nama}</h2>
          <p className="text-slate-500 text-sm mt-1">Kelola dokumen pengumuman untuk siswa Anda</p>
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col-reverse lg:flex-row gap-4">
        <div className="flex-1 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden flex flex-col min-h-[400px] lg:min-h-0 min-w-0">
          <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row gap-3 shrink-0">
            <div className="relative flex-1">
              <input type="text" placeholder="Cari nama atau NISN..." value={search} onChange={e => setSearch(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none" />
              <svg className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
            </div>
            <select value={classFilter} onChange={e => setClassFilter(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none">
              <option value="all">Semua Kelas</option>
              {uniqueClasses.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
          </div>

          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="sticky top-0 z-10 bg-slate-50 shadow-sm">
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[10px] uppercase tracking-wider">
                  <th className="px-5 py-3 font-semibold w-12 text-center">No</th>
                  <th className="px-5 py-3 font-semibold">Nama & NISN</th>
                  <th className="px-5 py-3 font-semibold text-center">Kelas</th>
                  <th className="px-5 py-3 font-semibold text-center w-24">Berkas</th>
                  {type.persyaratan && type.persyaratan.map(req => (
                    <th key={req.id} className="text-center px-2 py-2.5 w-20">
                      <div className="flex flex-col items-center gap-1">
                        <span className="max-w-[70px] truncate" title={req.nama}>{req.nama}</span>
                        {canKelola && (
                          <div className="flex gap-0.5 mt-1">
                            <button onClick={() => handleMassToggleReq(req.id, true)} disabled={toggling === `mass_req_${req.id}`}
                              className="text-[9px] bg-green-50 text-green-600 px-1 py-0.5 rounded border border-green-200 hover:bg-green-100 font-bold leading-none" title="Centang Semua">✓</button>
                            <button onClick={() => handleMassToggleReq(req.id, false)} disabled={toggling === `mass_req_${req.id}`}
                              className="text-[9px] bg-red-50 text-red-600 px-1 py-0.5 rounded border border-red-200 hover:bg-red-100 font-bold leading-none" title="Hapus Centang">✗</button>
                          </div>
                        )}
                      </div>
                    </th>
                  ))}
                  <th className="px-5 py-3 font-semibold text-center">Status Unduh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudents.length === 0 ? (
                  <tr><td colSpan="6" className="px-5 py-8 text-center text-slate-500">Tidak ada siswa yang cocok.</td></tr>
                ) : filteredStudents.map((s, idx) => {
                  const strNisn = String(s.nisn)
                  const strKode = s.kode ? String(s.kode) : ''
                  const hasFile = files.has(strNisn) || (strKode && files.has(strKode))
                  const isAccessible = fileAccess[strNisn] || (strKode && fileAccess[strKode])
                  const isToggling = toggling === strNisn

                  return (
                    <tr key={s.kode} className="group hover:bg-slate-50/50 bg-white">
                      <td className="px-5 py-3 text-center text-slate-500">{idx + 1}</td>
                      <td className="px-5 py-3">
                        <div className="font-semibold text-slate-800">{s.nama_lengkap}</div>
                        <div className="text-xs text-slate-500 mt-0.5 font-mono">{s.nisn}</div>
                      </td>
                      <td className="px-5 py-3 text-center"><span className="px-2.5 py-0.5 rounded text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-100">{s.kelas}</span></td>
                      <td className="px-5 py-3 text-center">
                        {hasFile ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> Ada
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold bg-red-50 text-red-500 border border-red-200">—</span>
                        )}
                      </td>
                      {type.persyaratan && type.persyaratan.map(req => {
                        const terpenuhi = fileReqs[strNisn] || (strKode ? fileReqs[strKode] : undefined) || {}
                        const isChecked = !!(terpenuhi[req.id])
                        return (
                          <td key={req.id} className="text-center px-2 py-2">
                            <label className="inline-flex items-center cursor-pointer">
                              <input type="checkbox"
                                className={`w-4 h-4 rounded focus:ring-0 cursor-pointer ${isChecked ? 'text-green-600' : 'text-slate-300 border-slate-300'}`}
                                checked={isChecked}
                                disabled={!canKelola || toggling === `${strNisn}_req_${req.id}`}
                                onChange={() => handleToggleReq(strNisn, req.id)}
                              />
                            </label>
                          </td>
                        )
                      })}
                      <td className="text-center px-2 py-2">
                        {activityLogs.some(log => log.detail.includes(s.nama_lengkap)) ? (
                          <div className="flex items-center justify-center gap-1">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-green-50 text-green-700 border border-green-200" title="Siswa telah mengakses dokumen">
                              <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                              Telah Diakses
                            </span>
                            {canKelola && (
                              <button onClick={() => handleResetStatusUnduh(s.nama_lengkap)} title="Reset Status"
                                className="p-0.5 rounded text-slate-500 hover:bg-red-50 hover:text-red-500 transition-colors">
                                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" />
                                </svg>
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-300 text-[10px] italic">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Sidebar Progress Per Kelas */}
        <div className="w-full lg:w-72 shrink-0 flex flex-col gap-3 h-auto lg:h-full lg:max-h-full">
          <button 
            onClick={() => setShowInfo(!showInfo)}
            className="flex items-center justify-between px-4 py-2.5 bg-white border border-slate-200 rounded-xl shadow-sm text-slate-700 text-xs font-bold hover:bg-slate-50 transition-colors w-full"
          >
            <span>Informasi Progress Kelas</span>
            <svg className={`w-4 h-4 transition-transform ${showInfo ? 'rotate-180' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          
          {showInfo && (
            <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 flex flex-col h-auto overflow-y-auto flex-1">
              <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-5">Progress Per Kelas (Akses Dokumen)</h3>
          <div className="space-y-4">
            {uniqueClasses.map(c => {
              const classStudents = displayStudents.filter(s => s.kelas === c)
              const total = classStudents.length
              if (total === 0) return null

              const hasFileReqs = type.persyaratan && type.persyaratan.length > 0
              const grantedCount = classStudents.filter(s => {
                const hasFile = files.has(s.nisn)
                if (!hasFile) return false
                if (!hasFileReqs) return true
                const terpenuhi = fileReqs[s.nisn] || {}
                return type.persyaratan.every(r => terpenuhi[r.id])
              }).length

              const accessedCount = classStudents.filter(s => activityLogs.some(log => log.detail.includes(s.nama_lengkap))).length

              const grantedPercent = total > 0 ? (grantedCount / total) * 100 : 0
              const accessedPercent = total > 0 ? (accessedCount / total) * 100 : 0

              return (
                <div key={c} className="flex flex-col gap-3 p-3 border border-slate-100 rounded-lg bg-slate-50/50">
                  <div>
                    <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                      <span>{c} (Dapat Akses)</span>
                      <span>{grantedCount}/{total}</span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden mt-1.5">
                      <div className={`h-full rounded-full transition-all duration-500 ${grantedPercent >= 100 ? 'bg-indigo-600' : 'bg-indigo-400'}`} style={{ width: `${grantedPercent}%` }}></div>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[10px] font-bold text-slate-500">
                      <span>Telah Mengunduh</span>
                      <span>{accessedCount}/{total}</span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden mt-1.5">
                      <div className={`h-full rounded-full transition-all duration-500 ${accessedPercent >= 100 ? 'bg-emerald-500' : 'bg-emerald-400'}`} style={{ width: `${accessedPercent}%` }}></div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
            </div>
          )}
        </div>
      </div>

      {/* PDF Preview Modal */}
      {previewPdf && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto py-6 px-4 animate-fade-in" onClick={() => setPreviewPdf(null)}>
          <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm" />
          <div className="relative w-full max-w-4xl bg-white rounded-xl shadow-2xl overflow-hidden animate-scale-in flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
            {/* Purple Header & Close Button */}
            <div className="relative bg-indigo-600 h-28 shrink-0">
              <button onClick={() => setPreviewPdf(null)}
                className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full bg-white/20 hover:bg-white/30 text-indigo-600 transition-colors">
                <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            {/* Student Info Card Layout */}
            <div className="px-6 pb-4 shrink-0 bg-white relative z-10">
              <div className="flex flex-col items-center -mt-14">
                <div className="w-24 h-24 rounded-full bg-slate-100 border-4 border-white overflow-hidden shadow-md shrink-0">
                  <StudentAvatar student={previewPdf.student} fotos={fotos} className="w-full h-full object-cover text-2xl" />
                </div>
                <h3 className="text-slate-900 font-bold text-xl mt-3 text-center">{previewPdf.student.nama_lengkap}</h3>
                <p className="text-indigo-600 font-medium text-sm mt-0.5 mb-3">Kelas {previewPdf.student.kelas ?? '—'}</p>

                <div className="text-center">
                  <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest mb-1">NISN / NIPD</p>
                  <p className="text-slate-800 font-semibold">{previewPdf.student.nisn || '-'}{previewPdf.student.nipd ? ` / ${previewPdf.student.nipd}` : ''}</p>
                </div>
              </div>
            </div>

            {/* PDF Viewer */}
            <div className="bg-slate-100 border-t border-slate-200 relative h-[60vh] min-h-[400px]">
              <div className="absolute top-4 right-4 z-10">
                <a href={previewPdf.url}
                  target="_blank" rel="noopener noreferrer"
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-indigo-700 text-sm font-bold shadow-md border border-slate-200 transition-transform active:scale-95">
                  <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  Buka Tab Baru
                </a>
              </div>
              <iframe src={previewPdf.url} className="w-full h-full border-0 block" title={`Preview - ${previewPdf.student.nama_lengkap}`} />
            </div>
          </div>
        </div>
      )}
    </div>
  )

}

const CalendarWidget = ({ programs, onDateSelect }) => {
  const [currentDate, setCurrentDate] = useState(new Date())
  const [activeDate, setActiveDate] = useState(new Date())

  const year = currentDate.getFullYear()
  const month = currentDate.getMonth()

  const monthNames = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"]

  // Dapatkan hari pertama dari bulan ini (0 = Minggu, 1 = Senin, dst)
  const firstDayIndex = new Date(year, month, 1).getDay()
  // Dapatkan jumlah hari di bulan ini
  const totalDays = new Date(year, month + 1, 0).getDate()

  const daysArray = []
  // Isi hari kosong untuk menyelaraskan hari pertama
  for (let i = 0; i < firstDayIndex; i++) {
    daysArray.push(null)
  }
  // Isi tanggal 1 sampai totalDays
  for (let i = 1; i <= totalDays; i++) {
    daysArray.push(new Date(year, month, i))
  }

  const handlePrevMonth = () => {
    setCurrentDate(new Date(year, month - 1, 1))
  }

  const handleNextMonth = () => {
    setCurrentDate(new Date(year, month + 1, 1))
  }

  const isSameDay = (d1, d2) => {
    if (!d1 || !d2) return false
    return d1.getDate() === d2.getDate() && d1.getMonth() === d2.getMonth() && d1.getFullYear() === d2.getFullYear()
  }

  return (
    <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <h4 className="text-sm font-bold text-slate-800">{monthNames[month]} {year}</h4>
        <div className="flex gap-1">
          <button onClick={handlePrevMonth} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 transition-colors">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" /></svg>
          </button>
          <button onClick={handleNextMonth} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 transition-colors">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
        <div className="text-rose-500">Min</div><div>Sen</div><div>Sel</div><div>Rab</div><div>Kam</div><div>Jum</div><div>Sab</div>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {daysArray.map((date, idx) => {
          if (!date) return <div key={`empty-${idx}`} />
          
          const hasEvent = programs.some(p => {
            const pDate = new Date(p.tanggal_mulai)
            return pDate.getDate() === date.getDate() && pDate.getMonth() === date.getMonth() && pDate.getFullYear() === date.getFullYear()
          })

          const isSelected = isSameDay(date, activeDate)
          const isToday = isSameDay(date, new Date())

          return (
            <button
              key={`day-${date.getDate()}`}
              onClick={() => {
                setActiveDate(date)
                onDateSelect(date)
              }}
              className={`relative aspect-square flex flex-col items-center justify-center rounded-xl text-xs font-bold transition-all ${
                isSelected 
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200' 
                  : isToday 
                    ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' 
                    : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{date.getDate()}</span>
              {hasEvent && !isSelected && (
                <span className="absolute bottom-1 w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default function DashboardGuru() {
  const { isDark } = useThemeMode()
  const clientId = useRef(Math.random().toString(36).substring(7)).current;
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { requestConfirm, ConfirmModalComponent } = useConfirm()
  const [session, setSession] = useState(() => {
    try {
      const raw = localStorage.getItem('guru_session')
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  })
  const lastFetchTimeRef = useRef(0)
  const [serverVerifiedAdmin, setServerVerifiedAdmin] = useState(false)
  const activeMenu = searchParams.get('menu') || 'dashboard'
  
  const setActiveMenu = (nextVal) => {
    const current = searchParams.get('menu') || 'dashboard'
    const resolved = typeof nextVal === 'function' ? nextVal(current) : nextVal
    setSearchParams({ menu: resolved })
  }
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true)
  const [isNativeFullScreen, setIsNativeFullScreen] = useState(false)
  const [showIosFsHint, setShowIosFsHint] = useState(false)
  const [hideSidebar, setHideSidebar] = useState(false)
  // Sidebar helpers — sederhana & terbukti di semua platform
  const openSidebar = () => { setSidebarCollapsed(false); setSidebarOpen(true) }
  const closeSidebar = () => setSidebarOpen(false)

  // Listener Tombol Back Hardware Android: tutup sidebar atau kembali ke Beranda
  useEffect(() => {
    const handleHardwareBack = (e) => {
      if (sidebarOpen) {
        e.preventDefault()
        setSidebarOpen(false)
        return
      }
      if (activeMenu && activeMenu !== 'dashboard') {
        e.preventDefault()
        setActiveMenu('dashboard')
      }
    }
    window.addEventListener('ebm-hardware-back', handleHardwareBack)
    return () => window.removeEventListener('ebm-hardware-back', handleHardwareBack)
  }, [sidebarOpen, activeMenu])

  // Detect iOS (Safari doesn't support requestFullscreen)
  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream

  // Deteksi apakah sedang berjalan di aplikasi native iOS/Android (Capacitor) atau Standalone PWA
  const isNativeApp = Capacitor.isNativePlatform() || 
    (typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone === true))

  const toggleMenuFullScreen = () => {
    if (isIos) {
      setShowIosFsHint(true)
      return
    }
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen()
        .then(() => {
          setHideSidebar(true);
        })
        .catch(err => {
          setHideSidebar(true);
        });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen()
          .catch(err => {
            setHideSidebar(false);
          });
      }
    }
  }

  const toggleAppFullScreen = () => {
    if (isIos) {
      setShowIosFsHint(true)
      return
    }
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen()
        .then(() => {
          setHideSidebar(false);
        })
        .catch(err => {
          // fallback
        });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen()
          .catch(err => {
            // fallback
          });
      }
    }
  }

  useEffect(() => {
    const handleFs = () => {
      const active = !!document.fullscreenElement;
      setIsNativeFullScreen(active);
      if (!active) {
        setHideSidebar(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFs);
    document.addEventListener('webkitfullscreenchange', handleFs);
    document.addEventListener('mozfullscreenchange', handleFs);
    document.addEventListener('MSFullscreenChange', handleFs);
    return () => {
      document.removeEventListener('fullscreenchange', handleFs);
      document.removeEventListener('webkitfullscreenchange', handleFs);
      document.removeEventListener('mozfullscreenchange', handleFs);
      document.removeEventListener('MSFullscreenChange', handleFs);
    };
  }, []);
  const [showCalendarGuru, setShowCalendarGuru] = useState(true)
  const [fitur, setFitur] = useState(() => {
    try {
      const cached = localStorage.getItem('guru_cached_fitur')
      return cached ? new Set(JSON.parse(cached)) : new Set()
    } catch {
      return new Set()
    }
  })
  const [fiturAkses, setFiturAkses] = useState(() => {
    try {
      const cached = localStorage.getItem('guru_cached_fitur_akses')
      return cached ? JSON.parse(cached) : {}
    } catch {
      return {}
    }
  })
  const [isSyncing, setIsSyncing] = useState(false)
  const [syncToast, setSyncToast] = useState(null)
  const [loading, setLoading] = useState(() => {
    try {
      return !localStorage.getItem('guru_session')
    } catch {
      return true
    }
  })
  const [collapsedGroups, setCollapsedGroups] = useState({
    manajemenPengguna: false,
    akademikData: false,
    penilaianCbt: false,
    kehadiranPresensi: false,
    informasiDokumen: false,
    sistemPoin: false,
    analitikLaporan: false
  })

  // CBT Access & Monitor State
  const [canAccessCbt, setCanAccessCbt] = useState(false)
  const [activeCbtMonitorSesi, setActiveCbtMonitorSesi] = useState(null)

  // Notification States
  const [unreadNotifCount, setUnreadNotifCount] = useState(0)
  const [showNotifPanel, setShowNotifPanel] = useState(false)
  const [notifications, setNotifications] = useState([])

  const fetchNotifCount = async () => {
    try {
      const { data: allNotif } = await supabase
        .from('notifikasi')
        .select('*')
        .is('target_nisn', null)
        .is('target_kelas', null)
        .order('created_at', { ascending: false })

      if (!allNotif) return
      
      const readIds = new Set(JSON.parse(localStorage.getItem('read_notif_ids_guru') || '[]'))
      const unreadCount = allNotif.filter(n => !readIds.has(n.id)).length
      setUnreadNotifCount(unreadCount)
      
      const mapped = allNotif.map(n => ({
        ...n,
        isRead: readIds.has(n.id)
      }))
      setNotifications(mapped)
    } catch (err) {
      console.error("Error fetching notifications for guru:", err)
    }
  }

  useEffect(() => {
    if (loading) return
    fetchNotifCount()
    
    const channel = supabase.channel(`guru-notif-all`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifikasi' }, fetchNotifCount)
      .subscribe()
      
    return () => supabase.removeChannel(channel)
  }, [loading])

  // Password Change States
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passLoading, setPassLoading] = useState(false)
  const [passMessage, setPassMessage] = useState({ type: '', text: '' })

  const [students, setStudents] = useState([])
  const [waliStudents, setWaliStudents] = useState([])
  const [mapelStudents, setMapelStudents] = useState([])
  const [menuTypes, setMenuTypes] = useState(() => {
    try {
      const cached = localStorage.getItem('guru_cached_menu_types')
      return cached ? JSON.parse(cached) : []
    } catch {
      return []
    }
  })
  const [fotos, setFotos] = useState([])
  const [selectedStudent, setSelectedStudent] = useState(null)
  const [activeTa, setActiveTa] = useState(() => {
    try {
      const cached = localStorage.getItem('guru_cached_tahun_ajaran')
      return cached ? JSON.parse(cached) : null
    } catch {
      return null
    }
  })
  const [siswaSearch, setSiswaSearch] = useState('')

  // Dashboard Guru Extra States
  const [jadwalHariIni, setJadwalHariIni] = useState([])
  const [showAllJadwal, setShowAllJadwal] = useState(false)
  const [waliKehadiran, setWaliKehadiran] = useState(null)
  const [waliRecapList, setWaliRecapList] = useState([])
  const [waliEffectiveDays, setWaliEffectiveDays] = useState(0)
  const [dashboardWidgetsReady, setDashboardWidgetsReady] = useState(false)
  const [activeSemInfo, setActiveSemInfo] = useState({ nomor: 1, nama: 'Semester 1' })
  const [waliTodayPresensiMap, setWaliTodayPresensiMap] = useState({})
  const [updatingWaliNisn, setUpdatingWaliNisn] = useState(null)
  const [recapSearchText, setRecapSearchText] = useState('')
  const [recapTab, setRecapTab] = useState('ringkasan') // 'ringkasan' | 'tabel'
  const [showModalPresensiWali, setShowModalPresensiWali] = useState(false)
  const [showExportKontakModal, setShowExportKontakModal] = useState(false)
  const [modalWaliSearch, setModalWaliSearch] = useState('')
  const [modalWaliClassFilter, setModalWaliClassFilter] = useState('all')
  const [modalWaliStatusFilter, setModalWaliStatusFilter] = useState('all')
  const [isBatchUpdating, setIsBatchUpdating] = useState(false)
  const [openDropdownNisn, setOpenDropdownNisn] = useState(null)

  const getWaktuSelesai = React.useCallback((j) => {
    if (j.waktu_selesai && j.waktu_selesai !== '00:00' && j.waktu_selesai !== '00:00:00') {
      const s = j.waktu_selesai.slice(0, 5)
      if (!j.waktu_mulai || s > j.waktu_mulai.slice(0, 5)) {
        return s
      }
    }

    if (!j.waktu_mulai) return '-'
    const [h, m] = j.waktu_mulai.slice(0, 5).split(':').map(Number)
    if (isNaN(h) || isNaN(m)) return '-'

    const durasi = j.durasi_menit || 40
    const totalMins = h * 60 + m + durasi
    const endH = Math.floor(totalMins / 60) % 24
    const endM = totalMins % 60
    return `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`
  }, [])

  const displayJadwal = useMemo(() => {
    if (showAllJadwal || jadwalHariIni.length === 0) return jadwalHariIni

    const now = new Date()
    const currentMinutes = now.getHours() * 60 + now.getMinutes()
    const oneHourLaterMinutes = currentMinutes + 60

    const filtered = jadwalHariIni.filter(j => {
      if (!j.waktu_mulai) return true
      const [h1, m1] = j.waktu_mulai.split(':').map(Number)
      const endTimeStr = getWaktuSelesai(j)
      const [h2, m2] = endTimeStr !== '-' ? endTimeStr.split(':').map(Number) : [h1 + 1, m1]
      const startMinutes = h1 * 60 + m1
      const endMinutes = h2 * 60 + m2

      const isOngoing = currentMinutes >= startMinutes && currentMinutes <= endMinutes
      const isNextHour = startMinutes >= currentMinutes && startMinutes <= oneHourLaterMinutes
      const isRecent = currentMinutes >= endMinutes && (currentMinutes - endMinutes) <= 15

      return isOngoing || isNextHour || isRecent
    })

    if (filtered.length === 0) {
      const upcoming = jadwalHariIni.filter(j => {
        if (!j.waktu_mulai) return true
        const [h1, m1] = j.waktu_mulai.split(':').map(Number)
        return (h1 * 60 + m1) >= currentMinutes
      })
      if (upcoming.length > 0) return upcoming.slice(0, 2)
      return jadwalHariIni.slice(0, 2)
    }

    return filtered
  }, [jadwalHariIni, showAllJadwal, getWaktuSelesai])
  const [programBulanIni, setProgramBulanIni] = useState([])
  const [selectedDate, setSelectedDate] = useState(new Date())
  const [selectedDateEvents, setSelectedDateEvents] = useState([])
  const [selectedKelas, setSelectedKelas] = useState('7A')
  const [jadwalSemester, setJadwalSemester] = useState('2')
  const [guruJadwalTab, setGuruJadwalTab] = useState('saya') // 'saya' | 'kelas'
  const [guruJadwalWeekly, setGuruJadwalWeekly] = useState([])
  const [loadingGuruWeekly, setLoadingGuruWeekly] = useState(false)
  const [guruWeeklyHari, setGuruWeeklyHari] = useState(() => {
    const days = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']
    const today = days[new Date().getDay()]
    return ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'].includes(today) ? today : 'Senin'
  })

  const fetchGuruWeeklyJadwal = React.useCallback(async () => {
    if (!session?.id) return
    setLoadingGuruWeekly(true)
    try {
      const semNum = parseInt(jadwalSemester) || 1
      let query = supabase
        .from('jadwal_pelajaran')
        .select(`
          id, kelas, hari, jam_ke, waktu_mulai, waktu_selesai,
          mata_pelajaran:mata_pelajaran_id ( id, nama, singkatan )
        `)
        .eq('guru_id', session.id)

      if (activeTa?.id) {
        query = query.eq('tahun_ajaran_id', activeTa.id)
      }
      const { data, error } = await query.eq('semester', semNum).order('jam_ke', { ascending: true })

      if (!error && data) {
        setGuruJadwalWeekly(data)
      }
    } catch (err) {
      console.warn('Error fetching weekly jadwal guru:', err)
    } finally {
      setLoadingGuruWeekly(false)
    }
  }, [session?.id, activeTa?.id, jadwalSemester])

  useEffect(() => {
    if (activeMenu === 'jadwal_pelajaran') {
      fetchGuruWeeklyJadwal()
    }
  }, [activeMenu, fetchGuruWeeklyJadwal])

  // States for delegated Admin panels
  const [allStudents, setAllStudents] = useState([])
  const [allFotos, setAllFotos] = useState([])
  const [tahunAjarans, setTahunAjarans] = useState([])
  const [adminDataLoading, setAdminDataLoading] = useState(false)
  const [newTahunAjaran, setNewTahunAjaran] = useState('')
  const [tahunAjaranSaving, setTahunAjaranSaving] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [announcementSaving, setAnnouncementSaving] = useState(false)
  const [announcementMsg, setAnnouncementMsg] = useState(null)
  const [kumpulanDokumenList, setKumpulanDokumenList] = useState([])

  const fetchAdminData = async () => {
    setAdminDataLoading(true)
    try {
      let allData = []
      let from = 0
      let to = 999
      let hasMore = true
      while (hasMore) {
        const { data: stdData, error } = await supabase.from('siswa_lengkap').select('*').order('nama_lengkap').range(from, to)
        if (error) {
          console.error(error)
          break
        }
        if (!stdData || stdData.length === 0) {
          hasMore = false
        } else {
          allData = [...allData, ...stdData]
          if (stdData.length < 1000) {
            hasMore = false
          } else {
            from += 1000
            to += 1000
          }
        }
      }

      // Fetch all siswa_permanent to ensure fresh biodata (nama_ortu, no_hp_ortu, email_ortu, line_user_id)
      const { data: permStudents } = await supabase.from('siswa_permanent').select('*').order('nama_lengkap')
      if (permStudents) {
        const permMap = new Map(permStudents.map(p => [String(p.nisn || '').trim(), p]))
        allData.forEach(s => {
          const nisnStr = String(s.nisn || s.id || '').trim()
          const perm = permMap.get(nisnStr)
          if (perm) {
            Object.assign(s, perm)
          }
        })
      }

      setAllStudents(allData)

      const { data: fotoData } = await supabase.from('foto').select('*, tahun_ajaran:tahun_ajaran_id(nama)')
      if (fotoData) setAllFotos(fotoData)

      const { data: taData } = await supabase.from('tahun_ajaran').select('*').order('nama', { ascending: false })
      if (taData) setTahunAjarans(taData)

      const { data: announceData } = await supabase.from('pengaturan_sekolah').select('setting_value').eq('setting_key', 'pengumuman_teks').maybeSingle()
      if (announceData) setAnnouncement(announceData.setting_value ?? '')

      const { data: docData } = await supabase.from('kumpulan_dokumen').select('*').order('created_at', { ascending: false })
      if (docData) setKumpulanDokumenList(docData)
    } catch (err) {
      console.error('Error fetching admin data:', err)
    } finally {
      setAdminDataLoading(false)
    }
  }

  const [currentFont, setCurrentFont] = useState(() => {
    return localStorage.getItem('app_font') || 'jakarta'
  })

  useEffect(() => {
    document.documentElement.classList.remove('font-ubuntu', 'font-bricolage')
    if (currentFont === 'ubuntu') document.documentElement.classList.add('font-ubuntu')
    if (currentFont === 'bricolage') document.documentElement.classList.add('font-bricolage')
    localStorage.setItem('app_font', currentFont)
  }, [currentFont])

  const cycleFont = () => {
    setCurrentFont(prev => {
      if (prev === 'jakarta') return 'ubuntu'
      if (prev === 'ubuntu') return 'bricolage'
      return 'jakarta'
    })
  }
  const [siswaClassFilter, setSiswaClassFilter] = useState('all')
  useEffect(() => {
    setSiswaSearch('')
    setSiswaClassFilter('all')
  }, [activeMenu])

  useEffect(() => {
    if (loading) return
    const staticMenus = [
      'dashboard', 'profil', 'manajemen_akun', 'siswa_wali', 'presensi_kelas', 'siswa_mapel', 
      'input_nilai', 'piket_dashboard', 'data_presensi_siswa', 'tabungan_siswa', 'kas_kelas', 'password', 
      'tata_tertib', 'katalog_poin', 'tahap_pembinaan', 'catat_poin', 
      'pengaturan_poin', 'pengajuan_poin', 'tantangan_harian', 'dashboard_eksekutif', 'program_sekolah', 
      'denah_kehadiran', 'rekap_poin', 'pengumuman_resmi_kepsek',
      'dokumen_guru', 'konsultasi_bk', 'pengacak_duduk', 'jadwal_pelajaran', 'jurnal_mengajar', 'laporan_keterlambatan', 'prestasi_siswa', 'pendamping_lomba',
      // CBT & Form Menus
      'cbt_bank_soal', 'cbt_sesi', 'cbt_pengawas', 'ebm_form',
      // Delegated Admin Menus
      'manajemen_role', 'log_aktivitas', 'berita_sekolah', 'notifikasi', 
      'presensi_qr', 'konfigurasi',
      // Nilai, Rapor, & Ekskul Menus
      'rapor_siswa', 'leger_nilai', 'master_leger', 'ekskul_nilai'
    ]
    if (!staticMenus.includes(activeMenu)) {
      const exists = menuTypes.find(t => t.id === activeMenu)
      if (!exists) {
        setActiveMenu('dashboard')
      }
    }
  }, [menuTypes, activeMenu, loading])




  const refreshWaliPresensiRef = useRef(null)

  const refreshWaliPresensiToday = useCallback(async (currSession) => {
    try {
      const sess = currSession || session
      if (!sess) return
      const activeWali = sess.kelas?.find(k => k.kelas)
      if (!activeWali?.kelas) return

      const todayStr = getTodayWIB()
      const { data: presensiData } = await supabase
        .from('presensi_harian')
        .select('siswa_nisn, status, tipe, waktu, selfie_url, keterangan')
        .eq('kelas', activeWali.kelas)
        .eq('tanggal', todayStr)

      const todayMap = {}
      let hadir = 0, terlambat = 0, sakit = 0, izin = 0, alpa = 0
      if (presensiData) {
        presensiData.forEach(p => {
          if (!p.tipe || p.tipe === 'masuk') {
            todayMap[p.siswa_nisn] = p
          }
          if (p.tipe && p.tipe !== 'masuk') return
          const st = p.status ? p.status.toUpperCase() : ''
          if (st === 'H' || st === 'HADIR') hadir++
          else if (st === 'T' || st === 'TERLAMBAT') terlambat++
          else if (st === 'S' || st === 'SAKIT') sakit++
          else if (st === 'I' || st === 'IZIN') izin++
          else if (st === 'A' || st === 'ALPA' || st === 'TANPA KETERANGAN') alpa++
        })
      }
      setWaliTodayPresensiMap(todayMap)

      setWaliKehadiran(prev => {
        if (!prev) return prev
        const totalWaliStudents = prev.totalSiswa || 0
        const masukRecords = presensiData ? presensiData.filter(p => !p.tipe || p.tipe === 'masuk') : []
        const sudahPresensiCount = masukRecords.length
        const belumPresensiCount = Math.max(0, totalWaliStudents - sudahPresensiCount)

        return {
          ...prev,
          hadir, terlambat, sakit, izin, alpa,
          sudahPresensi: sudahPresensiCount,
          belumPresensi: belumPresensiCount
        }
      })
    } catch (e) {
      console.warn('[Realtime Presensi] Refresh wali presensi failed:', e)
    }
  }, [session])

  useEffect(() => {
    refreshWaliPresensiRef.current = refreshWaliPresensiToday
  }, [refreshWaliPresensiToday])

  useEffect(() => {
    const rawSession = localStorage.getItem('guru_session')
    if (!rawSession) {
      navigate('/')
      return
    }
    let parsed = null
    try {
      parsed = JSON.parse(rawSession)
    } catch (e) {
      console.error("Invalid session JSON:", e)
      localStorage.removeItem('guru_session')
      navigate('/')
      return
    }
    setSession(parsed)
    fetchData(parsed)

    // Validasi Keamanan: Verifikasi ke server database apakah pegawai ini benar-benar Admin/Pegawai aktif
    if (parsed.id && parsed.akun_id) {
      supabase.rpc('fn_verify_guru_roles', {
        p_guru_id: parsed.id,
        p_akun_id: parsed.akun_id
      }).then(({ data, error }) => {
        if (data?.valid) {
          setServerVerifiedAdmin(data.is_admin === true)
          if (Array.isArray(data.roles)) {
            setSession(prev => prev ? ({ ...prev, roles: data.roles }) : prev)
          }
        } else if (error || data?.valid === false) {
          console.warn('[Security] Sesi guru ditolak server:', data?.msg || error?.message)
          localStorage.removeItem('guru_session')
          navigate('/login?r=guru')
        }
      }).catch(() => {})
    }

    const broadcastChannel = supabase.channel('jenis-updates-all')
      .on('broadcast', { event: 'jenis_updated' }, () => {
        console.log('[REALTIME SYNC] Jenis pengumuman updated, refetching...')
        fetchData(parsed)
      })
      .subscribe()

    let presensiDebounceTimer = null
    const presensiChannel = supabase.channel('realtime-presensi-harian-guru')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'presensi_harian' }, (payload) => {
        const record = payload.new || payload.old
        const activeWali = parsed?.kelas?.find(k => k.kelas)
        const isPiket = parsed?.roles?.some(r => r.nama?.toLowerCase().includes('piket') || r.nama?.toLowerCase().includes('admin'))

        // Filter efisiensi Egress: jika guru bukan piket dan event dari kelas lain, abaikan
        if (!isPiket && activeWali && record?.kelas && record.kelas !== activeWali.kelas) {
          return
        }

        // Debounce 3 detik: Menahan banjir request saat banyak siswa tap bertubi-tubi
        if (presensiDebounceTimer) clearTimeout(presensiDebounceTimer)
        presensiDebounceTimer = setTimeout(() => {
          if (refreshWaliPresensiRef.current) {
            refreshWaliPresensiRef.current(parsed)
          }
        }, 3000)
      })
      .subscribe()

    return () => {
      if (presensiDebounceTimer) clearTimeout(presensiDebounceTimer)
      supabase.removeChannel(broadcastChannel)
      supabase.removeChannel(presensiChannel)
    }
  }, [navigate])

  // Realtime Tabungan & Kas Kelas Feature Toggle for Wali Kelas
  const [showTabunganWaliKelas, setShowTabunganWaliKelas] = useState(true)
  const [showKasKelasWaliKelas, setShowKasKelasWaliKelas] = useState(true)

  const fetchTabunganWaliKelasSetting = async () => {
    try {
      const { data } = await supabase
        .from('pengaturan_sekolah')
        .select('setting_key, setting_value')
        .in('setting_key', ['show_tabungan_wali_kelas', 'show_kas_kelas_wali_kelas'])
      if (data) {
        data.forEach(item => {
          if (item.setting_key === 'show_tabungan_wali_kelas') setShowTabunganWaliKelas(item.setting_value === 'true')
          if (item.setting_key === 'show_kas_kelas_wali_kelas') setShowKasKelasWaliKelas(item.setting_value === 'true')
        })
      }
    } catch (e) {
      console.error('Error fetching tabungan/kas setting:', e)
    }
  }

  useEffect(() => {
    fetchTabunganWaliKelasSetting()

    const settingsChannel = supabase.channel('ebudimulia-global-settings-broadcast')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pengaturan_sekolah' }, () => {
        fetchTabunganWaliKelasSetting()
      })
      .on('broadcast', { event: 'toggle_tabungan_feature' }, (payload) => {
        if (payload?.payload?.key === 'show_tabungan_wali_kelas') {
          setShowTabunganWaliKelas(payload.payload.value)
        }
      })
      .on('broadcast', { event: 'toggle_kas_kelas_feature' }, (payload) => {
        if (payload?.payload?.key === 'show_kas_kelas_wali_kelas') {
          setShowKasKelasWaliKelas(payload.payload.value)
        }
      })
      .subscribe()

    return () => {
      supabase.removeChannel(settingsChannel)
    }
  }, [])

  // Check Admin Role (Wajib terverifikasi oleh server-side RPC, bukan manipulasi localStorage)
  const isAdminUser = useMemo(() => {
    if (!session) return false
    return serverVerifiedAdmin === true
  }, [session, serverVerifiedAdmin])

  const isGlobalAdmin = isAdminUser

  // Check if user has teaching assignments
  const hasTeachingDuties = useMemo(() => {
    if (!session) return false
    return (session.guru_mapel_raw?.length > 0 || session.kelas?.length > 0 || session.mapels?.length > 0)
  }, [session])

  // Check Kurikulum Role
  const isKurikulumUser = useMemo(() => {
    if (!session) return false
    if (isAdminUser) return true
    return session?.roles?.some(r => {
      const n = String(r?.nama || r || '').toLowerCase()
      return n.includes('kurikulum')
    })
  }, [session, isAdminUser])

  // Check Kepala Sekolah Role
  const isKepalaSekolah = useMemo(() => {
    if (!session) return false
    return session?.roles?.some(r => {
      const n = String(r?.nama || r || '').toLowerCase()
      return n.includes('kepala sekolah')
    })
  }, [session])

  // Check Wali Kelas (memiliki kelas binaan atau role wali kelas)
  const isWaliKelasUser = useMemo(() => {
    if (!session) return false
    return (session.kelas?.length > 0) || session?.roles?.some(r => {
      const n = String(r?.nama || r || '').toLowerCase()
      return n.includes('wali kelas')
    })
  }, [session])

  // Check Ekskul Access (Kurikulum, Koordinator Ekskul, atau Guru Pembina yang di-tag di Master Ekskul)
  const [isAssignedEkskulGuru, setIsAssignedEkskulGuru] = useState(false)
  const [ekskulAccessChecked, setEkskulAccessChecked] = useState(false)

  useEffect(() => {
    if (!session?.id) {
      setIsAssignedEkskulGuru(false)
      setEkskulAccessChecked(true)
      return
    }
    let cancelled = false
    const checkAssignedEkskul = async () => {
      try {
        const myId = String(session.id)
        const myName = String(session.nama_guru || '').trim().toLowerCase()
        const [{ data: eksRows }, { data: koordRows }] = await Promise.all([
          supabase.from('ekskul').select('id, nama, pembina, guru_id'),
          supabase
            .from('pengaturan_sekolah')
            .select('setting_key, setting_value')
            .in('setting_key', ['koordinator_ekskul_guru_id', 'koordinator_ekskul_nama'])
        ])
        if (cancelled) return

        const koordMap = {}
        ;(koordRows || []).forEach(r => { koordMap[r.setting_key] = r.setting_value })
        const isKoordSetting =
          (koordMap.koordinator_ekskul_guru_id && String(koordMap.koordinator_ekskul_guru_id) === myId) ||
          (koordMap.koordinator_ekskul_nama && myName && String(koordMap.koordinator_ekskul_nama).trim().toLowerCase() === myName) ||
          myName.includes('gunnes')

        const isPembina = (eksRows || []).some(e => {
          if (e.guru_id && String(e.guru_id) === myId) return true
          if (e.pembina && myName && String(e.pembina).trim().toLowerCase() === myName) return true
          return false
        })

        setIsAssignedEkskulGuru(Boolean(isPembina || isKoordSetting))
      } catch {
        // Silent fallback
      } finally {
        if (!cancelled) setEkskulAccessChecked(true)
      }
    }
    checkAssignedEkskul()
    return () => { cancelled = true }
  }, [session?.id, session?.nama_guru])

  const canAccessEkskul = useMemo(() => {
    if (!session) return false
    if (isKurikulumUser || isAssignedEkskulGuru) return true
    return fitur.has('kelola_ekskul') || session?.roles?.some(r => {
      const n = String(r?.nama || r || '').toLowerCase()
      return n.includes('ekskul')
    })
  }, [session, isKurikulumUser, isAssignedEkskulGuru, fitur])

  // Check Rapor Siswa Access (Wali Kelas, Kurikulum, Kepala Sekolah, Admin)
  const canAccessRapor = useMemo(() => {
    if (!session) return false
    return isKurikulumUser || isKepalaSekolah || isWaliKelasUser
  }, [session, isKurikulumUser, isKepalaSekolah, isWaliKelasUser])

  useEffect(() => {
    if (!session) return
    if (!isAdminUser && showTabunganWaliKelas === false && activeMenu === 'tabungan_siswa') {
      setActiveMenu('dashboard')
    }
    if (!isAdminUser && showKasKelasWaliKelas === false && activeMenu === 'kas_kelas') {
      setActiveMenu('dashboard')
    }
    if ((activeMenu === 'leger_nilai' || activeMenu === 'master_leger') && !isKurikulumUser) {
      setActiveMenu('dashboard')
    }
    if (activeMenu === 'ekskul_nilai' && ekskulAccessChecked && !canAccessEkskul) {
      setActiveMenu('dashboard')
    }
    if (activeMenu === 'rapor_siswa' && !canAccessRapor) {
      setActiveMenu('dashboard')
    }
  }, [session, isAdminUser, showTabunganWaliKelas, showKasKelasWaliKelas, activeMenu, isKurikulumUser, canAccessEkskul, ekskulAccessChecked, canAccessRapor])

  // Pengecekan Hak Akses CBT Guru & Pengawas (Mode Rilis Publik vs Whitelist Tester)
  useEffect(() => {
    if (!session) return
    const checkCbtAccess = async () => {
      try {
        if (isAdminUser) {
          setCanAccessCbt(true)
          return
        }
        const { data: config } = await supabase
          .from('cbt_pengaturan')
          .select('is_cbt_active')
          .eq('id', 1)
          .single()

        if (config?.is_cbt_active) {
          setCanAccessCbt(true)
          return
        }

        const guruId = session.user?.id || session.id
        const { data: whitelist } = await supabase
          .from('cbt_whitelist_user')
          .select('id')
          .eq('user_id', guruId)
          .maybeSingle()

        if (whitelist) {
          setCanAccessCbt(true)
        }
      } catch (err) {
        console.error('[CBT Access Check Guru] Error:', err)
      }
    }
    checkCbtAccess()
  }, [session, isAdminUser])

  // Fetch full admin resources on-demand when entering an Admin module
  useEffect(() => {
    const rawSession = localStorage.getItem('guru_session')
    if (rawSession) {
      const adminMenus = ['manajemen_akun', 'manajemen_role', 'log_aktivitas', 'berita_sekolah', 'notifikasi', 'konfigurasi']
      if (adminMenus.includes(activeMenu)) {
        fetchAdminData()
      }
    }
  }, [activeMenu])

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastFetchTimeRef.current < 90000) return
        const rawSession = localStorage.getItem('guru_session')
        if (rawSession) {
          let parsed = null
          try {
            parsed = JSON.parse(rawSession)
          } catch (e) {
            localStorage.removeItem('guru_session')
            return
          }
          fetchData(parsed)
        }
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  const handleSyncDataGuru = async () => {
    if (isSyncing) return
    setIsSyncing(true)
    try {
      const raw = localStorage.getItem('guru_session')
      if (raw) {
        const parsed = JSON.parse(raw)
        await fetchData(parsed)
      }
      setSyncToast({ type: 'success', text: '✅ Data & hak akses guru berhasil disinkronkan!' })
      setTimeout(() => setSyncToast(null), 3500)
    } catch (e) {
      setSyncToast({ type: 'error', text: '❌ Gagal sinkronisasi data.' })
      setTimeout(() => setSyncToast(null), 3500)
    } finally {
      setIsSyncing(false)
    }
  }

  const fetchData = async (userData) => {
    lastFetchTimeRef.current = Date.now()
    // 0. Refresh Guru Session Data + Pengaturan + Tahun Ajaran Aktif secara paralel (1x round-trip)
    let freshGuru = null
    let schCalVal = null
    let semVal = null
    let activeTaData = null
    try {
      const [guruRes, settingsRes, taRes] = await Promise.all([
        supabase
          .from('guru')
          .select('id, nama_guru, kode, foto_url, guru_role(role_id, roles(nama)), guru_kelas(kelas, tahun_ajaran_id), guru_bk(kelas, tahun_ajaran_id), guru_mapel(kelas, tahun_ajaran_id, mata_pelajaran_id, mata_pelajaran(nama))')
          .eq('id', userData.id)
          .single(),
        supabase
          .from('pengaturan_sekolah')
          .select('setting_key, setting_value')
          .in('setting_key', ['show_calendar_guru', 'jadwal_semester_aktif']),
        supabase
          .from('tahun_ajaran')
          .select('id, nama')
          .eq('is_aktif', true)
          .single()
      ])
      if (!guruRes.error && guruRes.data) {
        freshGuru = guruRes.data
      }
      if (Array.isArray(settingsRes.data)) {
        settingsRes.data.forEach(s => {
          if (s.setting_key === 'show_calendar_guru') schCalVal = s.setting_value
          if (s.setting_key === 'jadwal_semester_aktif') semVal = s.setting_value
        })
      }
      if (taRes.data) {
        activeTaData = taRes.data
        try { localStorage.setItem('guru_cached_tahun_ajaran', JSON.stringify(taRes.data)) } catch {}
      }
    } catch (e) {
      console.warn('Refresh guru error, attempting fallback:', e)
    }

    // Fallback: Jika freshGuru gagal atau data mapel kosong, query tabel guru_mapel atau panggil RPC fn_get_guru_mapel
    let guruMapelData = freshGuru?.guru_mapel || userData?.guru_mapel_raw || []
    if ((!guruMapelData || guruMapelData.length === 0) && userData?.id) {
      try {
        const { data: directGm } = await supabase
          .from('guru_mapel')
          .select('kelas, tahun_ajaran_id, mata_pelajaran_id, mata_pelajaran(nama)')
          .eq('guru_id', userData.id)
        if (directGm && directGm.length > 0) {
          guruMapelData = directGm
        }
      } catch (e) {
        console.warn('Fallback direct guru_mapel error:', e)
      }

      // Jika direct query masih kosong (misal diblokir RLS PostgREST), coba via RPC fn_get_guru_mapel
      if (!guruMapelData || guruMapelData.length === 0) {
        try {
          const { data: rpcGm } = await supabase.rpc('fn_get_guru_mapel', { p_guru_id: userData.id })
          if (rpcGm && Array.isArray(rpcGm) && rpcGm.length > 0) {
            guruMapelData = rpcGm
          }
        } catch (e) {
          console.warn('Fallback RPC fn_get_guru_mapel error:', e)
        }
      }
    }

    // Fallback: Jika role kosong, query langsung ke guru_role
    let guruRoles = freshGuru?.guru_role?.map(r => ({ id: r.role_id, nama: r.roles?.nama })) || userData?.roles || []
    if ((!guruRoles || guruRoles.length === 0) && userData?.id) {
      try {
        const { data: directGr } = await supabase
          .from('guru_role')
          .select('role_id, roles(nama)')
          .eq('guru_id', userData.id)
        if (directGr && directGr.length > 0) {
          guruRoles = directGr.map(r => ({ id: r.role_id, nama: r.roles?.nama }))
        }
      } catch (e) {
        console.warn('Fallback direct guru_role error:', e)
      }
    }

    let activeSession = {
      ...userData,
      ...(freshGuru ? {
        kode: freshGuru.kode,
        nama_guru: freshGuru.nama_guru,
        user_name: freshGuru.user_name,
        foto_url: freshGuru.foto_url,
        kelas: freshGuru.guru_kelas || userData.kelas,
        bk_kelas: freshGuru.guru_bk ? [...new Set(freshGuru.guru_bk.map(b => b.kelas).filter(Boolean))] : (userData.bk_kelas || [])
      } : {}),
      roles: guruRoles.length > 0 ? guruRoles : (userData.roles || []),
      guru_mapel_raw: guruMapelData.length > 0 ? guruMapelData : (userData.guru_mapel_raw || []),
      mapels: guruMapelData.length > 0 
        ? Array.from(new Set(guruMapelData.map(gm => gm.mata_pelajaran?.nama).filter(Boolean))) 
        : (userData.mapels || [])
    }
    setSession(activeSession)
    setLoading(false)
    localStorage.setItem('guru_session', JSON.stringify(activeSession))
    if (activeSession?.id) {
      initNativePushNotifications({ nisn: String(activeSession.id), role: 'Guru' })
    }
    
    // Default selectedKelas to teacher's own Wali Kelas assignment if available
    if (activeSession.kelas && activeSession.kelas[0]?.kelas) {
      setSelectedKelas(prev => prev || activeSession.kelas[0].kelas)
    }

    setShowCalendarGuru(schCalVal !== null ? schCalVal !== 'false' : true)
    const effectiveSem = semVal || '2'
    setJadwalSemester(effectiveSem)

    // 1. Fetch features (cache-first + background sync)
    let currentFitur = new Set(fitur)
    let currentFiturAkses = { ...fiturAkses }
    const roleIds = (activeSession.roles || []).map(r => r.id).filter(Boolean)
    if (roleIds.length > 0) {
      try {
        const { data } = await supabase.from('role_fitur').select('fitur, akses_level').in('role_id', roleIds)
        if (data && data.length > 0) {
          const freshFitur = new Set()
          const freshAkses = {}
          data.forEach(d => {
            freshFitur.add(d.fitur)
            const level = d.akses_level || 'edit'
            if (level === 'edit' || !freshAkses[d.fitur]) {
              freshAkses[d.fitur] = level
            }
          })
          currentFitur = freshFitur
          currentFiturAkses = freshAkses
          setFitur(freshFitur)
          setFiturAkses(freshAkses)
          localStorage.setItem('guru_cached_fitur', JSON.stringify([...freshFitur]))
          localStorage.setItem('guru_cached_fitur_akses', JSON.stringify(freshAkses))
        }
      } catch (rfErr) {
        console.warn('Fetch role_fitur error, mempertahankan cache:', rfErr)
      }
    }

    // 2. Set Active Tahun Ajaran (dari hasil paralel di atas, atau fallback bila gagal)
    if (!activeTaData) {
      const { data: fallbackTa } = await supabase.from('tahun_ajaran').select('id, nama').eq('is_aktif', true).single()
      activeTaData = fallbackTa
    }
    if (activeTaData) {
      setActiveTa(prev => (prev?.id === activeTaData.id && prev?.nama === activeTaData.nama) ? prev : activeTaData)
    }

    // 3. Collect all assigned classes across ALL TAs
    const allWaliAssignments = activeSession.kelas || []
    const allMapelAssignments = activeSession.guru_mapel_raw || []

    // Revoke 'kelola_pengumuman' and 'lihat_dokumen' feature if the teacher has NO wali classes at all
    // BUT do not revoke if they have admin/kurikulum privileges (like kelola_akun_pengguna)
    if (allWaliAssignments.length === 0 && !currentFitur.has('kelola_akun_pengguna')) {
      currentFitur.delete('kelola_pengumuman')
      currentFitur.delete('lihat_dokumen')
      setFitur(new Set(currentFitur)) // Update state with the revoked feature
      delete currentFiturAkses['kelola_pengumuman']
      delete currentFiturAkses['lihat_dokumen']
      setFiturAkses({ ...currentFiturAkses })
      localStorage.setItem('guru_cached_fitur', JSON.stringify([...currentFitur]))
      localStorage.setItem('guru_cached_fitur_akses', JSON.stringify(currentFiturAkses))
    }

    const allAssignedClasses = Array.from(new Set([
      ...allWaliAssignments.map(k => k.kelas),
      ...allMapelAssignments.map(m => m.kelas)
    ]))

    if (allAssignedClasses.length > 0) {
      let allData = []
      let from = 0
      let to = 999
      let hasMore = true
      while (hasMore) {
        const { data: siswaData, error } = await supabase.from('siswa_lengkap')
          .select('*')
          .in('kelas', allAssignedClasses)
          .order('nama_lengkap')
          .range(from, to)
        if (error) {
          console.error(error)
          break
        }
        if (!siswaData || siswaData.length === 0) {
          hasMore = false
        } else {
          allData = [...allData, ...siswaData]
          if (siswaData.length < 1000) {
            hasMore = false
          } else {
            from += 1000
            to += 1000
          }
        }
      }

      const hiddenSet = await fetchHiddenKelasSet(supabase)
      allData = allData.filter(s => !isHiddenKelas(s.kelas, hiddenSet))

      // Hanya ambil data kontak & foto untuk siswa yang diampu guru ini (bukan seluruh sekolah) secara paralel
      const assignedNisns = Array.from(new Set(allData.map(s => String(s.nisn || s.id || '').trim()).filter(Boolean)))
      if (assignedNisns.length > 0) {
        const [{ data: permStudents }, { data: fotoData }] = await Promise.all([
          supabase.from('siswa_permanent').select('nisn, nama_ortu, no_hp_ortu, no_whatsapp').in('nisn', assignedNisns),
          supabase.from('foto').select('nisn, cloudinary_url, tahun_ajaran_id').in('nisn', assignedNisns)
        ])
        if (permStudents) {
          const permMap = new Map(permStudents.map(p => [String(p.nisn || '').trim(), p]))
          allData.forEach(s => {
            const nisnStr = String(s.nisn || s.id || '').trim()
            const perm = permMap.get(nisnStr)
            if (perm) {
              if (perm.no_hp_ortu) s.no_hp_ortu = perm.no_hp_ortu
              if (perm.nama_ortu) s.nama_ortu = perm.nama_ortu
              if (perm.no_whatsapp) s.no_whatsapp = perm.no_whatsapp
            }
          })
        }
        if (fotoData) setFotos(fotoData)
      }

      setStudents(allData)

      // For default tabs, only show active TA students
      const activeWaliClasses = allWaliAssignments.filter(k => activeTaData && k.tahun_ajaran_id == activeTaData.id).map(k => k.kelas)
      const activeMapelClasses = allMapelAssignments.filter(m => activeTaData && m.tahun_ajaran_id == activeTaData.id).map(m => m.kelas)

      setWaliStudents(allData.filter(s => (activeTaData && s.tahun_ajaran_id == activeTaData.id) && activeWaliClasses.includes(s.kelas)))
      setMapelStudents(allData.filter(s => (activeTaData && s.tahun_ajaran_id == activeTaData.id) && activeMapelClasses.includes(s.kelas)))

      // A. Fetch Jadwal Mengajar Hari Ini (Filter Semester Aktif)
      const hariIni = getDayNameWIB()
      const activeSemNum = parseInt(effectiveSem) || 2
      try {
        let jDataQuery = supabase
          .from('jadwal_pelajaran')
          .select('*, mata_pelajaran(nama)')
          .eq('guru_id', userData.id)
          .eq('hari', hariIni)
        
        if (activeTaData?.id) {
          jDataQuery = jDataQuery.eq('tahun_ajaran_id', activeTaData.id)
        }

        // Filter berdasarkan semester aktif agar jadwal Semester 1 dan 2 tidak bertabrakan
        const { data: jData } = await jDataQuery.eq('semester', activeSemNum).order('jam_ke')

        if (!jData || jData.length === 0) {
          const { data: fallbackData } = await supabase
            .from('jadwal_pelajaran')
            .select('*, mata_pelajaran(nama)')
            .eq('guru_id', userData.id)
            .eq('hari', hariIni)
            .eq('tahun_ajaran_id', activeTaData?.id)
            .order('jam_ke')
          setJadwalHariIni(fallbackData || [])
        } else {
          setJadwalHariIni(jData)
        }
      } catch (err) {
        console.warn("Tabel jadwal_pelajaran belum dibuat atau belum dimigrasi:", err)
        setJadwalHariIni([])
      }

      // B. Fetch Kehadiran Kelas Perwalian & Rekapan (Jika Wali Kelas)
      const activeWali = activeSession.kelas?.find(k => activeTaData && k.tahun_ajaran_id === activeTaData.id)
      if (activeWali) {
        const todayStr = getTodayWIB()
        const { data: presensiData } = await supabase
          .from('presensi_harian')
          .select('siswa_nisn, status, tipe, waktu, selfie_url, keterangan')
          .eq('kelas', activeWali.kelas)
          .eq('tanggal', todayStr)
        
        const todayMap = {}
        let hadir = 0, terlambat = 0, sakit = 0, izin = 0, alpa = 0
        if (presensiData) {
          presensiData.forEach(p => {
            if (!p.tipe || p.tipe === 'masuk') {
              todayMap[p.siswa_nisn] = p
            }
            if (p.tipe && p.tipe !== 'masuk') return // hitung sesi masuk harian
            const st = p.status ? p.status.toUpperCase() : ''
            if (st === 'H' || st === 'HADIR') hadir++
            else if (st === 'T' || st === 'TERLAMBAT') terlambat++
            else if (st === 'S' || st === 'SAKIT') sakit++
            else if (st === 'I' || st === 'IZIN') izin++
            else if (st === 'A' || st === 'ALPA' || st === 'TANPA KETERANGAN') alpa++
          })
        }
        setWaliTodayPresensiMap(todayMap)
        
        // Filter total siswa perwalian aktif
        const targetStudents = allData ? allData.filter(s => (activeTaData && s.tahun_ajaran_id == activeTaData.id) && s.kelas === activeWali.kelas) : []
        const totalWaliStudents = targetStudents.length
        const masukRecords = presensiData ? presensiData.filter(p => !p.tipe || p.tipe === 'masuk') : []
        const sudahPresensiCount = masukRecords.length
        const belumPresensiCount = Math.max(0, totalWaliStudents - sudahPresensiCount)

        setWaliKehadiran({
          kelasNama: activeWali.kelas,
          hadir, terlambat, sakit, izin, alpa,
          totalSiswa: totalWaliStudents,
          sudahPresensi: sudahPresensiCount,
          belumPresensi: belumPresensiCount
        })

        // Fetch Akumulasi Kehadiran Lengkap Full 1 Semester Per Siswa Kelas Perwalian
        try {
          // 1. Tentukan rentang tanggal semester aktif dari tabel semester
          let semStartDate = null
          let semEndDate = null
          let semNomor = 1

          if (activeTaData?.id) {
            const { data: semDataList } = await supabase
              .from('semester')
              .select('nomor, tanggal_mulai, tanggal_selesai')
              .eq('tahun_ajaran_id', activeTaData.id)

            if (semDataList && semDataList.length > 0) {
              const today = new Date()
              today.setHours(0, 0, 0, 0)
              let matchedSem = semDataList.find(s => {
                if (!s.tanggal_mulai || !s.tanggal_selesai) return false
                const st = new Date(s.tanggal_mulai)
                const en = new Date(s.tanggal_selesai)
                st.setHours(0, 0, 0, 0)
                en.setHours(23, 59, 59, 999)
                return today >= st && today <= en
              })
              if (!matchedSem) {
                matchedSem = semDataList.find(s => s.nomor === 1) || semDataList[0]
              }
              if (matchedSem) {
                semNomor = matchedSem.nomor
                semStartDate = matchedSem.tanggal_mulai
                semEndDate = matchedSem.tanggal_selesai
              }
            }
          }

          setActiveSemInfo({ nomor: semNomor, nama: `Semester ${semNomor}` })

          // Fallback rentang tanggal jika konfigurasi semester belum ada
          if (!semStartDate || !semEndDate) {
            const curYear = new Date().getFullYear()
            semStartDate = `${curYear}-06-01`
            semEndDate = `${curYear}-12-31`
          }

          const targetNisns = targetStudents.map(s => s.nisn)
          const studentMap = {}
          targetStudents.forEach(s => {
            studentMap[s.nisn] = {
              ...s,
              hadir: 0,
              terlambat: 0,
              sakit: 0,
              izin: 0,
              alpa: 0,
              totalRecords: 0
            }
          })

          if (targetNisns.length > 0) {
            // 2. Fetch seluruh data presensi masuk semester ini dengan pagination loop (mengatasi batas 1000 baris PostgREST)
            let allRecapRows = []
            let from = 0
            let hasMore = true

            while (hasMore) {
              let query = supabase
                .from('presensi_harian')
                .select('id, siswa_nisn, status, tipe, tanggal')
                .in('siswa_nisn', targetNisns)
                .or('tipe.eq.masuk,tipe.is.null')
                .gte('tanggal', semStartDate)
                .lte('tanggal', semEndDate)
                .order('id', { ascending: true })
                .range(from, from + 999)

              const { data: chunk, error } = await query
              if (error) {
                console.error("Gagal fetch presensi semester chunk:", error)
                break
              }
              if (!chunk || chunk.length === 0) {
                hasMore = false
              } else {
                allRecapRows = allRecapRows.concat(chunk)
                if (chunk.length < 1000) {
                  hasMore = false
                } else {
                  from += 1000
                }
              }
            }

            // 3. Tentukan Hari Efektif Kelas (minimal 10% siswa kelas / min 3 siswa tercatat pada tanggal tsb)
            //    dan rekap akumulasi kehadiran (1 tanggal per siswa hanya dihitung 1x, prioritaskan tipe 'masuk')
            const dayStatusMap = new Map()
            const dateStudentsCount = new Map()
            allRecapRows.forEach(r => {
              if (!r.siswa_nisn || !r.tanggal) return
              const st = r.status ? String(r.status).trim().toUpperCase() : ''
              if (!st) return
              const pairKey = `${r.siswa_nisn}_${r.tanggal}`
              const existing = dayStatusMap.get(pairKey)
              if (!existing || r.tipe === 'masuk') {
                dayStatusMap.set(pairKey, { nisn: r.siswa_nisn, tanggal: r.tanggal, status: st })
              }
              if (!dateStudentsCount.has(r.tanggal)) dateStudentsCount.set(r.tanggal, new Set())
              dateStudentsCount.get(r.tanggal).add(r.siswa_nisn)
            })

            const minStudentsEff = Math.max(3, Math.floor(targetNisns.length * 0.1))
            const effectiveDateSet = new Set(
              Array.from(dateStudentsCount.entries())
                .filter(([, nisnSet]) => nisnSet.size >= minStudentsEff)
                .map(([tgl]) => tgl)
            )
            setWaliEffectiveDays(effectiveDateSet.size)

            dayStatusMap.forEach(({ nisn, tanggal, status: st }) => {
              if (effectiveDateSet.size > 0 && !effectiveDateSet.has(tanggal)) return
              const std = studentMap[nisn]
              if (std) {
                if (st === 'H' || st === 'HADIR') std.hadir++
                else if (st === 'T' || st === 'TERLAMBAT') std.terlambat++
                else if (st === 'S' || st === 'SAKIT') std.sakit++
                else if (st === 'I' || st === 'IZIN') std.izin++
                else if (st === 'A' || st === 'ALPA' || st === 'TANPA KETERANGAN') std.alpa++
                std.totalRecords++
              }
            })
          } else {
            setWaliEffectiveDays(0)
          }

          const sortedRecap = Object.values(studentMap).sort((a, b) =>
            String(a.nama_lengkap || '').localeCompare(String(b.nama_lengkap || ''), 'id')
          )
          setWaliRecapList(sortedRecap)
        } catch (errRecap) {
          console.warn("Gagal fetch rekapan presensi perwalian:", errRecap)
          setWaliRecapList([])
        }

      } else {
        setWaliKehadiran(null)
        setWaliRecapList([])
      }

      // C. Fetch Program Sekolah untuk bulan berjalan
      try {
        const firstDay = new Date()
        firstDay.setDate(1)
        const lastDay = new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0)
        const { data: progData } = await supabase
          .from('program_sekolah')
          .select('*')
          .gte('tanggal_mulai', firstDay.toISOString().split('T')[0])
          .lte('tanggal_mulai', lastDay.toISOString().split('T')[0])
        setProgramBulanIni(progData || [])

        // Set agenda hari ini
        const todayDateStr = getTodayWIB()
        setSelectedDateEvents((progData || []).filter(p => p.tanggal_mulai === todayDateStr))
      } catch (err) {
        console.warn("Error fetching program_sekolah:", err)
        setProgramBulanIni([])
        setSelectedDateEvents([])
      }
    }

    // 4. Fetch Jenis Pengumuman (if has permission)
    if (currentFitur.has('lihat_dokumen') || currentFitur.has('kelola_pengumuman')) {
      const { data: mTypes } = await supabase.from('jenis_pengumuman').select('*').neq('visible_guru', false).order('urutan')
      if (mTypes) {
        setMenuTypes(mTypes)
        try { localStorage.setItem('guru_cached_menu_types', JSON.stringify(mTypes)) } catch {}
      }
    }

    setDashboardWidgetsReady(true)
    setLoading(false)
  }

  const handleWaliQuickPresensi = async (student, statusOpt) => {
    const todayStr = getTodayWIB()
    const jamStr = getCurrentTimeSecondsWIB()

    setUpdatingWaliNisn(student.nisn)
    try {
      if (statusOpt === 'kosong') {
        const { error: delErr } = await supabase
          .from('presensi_harian')
          .delete()
          .eq('tanggal', todayStr)
          .eq('siswa_nisn', student.nisn)
          .eq('tipe', 'masuk')

        if (delErr) throw delErr
        if (session) fetchData(session)
      } else {
        const record = {
          tanggal: todayStr,
          tahun_ajaran_id: activeTa?.id || null,
          kelas: student.kelas || '-',
          siswa_nisn: student.nisn,
          status: statusOpt,
          waktu: jamStr,
          metode: 'manual_walikelas',
          tipe: 'masuk',
          diinput_oleh: session.id,
          updated_at: new Date().toISOString()
        }

        const { error } = await supabase
          .from('presensi_harian')
          .upsert([record], { onConflict: 'tanggal,siswa_nisn,tipe' })

        if (error) throw error

        if (session) fetchData(session)
      }
    } catch (err) {
      alert('Gagal mengupdate presensi: ' + err.message)
    } finally {
      setUpdatingWaliNisn(null)
    }
  }

  const handleWaliBatchPresensi = async (statusOpt) => {
    if (!modalFilteredWaliStudents || modalFilteredWaliStudents.length === 0) return
    const count = modalFilteredWaliStudents.length
    const label = statusOpt === 'H' ? 'HADIR' : statusOpt === 'kosong' ? 'KOSONG (Reset)' : statusOpt
    if (!window.confirm(`Apakah Anda yakin ingin menandai ${count} siswa yang tampil sebagai "${label}"?`)) {
      return
    }

    const todayStr = getTodayWIB()
    const jamStr = getCurrentTimeSecondsWIB()
    setIsBatchUpdating(true)

    try {
      if (statusOpt === 'kosong') {
        const nisnList = modalFilteredWaliStudents.map(s => s.nisn)
        const { error } = await supabase
          .from('presensi_harian')
          .delete()
          .eq('tanggal', todayStr)
          .in('siswa_nisn', nisnList)
          .eq('tipe', 'masuk')

        if (error) throw error
      } else {
        const records = modalFilteredWaliStudents.map(student => ({
          tanggal: todayStr,
          tahun_ajaran_id: activeTa?.id || null,
          kelas: student.kelas || '-',
          siswa_nisn: student.nisn,
          status: statusOpt,
          waktu: jamStr,
          metode: 'manual_walikelas',
          tipe: 'masuk',
          diinput_oleh: session.id,
          updated_at: new Date().toISOString()
        }))

        const { error } = await supabase
          .from('presensi_harian')
          .upsert(records, { onConflict: 'tanggal,siswa_nisn,tipe' })

        if (error) throw error
      }

      if (session) {
        await fetchData(session)
      }
    } catch (err) {
      alert('Gagal melakukan update presensi massal: ' + err.message)
    } finally {
      setIsBatchUpdating(false)
    }
  }

  const handleChangePassword = async (e) => {
    e.preventDefault()
    setPassMessage({ type: '', text: '' })

    if (newPassword !== confirmPassword) {
      setPassMessage({ type: 'error', text: 'Sandi baru dan konfirmasi tidak cocok!' })
      return
    }
    if (newPassword.length < 6) {
      setPassMessage({ type: 'error', text: 'Sandi baru minimal 6 karakter!' })
      return
    }

    setPassLoading(true)
    try {
      // 1. Verifikasi sandi lama menggunakan secure database RPC
      const { data: isMatch, error: checkErr } = await supabase.rpc('verify_my_password', {
        p_old_password: oldPassword
      })
      if (checkErr) throw checkErr
      if (!isMatch) throw new Error("Sandi lama salah!")

      // 2. Perbarui sandi di Supabase Auth (Mengamankan Session Login)
      const { error: authErr } = await supabase.auth.updateUser({
        password: newPassword
      })
      if (authErr) throw authErr

      // 3. Simpan sandi baru terenkripsi di public.akun_pengguna via RPC
      const { data: resetResult, error: resetErr } = await supabase.rpc('admin_reset_password', {
        p_akun_id: session.akun_id,
        p_new_password: newPassword
      })
      if (resetErr || !resetResult?.ok) throw new Error(resetResult?.msg || resetErr?.message || "Gagal menyimpan sandi baru di database.")

      setPassMessage({ type: 'success', text: 'Sandi berhasil diubah!' })
      setOldPassword('')
      setNewPassword('')
      setConfirmPassword('')

      logActivity({
        userId: session.id,
        userRole: session.app_role || 'Guru',
        action: 'Ubah Sandi',
        details: `${session.nama_guru} berhasil mengubah sandi.`
      })

    } catch (err) {
      setPassMessage({ type: 'error', text: err.message })
    }
    setPassLoading(false)
  }

  const handleLogout = () => {
    window.__ebudimuliaExplicitLogout = true
    try {
      ['siswa_session','guru_session','orangtua_session','ebm_session_token'].forEach(k => localStorage.removeItem(k))
      sessionStorage.clear()
    } catch {}

    try {
      supabase.auth.signOut().catch(() => {})
    } catch {}

    window.location.replace('/login?logout=1')
  }

  const handleResetKodeAkses = async () => {
    if (!selectedStudent) return
    const confirmed = await requestConfirm({
      title: 'Reset Kode Akses?',
      message: `Yakin ingin mereset kode akses untuk ${selectedStudent.nama_lengkap}? Kode baru akan di-generate secara acak.`,
      confirmLabel: 'Ya, Reset',
      confirmColor: 'indigo',
      icon: 'warning',
    })
    if (!confirmed) return

    // Generate random 6 character alphanumeric code
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    let newKode = ''
    for (let i = 0; i < 6; i++) {
      newKode += chars.charAt(Math.floor(Math.random() * chars.length))
    }

    try {
      const { error } = await supabase
        .from('siswa')
        .update({ kode: newKode })
        .eq('nisn', selectedStudent.nisn)

      if (error) throw error

      alert(`Kode berhasil direset menjadi: ${newKode}`)

      // Update local state so it shows in the modal immediately
      setSelectedStudent(prev => ({ ...prev, kode: newKode }))

      // Update waliStudents and mapelStudents list to reflect new kode if they are stored there
      // Currently, kode might only be refetched on page reload, but we update the selected modal.

      logActivity({
        userId: session.id,
        userRole: session.role || 'Guru',
        action: 'Reset Kode Akses',
        details: `Reset kode akses untuk siswa ${selectedStudent.nama_lengkap} (NISN: ${selectedStudent.nisn})`
      })
    } catch (err) {
      alert(`Gagal mereset kode: ${err.message}`)
    }
  }

  if (loading || !session) {
    return <BrandLoadingScreen message="Memuat Portal Guru..." />
  }

  const waliClassesStr = session.kelas?.filter(k => activeTa && k.tahun_ajaran_id == activeTa.id).map(k => k.kelas).join(', ') || '-'
  const currentWaliClasses = (session?.kelas && activeTa?.id
    ? session.kelas.filter(k => k.tahun_ajaran_id == activeTa.id).map(k => k.kelas).filter(Boolean)
    : session?.kelas?.map(k => k.kelas).filter(Boolean)) || []
  const mapelClassesStr = session.guru_mapel_raw?.filter(m => activeTa && m.tahun_ajaran_id == activeTa.id).map(m => m.kelas).join(', ') || '-'
  const allAssignedClassesStr = Array.from(new Set([
    ...(session.kelas?.filter(k => activeTa && k.tahun_ajaran_id == activeTa.id).map(k => k.kelas) || []),
    ...(session.guru_mapel_raw?.filter(m => activeTa && m.tahun_ajaran_id == activeTa.id).map(m => m.kelas) || [])
  ])).join(', ') || 'Belum ada'

  const uniqueWaliClasses = sortKelasList([...new Set(waliStudents.map(s => s.kelas).filter(Boolean))])
  let filteredWaliStudents = waliStudents
  if (siswaClassFilter !== 'all') filteredWaliStudents = filteredWaliStudents.filter(s => s.kelas === siswaClassFilter)
  if (siswaSearch) {
    const query = siswaSearch.toLowerCase()
    filteredWaliStudents = filteredWaliStudents.filter(s => s.nama_lengkap.toLowerCase().includes(query) || s.nisn.includes(query))
  }

  let modalFilteredWaliStudents = waliStudents
  if (modalWaliClassFilter !== 'all') modalFilteredWaliStudents = modalFilteredWaliStudents.filter(s => s.kelas === modalWaliClassFilter)
  if (modalWaliSearch) {
    const query = modalWaliSearch.toLowerCase()
    modalFilteredWaliStudents = modalFilteredWaliStudents.filter(s => s.nama_lengkap.toLowerCase().includes(query) || s.nisn.includes(query))
  }
  if (modalWaliStatusFilter !== 'all') {
    modalFilteredWaliStudents = modalFilteredWaliStudents.filter(s => {
      const todayRec = waliTodayPresensiMap[s.nisn]
      const currSt = todayRec?.status ? todayRec.status.toUpperCase() : null
      if (modalWaliStatusFilter === 'BELUM') return !currSt
      if (modalWaliStatusFilter === 'HADIR') return currSt === 'H' || currSt === 'HADIR'
      if (modalWaliStatusFilter === 'TERLAMBAT') return currSt === 'T' || currSt === 'TERLAMBAT'
      if (modalWaliStatusFilter === 'SAKIT') return currSt === 'S' || currSt === 'SAKIT'
      if (modalWaliStatusFilter === 'IZIN') return currSt === 'I' || currSt === 'IZIN'
      if (modalWaliStatusFilter === 'ALPA') return currSt === 'A' || currSt === 'ALPA'
      return true
    })
  }

  const uniqueMapelClasses = sortKelasList([...new Set(mapelStudents.map(s => s.kelas).filter(Boolean))])
  let filteredMapelStudents = mapelStudents
  if (siswaClassFilter !== 'all') filteredMapelStudents = filteredMapelStudents.filter(s => s.kelas === siswaClassFilter)
  if (siswaSearch) {
    const query = siswaSearch.toLowerCase()
    filteredMapelStudents = filteredMapelStudents.filter(s => s.nama_lengkap.toLowerCase().includes(query) || s.nisn.includes(query))
  }

  return (
    <div className="flex h-screen cirrus-canvas overflow-hidden text-slate-800 font-sans print:h-auto print:overflow-visible print:bg-white print:block">
      {sidebarOpen && (
        <div 
          className="fixed inset-0 bg-slate-900/35 backdrop-blur-sm z-30 md:hidden animate-fade-in print:hidden" 
          onClick={closeSidebar} 
        />
      )}

      {!hideSidebar && (
        <CirrusGuruSidebar
          session={session}
          fitur={fitur}
          activeMenu={activeMenu}
          setActiveMenu={setActiveMenu}
          sidebarCollapsed={sidebarCollapsed}
          setSidebarCollapsed={setSidebarCollapsed}
          sidebarOpen={sidebarOpen}
          closeSidebar={closeSidebar}
          menuTypes={menuTypes}
          isAdminUser={isAdminUser}
          isKurikulumUser={isKurikulumUser}
          canAccessRapor={canAccessRapor}
          canAccessEkskul={canAccessEkskul}
          canAccessCbt={canAccessCbt}
          showCalendarGuru={showCalendarGuru}
          showTabunganWaliKelas={showTabunganWaliKelas}
          showKasKelasWaliKelas={showKasKelasWaliKelas}
          currentFont={currentFont}
          cycleFont={cycleFont}
          isNativeFullScreen={isNativeFullScreen}
          hideSidebar={hideSidebar}
          toggleAppFullScreen={toggleAppFullScreen}
          handleSyncDataGuru={handleSyncDataGuru}
          isSyncing={isSyncing}
          unreadNotifCount={unreadNotifCount}
          setShowNotifPanel={setShowNotifPanel}
          handleLogout={handleLogout}
        />
      )}

      <main className="cirrus-main flex-1 flex flex-col min-w-0 bg-transparent relative print:overflow-visible print:p-0 print:m-0 print:bg-white print:block">
        <header className="cirrus-header px-4 sm:px-6 py-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] flex items-center justify-between sticky top-0 z-20 md:hidden print:hidden app-header-safe">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/logo.png?v=1784818000"
              alt="Logo"
              className="w-8 h-8 object-contain shrink-0"
            />
            <h1 className="font-cirrus-display font-bold text-slate-800 text-sm sm:text-base tracking-tight truncate select-none">eBudiMulia Guru</h1>
          </div>

          <div className="flex items-center gap-2">
            <ThemeModeToggle />
            {/* Fullscreen Toggle Button di Header (khusus browser web, menggantikan tombol resync) */}
            {!isNativeApp && (
              <button
                onClick={toggleAppFullScreen}
                title={isNativeFullScreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
                className="p-2 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all duration-200 cursor-pointer"
              >
                {isNativeFullScreen ? (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 9L4 4m0 0v4m0-4h4m12 0l-5 5m5-5v4m0-4h-4M4 20l5-5m-5 5v-4m0 4h4m12 0l-5-5m5 5v-4m0 4h-4"/></svg>
                ) : (
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-5h-4m4 0v4m0-4l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5h-4m4 0v-4m0 4l-5-5"/></svg>
                )}
              </button>
            )}

            {/* Notification Bell */}
            <button 
              onClick={() => setShowNotifPanel(true)}
              className="relative p-2.5 text-slate-500 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 rounded-xl transition-all duration-300 group"
              title="Notifikasi"
            >
              <svg 
                className="w-6 h-6 transition-transform duration-300 group-hover:rotate-[12deg]" 
                fill="none" 
                viewBox="0 0 24 24" 
                stroke="currentColor" 
                strokeWidth="2.2"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
              </svg>
              {unreadNotifCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-full ring-2 ring-white animate-pulse">
                  {unreadNotifCount}
                </span>
              )}
            </button>

            <div className="flex items-center gap-3 pl-1 border-l border-slate-200">
              <div className="hidden md:block text-right">
                <p className="text-sm font-bold text-slate-800 leading-tight">{session.nama_guru}</p>
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">{session.roles.map(r => r.nama).join(', ')}</p>
              </div>
              <div onClick={() => setActiveMenu('profil')} className="w-9 h-9 rounded-full border border-slate-200 bg-slate-50 shadow-sm overflow-hidden flex items-center justify-center font-bold text-slate-500 shrink-0 cursor-pointer hover:border-indigo-400 transition-colors">
                {session.foto_url ? <img src={session.foto_url} alt="Profile" className="w-full h-full object-cover" /> : session.nama_guru.charAt(0)}
              </div>
            </div>
          </div>
        </header>

        <div className="flex-1 p-2.5 pb-[calc(env(safe-area-inset-bottom,0px)+5.5rem)] sm:p-4 sm:pb-[calc(env(safe-area-inset-bottom,0px)+5.5rem)] md:pb-5 lg:p-5 2xl:p-6 flex flex-col dashboard-content-area overflow-y-auto overflow-x-hidden min-h-0 min-w-0 max-w-full">
          <div key={activeMenu} className="mobile-page-enter w-full min-w-0 max-w-full flex-1 flex flex-col min-h-0 relative">
            {/* Global Floating Full Screen Button */}
            {activeMenu !== 'data_presensi_siswa' && (
              <div className="absolute top-0 right-0 z-30 hidden md:block">
                <button 
                  onClick={toggleMenuFullScreen}
                  className="p-2 bg-white hover:bg-slate-50 text-slate-500 hover:text-indigo-600 rounded-xl border border-slate-200 shadow-sm transition-all duration-300 flex items-center justify-center"
                  title={isNativeFullScreen && hideSidebar ? "Keluar Layar Penuh" : "Layar Penuh"}
                >
                  {isNativeFullScreen && hideSidebar ? (
                    <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M9 9L4 4m0 0v4m0-4h4m12 0l-5 5m5-5v4m0-4h-4M4 20l5-5m-5 5v-4m0 4h-4"/></svg>
                  ) : (
                    <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-5h-4m4 0v-4m0 4l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5h-4m4 0v-4m0 4l-5-5"/></svg>
                  )}
                </button>
              </div>
            )}
            {activeMenu === 'dashboard' && (
              <>
                {session.roles.some(r => r.nama.toLowerCase().includes('kepala sekolah')) ? (
                  <DashboardEksekutifSection session={session} activeTa={activeTa} onNavigate={setActiveMenu} />
                ) : session.roles.some(r => r.nama.toLowerCase().includes('piket')) && (!session.kelas || session.kelas.length === 0) && (!session.guru_mapel_raw || session.guru_mapel_raw.length === 0) ? (
                  <PiketDashboardSection session={session} activeTa={activeTa} />
                ) : session.roles.some(r => r.nama?.toLowerCase() === 'bk' || r.nama?.toLowerCase().includes('bimbingan')) && (!session.kelas || session.kelas.length === 0) && (!session.guru_mapel_raw || session.guru_mapel_raw.length === 0) ? (
                  <BKDashboardSection session={session} activeTa={activeTa} onNavigate={setActiveMenu} />
                ) : (
                  <div className="animate-slide-up flex flex-col gap-5">
                    <div className="cirrus-sky-hero rounded-[22px] p-5 md:p-7 relative overflow-hidden">
                      <div className="relative z-10 space-y-2.5">
                        <h2 className="font-cirrus-display text-xl sm:text-2xl font-bold tracking-tight leading-snug">
                          Selamat Datang, {session.nama_guru}
                        </h2>
                        <p className="text-xs sm:text-sm max-w-xl leading-relaxed opacity-90">
                          Portal Guru &amp; Staff SMP Budi Mulia Jakarta.
                        </p>
                        <div className="flex items-center gap-2 flex-wrap pt-0.5">
                          <span style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="inline-block font-semibold px-3 py-1.5 rounded-xl text-[11px]">
                            Kelas Ampu: <strong className="font-extrabold">{allAssignedClassesStr}</strong>
                          </span>
                          {activeTa?.nama && (
                            <span style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="inline-block font-semibold px-3 py-1.5 rounded-xl text-[11px]">
                              T.A: <strong className="font-extrabold">{activeTa.nama}</strong>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Kartu Pengingat eBudiMulia Form Aktif untuk Guru */}
                    {session?.id && (
                      <EbmFormDashboardCard
                        role="Guru"
                        respondentKey={String(session.id)}
                        kelas=""
                      />
                    )}

                    {!dashboardWidgetsReady ? (
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                        <div className="lg:col-span-2 space-y-5">
                          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-xl bg-slate-100 animate-pulse" />
                                <div className="space-y-1.5">
                                  <div className="h-4 w-48 bg-slate-200 rounded-lg animate-pulse" />
                                  <div className="h-3 w-36 bg-slate-100 rounded-md animate-pulse" />
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <div className="h-8 w-24 bg-slate-100 rounded-xl animate-pulse" />
                                <div className="h-8 w-28 bg-slate-200 rounded-xl animate-pulse" />
                              </div>
                            </div>
                            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                              {[1, 2, 3, 4, 5, 6].map(i => (
                                <div key={i} className="h-20 rounded-2xl bg-slate-100 animate-pulse" />
                              ))}
                            </div>
                            <div className="h-3 w-full bg-slate-100 rounded-full animate-pulse" />
                            <div className="pt-2 space-y-2.5">
                              {[1, 2, 3, 4, 5].map(i => (
                                <div key={i} className="h-10 w-full bg-slate-50 border border-slate-100 rounded-xl animate-pulse" />
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="space-y-5">
                          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                            <div className="h-4 w-40 bg-slate-200 rounded-lg animate-pulse" />
                            <div className="h-8 w-full bg-slate-100 rounded-xl animate-pulse" />
                            {[1, 2, 3, 4].map(i => (
                              <div key={i} className="h-14 w-full bg-slate-50 border border-slate-100 rounded-xl animate-pulse" />
                            ))}
                          </div>
                          <div className="bg-white rounded-2xl border border-slate-200 p-5 flex items-center justify-center gap-2.5 text-slate-500 text-xs font-semibold">
                            <div className="w-4 h-4 border-2 border-slate-200 border-t-slate-700 rounded-full animate-spin" />
                            <span>Menyiapkan data beranda...</span>
                          </div>
                        </div>
                      </div>
                    ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start animate-fade-in">
                      {/* Kolom Utama (Kiri & Tengah) */}
                      <div className="lg:col-span-2 space-y-6">
                        
                        {/* 1. Widget Kehadiran Harian & Rekapan Kelas Perwalian (Khusus Wali Kelas - Paling Atas) */}
                        {waliKehadiran && (
                          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                            {/* Header Widget */}
                            <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white">
                              <div className="flex items-center gap-3">
                                <div style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }} className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0">
                                  <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                </div>
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <h3 className="font-bold text-slate-900 text-sm sm:text-base">Presensi Kelas Perwalian</h3>
                                    <span style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="px-2.5 py-0.5 font-extrabold text-[11px] rounded-full">
                                      Kelas {waliKehadiran.kelasNama}
                                    </span>
                                  </div>
                                  <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">Status kehadiran harian dan rekapan perwalian siswa</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => setShowExportKontakModal(true)}
                                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                                  className="px-3.5 py-1.5 hover:opacity-90 active:scale-95 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                                  title="Unduh Kontak Siswa & Orang Tua (.vcf / .csv)"
                                >
                                  <span>Unduh Kontak</span>
                                </button>
                                <button
                                  onClick={() => setShowModalPresensiWali(true)}
                                  style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                                  className="px-3.5 py-1.5 hover:opacity-90 active:scale-95 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                                  Kelola Presensi &rarr;
                                </button>
                              </div>
                            </div>

                            {/* Stat Boxes Grid (6 Statuses — Solid Pekat) */}
                            <div className="p-4 sm:p-5">
                              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-4">
                                {[
                                  { label: 'Hadir', value: waliKehadiran.hadir, bg: '#7AE582', color: '#0F172A' },
                                  { label: 'Terlambat', value: waliKehadiran.terlambat, bg: '#FFD166', color: '#0F172A' },
                                  { label: 'Sakit', value: waliKehadiran.sakit, bg: '#7CD4FD', color: '#0F172A' },
                                  { label: 'Izin', value: waliKehadiran.izin, bg: '#FF9248', color: '#0F172A' },
                                  { label: 'Alpa', value: waliKehadiran.alpa, bg: '#E94560', color: '#F9F7F7' },
                                  { label: 'Belum', value: waliKehadiran.belumPresensi, bg: '#1A1A2E', color: '#F9F7F7' },
                                ].map((st) => (
                                  <div
                                    key={st.label}
                                    style={{ backgroundColor: st.bg, color: st.color }}
                                    className="p-3 rounded-2xl text-center"
                                  >
                                    <div className="font-cirrus-display text-xl sm:text-2xl font-extrabold leading-none">{st.value}</div>
                                    <div className="text-[10px] font-bold uppercase tracking-wider mt-1.5 opacity-90">
                                      {st.label}
                                    </div>
                                  </div>
                                ))}
                              </div>

                              {/* Progress bar presensi harian */}
                              <div className="mb-5 bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                                <div className="flex justify-between text-xs font-semibold text-slate-700 mb-2">
                                  <span>Progres Kehadiran Hari Ini ({waliKehadiran.sudahPresensi}/{waliKehadiran.totalSiswa} Siswa)</span>
                                  <span className="font-extrabold text-slate-900">
                                    {waliKehadiran.totalSiswa > 0 
                                      ? Math.round((waliKehadiran.sudahPresensi / waliKehadiran.totalSiswa) * 100) 
                                      : 0}%
                                  </span>
                                </div>
                                <div className="w-full bg-slate-200 h-2.5 rounded-full overflow-hidden flex gap-0.5">
                                  <div className="h-full transition-all" style={{ backgroundColor: '#7AE582', width: `${waliKehadiran.totalSiswa > 0 ? (waliKehadiran.hadir / waliKehadiran.totalSiswa) * 100 : 0}%` }} title={`Hadir: ${waliKehadiran.hadir}`} />
                                  <div className="h-full transition-all" style={{ backgroundColor: '#FFD166', width: `${waliKehadiran.totalSiswa > 0 ? (waliKehadiran.terlambat / waliKehadiran.totalSiswa) * 100 : 0}%` }} title={`Terlambat: ${waliKehadiran.terlambat}`} />
                                  <div className="h-full transition-all" style={{ backgroundColor: '#7CD4FD', width: `${waliKehadiran.totalSiswa > 0 ? (waliKehadiran.sakit / waliKehadiran.totalSiswa) * 100 : 0}%` }} title={`Sakit: ${waliKehadiran.sakit}`} />
                                  <div className="h-full transition-all" style={{ backgroundColor: '#FF9248', width: `${waliKehadiran.totalSiswa > 0 ? (waliKehadiran.izin / waliKehadiran.totalSiswa) * 100 : 0}%` }} title={`Izin: ${waliKehadiran.izin}`} />
                                  <div className="h-full transition-all" style={{ backgroundColor: '#E94560', width: `${waliKehadiran.totalSiswa > 0 ? (waliKehadiran.alpa / waliKehadiran.totalSiswa) * 100 : 0}%` }} title={`Alpa: ${waliKehadiran.alpa}`} />
                                </div>
                              </div>

                              {/* Section Divider */}
                              <div className="border-t border-slate-100 pt-5">
                                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
                                  <div>
                                    <h4 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                                      Rekapan &amp; Statistik Kehadiran Kelas Perwalian
                                    </h4>
                                    <p className="text-[11px] text-slate-500 mt-0.5">
                                      Akumulasi Kehadiran Full {activeSemInfo?.nama || 'Semester 1'} ({activeTa?.nama || 'Aktif'})
                                    </p>
                                  </div>

                                  {/* Tab Navigation Solid Pekat */}
                                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl overflow-x-auto custom-scrollbar">
                                    <button
                                      onClick={() => setRecapTab('ringkasan')}
                                      style={recapTab === 'ringkasan' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                                      className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                                        recapTab === 'ringkasan' ? '' : 'text-slate-600 hover:text-slate-900'
                                      }`}
                                    >
                                      <span>Sorotan Perhatian</span>
                                    </button>
                                    <button
                                      onClick={() => setRecapTab('tabel')}
                                      style={recapTab === 'tabel' ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                                      className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                                        recapTab === 'tabel' ? '' : 'text-slate-600 hover:text-slate-900'
                                      }`}
                                    >
                                      <span>Tabel Kelas ({waliRecapList.length})</span>
                                    </button>
                                  </div>
                                </div>

                                {/* Tab 1: Sorotan & Attention Cards */}
                                {recapTab === 'ringkasan' && (
                                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                                    {/* Card: Sering Terlambat */}
                                    <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200/80 flex flex-col">
                                      <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70 mb-2.5">
                                        <div className="flex items-center gap-2">
                                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#FFD166' }}></span>
                                          <h5 className="font-bold text-xs text-slate-800 uppercase tracking-wider">Sering Terlambat</h5>
                                        </div>
                                        <span className="text-[10px] font-bold px-2 py-0.5 bg-slate-200/70 text-slate-700 rounded-md">Top 5</span>
                                      </div>
                                      
                                      <div className="space-y-2 flex-1">
                                        {waliRecapList.filter(s => s.terlambat > 0).sort((a, b) => b.terlambat - a.terlambat).slice(0, 5).length === 0 ? (
                                          <p className="text-xs text-slate-400 italic text-center py-4">Belum ada catatan keterlambatan</p>
                                        ) : (
                                          waliRecapList.filter(s => s.terlambat > 0).sort((a, b) => b.terlambat - a.terlambat).slice(0, 5).map(s => (
                                            <div key={s.nisn} className="flex items-center justify-between bg-white p-2 rounded-xl border border-slate-200/70">
                                              <div className="flex items-center gap-2 min-w-0">
                                                <div className="w-7 h-7 rounded-full overflow-hidden shrink-0 border border-slate-200">
                                                  <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                                                </div>
                                                <span className="text-xs font-semibold text-slate-800 truncate">{s.nama_lengkap}</span>
                                              </div>
                                              <span style={{ backgroundColor: '#FFD166', color: '#0F172A' }} className="px-2 py-0.5 text-[11px] font-extrabold rounded-lg shrink-0">
                                                {s.terlambat}x
                                              </span>
                                            </div>
                                          ))
                                        )}
                                      </div>
                                    </div>

                                    {/* Card: Banyak Sakit / Izin */}
                                    <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200/80 flex flex-col">
                                      <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70 mb-2.5">
                                        <div className="flex items-center gap-2">
                                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#7CD4FD' }}></span>
                                          <h5 className="font-bold text-xs text-slate-800 uppercase tracking-wider">Rekap Sakit &amp; Izin</h5>
                                        </div>
                                        <span className="text-[10px] font-bold px-2 py-0.5 bg-slate-200/70 text-slate-700 rounded-md">Top 5</span>
                                      </div>

                                      <div className="space-y-2 flex-1">
                                        {waliRecapList.filter(s => (s.sakit + s.izin) > 0).sort((a, b) => (b.sakit + b.izin) - (a.sakit + a.izin)).slice(0, 5).length === 0 ? (
                                          <p className="text-xs text-slate-400 italic text-center py-4">Tidak ada siswa yang tidak hadir sakit/izin.</p>
                                        ) : (
                                          waliRecapList.filter(s => (s.sakit + s.izin) > 0).sort((a, b) => (b.sakit + b.izin) - (a.sakit + a.izin)).slice(0, 5).map(s => (
                                            <div key={s.nisn} className="flex items-center justify-between bg-white p-2 rounded-xl border border-slate-200/70">
                                              <div className="flex items-center gap-2 min-w-0">
                                                <div className="w-7 h-7 rounded-full overflow-hidden shrink-0 border border-slate-200">
                                                  <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                                                </div>
                                                <span className="text-xs font-semibold text-slate-800 truncate">{s.nama_lengkap}</span>
                                              </div>
                                              <div className="flex gap-1 shrink-0">
                                                {s.sakit > 0 && <span style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }} className="px-2 py-0.5 text-[11px] font-extrabold rounded-lg">{s.sakit} S</span>}
                                                {s.izin > 0 && <span style={{ backgroundColor: '#FF9248', color: '#0F172A' }} className="px-2 py-0.5 text-[11px] font-extrabold rounded-lg">{s.izin} I</span>}
                                              </div>
                                            </div>
                                          ))
                                        )}
                                      </div>
                                    </div>

                                    {/* Card: Catatan Alpa */}
                                    <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200/80 flex flex-col">
                                      <div className="flex items-center justify-between pb-2.5 border-b border-slate-200/70 mb-2.5">
                                        <div className="flex items-center gap-2">
                                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#E94560' }}></span>
                                          <h5 className="font-bold text-xs text-slate-800 uppercase tracking-wider">Catatan Alpa</h5>
                                        </div>
                                        <span className="text-[10px] font-bold px-2 py-0.5 bg-slate-200/70 text-slate-700 rounded-md">Perhatian</span>
                                      </div>

                                      <div className="space-y-2 flex-1">
                                        {waliRecapList.filter(s => s.alpa > 0).sort((a, b) => b.alpa - a.alpa).slice(0, 5).length === 0 ? (
                                          <p className="text-xs text-slate-400 italic text-center py-4">Nihil alpa! Semua hadir/berketerangan</p>
                                        ) : (
                                          waliRecapList.filter(s => s.alpa > 0).sort((a, b) => b.alpa - a.alpa).slice(0, 5).map(s => (
                                            <div key={s.nisn} className="flex items-center justify-between bg-white p-2 rounded-xl border border-slate-200/70">
                                              <div className="flex items-center gap-2 min-w-0">
                                                <div className="w-7 h-7 rounded-full overflow-hidden shrink-0 border border-slate-200">
                                                  <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                                                </div>
                                                <span className="text-xs font-semibold text-slate-800 truncate">{s.nama_lengkap}</span>
                                              </div>
                                              <span style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="px-2 py-0.5 text-[11px] font-extrabold rounded-lg shrink-0">
                                                {s.alpa}x Alpa
                                              </span>
                                            </div>
                                          ))
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Tab 2: Tabel Rekapan Kehadiran Kelas Lengkap */}
                                {recapTab === 'tabel' && (
                                  <div className="space-y-3">
                                    <div className="flex items-center justify-between gap-3">
                                      <input
                                        type="text"
                                        placeholder="Cari nama siswa..."
                                        value={recapSearchText}
                                        onChange={e => setRecapSearchText(e.target.value)}
                                        className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none w-full sm:w-64"
                                      />
                                      <span className="text-xs text-slate-500 shrink-0 font-medium">
                                        Total Siswa: <strong className="text-slate-700">{waliRecapList.length}</strong>
                                        {waliEffectiveDays > 0 && (
                                          <> • Hari Efektif: <strong className="text-slate-700">{waliEffectiveDays} hari</strong></>
                                        )}
                                      </span>
                                    </div>

                                    <div className="border border-slate-200 rounded-xl bg-white max-h-80 overflow-x-auto overflow-y-auto custom-scrollbar">
                                      <table className="w-full text-left text-xs whitespace-nowrap">
                                        <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10 text-slate-600 font-bold">
                                          <tr>
                                            <th className="px-3 py-2.5 text-center w-10">No</th>
                                            <th className="px-3 py-2.5">Nama Siswa</th>
                                            <th className="px-3 py-2.5 text-center">Hadir (H)</th>
                                            <th className="px-3 py-2.5 text-center text-orange-600">Terlambat (T)</th>
                                            <th className="px-3 py-2.5 text-center text-blue-600">Sakit (S)</th>
                                            <th className="px-3 py-2.5 text-center text-purple-600">Izin (I)</th>
                                            <th className="px-3 py-2.5 text-center text-rose-600">Alpa (A)</th>
                                            <th className="px-3 py-2.5 text-center">% Kehadiran</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                          {waliRecapList
                                            .filter(s => s.nama_lengkap.toLowerCase().includes(recapSearchText.toLowerCase()) || s.nisn.includes(recapSearchText))
                                            .sort((a, b) => String(a.nama_lengkap || '').localeCompare(String(b.nama_lengkap || ''), 'id'))
                                            .map((s, idx) => {
                                              const totalDays = s.hadir + s.terlambat + s.sakit + s.izin + s.alpa
                                              const denom = waliEffectiveDays > 0 ? waliEffectiveDays : totalDays
                                              const pct = denom > 0 ? Math.min(100, Math.round(((s.hadir + s.terlambat) / denom) * 100)) : 100
                                              return (
                                                <tr key={s.nisn || idx} className="hover:bg-slate-50 transition-colors">
                                                  <td className="px-3 py-2 text-center text-slate-400 font-medium">{idx + 1}</td>
                                                  <td className="px-3 py-2 font-semibold text-slate-800">
                                                    <div className="flex items-center gap-2">
                                                      <div className="w-6 h-6 rounded-full overflow-hidden shrink-0 border border-slate-200">
                                                        <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                                                      </div>
                                                      <span>{s.nama_lengkap}</span>
                                                    </div>
                                                  </td>
                                                  <td className="px-3 py-2 text-center font-bold text-emerald-600">{s.hadir}</td>
                                                  <td className="px-3 py-2 text-center font-bold text-orange-600">{s.terlambat}</td>
                                                  <td className="px-3 py-2 text-center font-bold text-blue-600">{s.sakit}</td>
                                                  <td className="px-3 py-2 text-center font-bold text-purple-600">{s.izin}</td>
                                                  <td className="px-3 py-2 text-center font-bold text-rose-600">{s.alpa}</td>
                                                  <td className="px-3 py-2 text-center">
                                                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                                                      pct >= 90 ? 'bg-emerald-100 text-emerald-700' : (pct >= 75 ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700')
                                                    }`}>
                                                      {pct}%
                                                    </span>
                                                  </td>
                                                </tr>
                                              )
                                            })}
                                        </tbody>
                                      </table>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        )}



                        {/* 2. Jadwal Mengajar Hari Ini (Hanya Tampil Jika Memiliki Jam Mengajar) */}
                        {hasTeachingDuties && (
                          <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm">
                          <div className="flex items-center justify-between pb-3.5 border-b border-slate-100 mb-4 gap-2">
                            <div className="flex items-center gap-2.5">
                              <div style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }} className="w-9 h-9 rounded-[12px] flex items-center justify-center shrink-0">
                                <svg className="w-4.5 h-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>
                              </div>
                              <div>
                                <h3 className="font-bold text-slate-900 text-sm sm:text-base">Jadwal Mengajar Hari Ini</h3>
                                <p className="text-[11px] text-slate-500">
                                  {showAllJadwal 
                                    ? `Menampilkan seluruh jadwal hari ini (${jadwalHariIni.length})` 
                                    : 'Jadwal jam saat ini & 1 jam ke depan'}
                                </p>
                              </div>
                            </div>

                            {jadwalHariIni.length > 0 && (
                              <button 
                                onClick={() => setShowAllJadwal(!showAllJadwal)} 
                                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                                className="text-[11px] font-bold hover:opacity-90 px-3 py-1.5 rounded-xl transition-all shrink-0 cursor-pointer"
                              >
                                {showAllJadwal ? 'Ringkas' : `Semua (${jadwalHariIni.length})`}
                              </button>
                            )}
                          </div>

                          {jadwalHariIni.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
                              <div className="w-11 h-11 rounded-full bg-slate-100 flex items-center justify-center mb-2.5">
                                <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" /></svg>
                              </div>
                              <p className="text-xs sm:text-sm font-bold text-slate-800">Tidak Ada Jadwal Mengajar</p>
                              <p className="text-[11px] text-slate-500 mt-1 max-w-sm">Jadwal mengajar Anda hari ini belum diatur oleh kurikulum.</p>
                            </div>
                          ) : displayJadwal.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-6 px-4 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
                              <p className="text-xs font-semibold text-slate-600">Tidak ada jadwal mengajar di jam ini atau 1 jam ke depan.</p>
                              <button onClick={() => setShowAllJadwal(true)} style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }} className="mt-2.5 px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer">
                                Tampilkan semua {jadwalHariIni.length} jadwal &rarr;
                              </button>
                            </div>
                          ) : (
                            <div className="relative border-l-2 border-slate-200 pl-4 ml-3 space-y-4 py-1">
                              {displayJadwal.map((j) => {
                                const endTimeStr = getWaktuSelesai(j)
                                const isCurrent = (() => {
                                  if (!j.waktu_mulai) return false
                                  const now = new Date()
                                  const currentMinutes = now.getHours() * 60 + now.getMinutes()
                                  const [h1, m1] = j.waktu_mulai.split(':').map(Number)
                                  const [h2, m2] = endTimeStr !== '-' ? endTimeStr.split(':').map(Number) : [h1 + 1, m1]
                                  return currentMinutes >= (h1 * 60 + m1) && currentMinutes <= (h2 * 60 + m2)
                                })()

                                return (
                                  <div key={j.id} className="relative group">
                                    {/* Dot Indicator */}
                                    <div
                                      style={{ backgroundColor: isCurrent ? '#7AE582' : '#0F3460' }}
                                      className="absolute -left-[22px] top-1.5 w-3 h-3 rounded-full ring-2 ring-white"
                                    />
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <h4 className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                                            {j.mata_pelajaran?.nama || 'Mata Pelajaran'}
                                          </h4>
                                          {isCurrent && (
                                            <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-2 py-0.5 text-[10px] font-extrabold rounded-md shrink-0">
                                              Jam Saat Ini
                                            </span>
                                          )}
                                        </div>
                                        <p className="text-[11px] text-slate-500 mt-0.5">
                                          Jam Ke-{j.jam_ke} • Kelas {j.kelas} {j.keterangan ? `(${j.keterangan})` : ''}
                                        </p>
                                      </div>
                                      <span
                                        style={
                                          isCurrent
                                            ? { backgroundColor: '#7AE582', color: '#0F172A' }
                                            : { backgroundColor: '#1A1A2E', color: '#F9F7F7' }
                                        }
                                        className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-xl shrink-0"
                                      >
                                        {j.waktu_mulai?.slice(0, 5)} - {endTimeStr}
                                      </span>
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                        )}

                        {/* 3. Berita Sekolah */}
                        <GuruDashboardBerita session={session} />
                      </div>

                      {/* Kolom Kanan (Informasi & Navigasi Cepat) */}
                      <div className="space-y-5">
                        
                        {/* A. Catatan Poin Siswa (Positif & Negatif) */}
                        <GuruDashboardPoinWidget
                          session={session}
                          activeTa={activeTa}
                          setActiveMenu={setActiveMenu}
                          fitur={fitur}
                        />

                        {/* B. Quick Actions (Solid BNI Icon Palette) */}
                        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-sm">
                          <h3 className="font-bold text-slate-900 text-xs mb-3.5 uppercase tracking-wider">Aksi Cepat</h3>
                          <div className="space-y-2">
                            {fitur.has('input_nilai') && (
                              <button 
                                onClick={() => setActiveMenu('input_nilai')}
                                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-200/80 hover:bg-slate-50 transition-all text-left group cursor-pointer"
                              >
                                <div className="flex items-center gap-3">
                                  <div style={{ backgroundColor: '#99B4FF', color: '#0F172A' }} className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6M9 16h4M17 21H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                  </div>
                                  <div>
                                    <div className="text-xs font-bold text-slate-900">Input Nilai Siswa</div>
                                    <div className="text-[11px] text-slate-500 mt-0.5">Kelola nilai akademik siswa kelas ampu</div>
                                  </div>
                                </div>
                                <svg className="w-4 h-4 text-slate-400 group-hover:translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                              </button>
                            )}

                            {canAccessCbt && (
                              <button 
                                onClick={() => setActiveMenu('cbt_bank_soal')}
                                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-200/80 hover:bg-slate-50 transition-all text-left group cursor-pointer"
                              >
                                <div className="flex items-center gap-3">
                                  <div style={{ backgroundColor: '#C4A5FF', color: '#0F172A' }} className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                  </div>
                                  <div>
                                    <div className="text-xs font-bold text-slate-900">Penilaian Digital (CBT)</div>
                                    <div className="text-[11px] text-slate-500 mt-0.5">Kelola bank soal &amp; pantau sesi ujian</div>
                                  </div>
                                </div>
                                <svg className="w-4 h-4 text-slate-400 group-hover:translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                              </button>
                            )}

                            {(fitur.has('upload_dokumen_guru') || fitur.has('kelola_dokumen_guru')) && (
                              <button 
                                onClick={() => setActiveMenu('dokumen_guru')}
                                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-200/80 hover:bg-slate-50 transition-all text-left group cursor-pointer"
                              >
                                <div className="flex items-center gap-3">
                                  <div style={{ backgroundColor: '#7CD4FD', color: '#0F172A' }} className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                                  </div>
                                  <div>
                                    <div className="text-xs font-bold text-slate-900">Upload Dokumen Guru</div>
                                    <div className="text-[11px] text-slate-500 mt-0.5">Upload RPP, Silabus, atau dokumen ajar</div>
                                  </div>
                                </div>
                                <svg className="w-4 h-4 text-slate-400 group-hover:translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                              </button>
                            )}

                            {fitur.has('catat_poin') && (
                              <button 
                                onClick={() => setActiveMenu('catat_poin')}
                                className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-200/80 hover:bg-slate-50 transition-all text-left group cursor-pointer"
                              >
                                <div className="flex items-center gap-3">
                                  <div style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="w-9 h-9 rounded-[11px] flex items-center justify-center shrink-0">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                                  </div>
                                  <div>
                                    <div className="text-xs font-bold text-slate-900">Catat Poin Siswa</div>
                                    <div className="text-[11px] text-slate-500 mt-0.5">Catat poin prestasi &amp; pelanggaran siswa</div>
                                  </div>
                                </div>
                                <svg className="w-4 h-4 text-slate-400 group-hover:translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* B. Kalender Agenda Bulanan */}
                        <div className="space-y-4">
                          <CalendarWidget 
                            programs={programBulanIni} 
                            onDateSelect={(date) => {
                              setSelectedDate(date)
                              const dStr = date.toISOString().split('T')[0]
                              const activeEvents = programBulanIni.filter(p => p.tanggal_mulai === dStr)
                              setSelectedDateEvents(activeEvents)
                            }} 
                          />
                          
                          {/* List Agenda untuk tanggal terpilih */}
                          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm transition-all">
                            <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">
                              Agenda Kegiatan ({selectedDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long' })})
                            </h4>
                            {selectedDateEvents.length === 0 ? (
                              <p className="text-xs text-slate-400 italic py-2">Tidak ada agenda sekolah pada tanggal ini.</p>
                            ) : (
                              <div className="space-y-3">
                                {selectedDateEvents.map(e => (
                                  <div key={e.id} className="p-3 bg-slate-50 rounded-xl border border-slate-100 animate-fade-in">
                                    <div className="text-xs font-bold text-slate-800">{e.nama}</div>
                                    {e.deskripsi && <div className="text-[10px] text-slate-500 mt-1">{e.deskripsi}</div>}
                                    <div className="flex justify-between items-center mt-2 pt-2 border-t border-slate-200/40">
                                      <span className="text-[9px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full uppercase tracking-wider">{e.status}</span>
                                      <span className="text-[9px] text-slate-400 font-medium">Visual: {e.visibilitas}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                    )}

                  </div>
                )}
              </>
            )}

            {activeMenu === 'jurnal_mengajar' && (
              <JurnalMengajarSection session={session} activeTa={activeTa} semester={jadwalSemester} />
            )}

            {activeMenu === 'pengacak_duduk' && fitur.has('lihat_data_siswa') && session.kelas?.length > 0 && (
              <PengacakTempatDudukSection
                waliStudents={waliStudents}
                activeTaData={activeTa}
                session={session}
              />
            )}

            {activeMenu === 'siswa_wali' && fitur.has('lihat_data_siswa') && (
              <div className="animate-slide-up flex flex-col h-[calc(100vh-2rem-57px)] md:h-[calc(100vh-3rem)]">
                <div className="mb-6 shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-bold text-slate-800">Daftar Siswa Wali Kelas</h2>
                    <p className="text-slate-500 text-sm font-semibold mt-0.5">Kelas Perwalian: <span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 rounded-md font-bold text-xs border border-indigo-100">{waliClassesStr}</span></p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowExportKontakModal(true)}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all self-start sm:self-auto active:scale-95 cursor-pointer"
                    title="Unduh Kontak Siswa & Orang Tua (.vcf / .csv)"
                  >
                    <span>📥</span>
                    <span>Unduh Kontak Siswa & Ortu</span>
                  </button>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm mb-6 shrink-0">
                  <div className="flex flex-col md:flex-row gap-4 mb-4">
                    <div className="relative flex-1">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <svg className="h-5 w-5 text-slate-500" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clipRule="evenodd" />
                        </svg>
                      </div>
                      <input type="text" placeholder="Cari nama atau NISN..." value={siswaSearch} onChange={(e) => setSiswaSearch(e.target.value)}
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 placeholder-slate-400 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 transition" />
                    </div>
                  </div>

                  {uniqueWaliClasses.length > 0 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-hide">
                      <button
                        onClick={() => setSiswaClassFilter('all')}
                        className={`whitespace-nowrap px-5 py-2 rounded-full text-sm font-medium transition-colors border ${siswaClassFilter === 'all'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-md'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                          }`}
                      >
                        Semua Kelas ({waliStudents.length})
                      </button>
                      {uniqueWaliClasses.map(c => {
                        const count = waliStudents.filter(s => s.kelas === c).length
                        return (
                          <button
                            key={c}
                            onClick={() => setSiswaClassFilter(c)}
                            className={`whitespace-nowrap px-5 py-2 rounded-full text-sm font-medium transition-colors border ${siswaClassFilter === c
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-md'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                              }`}
                          >
                            {c} ({count})
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex-1 flex flex-col min-h-0">
                  {/* MOBILE LIST VIEW (Tampilan Simpel Khusus HP/Tablet - Tidak Perlu Scroll Horizontal) */}
                  <div className="md:hidden overflow-y-auto divide-y divide-slate-100 flex-1">
                    {filteredWaliStudents.length === 0 ? (
                      <div className="p-8 text-center text-slate-500 text-sm">
                        Tidak ada siswa yang cocok dengan filter.
                      </div>
                    ) : (
                      filteredWaliStudents.map((s, idx) => {
                        const todayRec = waliTodayPresensiMap[s.nisn]
                        const currSt = todayRec?.status ? todayRec.status.toUpperCase() : null
                        const isHadir = currSt === 'H' || currSt === 'HADIR'
                        const isTerlambat = currSt === 'T' || currSt === 'TERLAMBAT'
                        const isSakit = currSt === 'S' || currSt === 'SAKIT'
                        const isIzin = currSt === 'I' || currSt === 'IZIN'
                        const isAlpa = currSt === 'A' || currSt === 'ALPA'

                        return (
                          <div
                            key={s.nisn || s.id || idx}
                            onClick={() => setSelectedStudent(s)}
                            className="p-3.5 hover:bg-indigo-50/50 active:bg-indigo-100/60 cursor-pointer transition-all flex items-center justify-between gap-3 group"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="relative shrink-0">
                                <div className="w-11 h-11 rounded-full overflow-hidden border border-slate-200 shadow-2xs">
                                  <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                                </div>
                                <span className="absolute -bottom-1 -right-1 w-4 h-4 bg-slate-800 text-white rounded-full text-[9px] font-black flex items-center justify-center">
                                  {idx + 1}
                                </span>
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="font-bold text-slate-900 text-sm truncate group-hover:text-indigo-600 transition-colors">
                                    {s.nama_lengkap}
                                  </p>
                                  <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded font-bold text-[10px] border border-indigo-100 shrink-0">
                                    {s.kelas}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 mt-1 flex-wrap">
                                  <span className="font-mono text-[11px] text-slate-500">NISN: {s.nisn}</span>
                                  {isHadir ? (
                                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full font-bold text-[10px] border border-emerald-200">
                                      ✅ Hadir {todayRec?.waktu && `(${todayRec.waktu.slice(0, 5)})`}
                                    </span>
                                  ) : isTerlambat ? (
                                    <span className="px-2 py-0.5 bg-orange-100 text-orange-800 rounded-full font-bold text-[10px] border border-orange-200">
                                      ⏰ Terlambat {todayRec?.waktu && `(${todayRec.waktu.slice(0, 5)})`}
                                    </span>
                                  ) : isSakit ? (
                                    <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded-full font-bold text-[10px] border border-blue-200">
                                      🏥 Sakit
                                    </span>
                                  ) : isIzin ? (
                                    <span className="px-2 py-0.5 bg-purple-100 text-purple-800 rounded-full font-bold text-[10px] border border-purple-200">
                                      📋 Izin
                                    </span>
                                  ) : isAlpa ? (
                                    <span className="px-2 py-0.5 bg-rose-100 text-rose-800 rounded-full font-bold text-[10px] border border-rose-200">
                                      ❌ Alpa
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 bg-slate-100 text-slate-500 rounded-full font-semibold text-[10px] border border-slate-200">
                                      Belum Presensi
                                    </span>
                                  )}
                                  {/* Indikator No HP Siswa & Ortu (Mobile) */}
                                  <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                                    {(() => {
                                      const digits = String(s.no_whatsapp || '').replace(/[^0-9]/g, '')
                                      const hasHp = digits.length >= 7
                                      return hasHp ? (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-0.5" title={`No. HP Siswa: ${s.no_whatsapp}`}>
                                          <span>📱 Siswa</span>
                                          <span className="text-emerald-600 font-black">✓</span>
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-400 border border-slate-200 inline-flex items-center gap-0.5" title="Nomor HP siswa belum diisi">
                                          <span>📱 Siswa</span>
                                          <span className="text-slate-400 font-black">✕</span>
                                        </span>
                                      )
                                    })()}
                                    {(() => {
                                      const digits = String(s.no_hp_ortu || '').replace(/[^0-9]/g, '')
                                      const hasHp = digits.length >= 7
                                      return hasHp ? (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200 inline-flex items-center gap-0.5" title={`No. HP Ortu (${s.nama_ortu || 'Orang Tua'}): ${s.no_hp_ortu}`}>
                                          <span>👨‍👩‍👧 Ortu</span>
                                          <span className="text-teal-600 font-black">✓</span>
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-400 border border-slate-200 inline-flex items-center gap-0.5" title="Nomor HP orang tua belum diisi">
                                          <span>👨‍👩‍👧 Ortu</span>
                                          <span className="text-slate-400 font-black">✕</span>
                                        </span>
                                      )
                                    })()}
                                  </div>
                                </div>
                              </div>
                            </div>
                            <div className="shrink-0 flex items-center gap-1 text-slate-400 group-hover:text-indigo-600 transition-colors">
                              <svg className="w-5 h-5 text-slate-300 group-hover:text-indigo-600 group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7" />
                              </svg>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>

                  {/* DESKTOP TABLE VIEW (>= md) */}
                  <div className="hidden md:block overflow-auto flex-1">
                    <table className="w-full text-left text-sm whitespace-nowrap">
                      <thead className="sticky top-0 z-10 bg-slate-50 shadow-sm">
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                          <th className="px-6 py-4 font-semibold w-12 text-center">No</th>
                          <th className="px-6 py-4 font-semibold">NISN</th>
                          <th className="px-6 py-4 font-semibold">Nama Siswa</th>
                          <th className="px-6 py-4 font-semibold">Kelas</th>
                          <th className="px-6 py-4 font-semibold text-center">Status Presensi Hari Ini</th>
                          <th className="px-6 py-4 font-semibold text-center">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredWaliStudents.length === 0 ? (
                          <tr><td colSpan="6" className="px-6 py-8 text-center text-slate-500">Tidak ada siswa yang cocok dengan filter.</td></tr>
                        ) : filteredWaliStudents.map((s, idx) => {
                          const todayRec = waliTodayPresensiMap[s.nisn]
                          const currSt = todayRec?.status ? todayRec.status.toUpperCase() : null
                          const isHadir = currSt === 'H' || currSt === 'HADIR'
                          const isTerlambat = currSt === 'T' || currSt === 'TERLAMBAT'
                          const isSakit = currSt === 'S' || currSt === 'SAKIT'
                          const isIzin = currSt === 'I' || currSt === 'IZIN'
                          const isAlpa = currSt === 'A' || currSt === 'ALPA'

                          return (
                            <tr 
                              key={s.nisn || s.id || idx} 
                              onClick={() => setSelectedStudent(s)}
                              className="hover:bg-indigo-50/50 cursor-pointer transition-colors group"
                            >
                              <td className="px-6 py-4 text-center text-slate-500 font-medium">{idx + 1}</td>
                              <td className="px-6 py-4 font-mono text-xs font-semibold text-slate-600">{s.nisn}</td>
                              <td className="px-6 py-4">
                                <div className="flex items-center gap-3">
                                  <div className="w-8 h-8 rounded-full overflow-hidden shrink-0 border border-slate-200 shadow-2xs">
                                    <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                                  </div>
                                  <div>
                                    <div className="font-bold text-slate-800 group-hover:text-indigo-600 transition-colors">{s.nama_lengkap}</div>
                                    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                      {/* No HP Siswa */}
                                      {(() => {
                                        const digits = String(s.no_whatsapp || '').replace(/[^0-9]/g, '')
                                        const hasHp = digits.length >= 7
                                        return hasHp ? (
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-0.5" title={`No. HP Siswa: ${s.no_whatsapp}`}>
                                            <span>📱 Siswa</span>
                                            <span className="text-emerald-600 font-black">✓</span>
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-400 border border-slate-200 inline-flex items-center gap-0.5" title="Nomor HP siswa belum diisi">
                                            <span>📱 Siswa</span>
                                            <span className="text-slate-400 font-black">✕</span>
                                          </span>
                                        )
                                      })()}

                                      {/* No HP Ortu */}
                                      {(() => {
                                        const digits = String(s.no_hp_ortu || '').replace(/[^0-9]/g, '')
                                        const hasHp = digits.length >= 7
                                        return hasHp ? (
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200 inline-flex items-center gap-0.5" title={`No. HP Ortu (${s.nama_ortu || 'Orang Tua'}): ${s.no_hp_ortu}`}>
                                            <span>👨‍👩‍👧 Ortu</span>
                                            <span className="text-teal-600 font-black">✓</span>
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-400 border border-slate-200 inline-flex items-center gap-0.5" title="Nomor HP orang tua belum diisi">
                                            <span>👨‍👩‍👧 Ortu</span>
                                            <span className="text-slate-400 font-black">✕</span>
                                          </span>
                                        )
                                      })()}
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-6 py-4"><span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 rounded-md font-bold text-xs border border-indigo-100">{s.kelas}</span></td>
                              
                              {/* Status Presensi Harian (Read-Only Indicator) */}
                              <td className="px-6 py-4 text-center">
                                {isHadir ? (
                                  <span className="px-3 py-1 bg-emerald-100 text-emerald-800 rounded-full font-bold text-xs border border-emerald-200 inline-flex items-center gap-1">
                                    ✅ Hadir {todayRec?.waktu && `(${todayRec.waktu.slice(0, 5)})`}
                                  </span>
                                ) : isTerlambat ? (
                                  <span className="px-3 py-1 bg-orange-100 text-orange-800 rounded-full font-bold text-xs border border-orange-200 inline-flex items-center gap-1">
                                    ⏰ Terlambat {todayRec?.waktu && `(${todayRec.waktu.slice(0, 5)})`}
                                  </span>
                                ) : isSakit ? (
                                  <span className="px-3 py-1 bg-blue-100 text-blue-800 rounded-full font-bold text-xs border border-blue-200 inline-flex items-center gap-1">
                                    🏥 Sakit
                                  </span>
                                ) : isIzin ? (
                                  <span className="px-3 py-1 bg-purple-100 text-purple-800 rounded-full font-bold text-xs border border-purple-200 inline-flex items-center gap-1">
                                    📋 Izin
                                  </span>
                                ) : isAlpa ? (
                                  <span className="px-3 py-1 bg-rose-100 text-rose-800 rounded-full font-bold text-xs border border-rose-200 inline-flex items-center gap-1">
                                    ❌ Alpa
                                  </span>
                                ) : (
                                  <span className="px-3 py-1 bg-slate-100 text-slate-500 rounded-full font-semibold text-xs border border-slate-200">
                                    Belum Presensi
                                  </span>
                                )}
                              </td>

                              <td className="px-6 py-4 text-center">
                                <span className="px-3 py-1.5 bg-indigo-50 group-hover:bg-indigo-600 text-indigo-700 group-hover:text-white rounded-lg text-xs font-bold transition-all shadow-2xs">
                                  Lihat Detail 👁️
                                </span>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {activeMenu === 'data_presensi_siswa' && fitur.has('kelola_presensi_sekolah') && (
              <DataPresensiSiswaSection 
                session={session} 
                activeTa={activeTa} 
                isFullScreen={hideSidebar}
                toggleFullScreen={toggleMenuFullScreen}
              />
            )}

            {activeMenu === 'presensi_kelas' && session.kelas?.length > 0 && (
              <div className="flex-1 flex flex-col min-h-0 animate-fade-in">
                <PresensiMatriksRekapSection 
                  session={session} 
                  activeTa={activeTa} 
                  initialKelas={session.kelas[0]?.kelas || ''}
                  allowedClasses={session.kelas.map(k => k.kelas).filter(Boolean)}
                  isWaliMode={true}
                />
              </div>
            )}

            {activeMenu === 'tabungan_siswa' && (
              <TabunganSiswaSection 
                session={session} 
                activeTa={activeTa} 
                mode="guru"
                fotos={fotos}
              />
            )}

            {activeMenu === 'kas_kelas' && (
              <KasKelasSection
                session={session}
                activeTa={activeTa}
                mode="guru"
              />
            )}

            {activeMenu === 'siswa_mapel' && fitur.has('lihat_data_siswa') && (
              <div className="animate-slide-up flex flex-col h-[calc(100vh-2rem-57px)] md:h-[calc(100vh-3rem)]">
                <div className="mb-6 shrink-0">
                  <p className="text-slate-500 text-sm font-semibold">Kelas Mata Pelajaran: <span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 rounded-md font-bold text-xs border border-indigo-100">{mapelClassesStr}</span></p>
                </div>

                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm mb-6 shrink-0">
                  <div className="flex flex-col md:flex-row gap-4 mb-4">
                    <div className="relative flex-1">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <svg className="h-5 w-5 text-slate-500" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clipRule="evenodd" />
                        </svg>
                      </div>
                      <input type="text" placeholder="Cari nama atau NISN..." value={siswaSearch} onChange={(e) => setSiswaSearch(e.target.value)}
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 placeholder-slate-400 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 transition" />
                    </div>
                  </div>

                  {uniqueMapelClasses.length > 0 && (
                    <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-hide">
                      <button
                        onClick={() => setSiswaClassFilter('all')}
                        className={`whitespace-nowrap px-5 py-2 rounded-full text-sm font-medium transition-colors border ${siswaClassFilter === 'all'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-md'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                          }`}
                      >
                        Semua Kelas ({mapelStudents.length})
                      </button>
                      {uniqueMapelClasses.map(c => {
                        const count = mapelStudents.filter(s => s.kelas === c).length
                        return (
                          <button
                            key={c}
                            onClick={() => setSiswaClassFilter(c)}
                            className={`whitespace-nowrap px-5 py-2 rounded-full text-sm font-medium transition-colors border ${siswaClassFilter === c
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-md'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
                              }`}
                          >
                            {c} ({count})
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex-1 flex flex-col min-h-0">
                  {/* MOBILE LIST VIEW (Tampilan Simpel Khusus HP/Tablet) */}
                  <div className="md:hidden overflow-y-auto divide-y divide-slate-100 flex-1">
                    {filteredMapelStudents.length === 0 ? (
                      <div className="p-8 text-center text-slate-500 text-sm">
                        Tidak ada siswa yang cocok dengan filter.
                      </div>
                    ) : (
                      filteredMapelStudents.map((s, idx) => (
                        <div
                          key={s.nisn || idx}
                          onClick={() => setSelectedStudent(s)}
                          className="p-3.5 hover:bg-indigo-50/50 active:bg-indigo-100/60 cursor-pointer transition-all flex items-center justify-between gap-3 group"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="relative shrink-0">
                              <div className="w-11 h-11 rounded-full overflow-hidden border border-slate-200 shadow-2xs">
                                <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                              </div>
                              <span className="absolute -bottom-1 -right-1 w-4 h-4 bg-slate-800 text-white rounded-full text-[9px] font-black flex items-center justify-center">
                                {idx + 1}
                              </span>
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-bold text-slate-900 text-sm truncate group-hover:text-indigo-600 transition-colors">
                                  {s.nama_lengkap}
                                </p>
                                <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-700 rounded font-bold text-[10px] border border-indigo-100 shrink-0">
                                  {s.kelas}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 mt-1 flex-wrap">
                                <span className="font-mono text-[11px] text-slate-500">NISN: {s.nisn}</span>
                                {session.mapels?.map(m => (
                                  <span key={m} className="px-2 py-0.5 bg-slate-100 text-slate-600 rounded font-medium text-[10px] border border-slate-200">
                                    {m}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 flex items-center gap-1 text-slate-400 group-hover:text-indigo-600 transition-colors">
                            <svg className="w-5 h-5 text-slate-300 group-hover:text-indigo-600 group-hover:translate-x-0.5 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M9 5l7 7-7 7" />
                            </svg>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* DESKTOP TABLE VIEW (>= md) */}
                  <div className="hidden md:block overflow-auto flex-1">
                    <table className="w-full text-left text-sm whitespace-nowrap">
                      <thead className="sticky top-0 z-10 bg-slate-50 shadow-sm">
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                          <th className="px-5 py-4 font-semibold w-12 text-center">No</th>
                          <th className="px-5 py-4 font-semibold">Nama Siswa</th>
                          <th className="px-5 py-4 font-semibold">NISN</th>
                          <th className="px-5 py-4 font-semibold text-center">Kelas</th>
                          <th className="px-5 py-4 font-semibold text-center">Mata Pelajaran</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredMapelStudents.length === 0 ? (
                          <tr><td colSpan="5" className="px-5 py-8 text-center text-slate-500">Tidak ada siswa yang cocok dengan filter.</td></tr>
                        ) : filteredMapelStudents.map((s, idx) => (
                          <tr 
                            key={s.nisn || idx} 
                            onClick={() => setSelectedStudent(s)}
                            className="hover:bg-indigo-50/50 cursor-pointer transition-colors group"
                          >
                            <td className="px-5 py-4 text-center text-slate-500 font-medium">{idx + 1}</td>
                            <td className="px-5 py-4">
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-full overflow-hidden shrink-0 border border-slate-200">
                                  <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                                </div>
                                <div className="font-semibold text-slate-800 group-hover:text-indigo-600 transition-colors">{s.nama_lengkap}</div>
                              </div>
                            </td>
                            <td className="px-5 py-4 text-slate-500 font-mono text-xs">{s.nisn}</td>
                            <td className="px-5 py-4 text-center"><span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 rounded-md font-medium text-xs border border-indigo-100">{s.kelas}</span></td>
                            <td className="px-5 py-4 text-center">
                              <div className="flex flex-wrap gap-1 justify-center">
                                {session.mapels?.map(m => (
                                  <span key={m} className="px-2 py-0.5 bg-slate-100 text-slate-600 rounded text-xs font-medium border border-slate-200">{m}</span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="p-4 bg-slate-50 border-t border-slate-100 text-center">
                    <p className="text-xs text-slate-500">Untuk input nilai, gunakan menu <button onClick={() => setActiveMenu('input_nilai')} className="text-indigo-600 font-semibold hover:underline">Input Nilai →</button></p>
                  </div>
                </div>
              </div>
            )}

            {activeMenu === 'tata_tertib' && fitur.has('lihat_tata_tertib') && (
              <AdminTataTertibSection readOnly={fiturAkses['lihat_tata_tertib'] === 'read'} />
            )}

            {activeMenu === 'katalog_poin' && fitur.has('lihat_katalog_poin') && (
              <AdminKatalogPoinSection readOnly={fiturAkses['lihat_katalog_poin'] === 'read'} />
            )}

            {activeMenu === 'tahap_pembinaan' && fitur.has('lihat_tahap_pembinaan') && (
              <AdminTahapPembinaanSection readOnly={fiturAkses['lihat_tahap_pembinaan'] === 'read'} />
            )}

            {activeMenu === 'catat_poin' && fitur.has('catat_poin') && (
              <AdminCatatPoinSection session={session} activeTa={activeTa} readOnly={fiturAkses['catat_poin'] === 'read'} />
            )}

            {activeMenu === 'pengaturan_poin' && fitur.has('kelola_poin_siswa') && (
              <AdminPengaturanPoinSection activeTa={activeTa} readOnly={fiturAkses['kelola_poin_siswa'] === 'read'} />
            )}

            {activeMenu === 'prestasi_siswa' && (fitur.has('kelola_prestasi_lomba') || session.roles?.some(r => r.nama?.toLowerCase() === 'admin' || r.nama?.toLowerCase().includes('admin'))) && (
              <AdminPrestasiSection session={session} activeTa={activeTa} readOnly={fiturAkses['kelola_prestasi_lomba'] === 'read'} />
            )}

            {activeMenu === 'pendamping_lomba' && (fitur.has('pendamping_lomba') || isAdminUser || session.roles?.some(r => r.nama?.toLowerCase() === 'admin' || r.nama?.toLowerCase().includes('admin'))) && (
              <PendampingLombaSection session={session} activeTa={activeTa} isAdminView={false} />
            )}

            {activeMenu === 'pengajuan_poin' && (fitur.has('kelola_pengajuan_poin') || fitur.has('lihat_pengajuan_poin')) && (
              <AdminPengajuanPoinSection
                session={session}
                activeTa={activeTa}
                readOnly={fiturAkses['kelola_pengajuan_poin'] === 'read' || (!fitur.has('kelola_pengajuan_poin') && fitur.has('lihat_pengajuan_poin'))}
              />
            )}

            {activeMenu === 'tantangan_harian' && (fitur.has('kelola_tantangan_harian') || isAdminUser || session.roles?.some(r => r.nama?.toLowerCase().includes('admin'))) && (
              <AdminTantanganHarianSection
                activeTa={activeTa}
                students={students}
                onNavigateMenu={setActiveMenu}
              />
            )}



            {menuTypes.map(t => {
              if (activeMenu === t.id) {
                const targetTaId = t.ta_referensi_id || activeTa?.id
                const targetWaliClasses = (session.kelas || [])
                  .filter(k => k.tahun_ajaran_id === targetTaId)
                  .map(k => k.kelas)

                const targetStudents = students.filter(s =>
                  s.tahun_ajaran_id === targetTaId && targetWaliClasses.includes(s.kelas)
                )

                return (
                  <GuruAnnouncementSection
                    key={t.id}
                    type={t}
                    students={targetStudents}
                    fitur={fitur}
                    fotos={fotos}
                    onRefresh={() => fetchData(session)}
                  />
                )
              }
              return null
            })}

            {activeMenu === 'piket_dashboard' && fitur.has('kelola_presensi_sekolah') && (
              <PiketDashboardSection session={session} activeTa={activeTa} />
            )}

            {activeMenu === 'input_nilai' && (fitur.has('input_nilai') || isAdminUser) && (
              <NilaiGuruSection session={session} activeTa={activeTa} />
            )}

            {activeMenu === 'leger_nilai' && isKurikulumUser && (
              <LegerNilaiKurikulumSection session={session} activeTa={activeTa} onNavigateToRapor={(m) => setActiveMenu(m)} />
            )}

            {activeMenu === 'master_leger' && isKurikulumUser && (
              <MasterLegerSection activeTa={activeTa} onClose={() => setActiveMenu('leger_nilai')} />
            )}

            {activeMenu === 'rapor_siswa' && canAccessRapor && (
              <RaporSiswaSection session={session} activeTa={activeTa} />
            )}

            {activeMenu === 'ekskul_nilai' && canAccessEkskul && (
              <AdminEkskulSection session={session} activeTa={activeTa} />
            )}

            {/* CBT (Penilaian Digital) Modules */}
            {canAccessCbt && activeMenu === 'cbt_bank_soal' && (
              <CbtBankSoalGuruSection session={session} activeTa={activeTa} />
            )}

            {canAccessCbt && (activeMenu === 'cbt_sesi' || activeMenu === 'cbt_pengawas') && (
              <CbtSesiUjianGuruSection
                session={session}
                activeTa={activeTa}
                onNavigate={(menu) => setActiveMenu(menu)}
              />
            )}

            {activeMenu === 'ebm_form' && (
              <EbmFormManagerSection session={session} isAdmin={false} />
            )}

            {activeMenu === 'program_sekolah' && (showCalendarGuru || fitur.has('kelola_kalender_akademik')) && (
              <ProgramSekolahSection session={session} activeTa={activeTa} isAdmin={fiturAkses['kelola_kalender_akademik'] === 'edit'} />
            )}

            {activeMenu === 'jadwal_pelajaran' && (
              <div className="space-y-3 sm:space-y-4">
                {/* Compact Navigation Bar */}
                <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 shadow-2xs">
                  <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                    {/* Sub-tab Switcher */}
                    <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setGuruJadwalTab('saya')}
                        className={`px-3 py-1 rounded-md text-xs font-bold transition-all ${
                          guruJadwalTab === 'saya'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Jadwal Mengajar Saya
                      </button>
                      <button
                        type="button"
                        onClick={() => setGuruJadwalTab('kelas')}
                        className={`px-3 py-1 rounded-md text-xs font-bold transition-all ${
                          guruJadwalTab === 'kelas'
                            ? 'bg-white text-indigo-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Jadwal Per Kelas
                      </button>
                    </div>

                    {/* Semester & Stats */}
                    <div className="flex items-center gap-2 ml-auto text-xs">
                      <span className="px-2 py-0.5 bg-indigo-50 border border-indigo-200 text-indigo-700 font-bold rounded-lg">
                        Semester {jadwalSemester} (Aktif)
                      </span>
                      {guruJadwalTab === 'saya' && (
                        <span className="text-slate-500 font-medium hidden sm:inline-flex items-center gap-1">
                          <span>•</span>
                          <span>Total: <strong className="text-slate-800 font-mono">{guruJadwalWeekly.length} Jam</strong>/minggu</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Day Selector (Tab Saya) */}
                  {guruJadwalTab === 'saya' && (
                    <div className="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide items-center pt-1.5 border-t border-slate-100">
                      {['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'].map((hari) => {
                        const count = guruJadwalWeekly.filter(j => j.hari === hari).length
                        const isSel = guruWeeklyHari === hari
                        return (
                          <button
                            key={hari}
                            type="button"
                            onClick={() => setGuruWeeklyHari(hari)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 transition-all flex items-center gap-1.5 border ${
                              isSel
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border-slate-200/80'
                            }`}
                          >
                            <span>{hari}</span>
                            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                              isSel ? 'bg-white/25 text-white' : 'bg-slate-200 text-slate-700'
                            }`}>
                              {count}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* TAB 1: JADWAL MENGAJAR SAYA */}
                {guruJadwalTab === 'saya' && (
                  <div className="space-y-3">
                    {/* Lesson Cards for Selected Day */}
                    {loadingGuruWeekly ? (
                      <div className="bg-white rounded-xl sm:rounded-2xl p-8 text-center border border-slate-200">
                        <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                        <span className="text-xs text-slate-500 font-medium">Memuat jadwal mengajar...</span>
                      </div>
                    ) : (() => {
                      const dayLessons = guruJadwalWeekly.filter(j => j.hari === guruWeeklyHari)
                      if (dayLessons.length === 0) {
                        return (
                          <div className="bg-white rounded-xl sm:rounded-2xl p-8 text-center border border-slate-200">
                            <h4 className="font-bold text-slate-700 text-xs sm:text-sm">Tidak Ada Jam Mengajar di Hari {guruWeeklyHari}</h4>
                            <p className="text-xs text-slate-400 mt-1">Anda bebas dari tugas mengajar kelas pada hari ini.</p>
                          </div>
                        )
                      }

                      return (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-2.5">
                          {dayLessons.map((les) => (
                            <div
                              key={les.id}
                              className="bg-white border border-slate-200 hover:border-indigo-300 rounded-xl p-2.5 sm:p-3 shadow-2xs hover:shadow-xs transition-all relative overflow-hidden flex flex-col justify-between"
                            >
                              <div className="absolute top-0 left-0 bottom-0 w-1 bg-gradient-to-b from-indigo-500 to-violet-600" />
                              
                              <div className="flex items-center justify-between gap-2 mb-1.5 pl-1.5">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-md">
                                    Jam {les.jam_ke}
                                  </span>
                                  <h4 className="text-sm font-black text-slate-900 tracking-tight">
                                    Kelas {les.kelas}
                                  </h4>
                                </div>
                                <div className="font-mono text-[11px] text-slate-600 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-md">
                                  {les.waktu_mulai ? les.waktu_mulai.slice(0, 5) : '-'} - {getWaktuSelesai(les)}
                                </div>
                              </div>

                              <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-xs pl-1.5">
                                <span className="font-bold text-slate-800 truncate">
                                  {les.mata_pelajaran?.nama || 'Mata Pelajaran'}
                                </span>
                                {les.mata_pelajaran?.singkatan && (
                                  <span className="text-[10px] font-bold bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded-md shrink-0 ml-2">
                                    {les.mata_pelajaran.singkatan}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )
                    })()}
                  </div>
                )}

                {/* TAB 2: JADWAL PER KELAS SISWA */}
                {guruJadwalTab === 'kelas' && (
                  <div className="space-y-3">
                    <div className="bg-white border border-slate-200 rounded-xl sm:rounded-2xl p-2.5 sm:p-3 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                        <span>Pilih Kelas:</span>
                      </div>
                      <div className="flex items-center gap-1 flex-wrap overflow-x-auto pb-0.5">
                        {['7A', '7B', '7C', '7D', '8A', '8B', '8C', '8D', '9A', '9B', '9C', '9D'].map(k => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setSelectedKelas(k)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                              selectedKelas === k
                                ? 'bg-indigo-600 text-white shadow-2xs'
                                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            {k}
                          </button>
                        ))}
                      </div>
                    </div>

                    <SiswaJadwalSection 
                      kelas={selectedKelas} 
                      activeTa={activeTa} 
                      semester={parseInt(jadwalSemester) || 1} 
                      isGuruOrAdmin={true}
                      guruSession={session}
                      showInfoTugas={true}
                    />
                  </div>
                  )}
                </div>
              )}

            {activeMenu === 'rekap_poin' && fitur.has('akses_rekap_poin') && (
              <RekapPoinSiswaSection session={session} activeTa={activeTa} />
            )}

            {activeMenu === 'konsultasi_bk' && session.roles?.some(r => r.nama?.toLowerCase() === 'bk' || r.nama?.toLowerCase().includes('bimbingan')) && (
              <GuruBKKonsultasiSection session={session} />
            )}

            {activeMenu === 'denah_kehadiran' && fitur.has('akses_denah_kehadiran') && (
              <DenahKehadiranSection session={session} activeTa={activeTa} isAdmin={false} />
            )}

            {activeMenu === 'laporan_keterlambatan' && (
              <LaporanKeterlambatanSection />
            )}

            {activeMenu === 'pengumuman_resmi_kepsek' && fitur.has('akses_pengumuman_resmi_kepsek') && (
              <PengumumanResmiSection session={session} activeTa={activeTa} />
            )}

            {activeMenu === 'dashboard_eksekutif' && fitur.has('akses_dashboard_eksekutif') && (
              <DashboardEksekutifSection session={session} activeTa={activeTa} onNavigate={setActiveMenu} />
            )}



            {activeMenu === 'dokumen_guru' && (fitur.has('upload_dokumen_guru') || fitur.has('kelola_dokumen_guru')) && (
              <GuruDokumenSection 
                session={session} 
                activeTa={activeTa} 
                fitur={fitur} 
                readOnly={fiturAkses['upload_dokumen_guru'] === 'read'} 
              />
            )}

            {activeMenu === 'password' && (
              <div className="animate-slide-up max-w-md">
                <div className="mb-6 hidden">
                  <h2 className="text-2xl font-bold text-slate-900">Ubah Sandi</h2>
                  <p className="text-slate-500 text-sm mt-1">Ubah kata sandi login Anda secara berkala demi keamanan</p>
                </div>

                {passMessage.text && (
                  <div className={`p-4 rounded-xl mb-6 flex items-start gap-3 ${passMessage.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
                    {passMessage.type === 'success' ? (
                      <svg className="w-5 h-5 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                    ) : (
                      <svg className="w-5 h-5 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                    )}
                    <p className="text-sm font-medium leading-tight">{passMessage.text}</p>
                  </div>
                )}

                <form onSubmit={handleChangePassword} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="p-6 space-y-4">
                    <div>
                      <label className="block text-sm font-bold text-slate-700 mb-1.5">Sandi Lama</label>
                      <input type="password" value={oldPassword} onChange={e => setOldPassword(e.target.value)} required
                        className="w-full px-4 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none transition-all" />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-slate-700 mb-1.5">Sandi Baru</label>
                      <input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} required minLength={6}
                        className="w-full px-4 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none transition-all" />
                      <p className="text-xs text-slate-500 mt-1">Minimal 6 karakter.</p>
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-slate-700 mb-1.5">Konfirmasi Sandi Baru</label>
                      <input type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required minLength={6}
                        className="w-full px-4 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none transition-all" />
                    </div>
                  </div>
                  <div className="bg-slate-50 border-t border-slate-100 p-4 flex justify-end">
                    <button type="submit" disabled={passLoading}
                      className={`px-5 py-2 rounded-xl text-sm font-bold text-white flex items-center gap-2 transition-all ${passLoading ? 'bg-indigo-400 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-700 shadow-md hover:shadow-lg active:scale-95'}`}>
                      {passLoading && <svg className="animate-spin w-4 h-4 text-white" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>}
                      {passLoading ? 'Menyimpan...' : 'Simpan Sandi Baru'}
                    </button>
                  </div>
                </form>
              </div>
            )}

            {activeMenu === 'manajemen_akun' && fitur.has('kelola_akun_pengguna') && (
              <AdminManajemenAkunSection
                students={allStudents}
                allFotos={allFotos}
                activeTa={activeTa}
                tahunAjarans={tahunAjarans}
                onRefresh={fetchAdminData}
              />
            )}

            {activeMenu === 'manajemen_role' && fitur.has('kelola_role_akses') && (
              <AdminRoleSection />
            )}

            {activeMenu === 'log_aktivitas' && fitur.has('lihat_log_aktivitas') && (
              <AdminActivityLogSection />
            )}

            {activeMenu === 'berita_sekolah' && fitur.has('kelola_berita_sekolah') && (
              <AdminBeritaSection session={session} readOnly={fiturAkses['kelola_berita_sekolah'] === 'read'} />
            )}

            {activeMenu === 'notifikasi' && fitur.has('kirim_notifikasi_siswa') && (
              <AdminNotifikasiSection session={session} readOnly={fiturAkses['kirim_notifikasi_siswa'] === 'read'} />
            )}

            {activeMenu === 'presensi_qr' && fitur.has('akses_presensi_qr') && (
              <AdminPresensiConfigSection />
            )}

            {activeMenu === 'konfigurasi' && fitur.has('kelola_konfigurasi_sistem') && (
              <div className="animate-slide-up">
                <div className="flex items-center justify-between mb-6 hidden">
                  <div>
                    <h2 className="text-2xl font-bold text-slate-900">Pengaturan Sistem</h2>
                    <p className="text-slate-500 text-sm mt-1">Konfigurasi data siswa dan informasi pengumuman</p>
                  </div>
                </div>

                <CollapsibleSection title="Manajemen Tahun Ajaran" defaultOpen={true}>
                  <div className="flex gap-2 mb-4">
                    <input type="text" value={newTahunAjaran} onChange={e => setNewTahunAjaran(e.target.value)} 
                      placeholder="Contoh: 2025/2026" className="flex-1 px-3 py-2 border rounded-lg text-sm" />
                    <button onClick={async () => {
                      setTahunAjaranSaving(true)
                      const { error } = await supabase.from('tahun_ajaran').insert({ nama: newTahunAjaran })
                      setTahunAjaranSaving(false)
                      if (error) alert('Gagal: ' + error.message)
                      else { setNewTahunAjaran(''); fetchAdminData(); }
                    }} disabled={!newTahunAjaran || tahunAjaranSaving}
                      className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700">
                      Tambah
                    </button>
                  </div>

                  <div className="space-y-2">
                    {tahunAjarans.map(ta => (
                      <div key={ta.id} className="flex items-center justify-between p-3 border rounded-lg bg-slate-50">
                        <div>
                          <span className="font-medium text-sm text-slate-800">{ta.nama}</span>
                          {ta.is_aktif && <span className="ml-2 text-xs px-2 py-0.5 bg-green-100 text-green-700 font-bold rounded-full">Aktif</span>}
                        </div>
                        {!ta.is_aktif && (
                          <button onClick={async () => {
                            await supabase.from('tahun_ajaran').update({ is_aktif: false }).neq('id', ta.id)
                            const { error } = await supabase.from('tahun_ajaran').update({ is_aktif: true }).eq('id', ta.id)
                            if (error) alert('Gagal: ' + error.message)
                            else fetchAdminData()
                          }} className="text-xs text-indigo-600 hover:text-indigo-800 font-semibold">Aktifkan</button>
                        )}
                      </div>
                    ))}
                  </div>
                </CollapsibleSection>

                <div className="mt-6">
                  <AdminSemesterSection />
                </div>

                <div className="mt-6">
                  <CollapsibleSection title="Konfigurasi Pengumuman Teks" defaultOpen={false}>
                    <textarea rows="4" value={announcement} onChange={e => setAnnouncement(e.target.value)}
                      placeholder="Masukkan pengumuman running text untuk dashboard siswa..." className="w-full p-3 border rounded-lg text-sm mb-4"></textarea>
                    <button onClick={async () => {
                      setAnnouncementSaving(true); setAnnouncementMsg(null)
                      const { error } = await supabase.from('pengaturan_sekolah').upsert({ setting_key: 'pengumuman_teks', setting_value: announcement }, { onConflict: 'setting_key' })
                      setAnnouncementSaving(false)
                      if (error) setAnnouncementMsg({ type: 'error', text: 'Gagal menyimpan: ' + error.message })
                      else setAnnouncementMsg({ type: 'success', text: 'Pengumuman teks berhasil disimpan!' })
                    }} disabled={announcementSaving}
                      className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700">
                      {announcementSaving ? 'Menyimpan...' : 'Simpan Pengumuman'}
                    </button>
                    {announcementMsg && (
                      <p className={`text-xs mt-2 ${announcementMsg.type === 'success' ? 'text-green-600' : 'text-red-600'}`}>{announcementMsg.text}</p>
                    )}
                  </CollapsibleSection>
                </div>

                <div className="mt-6">
                  <AdminBerandaConfigSection />
                </div>

                <div className="mt-6">
                  <AdminPersonalisasiSection />
                </div>
              </div>
            )}

            {activeMenu === 'profil' && (
              <div className="animate-slide-up max-w-3xl">
                <div className="mb-6 hidden">
                  <h2 className="text-2xl font-bold text-slate-900">Profil Saya</h2>
                  <p className="text-slate-500 text-sm mt-1">Informasi lengkap data diri and penugasan Anda.</p>
                </div>

                <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="p-6 sm:p-8 flex items-center gap-5 border-b border-slate-100">
                    <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-indigo-100 text-indigo-600 border-4 border-white shadow-md flex items-center justify-center font-bold text-3xl overflow-hidden shrink-0">
                      {session.foto_url ? <img src={session.foto_url} alt="Profile" className="w-full h-full object-cover" /> : session.nama_guru.substring(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <h3 className="text-xl sm:text-2xl font-bold text-slate-800">{session.nama_guru}</h3>
                      <p className="text-slate-500 text-sm sm:text-base mt-1">Kode: {session.kode}</p>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {session.roles.map(r => (
                          <span key={r.id} className="px-2.5 py-1 bg-indigo-50 text-indigo-700 rounded-md text-xs font-semibold">{r.nama}</span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="p-6 sm:p-8">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-y-6 gap-x-4">

                      <div className="sm:col-span-1">
                        <p className="text-sm font-semibold text-slate-500">Nama Lengkap</p>
                      </div>
                      <div className="sm:col-span-2 border-b border-slate-100 pb-4 sm:border-0 sm:pb-0">
                        <p className="text-sm font-medium text-slate-800">{session.nama_guru}</p>
                      </div>

                      <div className="sm:col-span-1">
                        <p className="text-sm font-semibold text-slate-500">Kode Guru / Akses</p>
                      </div>
                      <div className="sm:col-span-2 border-b border-slate-100 pb-4 sm:border-0 sm:pb-0">
                        <p className="text-sm font-medium text-slate-800">{session.kode}</p>
                      </div>

                      <div className="sm:col-span-1">
                        <p className="text-sm font-semibold text-slate-500">Mata Pelajaran</p>
                      </div>
                      <div className="sm:col-span-2 border-b border-slate-100 pb-4 sm:border-0 sm:pb-0">
                        <p className="text-sm font-medium text-slate-800">{session.mapels?.length > 0 ? session.mapels.join(', ') : '-'}</p>
                      </div>

                      <div className="sm:col-span-1">
                        <p className="text-sm font-semibold text-slate-500">Sekolah</p>
                      </div>
                      <div className="sm:col-span-2 border-b border-slate-100 pb-4 sm:border-0 sm:pb-0">
                        <p className="text-sm font-medium text-slate-800">SMP Budi Mulia Jakarta</p>
                      </div>

                      <div className="sm:col-span-1">
                        <p className="text-sm font-semibold text-slate-500">Wali Kelas</p>
                      </div>
                      <div className="sm:col-span-2 border-b border-slate-100 pb-4 sm:border-0 sm:pb-0">
                        <p className="text-sm font-medium text-slate-800">{waliClassesStr}</p>
                      </div>

                      <div className="sm:col-span-1">
                        <p className="text-sm font-semibold text-slate-500">Kelas Diampu (Mapel)</p>
                      </div>
                      <div className="sm:col-span-2 border-b border-slate-100 pb-4 sm:border-0 sm:pb-0">
                        <p className="text-sm font-medium text-slate-800">{mapelClassesStr}</p>
                      </div>

                      <div className="sm:col-span-1">
                        <p className="text-sm font-semibold text-slate-500">Tahun Ajaran Aktif</p>
                      </div>
                      <div className="sm:col-span-2 border-b border-slate-100 pb-4 sm:border-0 sm:pb-0">
                        <p className="text-sm font-medium text-slate-800">{activeTa ? activeTa.nama : '-'}</p>
                      </div>

                      <div className="sm:col-span-1">
                        <p className="text-sm font-semibold text-slate-500">Username Login</p>
                      </div>
                      <div className="sm:col-span-2">
                        <p className="text-sm font-medium text-slate-800 bg-slate-100 px-2 py-1 rounded w-fit">{session.user_name}</p>
                      </div>

                    </div>
                  </div>
                  <div className="px-6 py-5 sm:px-8 border-t border-slate-100 bg-slate-50">
                    <button onClick={() => setActiveMenu('password')} className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-xl text-sm transition-colors shadow-sm focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 outline-none">
                      Edit Profil / Ubah Sandi
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Student Detail Modal */}
            {selectedStudent && (
              <GuruSiswaDetailModal
                student={selectedStudent}
                fotos={fotos}
                activeTa={activeTa}
                onClose={() => setSelectedStudent(null)}
                setActiveMenu={setActiveMenu}
              />
            )}
          </div>
        </div>
      </main>

      {ConfirmModalComponent}

      {/* Panel Notifikasi Slide-in untuk Guru */}
      {showNotifPanel && (
        <>
          <div 
            className="fixed inset-0 bg-slate-900/20 backdrop-blur-sm z-[100] animate-fade-in"
            onClick={() => setShowNotifPanel(false)}
          />
          <div className="fixed inset-y-0 right-0 w-full max-w-sm bg-white shadow-2xl z-[110] flex flex-col transform transition-transform duration-300 ease-in-out translate-x-0">
            
            {/* Header */}
            <div 
              style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 1.25rem)' }}
              className="px-6 pb-4 border-b border-slate-100 flex items-center justify-between bg-white shrink-0 app-header-safe"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-indigo-50 rounded-full flex items-center justify-center text-indigo-600">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
                </div>
                <h3 className="font-bold text-slate-800 text-lg">Notifikasi Guru</h3>
              </div>
              <button onClick={() => setShowNotifPanel(false)} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-50 rounded-full transition-colors">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M6 18L18 6M6 6l12 12"/></svg>
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto bg-slate-50">
              {notifications.length === 0 ? (
                <div className="p-10 text-center flex flex-col items-center justify-center h-full text-slate-400">
                  <svg className="w-16 h-16 mb-4 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"/></svg>
                  <p>Belum ada notifikasi.</p>
                </div>
              ) : (
                <div className="p-4 space-y-3">
                  {notifications.map(n => {
                    const dateObj = new Date(n.created_at)
                    let icon = <svg className="w-5 h-5 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                    let bgClass = n.isRead ? 'bg-white border-slate-200 opacity-70' : 'bg-blue-50 border-blue-100 shadow-sm font-semibold'
                    
                    if (n.tipe === 'success') {
                      icon = <svg className="w-5 h-5 text-emerald-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                      if (!n.isRead) bgClass = 'bg-emerald-50 border-emerald-100 shadow-sm font-semibold'
                    } else if (n.tipe === 'warning') {
                      icon = <svg className="w-5 h-5 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
                      if (!n.isRead) bgClass = 'bg-amber-50 border-amber-100 shadow-sm font-semibold'
                    }

                    const handleMarkRead = () => {
                      if (n.isRead) return
                      const readIds = JSON.parse(localStorage.getItem('read_notif_ids_guru') || '[]')
                      readIds.push(n.id)
                      localStorage.setItem('read_notif_ids_guru', JSON.stringify(readIds))
                      fetchNotifCount()
                    }

                    return (
                      <div 
                        key={n.id} 
                        onClick={handleMarkRead}
                        className={`p-4 rounded-2xl border cursor-pointer transition-all ${bgClass}`}
                      >
                        <div className="flex gap-3">
                          <div className="shrink-0 mt-0.5">{icon}</div>
                          <div className="flex-1 min-w-0">
                            <h4 className={`font-bold text-sm ${n.isRead ? 'text-slate-600' : 'text-slate-800'} truncate`}>{n.judul}</h4>
                            <p className={`text-xs mt-1 leading-relaxed ${n.isRead ? 'text-slate-500' : 'text-slate-700'}`}>{n.pesan}</p>
                            <p className="text-[10px] font-bold text-slate-400 mt-2 uppercase tracking-wider">
                              {dateObj.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} WIB
                            </p>
                          </div>
                          {!n.isRead && <div className="shrink-0 w-2 h-2 rounded-full bg-blue-500 mt-1.5 ml-auto"></div>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            {notifications.some(n => !n.isRead) && (
              <div 
                style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)' }}
                className="p-4 border-t border-slate-100 bg-white shrink-0"
              >
                <button 
                  onClick={() => {
                    const readIds = notifications.map(n => n.id)
                    localStorage.setItem('read_notif_ids_guru', JSON.stringify(readIds))
                    fetchNotifCount()
                  }}
                  className="w-full py-2.5 text-sm font-bold text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-xl transition-colors"
                >
                  Tandai semua dibaca
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* iOS Fullscreen Hint Modal */}
      {showIosFsHint && (
        <div className="fixed inset-0 z-[200] flex items-end justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in" onClick={() => setShowIosFsHint(false)}>
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden animate-slide-up" onClick={e => e.stopPropagation()}>
            <div className="bg-indigo-600 px-5 py-4 flex items-center gap-3">
              <svg className="w-6 h-6 text-white shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-5h-4m4 0v4m0-4l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5h-4m4 0v-4m0 4l-5-5"/></svg>
              <div>
                <p className="text-white font-bold text-sm">Cara Layar Penuh di iPhone/iPad</p>
                <p className="text-indigo-200 text-xs mt-0.5">Safari tidak mendukung fullscreen langsung</p>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-slate-700 text-sm font-medium">Tambahkan aplikasi ke Home Screen untuk pengalaman layar penuh:</p>
              <div className="space-y-3">
                <div className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">1</span>
                  <p className="text-sm text-slate-600">Tekan tombol <strong>Bagikan</strong> <span className="inline-block bg-slate-100 px-1.5 py-0.5 rounded text-xs">⎙</span> di bagian bawah Safari</p>
                </div>
                <div className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">2</span>
                  <p className="text-sm text-slate-600">Pilih <strong>"Tambahkan ke Layar Utama"</strong> (Add to Home Screen)</p>
                </div>
                <div className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full bg-indigo-100 text-indigo-700 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">3</span>
                  <p className="text-sm text-slate-600">Buka aplikasi dari <strong>Home Screen</strong> untuk mode layar penuh otomatis</p>
                </div>
              </div>
            </div>
            <div className="px-5 pb-5">
              <button onClick={() => setShowIosFsHint(false)} className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-colors text-sm">
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Quick Presensi Wali Kelas (Solid Pekat — Cerah di Light, Tua di Dark) */}
      {showModalPresensiWali && (
        <div className="fixed inset-0 z-[150] bg-black/60 flex items-center justify-center p-3 sm:p-6 overflow-y-auto animate-fade-in" onClick={() => setShowModalPresensiWali(false)}>
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl h-[85vh] min-h-[500px] max-h-[90vh] flex flex-col overflow-hidden animate-slide-up" onClick={e => e.stopPropagation()}>
            
            {/* Header Modal */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-white shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-cirrus-display font-extrabold text-slate-900 text-base leading-tight">
                    Presensi Harian Siswa
                  </h3>
                  <span
                    style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                    className="px-2.5 py-0.5 font-extrabold text-[11px] rounded-full whitespace-nowrap"
                  >
                    {waliKehadiran?.kelasNama ? `Kelas ${waliKehadiran.kelasNama}` : (waliClassesStr || '-')}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                </p>
              </div>
              <button 
                type="button"
                onClick={() => setShowModalPresensiWali(false)} 
                className="w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition shrink-0 cursor-pointer"
                title="Tutup"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.4"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            {/* Filter Toolbar & Realtime status */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row gap-2.5 justify-between items-stretch sm:items-center shrink-0">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
                {/* Search Input */}
                <div className="relative flex-1">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M8 4a4 4 0 100 8 4 4 0 000-8zM2 8a6 6 0 1110.89 3.476l4.817 4.817a1 1 0 01-1.414 1.414l-4.816-4.816A6 6 0 012 8z" clipRule="evenodd" />
                    </svg>
                  </div>
                  <input
                    type="text"
                    placeholder="Cari nama siswa..."
                    value={modalWaliSearch}
                    onChange={(e) => setModalWaliSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-900 placeholder-slate-400 text-xs focus:outline-none transition"
                  />
                  {modalWaliSearch && (
                    <button type="button" onClick={() => setModalWaliSearch('')} className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 text-xs cursor-pointer">
                      ✕
                    </button>
                  )}
                </div>

                {/* Class Filter Tabs if multiple */}
                {uniqueWaliClasses.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-hide">
                    <button
                      type="button"
                      onClick={() => setModalWaliClassFilter('all')}
                      style={modalWaliClassFilter === 'all' ? (isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }) : undefined}
                      className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                        modalWaliClassFilter === 'all'
                          ? ''
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Semua
                    </button>
                    {uniqueWaliClasses.map(c => (
                      <button
                        type="button"
                        key={c}
                        onClick={() => setModalWaliClassFilter(c)}
                        style={modalWaliClassFilter === c ? (isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }) : undefined}
                        className={`whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${
                          modalWaliClassFilter === c
                            ? ''
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleWaliBatchPresensi('H')}
                  disabled={isBatchUpdating}
                  style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-3.5 py-2 hover:opacity-90 active:scale-95 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  title="Tandai semua siswa yang tampil di daftar sebagai Hadir"
                >
                  <span>{isBatchUpdating ? 'Menyimpan...' : 'Tandai Hadir Semua'}</span>
                </button>
                <div
                  style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="hidden sm:flex items-center gap-1.5 text-xs font-extrabold px-3 py-2 rounded-xl shrink-0"
                >
                  <span className="w-2 h-2 rounded-full bg-current" />
                  Live
                </div>
              </div>
            </div>

            {/* Quick Stat Summary Bar & Filter Pills (Solid Pekat) */}
            {waliKehadiran && (
              <div className="px-4 sm:px-5 py-3 bg-white border-b border-slate-200 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="font-medium text-slate-500 text-xs flex items-center gap-1.5">
                    <span>Ringkasan:</span>
                    <span className="font-extrabold text-slate-900">{waliKehadiran.sudahPresensi} / {waliKehadiran.totalSiswa} Siswa</span>
                  </div>
                  {modalWaliStatusFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setModalWaliStatusFilter('all')}
                      className="text-[11px] text-slate-700 hover:underline font-bold cursor-pointer"
                    >
                      Reset Filter
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-hide text-xs">
                  {[
                    { key: 'all', label: 'Semua', count: waliKehadiran.totalSiswa, lightBg: '#7CD4FD', darkBg: '#163447', darkText: '#7DD3FC', dot: null },
                    { key: 'HADIR', label: 'Hadir', count: waliKehadiran.hadir, lightBg: '#7AE582', darkBg: '#163D3B', darkText: '#5EEAD4', dot: '#7AE582' },
                    { key: 'TERLAMBAT', label: 'Terlambat', count: waliKehadiran.terlambat, lightBg: '#FFD166', darkBg: '#453314', darkText: '#FCD34D', dot: '#FFD166' },
                    { key: 'SAKIT', label: 'Sakit', count: waliKehadiran.sakit, lightBg: '#7CD4FD', darkBg: '#163447', darkText: '#7DD3FC', dot: '#7CD4FD' },
                    { key: 'IZIN', label: 'Izin', count: waliKehadiran.izin, lightBg: '#FF9248', darkBg: '#472614', darkText: '#FB923C', dot: '#FF9248' },
                    { key: 'ALPA', label: 'Alpa', count: waliKehadiran.alpa, lightBg: '#E94560', darkBg: '#E94560', darkText: '#F9F7F7', lightText: '#F9F7F7', dot: '#E94560' },
                    { key: 'BELUM', label: 'Belum', count: waliKehadiran.belumPresensi, lightBg: '#FFD166', darkBg: '#2f2f2f', darkText: '#F9F7F7', dot: '#94A3B8' },
                  ].map((pill) => {
                    const isActive = modalWaliStatusFilter === pill.key
                    const activeStyle = isDark
                      ? { backgroundColor: pill.darkBg, color: pill.darkText }
                      : { backgroundColor: pill.lightBg, color: pill.lightText || '#0F172A' }
                    return (
                      <button
                        key={pill.key}
                        type="button"
                        onClick={() =>
                          setModalWaliStatusFilter(
                            pill.key === 'all' ? 'all' : isActive ? 'all' : pill.key
                          )
                        }
                        style={isActive ? activeStyle : undefined}
                        className={`px-3 py-1.5 rounded-xl font-extrabold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 ${
                          isActive
                            ? ''
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {pill.dot && !isActive && <span className="w-2 h-2 rounded-full" style={{ backgroundColor: pill.dot }} />}
                        <span>{pill.label}</span>
                        <span className="text-[11px] font-black opacity-85">
                          {pill.count}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Student List Container (Stable height & ample bottom room for dropdowns) */}
            <div className="overflow-y-auto overflow-x-hidden flex-1 p-2 sm:p-4 pb-28 min-h-[250px] divide-y divide-slate-100">
              {modalFilteredWaliStudents.length === 0 ? (
                <div className="py-12 text-center text-slate-500 font-medium text-sm">
                  Tidak ada siswa yang cocok dengan kriteria.
                </div>
              ) : (
                modalFilteredWaliStudents.map((s, idx) => {
                  const todayRec = waliTodayPresensiMap[s.nisn]
                  const currSt = todayRec?.status ? todayRec.status.toUpperCase() : null
                  const isUpdating = updatingWaliNisn === s.nisn || isBatchUpdating

                  const isHadir = currSt === 'H' || currSt === 'HADIR'
                  const isTerlambat = currSt === 'T' || currSt === 'TERLAMBAT'
                  const isSakit = currSt === 'S' || currSt === 'SAKIT'
                  const isIzin = currSt === 'I' || currSt === 'IZIN'
                  const isAlpa = currSt === 'A' || currSt === 'ALPA'
                  const isBelum = !currSt

                  return (
                    <div
                      key={s.nisn || s.id || idx}
                      className="py-2.5 px-2 sm:px-3 hover:bg-slate-50 rounded-xl transition-colors flex items-center justify-between gap-2.5 relative"
                    >
                      {/* Left Side: No, Avatar, Name */}
                      <div
                        onClick={() => {
                          setOpenDropdownNisn(openDropdownNisn === s.nisn ? null : s.nisn)
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer group"
                      >
                        <span className="w-5 text-center text-xs font-bold text-slate-400 shrink-0">{idx + 1}</span>
                        <div className="w-9 h-9 rounded-full overflow-hidden shrink-0 border border-slate-200">
                          <StudentAvatar student={s} fotos={fotos} className="w-full h-full object-cover" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900 text-xs sm:text-sm truncate">
                            {s.nama_lengkap}
                          </div>
                          {uniqueWaliClasses.length > 1 && (
                            <span
                              style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                              className="inline-block text-[10px] font-extrabold px-1.5 py-0.2 rounded mt-0.5"
                            >
                              {s.kelas}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Right Side: Status Badge Button & Popover Dropdown (Solid Pekat) */}
                      <div className="relative shrink-0 text-right">
                        {isBelum ? (
                          <button
                            type="button"
                            onClick={() => setOpenDropdownNisn(openDropdownNisn === s.nisn ? null : s.nisn)}
                            disabled={isUpdating}
                            className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                          >
                            <span>Belum</span>
                            <svg className="w-3.5 h-3.5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                          </button>
                        ) : isHadir ? (
                          <button
                            type="button"
                            onClick={() => setOpenDropdownNisn(openDropdownNisn === s.nisn ? null : s.nisn)}
                            disabled={isUpdating}
                            style={isDark ? { backgroundColor: '#163D3B', color: '#5EEAD4' } : { backgroundColor: '#7AE582', color: '#0F172A' }}
                            className="px-3 py-1.5 rounded-xl hover:opacity-90 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                            title="Presensi Hadir (Klik untuk mengubah)"
                          >
                            <span>Hadir</span>
                            {todayRec?.waktu && <span className="text-[10px] opacity-80">({todayRec.waktu.slice(0, 5)})</span>}
                            <svg className="w-3.5 h-3.5 opacity-80" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                          </button>
                        ) : isTerlambat ? (
                          <button
                            type="button"
                            onClick={() => setOpenDropdownNisn(openDropdownNisn === s.nisn ? null : s.nisn)}
                            disabled={isUpdating}
                            style={isDark ? { backgroundColor: '#453314', color: '#FCD34D' } : { backgroundColor: '#FFD166', color: '#0F172A' }}
                            className="px-3 py-1.5 rounded-xl hover:opacity-90 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-all"
                            title="Presensi Terlambat (Klik untuk mengubah)"
                          >
                            <span>Terlambat</span>
                            {todayRec?.waktu && <span className="text-[10px] opacity-80">({todayRec.waktu.slice(0, 5)})</span>}
                            <svg className="w-3.5 h-3.5 opacity-80" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setOpenDropdownNisn(openDropdownNisn === s.nisn ? null : s.nisn)}
                            disabled={isUpdating}
                            style={
                              isSakit
                                ? isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }
                                : isIzin
                                ? isDark ? { backgroundColor: '#472614', color: '#FB923C' } : { backgroundColor: '#FF9248', color: '#0F172A' }
                                : { backgroundColor: '#E94560', color: '#F9F7F7' }
                            }
                            className="px-3 py-1.5 rounded-xl hover:opacity-90 text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer"
                            title="Klik untuk mengubah atau mereset presensi"
                          >
                            <span>{isSakit ? 'Sakit' : isIzin ? 'Izin' : 'Alpa'}</span>
                            <svg className="w-3.5 h-3.5 opacity-80" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                          </button>
                        )}

                        {/* Dropdown Menu Popover */}
                        {openDropdownNisn === s.nisn && (
                          <div className="absolute right-0 mt-1.5 w-48 bg-white rounded-xl shadow-2xl border border-slate-200 z-[200] py-1.5 text-left animate-in fade-in zoom-in-95 duration-100">
                            <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-slate-100">
                              Pilih Presensi Siswa
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                handleWaliQuickPresensi(s, 'H')
                                setOpenDropdownNisn(null)
                              }}
                              className={`w-full text-left px-3 py-2 text-xs font-bold flex items-center justify-between transition cursor-pointer ${
                                isHadir ? 'bg-emerald-50 text-emerald-700' : 'text-slate-700 hover:bg-emerald-50 hover:text-emerald-700'
                              }`}
                            >
                              <span className="flex items-center gap-2">✅ Hadir (H)</span>
                              {isHadir && <span className="text-emerald-600">✓</span>}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                handleWaliQuickPresensi(s, 'T')
                                setOpenDropdownNisn(null)
                              }}
                              className={`w-full text-left px-3 py-2 text-xs font-bold flex items-center justify-between transition cursor-pointer ${
                                isTerlambat ? 'bg-orange-50 text-orange-700' : 'text-slate-700 hover:bg-orange-50 hover:text-orange-700'
                              }`}
                            >
                              <span className="flex items-center gap-2">⏰ Terlambat (T)</span>
                              {isTerlambat && <span className="text-orange-600">✓</span>}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                handleWaliQuickPresensi(s, 'S')
                                setOpenDropdownNisn(null)
                              }}
                              className={`w-full text-left px-3 py-2 text-xs font-bold flex items-center justify-between transition ${
                                isSakit ? 'bg-blue-50 text-blue-700' : 'text-slate-700 hover:bg-blue-50 hover:text-blue-700'
                              }`}
                            >
                              <span className="flex items-center gap-2">🏥 Sakit (S)</span>
                              {isSakit && <span className="text-blue-600">✓</span>}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                handleWaliQuickPresensi(s, 'I')
                                setOpenDropdownNisn(null)
                              }}
                              className={`w-full text-left px-3 py-2 text-xs font-bold flex items-center justify-between transition ${
                                isIzin ? 'bg-purple-50 text-purple-700' : 'text-slate-700 hover:bg-purple-50 hover:text-purple-700'
                              }`}
                            >
                              <span className="flex items-center gap-2">📋 Izin (I)</span>
                              {isIzin && <span className="text-purple-600">✓</span>}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                handleWaliQuickPresensi(s, 'A')
                                setOpenDropdownNisn(null)
                              }}
                              className={`w-full text-left px-3 py-2 text-xs font-bold flex items-center justify-between transition ${
                                isAlpa ? 'bg-rose-50 text-rose-700' : 'text-slate-700 hover:bg-rose-50 hover:text-rose-700'
                              }`}
                            >
                              <span className="flex items-center gap-2">❌ Alpa (A)</span>
                              {isAlpa && <span className="text-rose-600">✓</span>}
                            </button>

                            {currSt && (
                              <>
                                <div className="border-t border-slate-100 my-1"></div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleWaliQuickPresensi(s, 'kosong')
                                    setOpenDropdownNisn(null)
                                  }}
                                  className="w-full text-left px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 transition"
                                >
                                  <span>🔄</span> Reset (Belum Presensi)
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {/* Footer Modal */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
              <div className="text-[11px] text-slate-500 font-medium">
                <span className="font-extrabold text-emerald-600">H</span> = Hadir • <span className="font-extrabold text-amber-600">T</span> = Terlambat • <span className="font-extrabold text-sky-600">S</span> = Sakit • <span className="font-extrabold text-orange-600">I</span> = Izin • <span className="font-extrabold text-rose-600">A</span> = Alpa
              </div>
              <button
                type="button"
                onClick={() => setShowModalPresensiWali(false)}
                style={isDark ? { backgroundColor: '#163447', color: '#7DD3FC' } : { backgroundColor: '#7CD4FD', color: '#0F172A' }}
                className="w-full sm:w-auto px-5 py-2.5 hover:opacity-90 font-extrabold text-xs rounded-xl transition-all cursor-pointer"
              >
                Selesai / Tutup
              </button>
            </div>

          </div>
        </div>
      )}

      {/* Modal Unduh Kontak Siswa & Ortu untuk Wali Kelas */}
      {session?.kelas?.length > 0 && (
        <ExportKontakModal
          isOpen={showExportKontakModal}
          onClose={() => setShowExportKontakModal(false)}
          initialKelas={siswaClassFilter !== 'all' ? siswaClassFilter : (currentWaliClasses[0] || 'Semua Siswa')}
          semuaKelas={currentWaliClasses}
          allowedClasses={currentWaliClasses}
          activeTa={activeTa}
          hideGuru={true}
          modalTitle={`Unduh Kontak Siswa & Ortu (${waliClassesStr && waliClassesStr !== '-' ? `Kelas ${waliClassesStr}` : 'Kelas Perwalian'})`}
        />
      )}

      {/* Toast Notifikasi Sinkronisasi Data Guru */}
      {syncToast && (
        <div className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-xl text-xs font-bold flex items-center gap-2 border animate-in fade-in slide-in-from-bottom-2 ${
          syncToast.type === 'success' 
            ? 'bg-emerald-600 text-white border-emerald-500 shadow-emerald-500/20' 
            : 'bg-rose-600 text-white border-rose-500 shadow-rose-500/20'
        }`}>
          <span>{syncToast.text}</span>
        </div>
      )}
    </div>
  )
}
