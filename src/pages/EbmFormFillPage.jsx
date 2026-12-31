import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconEdit,
  IconEyeOff,
  IconRefresh,
  IconTrash,
  IconUpload,
  IconX
} from '@tabler/icons-react'
import { supabase } from '../supabaseClient'
import { uploadSchoolImageWithFallback } from '../utils/schoolAssetUploader'
import { EbmRichTextViewer, stripRichHtml } from '../components/forms/EbmRichTextEditor'

const HOME_ROUTES = {
  Siswa: '/dashboard',
  'Orang Tua': '/dashboard-orang-tua',
  Guru: '/dashboard-guru',
  Admin: '/admin'
}

function formatDateTimeID(iso) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }) + ' WIB'
  } catch (_) {
    return String(iso)
  }
}

function readLocalSessions() {
  const list = []
  if (typeof localStorage === 'undefined') return list

  try {
    const rawSiswa = localStorage.getItem('siswa_session')
    if (rawSiswa) {
      const s = JSON.parse(rawSiswa)
      const key = s?.nisn || s?.id
      if (key) {
        list.push({
          role: 'Siswa',
          key: String(key),
          nama: String(s.nama_lengkap || s.nama || key),
          kelas: String(s.kelas || ''),
          homeRoute: HOME_ROUTES.Siswa
        })
      }
    }
  } catch (_) {}

  try {
    const rawOrtu = localStorage.getItem('orangtua_session')
    if (rawOrtu) {
      const o = JSON.parse(rawOrtu)
      const key = o?.nisn || o?.id
      if (key) {
        const namaAnak = o.nama_lengkap || o.nama || ''
        list.push({
          role: 'Orang Tua',
          key: String(key),
          nama: namaAnak ? `Orang Tua (${namaAnak})` : String(key),
          kelas: String(o.kelas || ''),
          homeRoute: HOME_ROUTES['Orang Tua']
        })
      }
    }
  } catch (_) {}

  try {
    const rawGuru = localStorage.getItem('guru_session')
    if (rawGuru) {
      const g = JSON.parse(rawGuru)
      if (g?.id) {
        list.push({
          role: 'Guru',
          key: String(g.id),
          nama: String(g.nama_guru || g.nama || g.user_name || g.id),
          kelas: '',
          homeRoute: HOME_ROUTES.Guru
        })
      }
    }
  } catch (_) {}

  try {
    const rawAdmin = localStorage.getItem('admin_session')
    if (rawAdmin) {
      const a = JSON.parse(rawAdmin)
      const key = a?.username || a?.email || a?.id || 'admin'
      list.push({
        role: 'Admin',
        key: String(key),
        nama: String(a?.nama || a?.username || a?.email || 'Administrator'),
        kelas: '',
        homeRoute: HOME_ROUTES.Admin
      })
    }
  } catch (_) {}

  return list
}

function normalizeOptions(options) {
  if (!Array.isArray(options)) return []
  return options.map((opt, idx) => {
    if (typeof opt === 'string') {
      return { id: String(idx), label: opt, jumpSectionId: '', imageUrl: '' }
    }
    return {
      id: String(opt?.id ?? idx),
      label: String(opt?.label ?? ''),
      jumpSectionId: String(opt?.jumpSectionId || ''),
      imageUrl: String(opt?.imageUrl || '')
    }
  })
}

function isAnswerEmpty(q, val) {
  if (val === undefined || val === null) return true
  if (q.type === 'checkbox') {
    return !Array.isArray(val) || val.length === 0
  }
  if (q.type === 'linear_scale') {
    return val === '' || val === null || val === undefined
  }
  return String(val).trim() === ''
}

function countDigits(val) {
  return String(val || '').replace(/\D/g, '').length
}

function cleanWaNumber(raw) {
  if (raw === null || raw === undefined) return ''
  const str = String(raw).trim()
  if (!str || str === '-' || countDigits(str) === 0) return ''
  return str
}

function extractWaFromKontakOrtu(kontakOrtu) {
  if (!kontakOrtu) return ''
  if (typeof kontakOrtu === 'string') return cleanWaNumber(kontakOrtu)
  if (!Array.isArray(kontakOrtu)) return ''
  for (const item of kontakOrtu) {
    if (!item) continue
    if (typeof item === 'string') {
      const cleaned = cleanWaNumber(item)
      if (cleaned) return cleaned
    } else if (typeof item === 'object') {
      const cleaned = cleanWaNumber(
        item.nomor || item.no_hp || item.no_wa || item.no_whatsapp || item.telepon || item.hp
      )
      if (cleaned) return cleaned
    }
  }
  return ''
}

function SignaturePadField({ value, onChange, assetPrefix, disabled, onUploadingChange }) {
  const canvasRef = useRef(null)
  const drawingRef = useRef(false)
  const hasStrokeRef = useRef(false)
  const [editingCanvas, setEditingCanvas] = useState(!value)
  const [uploading, setUploading] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)

  useEffect(() => {
    if (!value) {
      setEditingCanvas(true)
    }
  }, [value])

  const setupCanvas = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.max(260, Math.floor(rect.width))
    const height = Math.max(160, Math.floor(rect.height))
    canvas.width = width * dpr
    canvas.height = height * dpr
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, width, height)
    ctx.strokeStyle = '#0F172A'
    ctx.lineWidth = 2.4
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
  }, [])

  useEffect(() => {
    if (!editingCanvas) return
    setupCanvas()
  }, [editingCanvas, setupCanvas])

  const getPoint = (e) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    }
  }

  const handlePointerDown = (e) => {
    if (disabled) return
    const canvas = canvasRef.current
    if (!canvas) return
    e.preventDefault()
    if (canvas.setPointerCapture) {
      try {
        canvas.setPointerCapture(e.pointerId)
      } catch (_) {}
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const pt = getPoint(e)
    drawingRef.current = true
    hasStrokeRef.current = true
    setSavedNotice(false)
    ctx.beginPath()
    ctx.moveTo(pt.x, pt.y)
    ctx.lineTo(pt.x + 0.01, pt.y + 0.01)
    ctx.stroke()
  }

  const handlePointerMove = (e) => {
    if (!drawingRef.current || disabled) return
    const canvas = canvasRef.current
    if (!canvas) return
    e.preventDefault()
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const pt = getPoint(e)
    ctx.lineTo(pt.x, pt.y)
    ctx.stroke()
  }

  const persistCanvas = async () => {
    const canvas = canvasRef.current
    if (!canvas || !hasStrokeRef.current) return
    setUploading(true)
    if (onUploadingChange) onUploadingChange(true)
    try {
      const dataUrl = canvas.toDataURL('image/png')
      const res = await uploadSchoolImageWithFallback(dataUrl, assetPrefix)
      if (res?.url) {
        onChange(res.url)
        setSavedNotice(true)
      }
    } finally {
      setUploading(false)
      if (onUploadingChange) onUploadingChange(false)
    }
  }

  const handlePointerUp = (e) => {
    if (!drawingRef.current) return
    drawingRef.current = false
    const canvas = canvasRef.current
    if (canvas && canvas.releasePointerCapture) {
      try {
        canvas.releasePointerCapture(e.pointerId)
      } catch (_) {}
    }
    persistCanvas()
  }

  const handleClear = () => {
    hasStrokeRef.current = false
    setSavedNotice(false)
    onChange('')
    setEditingCanvas(true)
    setTimeout(() => setupCanvas(), 0)
  }

  if (!editingCanvas && value) {
    return (
      <div className="space-y-3">
        <div className="bg-white border border-slate-300 rounded-xl p-3 flex items-center justify-center min-h-[140px]">
          <img
            src={value}
            alt="Tanda tangan tersimpan"
            className="max-h-36 object-contain"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-[#7AE582] text-[#0f172a]">
            <IconCheck size={14} /> Tanda tangan tersimpan
          </span>
          <button
            type="button"
            onClick={handleClear}
            disabled={disabled}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-[#F9F7F7] disabled:opacity-50"
          >
            <IconRefresh size={14} /> Hapus / Ulangi
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      <div className="relative bg-white border border-slate-300 rounded-xl overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="w-full h-44 block touch-none cursor-crosshair select-none"
        />
        <div className="pointer-events-none absolute bottom-2 left-3 right-3 border-t border-dashed border-slate-300 pt-1 flex items-center justify-between text-[11px] text-slate-400">
          <span>Goreskan tanda tangan di area putih</span>
          {uploading && <span className="font-semibold text-[#0F3460]">Menyimpan...</span>}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs">
          {uploading ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F3460]">
              Mengunggah tanda tangan...
            </span>
          ) : savedNotice || value ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#7AE582] text-[#0f172a] font-semibold">
              <IconCheck size={14} /> Tersimpan otomatis
            </span>
          ) : (
            <span className="text-slate-500">Mendukung layar sentuh & mouse</span>
          )}
        </div>
        <button
          type="button"
          onClick={handleClear}
          disabled={disabled || uploading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-[#F9F7F7] disabled:opacity-50"
        >
          <IconRefresh size={14} /> Hapus / Ulangi
        </button>
      </div>
    </div>
  )
}

function FileUploadField({ value, onChange, assetPrefix, disabled, onUploadingChange }) {
  const inputRef = useRef(null)
  const [uploading, setUploading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setErrorMsg('')
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Hanya file gambar (JPG, PNG, WEBP) yang didukung.')
      return
    }
    setUploading(true)
    if (onUploadingChange) onUploadingChange(true)
    try {
      const res = await uploadSchoolImageWithFallback(file, assetPrefix)
      if (res?.url) {
        onChange(res.url)
      } else {
        setErrorMsg('Gagal mengunggah gambar. Silakan coba lagi.')
      }
    } catch (_) {
      setErrorMsg('Terjadi kesalahan saat mengunggah gambar.')
    } finally {
      setUploading(false)
      if (onUploadingChange) onUploadingChange(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="space-y-2.5">
      {value ? (
        <div className="bg-[#F9F7F7] border border-slate-200 rounded-xl p-3 space-y-2.5">
          <div className="bg-white border border-slate-200 rounded-lg p-2 flex items-center justify-center">
            <img
              src={value}
              alt="Lampiran gambar"
              className="max-h-56 w-auto rounded object-contain"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg bg-[#7AE582] text-[#0f172a]">
              <IconCheck size={14} /> Gambar terunggah
            </span>
            <button
              type="button"
              onClick={() => onChange('')}
              disabled={disabled || uploading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
            >
              <IconTrash size={14} /> Hapus
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-[#F9F7F7] border border-dashed border-slate-300 rounded-xl p-5 text-center">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            disabled={disabled || uploading}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || uploading}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F3460] text-white text-sm font-semibold hover:bg-[#1A1A2E] disabled:opacity-50"
          >
            <IconUpload size={16} />
            {uploading ? 'Mengunggah gambar...' : 'Pilih & Unggah Gambar'}
          </button>
          <p className="text-xs text-slate-500 mt-2">
            Format gambar (JPG, PNG, WEBP). Otomatis dikompresi agar cepat terkirim.
          </p>
        </div>
      )}
      {errorMsg && (
        <p className="text-xs font-semibold text-rose-600">{errorMsg}</p>
      )}
    </div>
  )
}

export default function EbmFormFillPage() {
  const { slug } = useParams()
  const navigate = useNavigate()

  const [authChecked, setAuthChecked] = useState(false)
  const [availableSessions, setAvailableSessions] = useState([])
  const [activeRole, setActiveRole] = useState('')
  const [redirectCountdown, setRedirectCountdown] = useState(3)

  const [loadingForm, setLoadingForm] = useState(true)
  const [form, setForm] = useState(null)
  const [formError, setFormError] = useState('')
  const [existingResponse, setExistingResponse] = useState(null)
  const [quotaReached, setQuotaReached] = useState(false)
  const [responseCount, setResponseCount] = useState(0)

  const [answers, setAnswers] = useState({})
  const [waModes, setWaModes] = useState({})
  const [registeredWa, setRegisteredWa] = useState('')
  const [loadingWa, setLoadingWa] = useState(false)
  const [sectionHistory, setSectionHistory] = useState([0])
  const [missingErrors, setMissingErrors] = useState({})
  const [uploadingCount, setUploadingCount] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submittedInfo, setSubmittedInfo] = useState(null)

  const loginRedirectPath = `/login?redirect=${encodeURIComponent('/form/' + (slug || ''))}`

  // 1. Deteksi sesi login dari localStorage + Supabase Auth (untuk Admin)
  useEffect(() => {
    let mounted = true
    const detect = async () => {
      const sessions = readLocalSessions()
      const hasAdmin = sessions.some((s) => s.role === 'Admin')
      if (!hasAdmin) {
        try {
          const { data } = await supabase.auth.getSession()
          const user = data?.session?.user
          if (user) {
            sessions.push({
              role: 'Admin',
              key: String(user.email || user.id),
              nama: String(user.email || 'Administrator'),
              kelas: '',
              homeRoute: HOME_ROUTES.Admin
            })
          }
        } catch (_) {}
      }

      if (!mounted) return

      if (sessions.length === 0) {
        try {
          sessionStorage.setItem('ebm_pending_redirect', `/form/${slug || ''}`)
        } catch (_) {}
        setAvailableSessions([])
        setActiveRole('')
        setAuthChecked(true)
        return
      }

      let preferred = ''
      try {
        preferred = localStorage.getItem('ebm_active_role') || ''
      } catch (_) {}

      const matchPreferred = sessions.find((s) => s.role === preferred)
      setAvailableSessions(sessions)
      setActiveRole(matchPreferred ? matchPreferred.role : sessions[0].role)
      setAuthChecked(true)
    }

    detect()
    return () => {
      mounted = false
    }
  }, [slug])

  // Auto-redirect ke /login jika tidak ada sesi aktif (tetap beri waktu klik "Login sebagai Admin")
  useEffect(() => {
    if (!authChecked || availableSessions.length > 0) return
    if (redirectCountdown <= 0) {
      navigate(loginRedirectPath, { replace: true })
      return
    }
    const timer = setTimeout(() => {
      setRedirectCountdown((c) => c - 1)
    }, 1000)
    return () => clearTimeout(timer)
  }, [authChecked, availableSessions.length, redirectCountdown, navigate, loginRedirectPath])

  const activeSession = useMemo(() => {
    return availableSessions.find((s) => s.role === activeRole) || availableSessions[0] || null
  }, [availableSessions, activeRole])

  // 2. Ambil definisi formulir berdasarkan slug
  useEffect(() => {
    if (!authChecked || availableSessions.length === 0 || !slug) return
    let mounted = true

    const fetchForm = async () => {
      setLoadingForm(true)
      setFormError('')
      try {
        const { data, error } = await supabase
          .from('ebm_forms')
          .select('*')
          .eq('slug', slug)
          .maybeSingle()

        if (!mounted) return
        if (error) {
          setFormError('Gagal memuat formulir. Silakan muat ulang halaman.')
          setForm(null)
          return
        }
        if (!data) {
          setFormError('Formulir tidak ditemukan atau sudah dihapus.')
          setForm(null)
          return
        }

        setForm(data)

        // Jika multi-role login, pilih otomatis role yang cocok dengan target_roles formulir
        const targets = Array.isArray(data.target_roles) ? data.target_roles : []
        setActiveRole((prevRole) => {
          const currentMatches = prevRole === 'Admin' || targets.includes(prevRole)
          if (currentMatches) return prevRole
          const better = availableSessions.find(
            (s) => targets.includes(s.role) || s.role === 'Admin'
          )
          return better ? better.role : prevRole
        })
      } catch (_) {
        if (mounted) {
          setFormError('Terjadi kesalahan jaringan saat memuat formulir.')
          setForm(null)
        }
      } finally {
        if (mounted) setLoadingForm(false)
      }
    }

    fetchForm()
    return () => {
      mounted = false
    }
  }, [authChecked, availableSessions, slug])

  // 3. Cek respons sebelumnya & kuota setiap kali form / activeSession berubah
  useEffect(() => {
    if (!form || !activeSession) return
    let mounted = true

    const checkStatus = async () => {
      setExistingResponse(null)
      setQuotaReached(false)
      setSubmittedInfo(null)
      setMissingErrors({})
      setWaModes({})
      setSubmitError('')
      setSectionHistory([0])

      try {
        const { data: existing } = await supabase
          .from('ebm_form_responses')
          .select('*')
          .eq('form_id', form.id)
          .eq('respondent_role', activeSession.role)
          .eq('respondent_key', activeSession.key)
          .maybeSingle()

        if (!mounted) return

        if (existing) {
          setExistingResponse(existing)
          if (form.allow_edit_response && existing.answers && typeof existing.answers === 'object') {
            setAnswers({ ...existing.answers })
          } else {
            setAnswers({})
          }
          return
        }

        setAnswers({})

        if (form.max_responses && Number(form.max_responses) > 0) {
          const { data: countData } = await supabase.rpc('fn_ebm_get_form_response_count', {
            p_form_id: form.id
          })
          if (!mounted) return
          const total = Number(countData || 0)
          setResponseCount(total)
          if (total >= Number(form.max_responses)) {
            setQuotaReached(true)
          }
        }
      } catch (_) {}
    }

    checkStatus()
    return () => {
      mounted = false
    }
  }, [form, activeSession])

  const hasWaConfirmQuestion = useMemo(() => {
    const allQ = Array.isArray(form?.questions) ? form.questions : []
    return allQ.some((q) => q?.type === 'wa_confirm')
  }, [form])

  // 3b. Ambil nomor WhatsApp terdaftar dari database jika form memiliki pertanyaan wa_confirm
  useEffect(() => {
    if (!hasWaConfirmQuestion || !activeSession) {
      setRegisteredWa('')
      setLoadingWa(false)
      return
    }
    let mounted = true

    const fetchRegisteredWa = async () => {
      setLoadingWa(true)
      try {
        let foundWa = ''
        if (activeSession.role === 'Siswa' || activeSession.role === 'Orang Tua') {
          const { data } = await supabase
            .from('siswa_permanent')
            .select('no_whatsapp, no_hp, kontak_ortu')
            .eq('nisn', activeSession.key)
            .maybeSingle()

          if (data) {
            if (activeSession.role === 'Orang Tua') {
              foundWa =
                extractWaFromKontakOrtu(data.kontak_ortu) ||
                cleanWaNumber(data.no_hp) ||
                cleanWaNumber(data.no_whatsapp)
            } else {
              foundWa =
                cleanWaNumber(data.no_whatsapp) ||
                cleanWaNumber(data.no_hp) ||
                extractWaFromKontakOrtu(data.kontak_ortu)
            }
          }
        } else if (activeSession.role === 'Guru') {
          const { data } = await supabase
            .from('guru')
            .select('*')
            .eq('id', activeSession.key)
            .maybeSingle()

          if (data) {
            foundWa = cleanWaNumber(data.no_whatsapp || data.no_hp || data.telepon || '')
          }
        }

        if (mounted) {
          setRegisteredWa(foundWa)
        }
      } catch (_) {
        if (mounted) setRegisteredWa('')
      } finally {
        if (mounted) setLoadingWa(false)
      }
    }

    fetchRegisteredWa()
    return () => {
      mounted = false
    }
  }, [hasWaConfirmQuestion, activeSession])

  const sections = useMemo(() => {
    if (!form) return []
    if (Array.isArray(form.sections) && form.sections.length > 0) {
      return form.sections
    }
    return [{ id: 'default', title: 'Bagian 1', description: '' }]
  }, [form])

  const questionsBySection = useMemo(() => {
    const map = {}
    sections.forEach((sec) => {
      map[sec.id] = []
    })
    const firstId = sections[0]?.id || 'default'
    const allQ = Array.isArray(form?.questions) ? form.questions : []
    allQ.forEach((q) => {
      const targetId = q?.sectionId && map[q.sectionId] ? q.sectionId : firstId
      if (!map[targetId]) map[targetId] = []
      map[targetId].push(q)
    })
    return map
  }, [form, sections])

  const currentSectionIdx = sectionHistory[sectionHistory.length - 1] ?? 0
  const currentSection = sections[currentSectionIdx] || sections[0]
  const currentQuestions = currentSection ? questionsBySection[currentSection.id] || [] : []

  // Cek apakah jawaban di section aktif memicu branching jumpSectionId
  const activeJumpTarget = useMemo(() => {
    for (const q of currentQuestions) {
      if (q.type !== 'multiple_choice' && q.type !== 'dropdown') continue
      const ans = answers[q.id]
      if (!ans) continue
      const opts = normalizeOptions(q.options)
      const matched = opts.find((o) => o.label === ans || o.id === ans)
      if (matched && matched.jumpSectionId) {
        return matched.jumpSectionId
      }
    }
    return ''
  }, [currentQuestions, answers])

  const isLastOrSubmitStep = useMemo(() => {
    if (activeJumpTarget === '__SUBMIT__') return true
    if (activeJumpTarget) {
      const idx = sections.findIndex((s) => s.id === activeJumpTarget)
      if (idx !== -1) return false
    }
    return currentSectionIdx >= sections.length - 1
  }, [activeJumpTarget, currentSectionIdx, sections])

  // Validasi akses & status formulir
  const eligibilityIssue = useMemo(() => {
    if (!form || !activeSession) return null
    if (!form.is_active) {
      return {
        title: 'Formulir Sudah Ditutup',
        desc: 'Pembuat formulir telah menonaktifkan pengisian untuk formulir ini.'
      }
    }
    if (form.deadline_at && Date.now() > new Date(form.deadline_at).getTime()) {
      return {
        title: 'Batas Waktu Pengisian Berakhir',
        desc: `Batas akhir pengisian formulir ini adalah ${formatDateTimeID(form.deadline_at)}.`
      }
    }
    const targetRoles = Array.isArray(form.target_roles) ? form.target_roles : []
    if (activeSession.role !== 'Admin' && !targetRoles.includes(activeSession.role)) {
      return {
        title: 'Akses Formulir Tidak Sesuai Akun',
        desc: `Formulir ini ditujukan untuk: ${targetRoles.join(', ') || '-'}. Akun Anda saat ini masuk sebagai ${activeSession.role}.`
      }
    }
    if (activeSession.role === 'Siswa' || activeSession.role === 'Orang Tua') {
      const targetKelas = Array.isArray(form.target_kelas) ? form.target_kelas : ['SEMUA']
      const allowsAll =
        targetKelas.length === 0 ||
        targetKelas.some((k) => String(k).trim().toUpperCase() === 'SEMUA')
      const userKelasNorm = String(activeSession.kelas || '').trim().toUpperCase()
      const kelasAllowed =
        allowsAll ||
        (userKelasNorm !== '' &&
          targetKelas.some((k) => String(k).trim().toUpperCase() === userKelasNorm))
      if (!kelasAllowed) {
        return {
          title: 'Formulir Tidak Tersedia untuk Kelas Anda',
          desc: `Formulir ini khusus untuk kelas: ${targetKelas.join(', ')}. Kelas Anda saat ini: ${activeSession.kelas || '-'}.`
        }
      }
    }
    return null
  }, [form, activeSession])

  const handleSwitchRole = (role) => {
    setActiveRole(role)
    try {
      localStorage.setItem('ebm_active_role', role)
    } catch (_) {}
  }

  const clearFieldError = (qId) => {
    setMissingErrors((prev) => {
      if (!prev[qId]) return prev
      const next = { ...prev }
      delete next[qId]
      return next
    })
  }

  const setAnswer = (qId, val) => {
    setAnswers((prev) => ({ ...prev, [qId]: val }))
    clearFieldError(qId)
  }

  const toggleCheckbox = (qId, label) => {
    setAnswers((prev) => {
      const current = Array.isArray(prev[qId]) ? prev[qId] : []
      const exists = current.includes(label)
      const nextList = exists ? current.filter((item) => item !== label) : [...current, label]
      return { ...prev, [qId]: nextList }
    })
    clearFieldError(qId)
  }

  const handleUploadingChange = useCallback((isBusy) => {
    setUploadingCount((c) => Math.max(0, c + (isBusy ? 1 : -1)))
  }, [])

  const validateCurrentSection = () => {
    const errs = {}
    let firstMissingId = null
    for (const q of currentQuestions) {
      if (q.type === 'wa_confirm') {
        const raw = String(answers[q.id] || '').trim()
        if (!raw) {
          if (q.required) {
            errs[q.id] = 'Wajib diisi'
            if (!firstMissingId) firstMissingId = q.id
          }
        } else if (countDigits(raw) < 9) {
          errs[q.id] = 'Nomor WA minimal 9 digit'
          if (!firstMissingId) firstMissingId = q.id
        }
      } else if (q.required && isAnswerEmpty(q, answers[q.id])) {
        errs[q.id] = 'Wajib diisi'
        if (!firstMissingId) firstMissingId = q.id
      }
    }
    setMissingErrors(errs)
    if (firstMissingId) {
      document.getElementById('ebm-q-' + firstMissingId)?.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      })
      return false
    }
    return true
  }

  const handleSubmit = async () => {
    if (!form || !activeSession) return
    if (uploadingCount > 0) {
      setSubmitError('Tunggu hingga proses unggah gambar/tanda tangan selesai.')
      return
    }
    setSubmitting(true)
    setSubmitError('')
    try {
      const { data, error } = await supabase.rpc('fn_ebm_submit_form_response', {
        p_form_id: form.id,
        p_respondent_role: activeSession.role,
        p_respondent_key: activeSession.key,
        p_respondent_nama: activeSession.nama,
        p_respondent_kelas: activeSession.kelas || '',
        p_answers: answers
      })

      if (error) {
        setSubmitError(error.message || 'Gagal mengirim jawaban formulir.')
        return
      }

      setSubmittedInfo({
        id: data?.id || '',
        updated: Boolean(existingResponse),
        isAnonymous: Boolean(form.is_anonymous),
        timestamp: new Date().toISOString()
      })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setSubmitError(err?.message || 'Terjadi kesalahan saat mengirim formulir.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleNextOrSubmit = () => {
    if (!validateCurrentSection()) return
    setSubmitError('')

    if (activeJumpTarget === '__SUBMIT__') {
      handleSubmit()
      return
    }

    if (activeJumpTarget) {
      const targetIdx = sections.findIndex((s) => s.id === activeJumpTarget)
      if (targetIdx !== -1 && targetIdx !== currentSectionIdx) {
        setSectionHistory((prev) => [...prev, targetIdx])
        window.scrollTo({ top: 0, behavior: 'smooth' })
        return
      }
    }

    if (currentSectionIdx < sections.length - 1) {
      setSectionHistory((prev) => [...prev, currentSectionIdx + 1])
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }

    handleSubmit()
  }

  const handlePrevSection = () => {
    if (sectionHistory.length <= 1) return
    setMissingErrors({})
    setSubmitError('')
    setSectionHistory((prev) => prev.slice(0, -1))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const goHome = () => {
    navigate(activeSession?.homeRoute || '/dashboard')
  }

  // Loading awal deteksi sesi
  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#F9F7F7] flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full text-center">
          <div className="w-8 h-8 border-2 border-[#1A1A2E] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-700">Memeriksa sesi login eBudiMulia...</p>
        </div>
      </div>
    )
  }

  // Belum login -> simpan pending redirect & arahkan ke /login (dengan tautan cepat Login Admin)
  if (availableSessions.length === 0) {
    return (
      <div className="min-h-screen bg-[#F9F7F7] flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 max-w-md w-full text-center space-y-4">
          <div className="inline-flex items-center px-3 py-1 rounded-full bg-[#0F3460] text-white text-xs font-bold tracking-wide">
            eBudiMulia Form
          </div>
          <h1 className="text-xl font-bold text-[#1A1A2E]">Login Diperlukan</h1>
          <p className="text-sm text-slate-600">
            Silakan masuk dengan akun eBudiMulia Anda untuk mengisi formulir ini. Anda akan diarahkan otomatis dalam{' '}
            <span className="font-bold text-[#1A1A2E]">{redirectCountdown}</span> detik.
          </p>
          <div className="pt-2 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => navigate(loginRedirectPath, { replace: true })}
              className="w-full py-2.5 px-4 rounded-xl bg-[#1A1A2E] text-white text-sm font-bold hover:bg-[#0F3460]"
            >
              Masuk Sekarang →
            </button>
            <Link
              to="/login-admin"
              className="w-full py-2.5 px-4 rounded-xl bg-white border border-slate-300 text-slate-800 text-sm font-semibold hover:bg-[#F9F7F7]"
            >
              Login sebagai Admin
            </Link>
          </div>
        </div>
      </div>
    )
  }

  // Loading form
  if (loadingForm) {
    return (
      <div className="min-h-screen bg-[#F9F7F7] flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full text-center">
          <div className="w-8 h-8 border-2 border-[#1A1A2E] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-700">Memuat formulir...</p>
        </div>
      </div>
    )
  }

  // Error / Form tidak ditemukan
  if (formError || !form) {
    return (
      <div className="min-h-screen bg-[#F9F7F7] flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 max-w-md w-full text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-600 text-white flex items-center justify-center mx-auto">
            <IconX size={24} />
          </div>
          <h1 className="text-lg font-bold text-[#1A1A2E]">Formulir Tidak Dapat Dibuka</h1>
          <p className="text-sm text-slate-600">{formError || 'Formulir tidak ditemukan.'}</p>
          <button
            type="button"
            onClick={goHome}
            className="w-full py-2.5 px-4 rounded-xl bg-[#1A1A2E] text-white text-sm font-bold hover:bg-[#0F3460]"
          >
            Kembali ke Beranda
          </button>
        </div>
      </div>
    )
  }

  const headerColor = form.header_color || '#1A1A2E'

  // Multi-role switcher bar
  const roleSwitcherBar = availableSessions.length > 1 ? (
    <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-semibold text-slate-600">
        Ganti akun aktif:
      </span>
      <div className="flex flex-wrap gap-1.5">
        {availableSessions.map((s) => {
          const isSelected = s.role === activeSession?.role
          return (
            <button
              key={s.role}
              type="button"
              onClick={() => handleSwitchRole(s.role)}
              className={`px-3 py-1 rounded-lg text-xs font-bold border ${
                isSelected
                  ? 'bg-[#1A1A2E] text-white border-[#1A1A2E]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-[#F9F7F7]'
              }`}
            >
              {s.role}
            </button>
          )
        })}
      </div>
    </div>
  ) : null

  // Layar sukses setelah kirim
  if (submittedInfo) {
    return (
      <div className="min-h-screen bg-[#F9F7F7] py-8 px-4">
        <div className="max-w-2xl mx-auto space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="h-3 w-full" style={{ backgroundColor: headerColor }} />
            <div className="p-6 sm:p-8 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-600 text-white flex items-center justify-center mx-auto">
                <IconCheck size={28} />
              </div>
              <div className="space-y-1">
                <span className="inline-block px-3 py-1 rounded-full bg-[#7AE582] text-[#0f172a] text-xs font-bold">
                  {submittedInfo.updated ? 'Jawaban Diperbarui' : 'Terkirim'}
                </span>
                <h1 className="text-xl sm:text-2xl font-bold text-[#1A1A2E] pt-1">
                  Terima Kasih!
                </h1>
                <p className="text-sm text-slate-600">
                  Jawaban Anda untuk <span className="font-bold text-slate-900">{form.judul}</span> telah berhasil disimpan.
                </p>
              </div>

              <div className="bg-[#F9F7F7] border border-slate-200 rounded-xl p-4 text-left text-xs text-slate-700 space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Waktu Kirim</span>
                  <span className="font-semibold text-slate-900">{formatDateTimeID(submittedInfo.timestamp)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Identitas</span>
                  <span className="font-semibold text-slate-900">
                    {submittedInfo.isAnonymous
                      ? 'Anonim Terverifikasi'
                      : `${activeSession.role} • ${activeSession.nama}${activeSession.kelas ? ` (${activeSession.kelas})` : ''}`}
                  </span>
                </div>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row gap-2.5 justify-center">
                <button
                  type="button"
                  onClick={goHome}
                  className="px-5 py-2.5 rounded-xl bg-[#1A1A2E] text-white text-sm font-bold hover:bg-[#0F3460]"
                >
                  Kembali ke Beranda
                </button>
                {form.allow_edit_response && (
                  <button
                    type="button"
                    onClick={() => {
                      setExistingResponse({
                        ...(existingResponse || {}),
                        answers,
                        updated_at: submittedInfo.timestamp
                      })
                      setSubmittedInfo(null)
                      setSectionHistory([0])
                    }}
                    className="px-5 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-800 text-sm font-bold hover:bg-[#F9F7F7]"
                  >
                    Ubah Jawaban
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // Sudah pernah mengisi & tidak boleh edit -> Receipt card
  if (existingResponse && !form.allow_edit_response) {
    return (
      <div className="min-h-screen bg-[#F9F7F7] py-8 px-4">
        <div className="max-w-2xl mx-auto space-y-4">
          {roleSwitcherBar}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="h-3 w-full" style={{ backgroundColor: headerColor }} />
            <div className="p-6 sm:p-8 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[#0F3460] text-white flex items-center justify-center mx-auto">
                <IconCheck size={28} />
              </div>
              <div className="space-y-1">
                <h1 className="text-xl font-bold text-[#1A1A2E]">
                  Anda Sudah Mengisi Formulir Ini
                </h1>
                <p className="text-sm text-slate-600">
                  Setiap akun hanya dapat mengirimkan 1 tanggapan untuk <span className="font-bold text-slate-900">{form.judul}</span>.
                </p>
              </div>
              <div className="bg-[#F9F7F7] border border-slate-200 rounded-xl p-4 text-left text-xs text-slate-700 space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Waktu Pengisian</span>
                  <span className="font-semibold text-slate-900">
                    {formatDateTimeID(existingResponse.updated_at || existingResponse.submitted_at)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Status</span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#7AE582] text-[#0f172a] font-bold">
                    Tercatat
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={goHome}
                className="px-6 py-2.5 rounded-xl bg-[#1A1A2E] text-white text-sm font-bold hover:bg-[#0F3460]"
              >
                Kembali ke Beranda
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // Tidak memenuhi syarat (nonaktif / deadline / role / kelas) atau kuota penuh
  if (eligibilityIssue || quotaReached) {
    const title = eligibilityIssue ? eligibilityIssue.title : 'Kuota Formulir Sudah Penuh'
    const desc = eligibilityIssue
      ? eligibilityIssue.desc
      : `Formulir ini telah mencapai batas maksimal ${form.max_responses} responden (${responseCount}/${form.max_responses}).`
    return (
      <div className="min-h-screen bg-[#F9F7F7] py-8 px-4">
        <div className="max-w-2xl mx-auto space-y-4">
          {roleSwitcherBar}
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="h-3 w-full" style={{ backgroundColor: headerColor }} />
            <div className="p-6 sm:p-8 text-center space-y-4">
              <div className="inline-flex items-center px-3 py-1 rounded-full bg-amber-500 text-white text-xs font-bold">
                Tidak Tersedia
              </div>
              <h1 className="text-xl font-bold text-[#1A1A2E]">{title}</h1>
              <p className="text-sm text-slate-600">{desc}</p>
              <button
                type="button"
                onClick={goHome}
                className="px-6 py-2.5 rounded-xl bg-[#1A1A2E] text-white text-sm font-bold hover:bg-[#0F3460]"
              >
                Kembali ke Beranda
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const progressPercent = sections.length > 0
    ? Math.round(((currentSectionIdx + 1) / sections.length) * 100)
    : 100

  return (
    <div className="min-h-screen bg-[#F9F7F7] pt-[calc(env(safe-area-inset-top,0px)+1.25rem)] pb-[calc(env(safe-area-inset-bottom,0px)+2.5rem)] sm:py-8 px-3.5 sm:px-4">
      <div className="max-w-2xl mx-auto space-y-4">
        {/* Top Navigation */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={goHome}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-100"
          >
            <IconChevronLeft size={15} /> Beranda
          </button>
          <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#0F3460] text-white text-[11px] font-bold tracking-wide">
            eBudiMulia Form
          </span>
        </div>

        {roleSwitcherBar}

        {/* Banner Edit Jawaban */}
        {existingResponse && form.allow_edit_response && (
          <div className="bg-white border-2 border-amber-500 rounded-2xl p-4 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
              <IconEdit size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#1A1A2E]">Edit Jawaban Anda</p>
              <p className="text-xs text-slate-600">
                Anda sebelumnya sudah mengisi pada {formatDateTimeID(existingResponse.updated_at || existingResponse.submitted_at)}. Anda dapat mengubah dan mengirim ulang jawaban.
              </p>
            </div>
          </div>
        )}

        {/* Header Formulir Flat Solid */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-5 sm:p-6 text-white" style={{ backgroundColor: headerColor }}>
            <div className="flex flex-wrap items-center gap-2 mb-2.5">
              <span className="px-2.5 py-0.5 rounded-md bg-white text-[#1A1A2E] text-[11px] font-bold">
                Oleh {form.creator_nama}
              </span>
              {form.deadline_at && (
                <span className="px-2.5 py-0.5 rounded-md bg-amber-500 text-white text-[11px] font-bold">
                  Batas: {formatDateTimeID(form.deadline_at)}
                </span>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-bold leading-snug">{form.judul}</h1>
          </div>

          {form.deskripsi && (
            <div className="px-5 py-4 bg-white border-t border-slate-200">
              <EbmRichTextViewer
                html={form.deskripsi}
                className="text-sm text-slate-800 leading-relaxed"
              />
            </div>
          )}

          {/* Identity / Anonymity Pill */}
          <div className="px-5 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            {form.is_anonymous ? (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#1A1A2E] text-white text-xs font-semibold">
                <IconEyeOff size={15} />
                Mode Anonim Terverifikasi — Nama Anda disembunyikan
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F9F7F7] border border-slate-200 text-xs font-semibold text-slate-800">
                <span className="px-2 py-0.5 rounded-md bg-[#0F3460] text-white text-[11px] font-bold">
                  {activeSession.role}
                </span>
                <span>
                  {activeSession.nama}
                  {activeSession.kelas ? ` • ${activeSession.kelas}` : ''}
                </span>
              </span>
            )}
            <span className="text-[11px] font-semibold text-rose-600">* Wajib diisi</span>
          </div>
        </div>

        {/* Multi-Section Stepper */}
        {sections.length > 1 && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-[#1A1A2E]">
              <span>
                Bagian {currentSectionIdx + 1} dari {sections.length}
              </span>
              <span>{progressPercent}%</span>
            </div>
            <div className="w-full h-2.5 bg-[#F9F7F7] border border-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1A1A2E] transition-all duration-200"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {/* Section Title Card */}
        {currentSection && (sections.length > 1 || currentSection.description || currentSection.imageUrl) && (
          <div className="bg-white border border-slate-200 rounded-2xl p-5">
            <h2 className="text-base sm:text-lg font-bold text-[#1A1A2E]">
              {currentSection.title || `Bagian ${currentSectionIdx + 1}`}
            </h2>
            {currentSection.description && (
              <EbmRichTextViewer
                html={currentSection.description}
                className="text-sm text-slate-600 mt-1.5 leading-relaxed"
              />
            )}
            {currentSection.imageUrl && (
              <div className="mt-3">
                <a
                  href={currentSection.imageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Klik untuk melihat gambar ukuran penuh"
                  className="block rounded-xl border border-slate-200 bg-[#F9F7F7] overflow-hidden hover:border-[#0F3460] transition-colors"
                >
                  <img
                    src={currentSection.imageUrl}
                    alt={currentSection.title || `Gambar Bagian ${currentSectionIdx + 1}`}
                    className="w-full max-h-80 object-contain mx-auto"
                  />
                </a>
              </div>
            )}
          </div>
        )}

        {/* Daftar Pertanyaan di Section Aktif */}
        <div className="space-y-4">
          {currentQuestions.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-sm text-slate-500">
              Tidak ada pertanyaan pada bagian ini.
            </div>
          ) : (
            currentQuestions.map((q, qIndex) => {
              const val = answers[q.id]
              const fieldErr = missingErrors[q.id] || ''
              const hasErr = Boolean(fieldErr)
              const opts = normalizeOptions(q.options)

              return (
                <div
                  key={q.id}
                  id={`ebm-q-${q.id}`}
                  className={`rounded-2xl p-5 space-y-3 transition-colors ${
                    hasErr
                      ? 'border-2 border-rose-500 bg-rose-50'
                      : 'border border-slate-200 bg-white'
                  }`}
                >
                  <div>
                    <div className="flex items-start gap-2">
                      <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-[#F9F7F7] border border-slate-200 text-slate-700 mt-0.5 shrink-0">
                        {qIndex + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start gap-2 text-sm sm:text-[15px] font-bold text-[#1A1A2E] leading-snug">
                          <EbmRichTextViewer
                            html={q.label || 'Pertanyaan'}
                            className="min-w-0 flex-1"
                          />
                          {hasErr && (
                            <span className="bg-rose-600 text-white text-[11px] font-extrabold px-2.5 py-0.5 rounded-lg shrink-0">
                              {fieldErr}
                            </span>
                          )}
                          {q.required && (
                            <span className="text-rose-600 font-bold shrink-0" aria-label="Wajib diisi">*</span>
                          )}
                        </div>
                        {q.description && (
                          <EbmRichTextViewer
                            html={q.description}
                            className="text-xs text-slate-500 mt-1 leading-relaxed"
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {q.imageUrl && (
                    <div>
                      <a
                        href={q.imageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Klik untuk membuka gambar ukuran penuh"
                        className="block rounded-xl border border-slate-200 bg-[#F9F7F7] overflow-hidden hover:border-[#0F3460] transition-colors"
                      >
                        <img
                          src={q.imageUrl}
                          alt={stripRichHtml(q.label) || 'Gambar pertanyaan'}
                          className="w-full max-h-80 object-contain mx-auto"
                        />
                      </a>
                    </div>
                  )}

                  {/* 1. short_text */}
                  {q.type === 'short_text' && (
                    <input
                      type="text"
                      value={val ?? ''}
                      onChange={(e) => setAnswer(q.id, e.target.value)}
                      placeholder="Ketik jawaban singkat Anda..."
                      className={`w-full px-3.5 py-2.5 rounded-xl bg-white border text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1A1A2E] focus:outline-none ${
                        hasErr ? 'border-rose-500' : 'border-slate-300'
                      }`}
                    />
                  )}

                  {/* 2. paragraph */}
                  {q.type === 'paragraph' && (
                    <textarea
                      rows={4}
                      value={val ?? ''}
                      onChange={(e) => setAnswer(q.id, e.target.value)}
                      placeholder="Tulis jawaban lengkap Anda di sini..."
                      className={`w-full px-3.5 py-2.5 rounded-xl bg-white border text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1A1A2E] focus:outline-none resize-y ${
                        hasErr ? 'border-rose-500' : 'border-slate-300'
                      }`}
                    />
                  )}

                  {/* 3. multiple_choice */}
                  {q.type === 'multiple_choice' && (() => {
                    const hasOptImages = opts.some((o) => Boolean(o.imageUrl))
                    return (
                      <div className={hasOptImages ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5' : 'space-y-2'}>
                        {opts.map((opt) => {
                          const selected = val === opt.label
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setAnswer(q.id, opt.label)}
                              className={`w-full text-left rounded-xl border overflow-hidden transition-colors ${
                                hasOptImages ? 'flex flex-col items-stretch' : 'px-3.5 py-2.5 flex items-center gap-3'
                              } ${
                                selected
                                  ? 'bg-[#1A1A2E] text-white border-[#1A1A2E]'
                                  : 'bg-white text-slate-800 border-slate-300 hover:bg-[#F9F7F7]'
                              }`}
                            >
                              {opt.imageUrl && (
                                <div className="w-full h-36 bg-white border-b border-slate-200 p-2 flex items-center justify-center">
                                  <img
                                    src={opt.imageUrl}
                                    alt={opt.label || 'Gambar pilihan'}
                                    className="max-h-full max-w-full object-contain rounded-lg"
                                  />
                                </div>
                              )}
                              <div className={hasOptImages ? 'px-3.5 py-2.5 flex items-center gap-3' : 'contents'}>
                                <span
                                  className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                                    selected ? 'border-[#7AE582] bg-[#7AE582]' : 'border-slate-400 bg-white'
                                  }`}
                                >
                                  {selected && <span className="w-1.5 h-1.5 rounded-full bg-[#0f172a]" />}
                                </span>
                                <span className="text-sm font-medium">{opt.label}</span>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    )
                  })()}

                  {/* 4. checkbox */}
                  {q.type === 'checkbox' && (() => {
                    const hasOptImages = opts.some((o) => Boolean(o.imageUrl))
                    return (
                      <div className={hasOptImages ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5' : 'space-y-2'}>
                        {opts.map((opt) => {
                          const selectedList = Array.isArray(val) ? val : []
                          const checked = selectedList.includes(opt.label)
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => toggleCheckbox(q.id, opt.label)}
                              className={`w-full text-left rounded-xl border overflow-hidden transition-colors ${
                                hasOptImages ? 'flex flex-col items-stretch' : 'px-3.5 py-2.5 flex items-center gap-3'
                              } ${
                                checked
                                  ? 'bg-[#0F3460] text-white border-[#0F3460]'
                                  : 'bg-white text-slate-800 border-slate-300 hover:bg-[#F9F7F7]'
                              }`}
                            >
                              {opt.imageUrl && (
                                <div className="w-full h-36 bg-white border-b border-slate-200 p-2 flex items-center justify-center">
                                  <img
                                    src={opt.imageUrl}
                                    alt={opt.label || 'Gambar pilihan'}
                                    className="max-h-full max-w-full object-contain rounded-lg"
                                  />
                                </div>
                              )}
                              <div className={hasOptImages ? 'px-3.5 py-2.5 flex items-center gap-3' : 'contents'}>
                                <span
                                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                    checked
                                      ? 'border-[#7AE582] bg-[#7AE582] text-[#0f172a]'
                                      : 'border-slate-400 bg-white'
                                  }`}
                                >
                                  {checked && <IconCheck size={12} stroke={3} />}
                                </span>
                                <span className="text-sm font-medium">{opt.label}</span>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    )
                  })()}

                  {/* 5. dropdown */}
                  {q.type === 'dropdown' && (
                    <select
                      value={val ?? ''}
                      onChange={(e) => setAnswer(q.id, e.target.value)}
                      className={`w-full px-3.5 py-2.5 rounded-xl bg-white border text-sm text-slate-900 focus:border-[#1A1A2E] focus:outline-none ${
                        hasErr ? 'border-rose-500' : 'border-slate-300'
                      }`}
                    >
                      <option value="">-- Pilih salah satu --</option>
                      {opts.map((opt) => (
                        <option key={opt.id} value={opt.label}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  )}

                  {/* 6. linear_scale */}
                  {q.type === 'linear_scale' && (() => {
                    const min = Number.isFinite(Number(q.scaleMin)) ? Number(q.scaleMin) : 1
                    const max = Number.isFinite(Number(q.scaleMax)) ? Number(q.scaleMax) : 5
                    const safeMax = Math.max(min, Math.min(max, min + 10))
                    const nums = []
                    for (let n = min; n <= safeMax; n++) nums.push(n)

                    return (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-2">
                          {nums.map((num) => {
                            const selected = String(val) === String(num)
                            return (
                              <button
                                key={num}
                                type="button"
                                onClick={() => setAnswer(q.id, num)}
                                className={`min-w-[44px] h-11 px-3 rounded-xl border text-sm font-bold transition-colors ${
                                  selected
                                    ? 'bg-[#1A1A2E] text-white border-[#1A1A2E]'
                                    : 'bg-white text-slate-800 border-slate-300 hover:bg-[#F9F7F7]'
                                }`}
                              >
                                {num}
                              </button>
                            )
                          })}
                        </div>
                        {(q.scaleMinLabel || q.scaleMaxLabel) && (
                          <div className="flex items-center justify-between text-xs text-slate-500 pt-0.5">
                            <span>{q.scaleMinLabel || ''}</span>
                            <span>{q.scaleMaxLabel || ''}</span>
                          </div>
                        )}
                      </div>
                    )
                  })()}

                  {/* 7. date */}
                  {q.type === 'date' && (
                    <input
                      type="date"
                      value={val ?? ''}
                      onChange={(e) => setAnswer(q.id, e.target.value)}
                      className={`w-full sm:w-auto px-3.5 py-2.5 rounded-xl bg-white border text-sm text-slate-900 focus:border-[#1A1A2E] focus:outline-none ${
                        hasErr ? 'border-rose-500' : 'border-slate-300'
                      }`}
                    />
                  )}

                  {/* 8. time */}
                  {q.type === 'time' && (
                    <input
                      type="time"
                      value={val ?? ''}
                      onChange={(e) => setAnswer(q.id, e.target.value)}
                      className={`w-full sm:w-auto px-3.5 py-2.5 rounded-xl bg-white border text-sm text-slate-900 focus:border-[#1A1A2E] focus:outline-none ${
                        hasErr ? 'border-rose-500' : 'border-slate-300'
                      }`}
                    />
                  )}

                  {/* 9. file_upload */}
                  {q.type === 'file_upload' && (
                    <FileUploadField
                      value={val ?? ''}
                      onChange={(url) => setAnswer(q.id, url)}
                      assetPrefix={`ebmform_${form.slug}_${q.id}`}
                      disabled={submitting}
                      onUploadingChange={handleUploadingChange}
                    />
                  )}

                  {/* 10. signature */}
                  {q.type === 'signature' && (
                    <SignaturePadField
                      value={val ?? ''}
                      onChange={(url) => setAnswer(q.id, url)}
                      assetPrefix={`ebmform_ttd_${form.slug}_${q.id}`}
                      disabled={submitting}
                      onUploadingChange={handleUploadingChange}
                    />
                  )}

                  {/* 11. wa_confirm */}
                  {q.type === 'wa_confirm' && (() => {
                    if (loadingWa) {
                      return (
                        <div className="px-4 py-3 rounded-xl bg-[#F9F7F7] border border-slate-200 text-xs font-semibold text-slate-500">
                          Memeriksa nomor WhatsApp terdaftar di database...
                        </div>
                      )
                    }

                    const strVal = String(val ?? '').trim()
                    const explicitMode = waModes[q.id] || ''
                    const effectiveMode =
                      explicitMode ||
                      (registeredWa && strVal
                        ? strVal === registeredWa
                          ? 'confirm'
                          : 'custom'
                        : '')
                    const isConfirmed =
                      Boolean(registeredWa) && effectiveMode === 'confirm' && strVal === registeredWa
                    const isCustom = effectiveMode === 'custom'

                    if (registeredWa) {
                      return (
                        <div className="space-y-3">
                          <div className="p-3.5 rounded-xl bg-[#F9F7F7] border border-slate-200">
                            <div className="text-[11px] font-bold text-slate-500">
                              Nomor WhatsApp terdaftar di database
                            </div>
                            <div className="mt-1 font-mono font-extrabold text-base text-[#1A1A2E] tracking-wide">
                              {registeredWa}
                            </div>
                          </div>

                          <div className="space-y-2">
                            <button
                              type="button"
                              onClick={() => {
                                setWaModes((prev) => ({ ...prev, [q.id]: 'confirm' }))
                                setAnswer(q.id, registeredWa)
                              }}
                              className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-sm font-bold flex items-center gap-2.5 transition-colors ${
                                isConfirmed
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white text-slate-800 border-slate-300 hover:bg-[#F9F7F7]'
                              }`}
                            >
                              <span
                                className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 ${
                                  isConfirmed
                                    ? 'border-white bg-white text-emerald-700'
                                    : 'border-slate-400 bg-white'
                                }`}
                              >
                                {isConfirmed && <IconCheck size={12} stroke={3} />}
                              </span>
                              <span>Nomor WhatsApp di atas sudah benar</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setWaModes((prev) => ({ ...prev, [q.id]: 'custom' }))
                                if (strVal === registeredWa) {
                                  setAnswer(q.id, '')
                                } else {
                                  clearFieldError(q.id)
                                }
                              }}
                              className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-sm font-bold flex items-center gap-2.5 transition-colors ${
                                isCustom
                                  ? 'bg-[#0F3460] text-white border-[#0F3460]'
                                  : 'bg-white text-slate-800 border-slate-300 hover:bg-[#F9F7F7]'
                              }`}
                            >
                              <IconEdit size={16} className="shrink-0" />
                              <span>Ganti / Perbarui Nomor WhatsApp</span>
                            </button>
                          </div>

                          {isCustom && (
                            <div className="space-y-1">
                              <input
                                type="tel"
                                inputMode="tel"
                                value={val ?? ''}
                                onChange={(e) => setAnswer(q.id, e.target.value)}
                                placeholder="Contoh: 0812-3456-7890"
                                className={`w-full px-3.5 py-2.5 rounded-xl bg-white border text-sm font-mono font-semibold text-slate-900 placeholder:text-slate-400 focus:border-[#1A1A2E] focus:outline-none ${
                                  hasErr ? 'border-rose-500' : 'border-slate-300'
                                }`}
                              />
                              <p className="text-[11px] text-slate-500">
                                Masukkan nomor WhatsApp aktif minimal 9 digit.
                              </p>
                            </div>
                          )}
                        </div>
                      )
                    }

                    return (
                      <div className="space-y-2.5">
                        <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950">
                          Nomor WhatsApp belum tercatat di database — mohon isi nomor aktif Anda
                        </div>
                        <input
                          type="tel"
                          inputMode="tel"
                          value={val ?? ''}
                          onChange={(e) => setAnswer(q.id, e.target.value)}
                          placeholder="Contoh: 0812-3456-7890"
                          className={`w-full px-3.5 py-2.5 rounded-xl bg-white border text-sm font-mono font-semibold text-slate-900 placeholder:text-slate-400 focus:border-[#1A1A2E] focus:outline-none ${
                            hasErr ? 'border-rose-500' : 'border-slate-300'
                          }`}
                        />
                      </div>
                    )
                  })()}
                </div>
              )
            })
          )}
        </div>

        {/* Error Submit */}
        {submitError && (
          <div className="bg-rose-600 text-white rounded-2xl px-4 py-3 text-sm font-semibold">
            {submitError}
          </div>
        )}

        {/* Action Footer */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          {sectionHistory.length > 1 ? (
            <button
              type="button"
              onClick={handlePrevSection}
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-800 text-sm font-bold hover:bg-[#F9F7F7] disabled:opacity-50"
            >
              <IconChevronLeft size={16} /> Kembali
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            onClick={handleNextOrSubmit}
            disabled={submitting || uploadingCount > 0}
            className={`inline-flex items-center gap-1.5 px-6 py-2.5 rounded-xl text-sm font-bold disabled:opacity-50 ${
              isLastOrSubmitStep
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-[#1A1A2E] text-white hover:bg-[#0F3460]'
            }`}
          >
            {submitting ? (
              'Mengirim...'
            ) : uploadingCount > 0 ? (
              'Menunggu Unggahan...'
            ) : isLastOrSubmitStep ? (
              <>
                <IconCheck size={16} /> {existingResponse ? 'Simpan Perubahan' : 'Kirim Formulir'}
              </>
            ) : (
              <>
                Lanjut <IconChevronRight size={16} />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
