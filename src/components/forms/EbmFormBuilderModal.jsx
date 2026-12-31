import React, { useState, useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  IconX,
  IconPlus,
  IconTrash,
  IconArrowUp,
  IconArrowDown,
  IconCopy,
  IconSettings,
  IconListDetails,
  IconCheck,
  IconLink,
  IconAlertCircle,
  IconSection,
  IconEye,
  IconPhoto,
  IconLoader2
} from '@tabler/icons-react'
import { supabase } from '../../supabaseClient'
import { DEFAULT_KELAS_LIST } from '../../utils/cbt/cbtKelasHelper'
import { uploadSchoolImageWithFallback } from '../../utils/schoolAssetUploader'
import EbmRichTextEditor, { stripRichHtml } from './EbmRichTextEditor'
import EbmFormPreviewModal from './EbmFormPreviewModal'

const HEADER_SWATCHES = [
  { hex: '#1A1A2E', label: 'Midnight Navy' },
  { hex: '#0F3460', label: 'Royal Blue' },
  { hex: '#059669', label: 'Emerald' },
  { hex: '#D97706', label: 'Amber' },
  { hex: '#E11D48', label: 'Rose' }
]

const TARGET_ROLE_OPTIONS = ['Siswa', 'Orang Tua', 'Guru']

const QUESTION_TYPES = [
  { value: 'short_text', label: 'Jawaban Singkat' },
  { value: 'paragraph', label: 'Paragraf' },
  { value: 'multiple_choice', label: 'Pilihan Ganda' },
  { value: 'checkbox', label: 'Kotak Centang' },
  { value: 'dropdown', label: 'Dropdown' },
  { value: 'linear_scale', label: 'Skala Linear' },
  { value: 'date', label: 'Tanggal' },
  { value: 'time', label: 'Waktu' },
  { value: 'file_upload', label: 'Unggah Foto/File' },
  { value: 'signature', label: 'Tanda Tangan Digital' },
  { value: 'wa_confirm', label: 'Konfirmasi Nomor WhatsApp (Auto Database)' }
]

const CHOICE_TYPES = new Set(['multiple_choice', 'checkbox', 'dropdown'])
const BRANCH_TYPES = new Set(['multiple_choice', 'dropdown'])

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

function slugifyTitle(title) {
  const base = String(title || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48)
  const rand = Math.random().toString(36).replace(/[^a-z0-9]/g, '').slice(0, 4).padEnd(4, 'x')
  return `${base || 'formulir'}-${rand}`
}

function sanitizeCustomSlug(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)
}

function toDatetimeLocalValue(isoString) {
  if (!isoString) return ''
  const d = new Date(isoString)
  if (Number.isNaN(d.getTime())) return ''
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function createDefaultSection(index = 1) {
  return {
    id: makeId('sec'),
    title: `Bagian ${index}`,
    description: '',
    imageUrl: ''
  }
}

function createDefaultQuestion(sectionId) {
  return {
    id: makeId('q'),
    sectionId,
    type: 'short_text',
    label: '',
    description: '',
    imageUrl: '',
    required: true,
    options: [
      { id: makeId('opt'), label: 'Opsi 1', jumpSectionId: '', imageUrl: '' },
      { id: makeId('opt'), label: 'Opsi 2', jumpSectionId: '', imageUrl: '' }
    ],
    scaleMin: 1,
    scaleMax: 5,
    scaleMinLabel: 'Sangat Tidak Setuju',
    scaleMaxLabel: 'Sangat Setuju'
  }
}

function FormImageUploader({ imageUrl, onChange, assetName, label = 'Tambah Gambar', compact = false }) {
  const [uploading, setUploading] = useState(false)
  const [uploadErr, setUploadErr] = useState('')

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploadErr('')
    setUploading(true)
    try {
      const res = await uploadSchoolImageWithFallback(file, assetName || 'form_img')
      if (res?.url) {
        onChange(res.url)
      } else {
        setUploadErr('Gagal memproses gambar.')
      }
    } catch (err) {
      console.error('[FormImageUploader] Upload error:', err)
      setUploadErr('Gagal mengunggah gambar.')
    } finally {
      setUploading(false)
    }
  }

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {imageUrl ? (
          <div className="flex items-center gap-2 p-1.5 rounded-lg bg-[#F9F7F7] border border-slate-200">
            <img
              src={imageUrl}
              alt="Preview opsi"
              className="w-12 h-10 rounded object-cover border border-slate-200 bg-white shrink-0"
            />
            <label className="px-2 py-1 rounded-md bg-slate-200 hover:bg-slate-300 text-slate-800 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer">
              {uploading ? (
                <IconLoader2 className="w-3 h-3 animate-spin" />
              ) : (
                <IconPhoto className="w-3 h-3" />
              )}
              Ganti
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={uploading}
                onChange={handleFileChange}
              />
            </label>
            <button
              type="button"
              onClick={() => onChange('')}
              className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <IconTrash className="w-3 h-3" />
              Hapus Gambar
            </button>
          </div>
        ) : (
          <label className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0">
            {uploading ? (
              <>
                <IconLoader2 className="w-3.5 h-3.5 animate-spin" />
                Mengunggah...
              </>
            ) : (
              <>
                <IconPhoto className="w-3.5 h-3.5" />
                {label}
              </>
            )}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              disabled={uploading}
              onChange={handleFileChange}
            />
          </label>
        )}
        {uploadErr && <span className="text-[11px] font-bold text-rose-600">{uploadErr}</span>}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors">
          {uploading ? (
            <>
              <IconLoader2 className="w-3.5 h-3.5 animate-spin" />
              Mengunggah gambar...
            </>
          ) : (
            <>
              <IconPhoto className="w-3.5 h-3.5" />
              {imageUrl ? 'Ganti Gambar' : label}
            </>
          )}
          <input
            type="file"
            accept="image/*"
            className="hidden"
            disabled={uploading}
            onChange={handleFileChange}
          />
        </label>
        {imageUrl && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <IconTrash className="w-3.5 h-3.5" />
            Hapus Gambar
          </button>
        )}
        {uploadErr && <span className="text-xs font-bold text-rose-600">{uploadErr}</span>}
      </div>
      {imageUrl && (
        <div className="p-2 rounded-xl bg-white border border-slate-200 inline-block max-w-full">
          <img
            src={imageUrl}
            alt="Preview lampiran"
            className="max-h-44 rounded-lg object-contain"
          />
        </div>
      )}
    </div>
  )
}

function FlatToggle({ checked, onChange, label, description }) {
  return (
    <label className="flex items-start justify-between gap-4 p-3.5 rounded-xl bg-white border border-slate-200 cursor-pointer hover:border-slate-300 transition-colors">
      <div className="min-w-0">
        <div className="text-sm font-bold text-slate-900">{label}</div>
        {description && <div className="text-xs text-slate-500 mt-0.5 leading-relaxed">{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
          checked ? 'bg-[#1A1A2E]' : 'bg-slate-300'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </label>
  )
}

export default function EbmFormBuilderModal({
  isOpen,
  initialForm = null,
  session,
  isAdmin = false,
  availableClasses = [],
  onClose,
  onSaved
}) {
  const [activeTab, setActiveTab] = useState('settings')
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)

  // Form settings state
  const [judul, setJudul] = useState('')
  const [deskripsi, setDeskripsi] = useState('')
  const [headerColor, setHeaderColor] = useState('#1A1A2E')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [targetRoles, setTargetRoles] = useState(['Siswa'])
  const [targetKelas, setTargetKelas] = useState(['SEMUA'])
  const [deadlineAt, setDeadlineAt] = useState('')
  const [maxResponses, setMaxResponses] = useState('')
  const [isActive, setIsActive] = useState(true)
  const [isAnonymous, setIsAnonymous] = useState(false)
  const [allowEditResponse, setAllowEditResponse] = useState(false)
  const [showOnDashboard, setShowOnDashboard] = useState(true)

  // Sections & questions state
  const [sections, setSections] = useState([])
  const [questions, setQuestions] = useState([])

  const handleLoadDummyTemplate = () => {
    const s1 = 'sec_demo_1'
    const s2 = 'sec_demo_2'
    const s3 = 'sec_demo_3'
    setJudul('Formulir Persetujuan & Survei Study Tour (Contoh 10 Tipe)')
    setDeskripsi(
      '<p><b>Yth. Siswa &amp; Orang Tua SMP Budi Mulia Jakarta,</b></p>' +
      '<p>Mohon lengkapi formulir contoh ini yang menampilkan <u>seluruh 10 tipe pertanyaan</u>, penomoran bertingkat, dan tabel jadwal:</p>' +
      '<ol><li>Ketentuan Umum<ol><li>Peserta wajib memakai seragam kegiatan.</li><li>Membawa obat pribadi bila diperlukan.<ol><li>Cantumkan catatan alergi di Bagian 2.</li><li>Sertakan nomor darurat orang tua.</li></ol></li></ol></li><li>Batas pengisian sesuai jadwal yang tertera.</li></ol>' +
      '<table><thead><tr><th>Hari</th><th>Agenda Utama</th><th>Waktu</th></tr></thead><tbody><tr><td>Hari 1</td><td>Keberangkatan &amp; Kunjungan Edukasi</td><td>06.30 - 17.00 WIB</td></tr><tr><td>Hari 2</td><td>Workshop &amp; Perjalanan Pulang</td><td>08.00 - 18.00 WIB</td></tr></tbody></table>'
    )
    setHeaderColor('#0F3460')
    setSlug(`contoh-form-10-tipe-${Math.random().toString(36).slice(2, 6)}`)
    setSlugTouched(true)
    setTargetRoles(['Siswa', 'Orang Tua'])
    setTargetKelas(['SEMUA'])
    setAllowEditResponse(true)
    setShowOnDashboard(true)
    setIsActive(true)
    setIsAnonymous(false)

    setSections([
      {
        id: s1,
        title: 'Bagian 1: Konfirmasi & Data Singkat',
        description: '<p>Silakan isi konfirmasi keikutsertaan terlebih dahulu. Jika memilih <b>Tidak Ikut</b>, formulir akan otomatis melompat ke <i>Bagian 3</i>.</p>',
        imageUrl: ''
      },
      {
        id: s2,
        title: 'Bagian 2: Preferensi Kegiatan & Jadwal',
        description: '<p>Pilih ukuran kaos, catatan kesehatan, skala minat, serta preferensi tanggal &amp; waktu.</p>',
        imageUrl: ''
      },
      {
        id: s3,
        title: 'Bagian 3: Pesan, Lampiran & Tanda Tangan Digital',
        description: '<p>Lengkapi saran, unggah dokumen pendukung (opsional), dan bubuhkan <b>Tanda Tangan Digital</b> sebagai bukti sah.</p>',
        imageUrl: ''
      }
    ])

    setQuestions([
      {
        id: 'q_demo_1',
        sectionId: s1,
        type: 'wa_confirm',
        label: '<p><b>Konfirmasi Nomor WhatsApp Aktif Orang Tua / Wali</b></p>',
        description: '<p>Pastikan nomor WhatsApp Anda yang terdaftar sudah benar atau perbarui jika ada perubahan.</p>',
        required: true,
        options: [],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      },
      {
        id: 'q_demo_2',
        sectionId: s1,
        type: 'multiple_choice',
        label: '<p><b>Apakah ananda bersedia mengikuti kegiatan Study Tour?</b></p>',
        description: '<p>Pilihan ini menggunakan fitur <i>Lompat Bagian</i> otomatis.</p>',
        required: true,
        options: [
          { id: 'opt_d2_1', label: 'Ya, bersedia mengikuti kegiatan', jumpSectionId: '', imageUrl: '' },
          { id: 'opt_d2_2', label: 'Tidak dapat mengikuti (Lompat ke Bagian 3)', jumpSectionId: s3, imageUrl: '' }
        ],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      },
      {
        id: 'q_demo_3',
        sectionId: s2,
        type: 'dropdown',
        label: '<p><b>Pilih Ukuran Kaos Kegiatan</b></p>',
        description: '',
        required: true,
        options: [
          { id: 'opt_d3_1', label: 'S (Lebar 46 cm)', jumpSectionId: '', imageUrl: '' },
          { id: 'opt_d3_2', label: 'M (Lebar 49 cm)', jumpSectionId: '', imageUrl: '' },
          { id: 'opt_d3_3', label: 'L (Lebar 52 cm)', jumpSectionId: '', imageUrl: '' },
          { id: 'opt_d3_4', label: 'XL (Lebar 55 cm)', jumpSectionId: '', imageUrl: '' }
        ],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      },
      {
        id: 'q_demo_4',
        sectionId: s2,
        type: 'checkbox',
        label: '<p><b>Catatan Kondisi Kesehatan / Alergi</b> (boleh pilih lebih dari satu)</p>',
        description: '',
        required: false,
        options: [
          { id: 'opt_d4_1', label: 'Tidak ada alergi / kondisi khusus', jumpSectionId: '', imageUrl: '' },
          { id: 'opt_d4_2', label: 'Alergi makanan laut (seafood)', jumpSectionId: '', imageUrl: '' },
          { id: 'opt_d4_3', label: 'Mabuk perjalanan (butuh obat anti mabuk)', jumpSectionId: '', imageUrl: '' },
          { id: 'opt_d4_4', label: 'Asma / membawa inhaler pribadi', jumpSectionId: '', imageUrl: '' }
        ],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      },
      {
        id: 'q_demo_5',
        sectionId: s2,
        type: 'linear_scale',
        label: '<p><b>Seberapa antusias ananda dengan destinasi kegiatan ini?</b></p>',
        description: '',
        required: true,
        options: [],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: 'Kurang Tertarik',
        scaleMaxLabel: 'Sangat Antusias',
        imageUrl: ''
      },
      {
        id: 'q_demo_6',
        sectionId: s2,
        type: 'date',
        label: '<p><b>Tanggal Preferensi Keberangkatan</b></p>',
        description: '',
        required: false,
        options: [],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      },
      {
        id: 'q_demo_7',
        sectionId: s2,
        type: 'time',
        label: '<p><b>Perkiraan Jam Penjemputan Saat Pulang</b></p>',
        description: '',
        required: false,
        options: [],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      },
      {
        id: 'q_demo_8',
        sectionId: s3,
        type: 'paragraph',
        label: '<p><b>Saran, Masukan, atau Alasan Ketidakhadiran</b></p>',
        description: '<p>Tuliskan pesan Anda untuk panitia sekolah secara bebas.</p>',
        required: false,
        options: [],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      },
      {
        id: 'q_demo_9',
        sectionId: s3,
        type: 'file_upload',
        label: '<p><b>Unggah Foto Kartu Pelajar / Surat Keterangan</b></p>',
        description: '<p>Format gambar (JPG/PNG), otomatis dikompresi ringan.</p>',
        required: false,
        options: [],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      },
      {
        id: 'q_demo_10',
        sectionId: s3,
        type: 'signature',
        label: '<p><b>Tanda Tangan Digital Orang Tua / Siswa</b></p>',
        description: '<p>Goreskan tanda tangan langsung di layar HP atau mouse.</p>',
        required: true,
        options: [],
        scaleMin: 1,
        scaleMax: 5,
        scaleMinLabel: '',
        scaleMaxLabel: '',
        imageUrl: ''
      }
    ])

    setErrorMsg('')
    setActiveTab('questions')
  }

  const classOptions = useMemo(() => {
    return Array.isArray(availableClasses) && availableClasses.length > 0
      ? availableClasses
      : DEFAULT_KELAS_LIST
  }, [availableClasses])

  const needsClassTarget = useMemo(
    () => targetRoles.includes('Siswa') || targetRoles.includes('Orang Tua'),
    [targetRoles]
  )

  const draftForm = useMemo(
    () => ({
      judul,
      deskripsi,
      header_color: headerColor || '#1A1A2E',
      target_roles: targetRoles,
      target_kelas: needsClassTarget ? targetKelas : ['SEMUA'],
      is_anonymous: isAnonymous,
      sections,
      questions
    }),
    [judul, deskripsi, headerColor, targetRoles, needsClassTarget, targetKelas, isAnonymous, sections, questions]
  )

  // Body scroll lock
  useEffect(() => {
    if (!isOpen) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [isOpen])

  // Initialize state when modal opens
  useEffect(() => {
    if (!isOpen) return
    setErrorMsg('')
    setActiveTab('settings')
    setPreviewOpen(false)

    if (initialForm) {
      setJudul(initialForm.judul || '')
      setDeskripsi(initialForm.deskripsi || '')
      setHeaderColor(initialForm.header_color || '#1A1A2E')
      setSlug(initialForm.slug || '')
      setSlugTouched(true)
      setTargetRoles(
        Array.isArray(initialForm.target_roles) && initialForm.target_roles.length > 0
          ? initialForm.target_roles
          : ['Siswa']
      )
      setTargetKelas(
        Array.isArray(initialForm.target_kelas) && initialForm.target_kelas.length > 0
          ? initialForm.target_kelas
          : ['SEMUA']
      )
      setDeadlineAt(toDatetimeLocalValue(initialForm.deadline_at))
      setMaxResponses(
        initialForm.max_responses !== null && initialForm.max_responses !== undefined
          ? String(initialForm.max_responses)
          : ''
      )
      setIsActive(initialForm.is_active !== false)
      setIsAnonymous(Boolean(initialForm.is_anonymous))
      setAllowEditResponse(Boolean(initialForm.allow_edit_response))
      setShowOnDashboard(initialForm.show_on_dashboard !== false)

      const loadedSections =
        Array.isArray(initialForm.sections) && initialForm.sections.length > 0
          ? initialForm.sections.map((s, idx) => ({
              id: s.id || makeId('sec'),
              title: s.title || `Bagian ${idx + 1}`,
              description: s.description || '',
              imageUrl: s.imageUrl || ''
            }))
          : [createDefaultSection(1)]

      const fallbackSecId = loadedSections[0].id
      const loadedQuestions =
        Array.isArray(initialForm.questions) && initialForm.questions.length > 0
          ? initialForm.questions.map(q => ({
              id: q.id || makeId('q'),
              sectionId: q.sectionId || fallbackSecId,
              type: q.type || 'short_text',
              label: q.label || '',
              description: q.description || '',
              imageUrl: q.imageUrl || '',
              required: q.required !== false,
              options:
                Array.isArray(q.options) && q.options.length > 0
                  ? q.options.map((opt, idx) => ({
                      id: opt.id || makeId('opt'),
                      label: typeof opt === 'string' ? opt : opt.label || `Opsi ${idx + 1}`,
                      jumpSectionId: typeof opt === 'object' ? opt.jumpSectionId || '' : '',
                      imageUrl: typeof opt === 'object' ? opt.imageUrl || '' : ''
                    }))
                  : [
                      { id: makeId('opt'), label: 'Opsi 1', jumpSectionId: '', imageUrl: '' },
                      { id: makeId('opt'), label: 'Opsi 2', jumpSectionId: '', imageUrl: '' }
                    ],
              scaleMin: q.scaleMin === 0 ? 0 : 1,
              scaleMax: Number(q.scaleMax) >= 3 && Number(q.scaleMax) <= 10 ? Number(q.scaleMax) : 5,
              scaleMinLabel: q.scaleMinLabel ?? '',
              scaleMaxLabel: q.scaleMaxLabel ?? ''
            }))
          : [createDefaultQuestion(fallbackSecId)]

      setSections(loadedSections)
      setQuestions(loadedQuestions)
    } else {
      const firstSec = createDefaultSection(1)
      setJudul('')
      setDeskripsi('')
      setHeaderColor('#1A1A2E')
      setSlug('')
      setSlugTouched(false)
      setTargetRoles(['Siswa'])
      setTargetKelas(['SEMUA'])
      setDeadlineAt('')
      setMaxResponses('')
      setIsActive(true)
      setIsAnonymous(false)
      setAllowEditResponse(false)
      setShowOnDashboard(true)
      setSections([firstSec])
      setQuestions([createDefaultQuestion(firstSec.id)])
    }
  }, [isOpen, initialForm])

  const handleJudulChange = val => {
    setJudul(val)
    if (!initialForm && !slugTouched) {
      setSlug(val.trim() ? slugifyTitle(val) : '')
    }
  }

  const toggleTargetRole = role => {
    setTargetRoles(prev => {
      if (prev.includes(role)) {
        if (prev.length === 1) return prev
        return prev.filter(r => r !== role)
      }
      return [...prev, role]
    })
  }

  const toggleTargetKelas = kelas => {
    if (kelas === 'SEMUA') {
      setTargetKelas(['SEMUA'])
      return
    }
    setTargetKelas(prev => {
      const withoutAll = prev.filter(k => k !== 'SEMUA')
      if (withoutAll.includes(kelas)) {
        const next = withoutAll.filter(k => k !== kelas)
        return next.length > 0 ? next : ['SEMUA']
      }
      return [...withoutAll, kelas]
    })
  }

  // Section handlers
  const handleAddSection = () => {
    const newSec = createDefaultSection(sections.length + 1)
    setSections(prev => [...prev, newSec])
    setQuestions(prev => [...prev, createDefaultQuestion(newSec.id)])
  }

  const handleUpdateSection = (secId, patch) => {
    setSections(prev => prev.map(s => (s.id === secId ? { ...s, ...patch } : s)))
  }

  const handleDeleteSection = secId => {
    if (sections.length <= 1) return
    const remainingSections = sections.filter(s => s.id !== secId)
    setSections(remainingSections)
    setQuestions(prev =>
      prev
        .filter(q => q.sectionId !== secId)
        .map(q => ({
          ...q,
          options: (q.options || []).map(opt =>
            opt.jumpSectionId === secId ? { ...opt, jumpSectionId: '' } : opt
          )
        }))
    )
  }

  // Question handlers
  const handleAddQuestion = sectionId => {
    setQuestions(prev => [...prev, createDefaultQuestion(sectionId)])
  }

  const handleUpdateQuestion = (qId, patch) => {
    setQuestions(prev => prev.map(q => (q.id === qId ? { ...q, ...patch } : q)))
  }

  const handleDeleteQuestion = qId => {
    setQuestions(prev => prev.filter(q => q.id !== qId))
  }

  const handleDuplicateQuestion = qId => {
    setQuestions(prev => {
      const idx = prev.findIndex(q => q.id === qId)
      if (idx === -1) return prev
      const src = prev[idx]
      const copy = {
        ...src,
        id: makeId('q'),
        options: (src.options || []).map(o => ({ ...o, id: makeId('opt') }))
      }
      const next = [...prev]
      next.splice(idx + 1, 0, copy)
      return next
    })
  }

  const handleMoveQuestion = (sectionId, qId, direction) => {
    setQuestions(prev => {
      const secQuestions = prev.filter(q => q.sectionId === sectionId)
      const localIdx = secQuestions.findIndex(q => q.id === qId)
      const targetLocalIdx = direction === 'up' ? localIdx - 1 : localIdx + 1
      if (localIdx === -1 || targetLocalIdx < 0 || targetLocalIdx >= secQuestions.length) {
        return prev
      }
      const globalIdxA = prev.findIndex(q => q.id === secQuestions[localIdx].id)
      const globalIdxB = prev.findIndex(q => q.id === secQuestions[targetLocalIdx].id)
      const next = [...prev]
      const temp = next[globalIdxA]
      next[globalIdxA] = next[globalIdxB]
      next[globalIdxB] = temp
      return next
    })
  }

  // Option handlers
  const handleAddOption = qId => {
    setQuestions(prev =>
      prev.map(q => {
        if (q.id !== qId) return q
        const nextIdx = (q.options?.length || 0) + 1
        return {
          ...q,
          options: [
            ...(q.options || []),
            { id: makeId('opt'), label: `Opsi ${nextIdx}`, jumpSectionId: '', imageUrl: '' }
          ]
        }
      })
    )
  }

  const handleUpdateOption = (qId, optId, patch) => {
    setQuestions(prev =>
      prev.map(q => {
        if (q.id !== qId) return q
        return {
          ...q,
          options: (q.options || []).map(opt => (opt.id === optId ? { ...opt, ...patch } : opt))
        }
      })
    )
  }

  const handleDeleteOption = (qId, optId) => {
    setQuestions(prev =>
      prev.map(q => {
        if (q.id !== qId) return q
        if ((q.options || []).length <= 1) return q
        return {
          ...q,
          options: q.options.filter(opt => opt.id !== optId)
        }
      })
    )
  }

  const handleSave = async () => {
    setErrorMsg('')
    const cleanJudul = judul.trim()
    if (!cleanJudul) {
      setActiveTab('settings')
      setErrorMsg('Judul formulir wajib diisi.')
      return
    }

    if (targetRoles.length === 0) {
      setActiveTab('settings')
      setErrorMsg('Pilih minimal satu target responden.')
      return
    }

    if (questions.length === 0) {
      setActiveTab('questions')
      setErrorMsg('Tambahkan minimal satu pertanyaan pada formulir.')
      return
    }

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i]
      const plainLabel = stripRichHtml(q.label)
      if (!plainLabel) {
        setActiveTab('questions')
        setErrorMsg(`Pertanyaan #${i + 1} belum memiliki teks pertanyaan.`)
        return
      }
      if (CHOICE_TYPES.has(q.type)) {
        const validOpts = (q.options || []).filter(o => String(o.label || '').trim())
        if (validOpts.length === 0) {
          setActiveTab('questions')
          setErrorMsg(`Pertanyaan "${plainLabel}" membutuhkan minimal satu opsi jawaban.`)
          return
        }
      }
    }

    const parsedMax = maxResponses.trim() === '' ? null : Number(maxResponses)
    if (parsedMax !== null && (!Number.isInteger(parsedMax) || parsedMax <= 0)) {
      setActiveTab('settings')
      setErrorMsg('Batas kuota harus berupa angka bulat lebih dari 0.')
      return
    }

    const finalSlug = initialForm?.slug
      ? initialForm.slug
      : sanitizeCustomSlug(slug) || slugifyTitle(cleanJudul)

    const cleanSections = sections.map((s, idx) => ({
      id: s.id,
      title: String(s.title || '').trim() || `Bagian ${idx + 1}`,
      description: String(s.description || '').trim(),
      imageUrl: String(s.imageUrl || '').trim()
    }))

    const cleanQuestions = questions.map(q => {
      const base = {
        id: q.id,
        sectionId: q.sectionId,
        type: q.type,
        label: String(q.label || '').trim(),
        description: String(q.description || '').trim(),
        imageUrl: String(q.imageUrl || '').trim(),
        required: Boolean(q.required)
      }
      if (CHOICE_TYPES.has(q.type)) {
        base.options = (q.options || [])
          .filter(o => String(o.label || '').trim())
          .map(o => ({
            id: o.id,
            label: String(o.label || '').trim(),
            jumpSectionId: BRANCH_TYPES.has(q.type) && cleanSections.length >= 2 ? o.jumpSectionId || '' : '',
            imageUrl:
              q.type === 'multiple_choice' || q.type === 'checkbox'
                ? String(o.imageUrl || '').trim()
                : ''
          }))
      } else {
        base.options = []
      }
      if (q.type === 'linear_scale') {
        base.scaleMin = q.scaleMin === 0 ? 0 : 1
        base.scaleMax = Math.min(10, Math.max(3, Number(q.scaleMax) || 5))
        base.scaleMinLabel = String(q.scaleMinLabel || '').trim()
        base.scaleMaxLabel = String(q.scaleMaxLabel || '').trim()
      }
      return base
    })

    const creatorId = String(session?.id || (isAdmin ? 'admin' : ''))
    const creatorNama =
      session?.nama_guru ||
      session?.nama ||
      session?.username ||
      (isAdmin ? 'Administrator' : 'Guru')
    const creatorRole = isAdmin ? 'Admin' : 'Guru'

    const payload = {
      slug: finalSlug,
      judul: cleanJudul,
      deskripsi: deskripsi.trim(),
      header_color: headerColor || '#1A1A2E',
      target_roles: targetRoles,
      target_kelas: needsClassTarget ? targetKelas : ['SEMUA'],
      sections: cleanSections,
      questions: cleanQuestions,
      is_active: isActive,
      is_anonymous: isAnonymous,
      allow_edit_response: allowEditResponse,
      show_on_dashboard: showOnDashboard,
      max_responses: parsedMax,
      deadline_at: deadlineAt ? new Date(deadlineAt).toISOString() : null
    }

    setSaving(true)
    try {
      let savedRecord = null
      if (initialForm?.id) {
        const { data, error } = await supabase
          .from('ebm_forms')
          .update(payload)
          .eq('id', initialForm.id)
          .select()
          .single()
        if (error) throw error
        savedRecord = data
      } else {
        const insertPayload = {
          ...payload,
          creator_role: creatorRole,
          creator_id: creatorId,
          creator_nama: creatorNama
        }
        const { data, error } = await supabase
          .from('ebm_forms')
          .insert([insertPayload])
          .select()
          .single()
        if (error) throw error
        savedRecord = data
      }
      onSaved?.(savedRecord)
    } catch (err) {
      console.error('[EbmFormBuilderModal] Gagal menyimpan formulir:', err)
      if (String(err?.message || '').toLowerCase().includes('duplicate') || err?.code === '23505') {
        setErrorMsg('Slug URL sudah digunakan oleh formulir lain. Silakan ubah slug.')
        setActiveTab('settings')
      } else {
        setErrorMsg(err?.message || 'Gagal menyimpan formulir.')
      }
    } finally {
      setSaving(false)
    }
  }

  if (!isOpen) return null

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-slate-950/60 cbt-fullpage-backdrop flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-5xl h-[92vh] bg-[#F9F7F7] rounded-2xl border border-slate-200 flex flex-col overflow-hidden shadow-2xl">
        {/* Accent top bar */}
        <div className="h-2 w-full shrink-0" style={{ backgroundColor: headerColor }} />

        {/* Header */}
        <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
              {initialForm ? 'Edit Formulir' : 'Buat Formulir Baru'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {judul.trim() || 'Atur detail formulir, target responden, bagian, dan pertanyaan.'}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {!initialForm && (
              <button
                type="button"
                onClick={handleLoadDummyTemplate}
                disabled={saving}
                className="px-3.5 py-2 rounded-xl bg-[#7AE582] hover:bg-emerald-400 text-[#0f172a] text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-50"
                title="Isi otomatis contoh formulir lengkap berisi seluruh 10 tipe pertanyaan"
              >
                Muat Contoh (10 Tipe)
              </button>
            )}
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              disabled={saving}
              className="px-3.5 py-2 rounded-xl bg-[#0F3460] hover:bg-[#1A1A2E] text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              <IconEye className="w-4 h-4" />
              Pratinjau
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#1A1A2E] hover:bg-[#0F3460] text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              <IconCheck className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Formulir'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors cursor-pointer"
            >
              <IconX className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-2.5 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-[#1A1A2E] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <IconSettings className="w-4 h-4" />
            Pengaturan Form
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('questions')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'questions'
                ? 'bg-[#1A1A2E] text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <IconListDetails className="w-4 h-4" />
            Bagian & Pertanyaan ({questions.length})
          </button>
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="mx-4 sm:mx-6 mt-4 px-4 py-3 rounded-xl bg-rose-600 text-white text-xs font-semibold flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <IconAlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              className="text-white/80 hover:text-white font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {activeTab === 'settings' ? (
            <div className="max-w-3xl mx-auto space-y-5">
              {/* Identitas Formulir */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <h3 className="text-sm font-extrabold text-slate-900">Informasi Utama</h3>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Judul Formulir <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    value={judul}
                    onChange={e => handleJudulChange(e.target.value)}
                    placeholder="Contoh: Survei Kepuasan Ekstrakurikuler Semester Genap"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F9F7F7] border border-slate-200 text-sm font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Deskripsi / Pengantar
                  </label>
                  <EbmRichTextEditor
                    value={deskripsi}
                    onChange={setDeskripsi}
                    placeholder="Deskripsi / petunjuk pengisian formulir..."
                    minHeight="84px"
                  />
                </div>

                {/* Warna Header */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-2">
                    Warna Header Formulir
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {HEADER_SWATCHES.map(sw => {
                      const active = headerColor === sw.hex
                      return (
                        <button
                          key={sw.hex}
                          type="button"
                          onClick={() => setHeaderColor(sw.hex)}
                          className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <span
                            className="w-4 h-4 rounded-full border border-white/40 shrink-0"
                            style={{ backgroundColor: sw.hex }}
                          />
                          {sw.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Slug URL */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Tautan Formulir (Slug)
                  </label>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-mono text-slate-600 shrink-0">
                      <IconLink className="w-3.5 h-3.5" />
                      <span>.../form/</span>
                    </div>
                    <input
                      type="text"
                      value={slug}
                      disabled={Boolean(initialForm?.id)}
                      onChange={e => {
                        setSlugTouched(true)
                        setSlug(e.target.value)
                      }}
                      placeholder="otomatis-dari-judul-xxxx"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#F9F7F7] border border-slate-200 text-xs font-mono font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460] disabled:bg-slate-100 disabled:text-slate-500"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {initialForm?.id
                      ? 'Slug dipertahankan saat edit agar tautan yang sudah dibagikan tetap valid.'
                      : 'Otomatis dibuat dari judul + kode acak unik. Anda juga bisa menyesuaikannya sebelum disimpan.'}
                  </p>
                </div>
              </div>

              {/* Target Responden & Kelas */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <h3 className="text-sm font-extrabold text-slate-900">Target Responden</h3>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-2">
                    Peran yang Diizinkan Mengisi <span className="text-rose-600">*</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {TARGET_ROLE_OPTIONS.map(role => {
                      const selected = targetRoles.includes(role)
                      return (
                        <button
                          key={role}
                          type="button"
                          onClick={() => toggleTargetRole(role)}
                          className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                            selected
                              ? 'bg-[#0F3460] text-white border-[#0F3460]'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {selected && <IconCheck className="w-3.5 h-3.5" />}
                          {role}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {needsClassTarget && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-2">
                      Target Kelas (untuk Siswa / Orang Tua)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => toggleTargetKelas('SEMUA')}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                          targetKelas.includes('SEMUA')
                            ? 'bg-[#7AE582] text-[#0f172a] border-[#7AE582]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        Semua Kelas
                      </button>
                      {classOptions.map(kls => {
                        const selected = !targetKelas.includes('SEMUA') && targetKelas.includes(kls)
                        return (
                          <button
                            key={kls}
                            type="button"
                            onClick={() => toggleTargetKelas(kls)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                              selected
                                ? 'bg-[#1A1A2E] text-white border-[#1A1A2E]'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {kls}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Batas Waktu, Kuota & Pengaturan Perilaku */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <h3 className="text-sm font-extrabold text-slate-900">Batas & Kebijakan Pengisian</h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Batas Waktu (Opsional)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="datetime-local"
                        value={deadlineAt}
                        onChange={e => setDeadlineAt(e.target.value)}
                        className="flex-1 px-3 py-2 rounded-xl bg-[#F9F7F7] border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460]"
                      />
                      {deadlineAt && (
                        <button
                          type="button"
                          onClick={() => setDeadlineAt('')}
                          className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1.5">
                      Batas Kuota Responden (Opsional)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={maxResponses}
                      onChange={e => setMaxResponses(e.target.value)}
                      placeholder="Kosongkan jika tanpa batas"
                      className="w-full px-3.5 py-2 rounded-xl bg-[#F9F7F7] border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <FlatToggle
                    checked={isActive}
                    onChange={setIsActive}
                    label="Aktif / Terima Jawaban"
                    description="Jika dimatikan, responden tidak dapat mengirimkan jawaban baru."
                  />
                  <FlatToggle
                    checked={isAnonymous}
                    onChange={setIsAnonymous}
                    label="Mode Anonim Terverifikasi"
                    description="Nama responden disembunyikan, namun 1 akun tetap hanya bisa mengisi 1 kali."
                  />
                  <FlatToggle
                    checked={allowEditResponse}
                    onChange={setAllowEditResponse}
                    label="Izinkan Edit Jawaban"
                    description="Responden dapat memperbarui jawabannya selama formulir masih aktif."
                  />
                  <FlatToggle
                    checked={showOnDashboard}
                    onChange={setShowOnDashboard}
                    label="Tampilkan Kartu di Beranda"
                    description="Formulir muncul sebagai kartu pengingat di dashboard target responden."
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-6">
              {sections.map((section, secIdx) => {
                const secQuestions = questions.filter(q => q.sectionId === section.id)
                return (
                  <div
                    key={section.id}
                    className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
                  >
                    {/* Section Header */}
                    <div
                      className="px-5 py-3.5 text-white flex flex-wrap items-center justify-between gap-2"
                      style={{ backgroundColor: headerColor }}
                    >
                      <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider">
                        <IconSection className="w-4 h-4" />
                        <span>
                          Bagian {secIdx + 1} dari {sections.length}
                        </span>
                      </div>
                      {sections.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSection(section.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <IconTrash className="w-3.5 h-3.5" />
                          Hapus Bagian
                        </button>
                      )}
                    </div>

                    <div className="p-5 space-y-4">
                      {/* Section title, description & image */}
                      <div className="space-y-3 pb-4 border-b border-slate-200">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Judul Bagian
                          </label>
                          <input
                            type="text"
                            value={section.title}
                            onChange={e => handleUpdateSection(section.id, { title: e.target.value })}
                            placeholder={`Bagian ${secIdx + 1}`}
                            className="w-full px-3 py-2 rounded-xl bg-[#F9F7F7] border border-slate-200 text-sm font-bold text-slate-900 focus:outline-none focus:border-[#0F3460]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Deskripsi Bagian (Opsional)
                          </label>
                          <EbmRichTextEditor
                            value={section.description}
                            onChange={val => handleUpdateSection(section.id, { description: val })}
                            placeholder="Deskripsi bagian (opsional — bisa copas gambar/tabel langsung)..."
                            minHeight="64px"
                            compact
                          />
                        </div>
                      </div>

                      {/* Questions inside section */}
                      {secQuestions.length === 0 ? (
                        <div className="p-6 rounded-xl bg-[#F9F7F7] border border-dashed border-slate-300 text-center text-xs text-slate-500">
                          Belum ada pertanyaan di bagian ini. Klik tombol di bawah untuk menambah pertanyaan.
                        </div>
                      ) : (
                        <div className="space-y-4">
                          {secQuestions.map((q, localIdx) => {
                            const showChoices = CHOICE_TYPES.has(q.type)
                            const showBranching = BRANCH_TYPES.has(q.type) && sections.length >= 2
                            return (
                              <div
                                key={q.id}
                                className="p-4 rounded-2xl bg-[#F9F7F7] border border-slate-200 space-y-3"
                              >
                                {/* Row 1: Label & Type */}
                                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                                  <div className="md:col-span-8">
                                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                      Pertanyaan #{localIdx + 1} <span className="text-rose-600">*</span>
                                    </label>
                                    <EbmRichTextEditor
                                      value={q.label}
                                      onChange={val => handleUpdateQuestion(q.id, { label: val })}
                                      placeholder="Tulis pertanyaan di sini..."
                                      minHeight="56px"
                                      compact
                                    />
                                  </div>
                                  <div className="md:col-span-4">
                                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                      Tipe Pertanyaan
                                    </label>
                                    <select
                                      value={q.type}
                                      onChange={e => handleUpdateQuestion(q.id, { type: e.target.value })}
                                      className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-[#0F3460]"
                                    >
                                      {QUESTION_TYPES.map(t => (
                                        <option key={t.value} value={t.value}>
                                          {t.label}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                </div>

                                {/* Description */}
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                    Petunjuk Tambahan (Opsional)
                                  </label>
                                  <EbmRichTextEditor
                                    value={q.description}
                                    onChange={val => handleUpdateQuestion(q.id, { description: val })}
                                    placeholder="Petunjuk tambahan (opsional — bisa copas gambar/tabel langsung)..."
                                    minHeight="52px"
                                    compact
                                  />
                                </div>

                                {/* Choice options */}
                                {showChoices && (
                                  <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                                    <div className="text-[11px] font-bold text-slate-600">
                                      Daftar Opsi Jawaban
                                      {showBranching && (
                                        <span className="ml-2 text-[#0F3460]">
                                          • Percabangan (Lompat Bagian) tersedia
                                        </span>
                                      )}
                                    </div>
                                    {(q.options || []).map((opt, optIdx) => {
                                      const allowOptImage =
                                        q.type === 'multiple_choice' || q.type === 'checkbox'
                                      return (
                                        <div key={opt.id} className="space-y-1.5">
                                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                            <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-bold flex items-center justify-center shrink-0">
                                              {optIdx + 1}
                                            </span>
                                            <input
                                              type="text"
                                              value={opt.label}
                                              onChange={e =>
                                                handleUpdateOption(q.id, opt.id, { label: e.target.value })
                                              }
                                              placeholder={`Opsi ${optIdx + 1}`}
                                              className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg bg-[#F9F7F7] border border-slate-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#0F3460]"
                                            />
                                            {showBranching && (
                                              <select
                                                value={opt.jumpSectionId || ''}
                                                onChange={e =>
                                                  handleUpdateOption(q.id, opt.id, {
                                                    jumpSectionId: e.target.value
                                                  })
                                                }
                                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-700 focus:outline-none focus:border-[#0F3460]"
                                              >
                                                <option value="">Lanjut biasa</option>
                                                {sections.map((targetSec, tIdx) => (
                                                  <option key={targetSec.id} value={targetSec.id}>
                                                    Ke Bagian {tIdx + 1}: {targetSec.title || `Bagian ${tIdx + 1}`}
                                                  </option>
                                                ))}
                                                <option value="__SUBMIT__">Langsung Kirim</option>
                                              </select>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteOption(q.id, opt.id)}
                                              disabled={(q.options || []).length <= 1}
                                              className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-600 hover:text-white text-slate-500 transition-colors cursor-pointer disabled:opacity-40"
                                              title="Hapus opsi"
                                            >
                                              <IconTrash className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                          {allowOptImage && (
                                            <div className="pl-8">
                                              <FormImageUploader
                                                compact
                                                imageUrl={opt.imageUrl}
                                                onChange={url =>
                                                  handleUpdateOption(q.id, opt.id, { imageUrl: url })
                                                }
                                                assetName={`form_opt_${opt.id}`}
                                                label="Gambar Opsi"
                                              />
                                            </div>
                                          )}
                                        </div>
                                      )
                                    })}
                                    <button
                                      type="button"
                                      onClick={() => handleAddOption(q.id)}
                                      className="mt-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <IconPlus className="w-3.5 h-3.5" />
                                      Tambah Opsi
                                    </button>
                                  </div>
                                )}

                                {/* Linear scale config */}
                                {q.type === 'linear_scale' && (
                                  <div className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="flex items-center gap-2">
                                      <div className="flex-1">
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                          Nilai Minimum
                                        </label>
                                        <select
                                          value={q.scaleMin}
                                          onChange={e =>
                                            handleUpdateQuestion(q.id, { scaleMin: Number(e.target.value) })
                                          }
                                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#F9F7F7] border border-slate-200 text-xs font-bold text-slate-900"
                                        >
                                          <option value={0}>0</option>
                                          <option value={1}>1</option>
                                        </select>
                                      </div>
                                      <span className="text-xs font-bold text-slate-400 pt-5">s/d</span>
                                      <div className="flex-1">
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                          Nilai Maksimum
                                        </label>
                                        <select
                                          value={q.scaleMax}
                                          onChange={e =>
                                            handleUpdateQuestion(q.id, { scaleMax: Number(e.target.value) })
                                          }
                                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#F9F7F7] border border-slate-200 text-xs font-bold text-slate-900"
                                        >
                                          {[3, 4, 5, 6, 7, 8, 9, 10].map(n => (
                                            <option key={n} value={n}>
                                              {n}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                      <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                          Label Minimum
                                        </label>
                                        <input
                                          type="text"
                                          value={q.scaleMinLabel}
                                          onChange={e =>
                                            handleUpdateQuestion(q.id, { scaleMinLabel: e.target.value })
                                          }
                                          placeholder="Contoh: Kurang"
                                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#F9F7F7] border border-slate-200 text-xs text-slate-800"
                                        />
                                      </div>
                                      <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                          Label Maksimum
                                        </label>
                                        <input
                                          type="text"
                                          value={q.scaleMaxLabel}
                                          onChange={e =>
                                            handleUpdateQuestion(q.id, { scaleMaxLabel: e.target.value })
                                          }
                                          placeholder="Contoh: Sangat Baik"
                                          className="w-full px-2.5 py-1.5 rounded-lg bg-[#F9F7F7] border border-slate-200 text-xs text-slate-800"
                                        />
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Simple type preview hint */}
                                {q.type === 'wa_confirm' && (
                                  <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-300 text-[11.5px] font-semibold text-emerald-950 leading-relaxed">
                                    Otomatis menampilkan nomor WhatsApp terdaftar dari database. Responden tinggal centang &apos;Sudah Benar&apos; atau perbarui nomor; jika kosong di database, wajib diisi.
                                  </div>
                                )}
                                {!showChoices && q.type !== 'linear_scale' && q.type !== 'wa_confirm' && (
                                  <div className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-[11px] font-semibold text-slate-500">
                                    {q.type === 'short_text' && 'Responden mengisi teks singkat (1 baris).'}
                                    {q.type === 'paragraph' && 'Responden mengisi jawaban uraian panjang (multi-baris).'}
                                    {q.type === 'date' && 'Responden memilih tanggal (DD/MM/YYYY).'}
                                    {q.type === 'time' && 'Responden memilih waktu (HH:MM).'}
                                    {q.type === 'file_upload' && 'Responden mengunggah foto/dokumen lampiran.'}
                                    {q.type === 'signature' && 'Responden membubuhkan tanda tangan digital pada kanvas.'}
                                  </div>
                                )}

                                {/* Question footer controls */}
                                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={q.required}
                                      onChange={e =>
                                        handleUpdateQuestion(q.id, { required: e.target.checked })
                                      }
                                      className="w-4 h-4 accent-[#1A1A2E] rounded cursor-pointer"
                                    />
                                    Wajib Diisi
                                  </label>

                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleMoveQuestion(section.id, q.id, 'up')}
                                      disabled={localIdx === 0}
                                      className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer disabled:opacity-40"
                                      title="Pindah ke atas"
                                    >
                                      <IconArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleMoveQuestion(section.id, q.id, 'down')}
                                      disabled={localIdx === secQuestions.length - 1}
                                      className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer disabled:opacity-40"
                                      title="Pindah ke bawah"
                                    >
                                      <IconArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDuplicateQuestion(q.id)}
                                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                      title="Duplikat pertanyaan"
                                    >
                                      <IconCopy className="w-3.5 h-3.5" />
                                      Duplikat
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteQuestion(q.id)}
                                      className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                      title="Hapus pertanyaan"
                                    >
                                      <IconTrash className="w-3.5 h-3.5" />
                                      Hapus
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {/* Add Question Button */}
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => handleAddQuestion(section.id)}
                          className="w-full py-2.5 rounded-xl bg-[#0F3460] hover:bg-[#1A1A2E] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <IconPlus className="w-4 h-4" />
                          Tambah Pertanyaan di {section.title || `Bagian ${secIdx + 1}`}
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}

              {/* Add Section Button */}
              <div className="flex justify-center pt-1 pb-4">
                <button
                  type="button"
                  onClick={handleAddSection}
                  className="px-5 py-2.5 rounded-xl bg-[#7AE582] hover:bg-emerald-400 text-[#0f172a] text-xs font-extrabold flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <IconPlus className="w-4 h-4" />
                  Tambah Bagian (Section)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
      {previewOpen && (
        <EbmFormPreviewModal
          form={draftForm}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </div>,
    document.body
  )
}
