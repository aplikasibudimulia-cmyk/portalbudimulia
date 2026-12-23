import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Capacitor } from '@capacitor/core'
import { useThemeMode } from './ThemeModeToggle'
import { getPortalBaseUrl } from '../utils/urlHelper'

const ROLE_OPTIONS = [
  { id: 'murid', label: 'Siswa' },
  { id: 'orang_tua', label: 'Orang Tua' },
  { id: 'guru', label: 'Guru / Staff' }
]

const STORAGE_KEY = 'ebm_pending_pwd_reset'

export function hasPendingPasswordReset() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return false
    const parsed = JSON.parse(raw)
    if (!parsed?.reqInfo?.request_id || !parsed?.reqInfo?.expires_at) {
      localStorage.removeItem(STORAGE_KEY)
      return false
    }
    if (new Date(parsed.reqInfo.expires_at).getTime() <= Date.now()) {
      localStorage.removeItem(STORAGE_KEY)
      return false
    }
    return true
  } catch {
    return false
  }
}

export function clearPendingPasswordReset() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore storage errors
  }
}

export default function ForgotPasswordWaModal({
  isOpen,
  onClose,
  initialRole = 'Siswa',
  initialMagicReset = null, // { request_id, otp } dari Magic Link WhatsApp
  onSuccessReset
}) {
  const { isDark } = useThemeMode()

  const mapRole = (r) => {
    if (r === 'Orang Tua') return 'orang_tua'
    if (r === 'Guru / Staff') return 'guru'
    return 'murid'
  }

  const [step, setStep] = useState(1) // 1: Form Verify, 2: Input OTP + New Password, 3: Done
  const [role, setRole] = useState(() => mapRole(initialRole))
  const [phone, setPhone] = useState('')
  const [dob, setDob] = useState('')
  const [usernameHint, setUsernameHint] = useState('')
  const [needUsernameHint, setNeedUsernameHint] = useState(false)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  // Step 2 states
  const [reqInfo, setReqInfo] = useState(null) // { request_id, masked_name, masked_phone }
  const [otp, setOtp] = useState('')
  const [isMagicLinkMode, setIsMagicLinkMode] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)

  // Step 3 states
  const [doneInfo, setDoneInfo] = useState(null)

  useEffect(() => {
    if (!isOpen) return

    // 1. Jika dibuka lewat Magic Link WA (?reset_id=...&otp=...)
    if (initialMagicReset?.request_id && initialMagicReset?.otp) {
      setIsMagicLinkMode(true)
      setOtp(String(initialMagicReset.otp).replace(/[^\d]/g, '').slice(0, 6))
      setReqInfo({
        request_id: initialMagicReset.request_id,
        masked_name: 'Memverifikasi tautan...',
        masked_phone: ''
      })
      setStep(2)
      setErrorMsg('')
      setDoneInfo(null)
      ;(async () => {
        try {
          const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
          const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
          const res = await fetch(`${supabaseUrl}/functions/v1/wa-otp-reset`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              apikey: supabaseAnonKey,
              Authorization: `Bearer ${supabaseAnonKey}`
            },
            body: JSON.stringify({ action: 'peek', request_id: initialMagicReset.request_id })
          })
          const data = await res.json().catch(() => null)
          if (res.ok && data?.success) {
            setReqInfo(data)
          } else {
            setErrorMsg(data?.message || 'Tautan reset sudah tidak berlaku atau kedaluwarsa. Silakan minta ulang.')
          }
        } catch {
          // fallback tetap izinkan submit
        }
      })()
      return
    }

    setIsMagicLinkMode(false)

    // 2. Pulihkan sesi OTP jika halaman sempat reload saat user berpindah ke WhatsApp di HP
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const saved = JSON.parse(raw)
        if (saved?.reqInfo?.request_id && saved?.reqInfo?.expires_at && new Date(saved.reqInfo.expires_at).getTime() > Date.now()) {
          setRole(saved.role || mapRole(initialRole))
          setPhone(saved.phone || '')
          setDob(saved.dob || '')
          setUsernameHint(saved.usernameHint || '')
          setReqInfo(saved.reqInfo)
          setStep(2)
          setErrorMsg('')
          setDoneInfo(null)
          return
        }
        localStorage.removeItem(STORAGE_KEY)
      }
    } catch {
      // ignore storage errors
    }

    setRole(mapRole(initialRole))
    setStep(1)
    setErrorMsg('')
    setReqInfo(null)
    setOtp('')
    setNewPassword('')
    setConfirmPassword('')
    setNeedUsernameHint(false)
    setResendCooldown(0)
    setDoneInfo(null)
  }, [isOpen, initialRole, initialMagicReset])

  useEffect(() => {
    if (resendCooldown <= 0) return
    const t = setTimeout(() => setResendCooldown(c => Math.max(0, c - 1)), 1000)
    return () => clearTimeout(t)
  }, [resendCooldown])

  if (!isOpen) return null

  const callEndpoint = async (payload) => {
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
    const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY
    const res = await fetch(`${supabaseUrl}/functions/v1/wa-otp-reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`
      },
      body: JSON.stringify(payload)
    })
    const data = await res.json().catch(() => ({ success: false, message: 'Respons server tidak valid.' }))
    return { ok: res.ok, data }
  }

  const sendOtpRequest = async () => {
    setErrorMsg('')
    setLoading(true)
    try {
      // Di aplikasi native (Capacitor) selalu gunakan URL portal publik resmi; di browser web (termasuk LAN dev) gunakan origin aktif agar Magic Link langsung bisa diklik
      const portalUrl = Capacitor.isNativePlatform()
        ? getPortalBaseUrl()
        : (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : getPortalBaseUrl())

      const { ok, data } = await callEndpoint({
        action: 'request',
        role,
        phone,
        tanggal_lahir: dob,
        username_hint: usernameHint,
        portal_url: portalUrl
      })
      if (!ok || !data?.success) {
        if (data?.need_username_hint) setNeedUsernameHint(true)
        setErrorMsg(data?.message || 'Data tidak cocok. Coba periksa kembali.')
        return false
      }
      setReqInfo(data)
      setOtp('')
      setResendCooldown(60)
      setStep(2)
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          role,
          phone,
          dob,
          usernameHint,
          reqInfo: data
        }))
      } catch {
        // ignore storage errors
      }
      return true
    } catch {
      setErrorMsg('Gagal menghubungi server. Periksa koneksi internet Anda.')
      return false
    } finally {
      setLoading(false)
    }
  }

  const handleRequestOtp = async (e) => {
    e.preventDefault()
    await sendOtpRequest()
  }

  const handleVerifyAndReset = async (e) => {
    e.preventDefault()
    setErrorMsg('')
    if (otp.replace(/[^\d]/g, '').length !== 6) {
      setErrorMsg('Masukkan 6 digit kode OTP yang dikirim ke WhatsApp Anda.')
      return
    }
    if (newPassword.length < 6) {
      setErrorMsg('Password baru minimal 6 karakter.')
      return
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Konfirmasi password baru tidak sama.')
      return
    }
    setLoading(true)
    try {
      const { ok, data } = await callEndpoint({
        action: 'verify_and_reset',
        request_id: reqInfo.request_id,
        otp: otp.replace(/[^\d]/g, ''),
        new_password: newPassword
      })
      if (!ok || !data?.success) {
        setErrorMsg(data?.message || 'Gagal mereset password.')
        return
      }
      clearPendingPasswordReset()
      setDoneInfo({ username: data.username, role: data.role })
      setStep(3)
    } catch {
      setErrorMsg('Gagal menghubungi server. Coba lagi.')
    } finally {
      setLoading(false)
    }
  }

  const isMobileWeb =
    !Capacitor.isNativePlatform() &&
    typeof navigator !== 'undefined' &&
    /android|iphone|ipad|ipod/i.test(navigator.userAgent)

  const handleOpenResetInApp = () => {
    if (!reqInfo?.request_id || !otp) return
    window.location.href = `ebudimulia://login?reset_id=${encodeURIComponent(reqInfo.request_id)}&otp=${encodeURIComponent(otp)}`
  }

  const cardCls = isDark
    ? 'bg-[#202020] border-[#2e2e2e] text-[#F9F7F7]'
    : 'bg-white border-slate-200 text-slate-900'
  const mutedCls = isDark ? 'text-slate-400' : 'text-slate-500'
  const inputCls = isDark
    ? 'bg-[#1a1a1a] border-[#383838] text-[#F9F7F7] placeholder-slate-500 focus:border-sky-400'
    : 'bg-slate-50 border-slate-300 text-slate-900 placeholder-slate-400 focus:border-[#0F3460] focus:bg-white'

  return createPortal(
    <div className="fixed inset-0 z-[9995] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs animate-fade-in">
      <div className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto ${cardCls}`}>
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200/70 dark:border-[#2e2e2e] pb-3">
          <div>
            <span style={{ backgroundColor: '#0F3460', color: '#7AE582' }} className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider mb-1">
              OTP WhatsApp
            </span>
            <h3 className="text-base sm:text-lg font-extrabold leading-tight">Lupa Password / Kode Akses</h3>
          </div>
          <button
            type="button"
            onClick={() => { clearPendingPasswordReset(); onClose() }}
            className="text-slate-400 hover:text-slate-600 font-bold text-lg cursor-pointer px-1"
            aria-label="Tutup"
          >
            ✕
          </button>
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="px-3.5 py-2.5 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
            ⚠️ {errorMsg}
          </div>
        )}

        {/* STEP 1: IDENTITAS (ROLE + NO. HP + TANGGAL LAHIR) */}
        {step === 1 && (
          <form onSubmit={handleRequestOtp} className="space-y-4">
            <p className={`text-xs leading-relaxed ${mutedCls}`}>
              Masukkan nomor WhatsApp yang terdaftar dan tanggal lahir untuk verifikasi. Kode OTP 6 digit akan langsung dikirim otomatis ke WhatsApp Anda.
            </p>

            {/* Role tabs */}
            <div className={`flex p-1 rounded-2xl gap-1 ${isDark ? 'bg-[#161616]' : 'bg-slate-100'}`}>
              {ROLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setRole(opt.id)
                    setErrorMsg('')
                    setNeedUsernameHint(false)
                  }}
                  style={role === opt.id ? { backgroundColor: '#0F3460', color: '#F9F7F7' } : undefined}
                  className={`flex-1 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                    role === opt.id ? 'shadow-xs' : mutedCls
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div>
              <label className="block text-xs font-extrabold mb-1.5">
                {role === 'orang_tua' ? 'Nomor WhatsApp Orang Tua (Ayah / Ibu / Wali)' : role === 'guru' ? 'Nomor WhatsApp Guru / Staff' : 'Nomor WhatsApp Siswa'}
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Contoh: 081234567890"
                className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-bold outline-none ${inputCls}`}
              />
            </div>

            <div>
              <label className="block text-xs font-extrabold mb-1.5">
                {role === 'orang_tua' ? 'Tanggal Lahir Anak (Siswa)' : 'Tanggal Lahir Anda'}
                {role === 'guru' && <span className={`font-normal ml-1 ${mutedCls}`}>(jika belum terisi, isi Username di bawah)</span>}
              </label>
              <input
                type="date"
                required={role !== 'guru'}
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-bold outline-none ${inputCls}`}
              />
            </div>

            {(role === 'guru' || needUsernameHint) && (
              <div>
                <label className="block text-xs font-extrabold mb-1.5">
                  Username / Kode Guru {needUsernameHint ? '(Wajib)' : '(Opsional jika tanggal lahir belum diisi)'}
                </label>
                <input
                  type="text"
                  required={needUsernameHint}
                  value={usernameHint}
                  onChange={(e) => setUsernameHint(e.target.value)}
                  placeholder="Contoh: GR01 atau username login"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-bold outline-none ${inputCls}`}
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button type="button" onClick={onClose} className={`px-4 py-2 text-xs font-bold cursor-pointer ${mutedCls}`}>
                Batal
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-5 py-2.5 rounded-xl text-xs font-extrabold bg-[#25D366] hover:bg-[#1ebe5b] text-white shadow-md disabled:opacity-50 cursor-pointer transition-all"
              >
                {loading ? 'Mengirim OTP...' : '💬 Kirim OTP ke WhatsApp'}
              </button>
            </div>
          </form>
        )}

        {/* STEP 2: INPUT 6 DIGIT OTP (ATAU MAGIC LINK) + PASSWORD BARU */}
        {step === 2 && reqInfo && (
          <div className="space-y-4">
            <div style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="rounded-2xl p-3.5 space-y-1">
              <p className="text-xs font-black">
                {isMagicLinkMode
                  ? '✅ Tautan Reset Password Terverifikasi!'
                  : '✅ Tautan & Kode OTP telah dikirim ke WhatsApp!'}
              </p>
              <p className="text-[11px] font-semibold opacity-90">
                Akun: <strong>{reqInfo.masked_name}</strong>
                {reqInfo.masked_phone ? <> • Tujuan: <span className="font-mono">{reqInfo.masked_phone}</span></> : null}
                {!isMagicLinkMode && ' — klik tautan di WA atau masukkan 6 digit OTP di bawah.'}
              </p>
            </div>

            {isMagicLinkMode && isMobileWeb && (
              <button
                type="button"
                onClick={handleOpenResetInApp}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="w-full py-2.5 px-3.5 rounded-xl text-xs font-extrabold flex items-center justify-between gap-2 hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer"
              >
                <span>📱 Punya Aplikasi eBudiMulia?</span>
                <span style={{ color: '#7AE582' }}>Buka di Aplikasi →</span>
              </button>
            )}

            <form onSubmit={handleVerifyAndReset} className="space-y-3">
              {!isMagicLinkMode && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-extrabold">Masukkan 6 Digit Kode OTP</label>
                    <button
                      type="button"
                      disabled={loading || resendCooldown > 0}
                      onClick={sendOtpRequest}
                      className="text-[11px] font-extrabold text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {resendCooldown > 0 ? `Kirim ulang (${resendCooldown}d)` : 'Kirim ulang'}
                    </button>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                    placeholder="• • • • • •"
                    className={`w-full px-4 py-3 rounded-xl border text-center font-mono text-xl font-black tracking-[0.4em] outline-none ${inputCls}`}
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-extrabold mb-1">Password / Kode Akses Baru (min. 6 karakter)</label>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Masukkan password baru"
                    className={`w-full px-3.5 py-2.5 pr-16 rounded-xl border text-sm font-bold outline-none ${inputCls}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className={`absolute inset-y-0 right-3 text-xs font-bold cursor-pointer ${mutedCls}`}
                  >
                    {showPass ? 'Sembunyi' : 'Lihat'}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-extrabold mb-1">Ulangi Password Baru</label>
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ketik ulang password baru"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-bold outline-none ${inputCls}`}
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => { clearPendingPasswordReset(); setStep(1); setErrorMsg('') }}
                  className={`text-xs font-bold hover:underline cursor-pointer ${mutedCls}`}
                >
                  ← Ganti Data
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                  className="px-5 py-2.5 rounded-xl text-xs font-extrabold shadow-md hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Menyimpan...' : 'Simpan Password Baru'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* STEP 3: SELESAI */}
        {step === 3 && doneInfo && (
          <div className="text-center space-y-4 py-3">
            <div style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="w-14 h-14 rounded-2xl flex items-center justify-center text-2xl font-black mx-auto shadow-sm">
              ✓
            </div>
            <div>
              <h4 className="text-base font-extrabold">Password Berhasil Diperbarui!</h4>
              <p className={`text-xs mt-1 ${mutedCls}`}>
                Silakan masuk menggunakan password baru Anda.
              </p>
              {doneInfo.username && (
                <p className={`text-xs mt-2 font-mono font-bold px-3 py-1.5 rounded-xl inline-block ${isDark ? 'bg-[#1a1a1a]' : 'bg-slate-100'}`}>
                  Username: {doneInfo.username}
                </p>
              )}
            </div>
            <div className="space-y-2">
              {isMobileWeb && (
                <button
                  type="button"
                  onClick={() => {
                    const roleCode = doneInfo.role === 'orang_tua' ? 'ortu' : doneInfo.role === 'guru' ? 'guru' : 'siswa'
                    window.location.href = `ebudimulia://login?u=${encodeURIComponent(doneInfo.username || '')}&r=${roleCode}`
                  }}
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="w-full py-3 rounded-xl text-xs font-black shadow-sm cursor-pointer"
                >
                  📱 Buka Aplikasi eBudiMulia
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (onSuccessReset) onSuccessReset(doneInfo)
                  onClose()
                }}
                style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                className="w-full py-3 rounded-xl text-xs font-extrabold shadow-md cursor-pointer"
              >
                Kembali ke Halaman Login
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
