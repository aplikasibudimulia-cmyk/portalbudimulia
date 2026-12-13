import React, { useState, useMemo, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { useThemeMode } from './ThemeModeToggle'
import { formatWhatsAppNumber, sendWhatsAppMessage } from '../utils/whatsappHelper'

/**
 * ChatSiswaNilaiModal
 * Memungkinkan guru langsung membuka WhatsApp ke nomor siswa (atau orang tua)
 * dengan lampiran otomatis daftar TP/nilai yang masih 0 atau di bawah KKM.
 */
export default function ChatSiswaNilaiModal({
  student,
  mapelNama = '',
  semesterNomor = 1,
  guruNama = '',
  kkm = 75,
  komponens = [],
  nilaiData = {},
  onClose
}) {
  const { isDark } = useThemeMode()

  const nisn = String(student?.nisn || '')
  const [contactInfo, setContactInfo] = useState({
    loading: true,
    siswaPhoneRaw: student?.no_whatsapp || student?.no_hp || '',
    ortuPhoneRaw: student?.no_hp_ortu || '',
    ortuLabel: 'Orang Tua'
  })

  // Ambil nomor WA siswa & orang tua secara aman dari siswa_permanent
  useEffect(() => {
    if (!nisn) return
    let active = true
    ;(async () => {
      setContactInfo(prev => ({ ...prev, loading: true }))
      try {
        const { data: perm } = await supabase
          .from('siswa_permanent')
          .select('*')
          .eq('nisn', nisn)
          .maybeSingle()
        if (!active) return
        const siswaRaw = perm?.no_whatsapp || perm?.no_hp || perm?.telepon || student?.no_whatsapp || student?.no_hp || ''
        let ortuRaw = perm?.no_hp_ortu || student?.no_hp_ortu || ''
        let ortuLbl = 'Orang Tua'
        if (!ortuRaw && Array.isArray(perm?.kontak_orang_tua)) {
          const firstValid = perm.kontak_orang_tua.find(k => k && (k.nomor || k.no_hp))
          if (firstValid) {
            ortuRaw = firstValid.nomor || firstValid.no_hp || ''
            ortuLbl = firstValid.hubungan || firstValid.nama || 'Orang Tua'
          }
        }
        if (!ortuRaw) {
          ortuRaw = perm?.no_hp_ibu || perm?.no_hp_ayah || perm?.no_hp_wali || ''
        }
        setContactInfo({
          loading: false,
          siswaPhoneRaw: siswaRaw,
          ortuPhoneRaw: ortuRaw,
          ortuLabel: ortuLbl
        })
      } catch (err) {
        console.warn('[ChatSiswaNilaiModal] Gagal memuat kontak siswa:', err)
        if (active) setContactInfo(prev => ({ ...prev, loading: false }))
      }
    })()
    return () => { active = false }
  }, [nisn])

  const siswaPhoneRaw = contactInfo.siswaPhoneRaw
  const ortuPhoneRaw = contactInfo.ortuPhoneRaw
  const siswaPhone = formatWhatsAppNumber(siswaPhoneRaw)
  const ortuPhone = formatWhatsAppNumber(ortuPhoneRaw)

  // Kumpulkan daftar nilai yang 0 dan di bawah KKM (tanpa N. Karakter)
  const { zeroItems, belowKkmItems } = useMemo(() => {
    const zeros = []
    const belows = []
    ;(komponens || []).forEach(k => {
      const namaUpper = String(k.nama || '').toUpperCase().trim()
      if (namaUpper.includes('KARAKTER') || namaUpper === 'NK' || namaUpper.startsWith('NK ') || namaUpper.startsWith('N. KARAKTER')) {
        return
      }
      const raw = nilaiData?.[k.id]?.[nisn]
      if (raw === undefined || raw === null || raw === '' || String(raw).trim() === '-') return
      const num = Number(raw)
      if (Number.isNaN(num)) return

      const item = {
        id: k.id,
        bab: k.bab_nama || 'Lainnya',
        nama: k.nama || 'TP',
        deskripsi: (k.deskripsi || '').trim(),
        nilai: num
      }
      if (num === 0) zeros.push(item)
      if (num < Number(kkm)) belows.push(item)
    })
    return { zeroItems: zeros, belowKkmItems: belows }
  }, [komponens, nilaiData, nisn, kkm])

  // Default pilihan lampiran: jika ada nilai 0 & sama dengan belowKkm -> zero_only; jika ada < KKM -> below_kkm; jika semua tuntas -> none
  const [attachMode, setAttachMode] = useState(() => {
    if (belowKkmItems.length > 0 && zeroItems.length === belowKkmItems.length) return 'zero_only'
    if (belowKkmItems.length > 0) return 'below_kkm'
    return 'none'
  })

  // Tujuan: default selalu siswa (sesuai permintaan); pindah ke ortu otomatis hanya jika nomor siswa kosong & nomor ortu tersedia
  const [recipientType, setRecipientType] = useState('siswa')
  const [recipientTouched, setRecipientTouched] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!contactInfo.loading && !recipientTouched) {
      if (siswaPhone) setRecipientType('siswa')
      else if (ortuPhone) setRecipientType('ortu')
    }
  }, [contactInfo.loading, siswaPhone, ortuPhone, recipientTouched])

  const activeItems = attachMode === 'zero_only' ? zeroItems : attachMode === 'below_kkm' ? belowKkmItems : []

  const buildMessage = (mode, recipient) => {
    const namaSiswa = student?.nama_lengkap || 'Siswa'
    const kelasStr = student?.kelas ? ` (Kelas ${student.kelas})` : ''
    const greeting = recipient === 'ortu'
      ? `Halo Bapak/Ibu Orang Tua dari *${namaSiswa}*${kelasStr},`
      : `Halo *${namaSiswa}*${kelasStr},`
    const intro = `Saya ${guruNama || 'Guru'}, guru mata pelajaran *${mapelNama || 'Mata Pelajaran'}* (Semester ${semesterNomor}).`

    if (mode === 'none') {
      return `${greeting}\n${intro}\n\n`
    }

    const items = mode === 'zero_only' ? zeroItems : belowKkmItems
    if (items.length === 0) {
      const label = mode === 'zero_only' ? 'bernilai 0' : `di bawah KKM (${kkm})`
      return `${greeting}\n${intro}\n\nSaat ini tidak ada nilai ${mapelNama} yang ${label}. Pertahankan prestasimu ya!`
    }

    const headerList = mode === 'zero_only'
      ? `Berikut daftar penilaian *${mapelNama}* yang masih bernilai *0* (belum dikerjakan):`
      : `Berikut daftar penilaian *${mapelNama}* yang masih *di bawah KKM (${kkm})*:`

    // Kelompokkan per BAB agar ringkas & to the point
    const grouped = new Map()
    items.forEach(it => {
      const key = String(it.bab || 'Lainnya').trim()
      if (!grouped.has(key)) grouped.set(key, [])
      grouped.get(key).push(it)
    })

    const sections = []
    grouped.forEach((babItems, babName) => {
      const lines = babItems.map((it, idx) => {
        const label = String(it.nama || '').trim()
        const displayName = (!label || label.toLowerCase() === 'nilai') ? babName : label
        return `${idx + 1}. ${displayName} - Nilai ${it.nilai}`
      })
      sections.push(`${babName}:\n${lines.join('\n')}`)
    })

    const closing = recipient === 'ortu'
      ? `Mohon bantuan Bapak/Ibu untuk mengingatkan ananda agar segera menghubungi saya untuk penugasan.\nTerima kasih.`
      : `Mohon segera menghubungi saya untuk penugasan.\nTerima kasih.`

    return `${greeting}\n${intro}\n\n${headerList}\n\n${sections.join('\n\n')}\n\n${closing}`
  }

  const [messageText, setMessageText] = useState(() => buildMessage(attachMode, recipientType))

  // Regenerate pesan setiap kali mode lampiran atau tujuan berubah
  useEffect(() => {
    setMessageText(buildMessage(attachMode, recipientType))
  }, [attachMode, recipientType, student?.nisn])

  const targetPhone = recipientType === 'ortu' ? ortuPhone : siswaPhone
  const targetPhoneDisplay = recipientType === 'ortu' ? ortuPhoneRaw : siswaPhoneRaw

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(messageText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      alert('Gagal menyalin pesan ke clipboard.')
    }
  }

  const handleOpenWhatsApp = async () => {
    await sendWhatsAppMessage(targetPhone, messageText)
  }

  return (
    <div
      className="fixed inset-0 z-[10000] bg-slate-950/70 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-xl rounded-2xl border shadow-2xl overflow-hidden flex flex-col max-h-[92vh] ${
          isDark ? 'bg-[#0F172A] border-slate-700 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
        }`}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-[#0F3460] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-emerald-400 text-slate-950 text-[10px] font-black uppercase">
                WhatsApp
              </span>
              <h3 className="text-sm sm:text-base font-black truncate">
                Chat Siswa — {student?.nama_lengkap}
              </h3>
            </div>
            <p className="text-[11px] text-slate-200 mt-0.5 truncate">
              Kelas {student?.kelas} • {mapelNama} (Sem {semesterNomor}) • KKM {kkm}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer shrink-0"
          >
            Tutup
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
          {/* Tujuan Nomor */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Tujuan WhatsApp
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => { setRecipientTouched(true); setRecipientType('siswa') }}
                className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  recipientType === 'siswa'
                    ? (isDark ? 'bg-emerald-950/60 border-emerald-500 text-emerald-200' : 'bg-emerald-50 border-emerald-500 text-emerald-950')
                    : (isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700')
                }`}
              >
                <div className="text-xs font-extrabold flex items-center justify-between">
                  <span>Nomor Siswa</span>
                  {recipientType === 'siswa' && <span className="text-emerald-600 dark:text-emerald-400">✓</span>}
                </div>
                <div className="text-[11px] font-mono opacity-80 truncate mt-0.5">
                  {contactInfo.loading ? 'Memuat nomor…' : (siswaPhone ? siswaPhoneRaw : 'Belum ada nomor')}
                </div>
              </button>
              <button
                type="button"
                onClick={() => { setRecipientTouched(true); setRecipientType('ortu') }}
                className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  recipientType === 'ortu'
                    ? (isDark ? 'bg-emerald-950/60 border-emerald-500 text-emerald-200' : 'bg-emerald-50 border-emerald-500 text-emerald-950')
                    : (isDark ? 'bg-slate-800 border-slate-700 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700')
                }`}
              >
                <div className="text-xs font-extrabold flex items-center justify-between">
                  <span>Nomor {contactInfo.ortuLabel}</span>
                  {recipientType === 'ortu' && <span className="text-emerald-600 dark:text-emerald-400">✓</span>}
                </div>
                <div className="text-[11px] font-mono opacity-80 truncate mt-0.5">
                  {contactInfo.loading ? 'Memuat nomor…' : (ortuPhone ? ortuPhoneRaw : 'Belum ada nomor')}
                </div>
              </button>
            </div>
            {!contactInfo.loading && !targetPhone && (
              <div className={`px-3 py-2 rounded-xl border text-[11px] font-bold ${
                isDark ? 'bg-amber-950/50 border-amber-700 text-amber-200' : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}>
                ⚠ Nomor WhatsApp {recipientType === 'ortu' ? 'Orang Tua' : 'Siswa'} belum tersimpan di data siswa. Anda tetap bisa klik <strong>Buka WhatsApp</strong> untuk memilih kontak secara manual (pesan otomatis tersalin).
              </div>
            )}
          </div>

          {/* Pilihan Lampiran Nilai */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Lampirkan Daftar TP / Nilai
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setAttachMode('below_kkm')}
                className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  attachMode === 'below_kkm'
                    ? 'bg-[#0F3460] border-[#0F3460] text-white'
                    : (isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100')
                }`}
              >
                <div className="text-xs font-extrabold">Semua &lt; KKM ({kkm})</div>
                <div className={`text-[11px] mt-0.5 ${attachMode === 'below_kkm' ? 'text-amber-300 font-bold' : 'text-slate-500 dark:text-slate-400'}`}>
                  {belowKkmItems.length} penilaian
                </div>
              </button>

              <button
                type="button"
                onClick={() => setAttachMode('zero_only')}
                className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  attachMode === 'zero_only'
                    ? 'bg-[#0F3460] border-[#0F3460] text-white'
                    : (isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100')
                }`}
              >
                <div className="text-xs font-extrabold">Hanya Nilai 0</div>
                <div className={`text-[11px] mt-0.5 ${attachMode === 'zero_only' ? 'text-rose-300 font-bold' : 'text-slate-500 dark:text-slate-400'}`}>
                  {zeroItems.length} penilaian
                </div>
              </button>

              <button
                type="button"
                onClick={() => setAttachMode('none')}
                className={`px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  attachMode === 'none'
                    ? 'bg-[#0F3460] border-[#0F3460] text-white'
                    : (isDark ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700' : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100')
                }`}
              >
                <div className="text-xs font-extrabold">Tanpa Lampiran</div>
                <div className={`text-[11px] mt-0.5 ${attachMode === 'none' ? 'text-slate-200' : 'text-slate-500 dark:text-slate-400'}`}>
                  Pesan bebas
                </div>
              </button>
            </div>

            {/* Ringkasan chip TP yang terlampir */}
            {attachMode !== 'none' && (
              <div className={`p-2.5 rounded-xl border ${isDark ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-50 border-slate-200'}`}>
                {activeItems.length === 0 ? (
                  <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    ✓ Tidak ada nilai {attachMode === 'zero_only' ? 'yang 0' : `di bawah KKM (${kkm})`} untuk siswa ini.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {activeItems.map(it => (
                      <span
                        key={it.id}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold border ${
                          it.nilai === 0
                            ? (isDark ? 'bg-rose-950/70 text-rose-200 border-rose-700' : 'bg-rose-50 text-rose-800 border-rose-300')
                            : (isDark ? 'bg-amber-950/70 text-amber-200 border-amber-700' : 'bg-amber-50 text-amber-900 border-amber-300')
                        }`}
                        title={`${it.bab} — ${it.nama}${it.deskripsi ? `: ${it.deskripsi}` : ''}`}
                      >
                        <span className="truncate max-w-[180px]">{it.bab !== it.nama ? `${it.bab} • ${it.nama}` : it.nama}</span>
                        <span className="px-1 rounded bg-black/10 dark:bg-white/10 font-black">{it.nilai}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Preview & Edit Pesan */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Isi Pesan WhatsApp (bisa diedit)
              </span>
              <button
                type="button"
                onClick={() => setMessageText(buildMessage(attachMode, recipientType))}
                className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                ↺ Reset template
              </button>
            </div>
            <textarea
              value={messageText}
              onChange={e => setMessageText(e.target.value)}
              rows={7}
              className={`w-full px-3 py-2 rounded-xl border text-xs leading-relaxed outline-none focus:ring-2 focus:ring-emerald-500/40 ${
                isDark ? 'bg-slate-800 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-800'
              }`}
            />
          </div>
        </div>

        {/* Footer */}
        <div className={`px-4 py-3 border-t flex flex-wrap items-center justify-between gap-2 shrink-0 ${
          isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50 border-slate-200'
        }`}>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold truncate">
            {targetPhone ? `Tujuan: +${targetPhone} (${targetPhoneDisplay})` : 'Kontak dipilih manual di WhatsApp'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className={`px-3 py-2 rounded-xl text-xs font-extrabold border cursor-pointer transition-colors ${
                isDark ? 'bg-slate-800 border-slate-600 text-slate-200 hover:bg-slate-700' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {copied ? '✓ Tersalin' : 'Salin Pesan'}
            </button>
            <button
              type="button"
              onClick={handleOpenWhatsApp}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer transition-colors flex items-center gap-1.5 shadow-sm"
            >
              <span>Buka WhatsApp →</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
