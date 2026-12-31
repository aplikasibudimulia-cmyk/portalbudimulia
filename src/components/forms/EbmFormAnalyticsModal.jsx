import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import * as XLSX from 'xlsx'
import {
  IconX,
  IconRefresh,
  IconCopy,
  IconFileSpreadsheet,
  IconBellRinging,
  IconChevronDown,
  IconChevronUp,
  IconSearch,
  IconUsers,
  IconChartBar,
  IconTable,
  IconExternalLink,
  IconShieldLock
} from '@tabler/icons-react'
import { supabase } from '../../supabaseClient'
import { useToast } from '../../utils/useToast'
import { useConfirm } from '../../utils/useConfirm'
import { stripRichHtml } from './EbmRichTextEditor'

const QUESTION_TYPE_LABELS = {
  short_text: 'Jawaban Singkat',
  paragraph: 'Paragraf',
  multiple_choice: 'Pilihan Ganda',
  checkbox: 'Kotak Centang',
  dropdown: 'Dropdown',
  linear_scale: 'Skala Linear',
  date: 'Tanggal',
  time: 'Waktu',
  file_upload: 'Unggah Foto/File',
  signature: 'Tanda Tangan Digital',
  wa_confirm: 'Konfirmasi WhatsApp'
}

const FORM_PUBLIC_BASE_URL = 'https://edu.smpbudimuliajakarta.sch.id/form/'

function formatDateTime(iso) {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatAnswerText(val) {
  if (val === null || val === undefined || val === '') return '-'
  if (Array.isArray(val)) return val.length > 0 ? val.join(', ') : '-'
  if (typeof val === 'object') {
    if (val.url) return val.url
    if (val.label) return val.label
    return JSON.stringify(val)
  }
  return String(val)
}

function extractMediaUrl(val) {
  if (!val) return ''
  if (typeof val === 'string') {
    if (val.startsWith('http://') || val.startsWith('https://') || val.startsWith('data:image/')) {
      return val
    }
    return ''
  }
  if (typeof val === 'object' && val.url) return String(val.url)
  return ''
}

function isImageUrl(url) {
  if (!url) return false
  if (url.startsWith('data:image/')) return true
  return /\.(png|jpe?g|webp|gif|bmp|svg)(\?.*)?$/i.test(url) || url.includes('/image/upload/')
}

export default function EbmFormAnalyticsModal({ form, onClose }) {
  const { showToast, ToastComponent } = useToast()
  const { requestConfirm, ConfirmModalComponent } = useConfirm()

  const [activeTab, setActiveTab] = useState('progress')
  const [loading, setLoading] = useState(true)
  const [responses, setResponses] = useState([])
  const [siswaRoster, setSiswaRoster] = useState([])
  const [guruRoster, setGuruRoster] = useState([])
  const [expandedGroups, setExpandedGroups] = useState({})
  const [sendingPushKey, setSendingPushKey] = useState('')
  const [tableSearch, setTableSearch] = useState('')

  // Body scroll lock
  useEffect(() => {
    if (!form) return undefined
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prevOverflow
    }
  }, [form])

  const loadAnalyticsData = useCallback(async () => {
    if (!form?.id) return
    setLoading(true)
    try {
      const targetRoles = Array.isArray(form.target_roles) ? form.target_roles : []
      const targetKelas = Array.isArray(form.target_kelas) ? form.target_kelas : ['SEMUA']
      const needsStudentRoster = targetRoles.includes('Siswa') || targetRoles.includes('Orang Tua')
      const needsGuruRoster = targetRoles.includes('Guru')

      const [respRes, taRes, guruRes] = await Promise.all([
        supabase
          .from('ebm_form_responses')
          .select('*')
          .eq('form_id', form.id)
          .order('submitted_at', { ascending: false }),
        needsStudentRoster
          ? supabase.from('tahun_ajaran').select('id, nama').eq('is_aktif', true).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        needsGuruRoster
          ? supabase.from('guru').select('id, nama_guru, kode').order('nama_guru', { ascending: true })
          : Promise.resolve({ data: [], error: null })
      ])

      if (respRes.error) throw respRes.error
      setResponses(respRes.data || [])
      setGuruRoster(guruRes.data || [])

      if (needsStudentRoster && taRes.data?.id) {
        let enrolQuery = supabase
          .from('enrollment')
          .select('nisn, kelas')
          .eq('tahun_ajaran_id', taRes.data.id)

        const isAllKelas = targetKelas.length === 0 || targetKelas.includes('SEMUA')
        if (!isAllKelas) {
          enrolQuery = enrolQuery.in('kelas', targetKelas)
        }

        const { data: enrols, error: enrolErr } = await enrolQuery
        if (enrolErr) throw enrolErr

        const cleanEnrols = (enrols || []).filter(e => e.nisn && e.kelas)
        const nisns = [...new Set(cleanEnrols.map(e => String(e.nisn)))]

        const nameMap = {}
        const chunkSize = 400
        for (let i = 0; i < nisns.length; i += chunkSize) {
          const chunk = nisns.slice(i, i + chunkSize)
          const { data: sData } = await supabase
            .from('siswa_lengkap')
            .select('nisn, nama_lengkap')
            .in('nisn', chunk)
          ;(sData || []).forEach(s => {
            nameMap[String(s.nisn)] = s.nama_lengkap
          })
        }

        const roster = cleanEnrols
          .map(e => ({
            nisn: String(e.nisn),
            kelas: String(e.kelas).trim(),
            nama_lengkap: nameMap[String(e.nisn)] || String(e.nisn)
          }))
          .sort((a, b) => {
            const kCmp = a.kelas.localeCompare(b.kelas, undefined, { numeric: true, sensitivity: 'base' })
            if (kCmp !== 0) return kCmp
            return a.nama_lengkap.localeCompare(b.nama_lengkap, 'id')
          })

        setSiswaRoster(roster)
      } else {
        setSiswaRoster([])
      }
    } catch (err) {
      console.error('[EbmFormAnalyticsModal] Gagal memuat analitik:', err)
      showToast('Gagal memuat data analitik: ' + (err?.message || 'Error'), 'error')
    } finally {
      setLoading(false)
    }
  }, [form, showToast])

  useEffect(() => {
    loadAnalyticsData()
  }, [loadAnalyticsData])

  const questions = useMemo(
    () => (Array.isArray(form?.questions) ? form.questions : []),
    [form]
  )

  const sectionTitleMap = useMemo(() => {
    const map = {}
    ;(Array.isArray(form?.sections) ? form.sections : []).forEach((s, idx) => {
      map[s.id] = s.title || `Bagian ${idx + 1}`
    })
    return map
  }, [form])

  // Build progress groups per role & kelas
  const progressGroups = useMemo(() => {
    if (!form) return []
    const targetRoles = Array.isArray(form.target_roles) ? form.target_roles : []
    const groups = []

    const responseByRoleKey = new Map()
    responses.forEach(r => {
      responseByRoleKey.set(`${r.respondent_role}::${String(r.respondent_key)}`, r)
    })

    // Siswa / Orang Tua grouped by kelas
    const familyRoles = targetRoles.filter(r => r === 'Siswa' || r === 'Orang Tua')
    if (familyRoles.length > 0) {
      const byKelas = new Map()
      siswaRoster.forEach(s => {
        if (!byKelas.has(s.kelas)) byKelas.set(s.kelas, [])
        byKelas.get(s.kelas).push(s)
      })

      const sortedKelas = Array.from(byKelas.keys()).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      )

      familyRoles.forEach(role => {
        sortedKelas.forEach(kls => {
          const members = byKelas.get(kls) || []
          const submitted = []
          const unsubmitted = []
          members.forEach(m => {
            const resp = responseByRoleKey.get(`${role}::${m.nisn}`)
            if (resp) {
              submitted.push({
                key: m.nisn,
                nama: m.nama_lengkap,
                kelas: kls,
                submitted_at: resp.submitted_at
              })
            } else {
              unsubmitted.push({
                key: m.nisn,
                nama: m.nama_lengkap,
                kelas: kls
              })
            }
          })
          groups.push({
            id: `${role}::${kls}`,
            label: `Kelas ${kls}`,
            role,
            kelas: kls,
            total: members.length,
            submitted,
            unsubmitted
          })
        })
      })
    }

    // Guru group
    if (targetRoles.includes('Guru')) {
      const submitted = []
      const unsubmitted = []
      guruRoster.forEach(g => {
        const key = String(g.id)
        const resp = responseByRoleKey.get(`Guru::${key}`)
        if (resp) {
          submitted.push({
            key,
            nama: g.nama_guru || g.kode || key,
            kelas: 'Guru',
            submitted_at: resp.submitted_at
          })
        } else {
          unsubmitted.push({
            key,
            nama: g.nama_guru || g.kode || key,
            kelas: 'Guru'
          })
        }
      })
      groups.push({
        id: 'Guru::ALL',
        label: 'Tenaga Pendidik (Guru)',
        role: 'Guru',
        kelas: 'Guru',
        total: guruRoster.length,
        submitted,
        unsubmitted
      })
    }

    return groups
  }, [form, responses, siswaRoster, guruRoster])

  const summaryStats = useMemo(() => {
    const totalResponden = responses.length
    const targetTotal = progressGroups.reduce((sum, g) => sum + g.total, 0)
    const pct = targetTotal > 0 ? Math.min(100, Math.round((totalResponden / targetTotal) * 100)) : 0
    const totalUnsubmitted = progressGroups.reduce((sum, g) => sum + g.unsubmitted.length, 0)
    return { totalResponden, targetTotal, pct, totalUnsubmitted }
  }, [responses, progressGroups])

  const filteredResponses = useMemo(() => {
    const q = tableSearch.trim().toLowerCase()
    if (!q) return responses
    return responses.filter(r => {
      const nama = form?.is_anonymous ? 'anonim' : String(r.respondent_nama || '').toLowerCase()
      const role = String(r.respondent_role || '').toLowerCase()
      const kelas = String(r.respondent_kelas || '').toLowerCase()
      if (nama.includes(q) || role.includes(q) || kelas.includes(q)) return true
      const answersObj = r.answers && typeof r.answers === 'object' ? r.answers : {}
      return Object.values(answersObj).some(v => formatAnswerText(v).toLowerCase().includes(q))
    })
  }, [responses, tableSearch, form])

  const handleCopyLink = async () => {
    if (!form?.slug) return
    const url = `${FORM_PUBLIC_BASE_URL}${form.slug}`
    try {
      await navigator.clipboard.writeText(url)
      showToast('Tautan formulir berhasil disalin!', 'success')
    } catch {
      showToast(url, 'info')
    }
  }

  const handleExportExcel = () => {
    if (!form) return
    try {
      const rows = responses.map((r, idx) => {
        const row = {
          No: idx + 1,
          'Waktu Submit': formatDateTime(r.submitted_at),
          Role: r.respondent_role || '-',
          'Nama Responden': form.is_anonymous ? 'Anonim' : r.respondent_nama || '-',
          'ID / NISN': form.is_anonymous ? '-' : r.respondent_key || '-',
          Kelas: r.respondent_kelas || '-'
        }
        const answersObj = r.answers && typeof r.answers === 'object' ? r.answers : {}
        questions.forEach((q, qIdx) => {
          const colTitle = `${qIdx + 1}. ${stripRichHtml(q.label) || 'Pertanyaan'}`
          row[colTitle] = formatAnswerText(answersObj[q.id])
        })
        return row
      })

      if (rows.length === 0) {
        showToast('Belum ada respons untuk diekspor.', 'warning')
        return
      }

      const ws = XLSX.utils.json_to_sheet(rows)
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Respons Formulir')
      const safeName = String(form.slug || 'ebm-form').replace(/[^a-zA-Z0-9-_]/g, '_')
      XLSX.writeFile(wb, `Rekap_${safeName}.xlsx`)
      showToast(`Berhasil mengekspor ${rows.length} respons ke Excel.`, 'success')
    } catch (err) {
      console.error('[EbmFormAnalyticsModal] Export Excel error:', err)
      showToast('Gagal mengekspor Excel: ' + (err?.message || 'Error'), 'error')
    }
  }

  const sendPushReminderForTargets = async (pushKey, targetsByRole) => {
    if (!form) return
    setSendingPushKey(pushKey)
    try {
      let totalDevices = 0
      let totalTargetUsers = 0

      for (const [targetRole, keys] of Object.entries(targetsByRole)) {
        const uniqueKeys = [...new Set(keys.filter(Boolean).map(String))]
        if (uniqueKeys.length === 0) continue
        totalTargetUsers += uniqueKeys.length

        const chunkSize = 100
        for (let i = 0; i < uniqueKeys.length; i += chunkSize) {
          const chunk = uniqueKeys.slice(i, i + chunkSize)
          const { data, error } = await supabase.functions.invoke('send-fcm-push', {
            body: {
              nisns: chunk,
              role: targetRole,
              title: 'Pengingat Formulir: ' + form.judul,
              body: `Anda belum mengisi formulir "${form.judul}". Ketuk untuk mengisi sekarang.`,
              data: { url: '/form/' + form.slug }
            }
          })
          if (error) throw error
          if (data?.success && typeof data?.count === 'number') {
            totalDevices += data.count
          }
        }
      }

      if (totalDevices > 0) {
        showToast(
          `Pengingat terkirim ke ${totalDevices} perangkat (dari ${totalTargetUsers} akun belum mengisi).`,
          'success'
        )
      } else {
        showToast(
          `Permintaan pengingat diproses untuk ${totalTargetUsers} akun, namun belum ada perangkat FCM aktif yang terdaftar.`,
          'warning'
        )
      }
    } catch (err) {
      console.error('[EbmFormAnalyticsModal] Push reminder error:', err)
      showToast('Gagal mengirim pengingat push: ' + (err?.message || 'Error'), 'error')
    } finally {
      setSendingPushKey('')
    }
  }

  const handleRemindGroup = async group => {
    if (group.unsubmitted.length === 0) return
    const ok = await requestConfirm({
      title: `Kirim Pengingat ke ${group.label}?`,
      message: `Notifikasi push akan langsung dikirim ke HP ${group.unsubmitted.length} akun ${group.role} di ${group.label} yang belum mengisi formulir "${form.judul}". Lanjutkan?`,
      confirmLabel: 'Ya, Kirim Notifikasi',
      confirmColor: 'amber',
      icon: 'warning'
    })
    if (!ok) return
    sendPushReminderForTargets(group.id, {
      [group.role]: group.unsubmitted.map(u => u.key)
    })
  }

  const handleRemindAll = async () => {
    const byRole = {}
    let totalCount = 0
    progressGroups.forEach(g => {
      if (g.unsubmitted.length === 0) return
      if (!byRole[g.role]) byRole[g.role] = []
      g.unsubmitted.forEach(u => {
        byRole[g.role].push(u.key)
        totalCount++
      })
    })
    if (totalCount === 0) return
    const ok = await requestConfirm({
      title: `Kirim Pengingat ke Semua (${totalCount} Akun)?`,
      message: `Notifikasi push akan langsung dikirim ke HP seluruh ${totalCount} akun yang belum mengisi formulir "${form.judul}". Pastikan waktunya tepat sebelum mengirim.`,
      confirmLabel: 'Ya, Kirim ke Semua',
      confirmColor: 'amber',
      icon: 'warning'
    })
    if (!ok) return
    sendPushReminderForTargets('__ALL__', byRole)
  }

  const toggleGroupExpand = groupId => {
    setExpandedGroups(prev => ({ ...prev, [groupId]: !prev[groupId] }))
  }

  if (!form) return null

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9999] bg-slate-950/60 cbt-fullpage-backdrop flex items-center justify-center p-3 sm:p-5">
        <div className="w-full max-w-6xl h-[92vh] bg-[#F9F7F7] rounded-2xl border border-slate-200 flex flex-col overflow-hidden shadow-2xl">
          {/* Top Accent */}
          <div className="h-2 w-full shrink-0" style={{ backgroundColor: form.header_color || '#1A1A2E' }} />

          {/* Header */}
          <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                  Analitik & Progres: {form.judul}
                </h2>
                {form.is_anonymous && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#1A1A2E] text-white text-[11px] font-bold inline-flex items-center gap-1">
                    <IconShieldLock className="w-3 h-3" />
                    Anonim
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Dibuat oleh {form.creator_nama} ({form.creator_role}) • Target:{' '}
                {(form.target_roles || []).join(', ')}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="px-3 py-2 rounded-xl bg-[#0F3460] hover:bg-[#1A1A2E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <IconCopy className="w-3.5 h-3.5" />
                Salin Link
              </button>
              <button
                type="button"
                onClick={handleExportExcel}
                className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <IconFileSpreadsheet className="w-3.5 h-3.5" />
                Export Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={loadAnalyticsData}
                disabled={loading}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                title="Muat ulang data"
              >
                <IconRefresh className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                aria-label="Tutup modal"
              >
                <IconX className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Summary KPI Bar */}
          <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 grid grid-cols-3 gap-3 shrink-0">
            <div className="p-3 rounded-xl bg-[#F9F7F7] border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">Total Responden</div>
              <div className="text-xl font-extrabold text-slate-900 mt-0.5">
                {summaryStats.totalResponden}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F9F7F7] border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">Target Total</div>
              <div className="text-xl font-extrabold text-slate-900 mt-0.5">
                {summaryStats.targetTotal}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F9F7F7] border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">Persentase Pengisian</div>
              <div className="flex items-center gap-2 mt-0.5">
                <span className="text-xl font-extrabold text-slate-900">{summaryStats.pct}%</span>
                <div className="flex-1 h-2 rounded-full bg-slate-200 overflow-hidden hidden sm:block">
                  <div
                    className="h-full bg-[#7AE582] rounded-full transition-all"
                    style={{ width: `${summaryStats.pct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Tabs */}
          <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-2.5 flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('progress')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'progress'
                  ? 'bg-[#1A1A2E] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <IconUsers className="w-4 h-4" />
              Progres Per Kelas & Belum Mengisi
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('summary')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'summary'
                  ? 'bg-[#1A1A2E] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <IconChartBar className="w-4 h-4" />
              Ringkasan Jawaban
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('table')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'table'
                  ? 'bg-[#1A1A2E] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <IconTable className="w-4 h-4" />
              Tabel Responden ({responses.length})
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            {loading ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm font-bold text-slate-500">
                Memuat data analitik formulir...
              </div>
            ) : activeTab === 'progress' ? (
              <div className="space-y-4">
                {form.is_anonymous && (
                  <div className="p-3.5 rounded-xl bg-[#1A1A2E] text-white text-xs font-semibold flex items-center gap-2.5">
                    <IconShieldLock className="w-4 h-4 shrink-0 text-[#7AE582]" />
                    <span>
                      Mode Anonim Terverifikasi aktif: identitas nama responden disembunyikan untuk menjaga privasi. Progres jumlah per kelas dan pengingat tetap dapat digunakan.
                    </span>
                  </div>
                )}

                {/* Global Reminder Action */}
                <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-extrabold text-slate-900">
                      Progres Pengisian Target Responden
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {summaryStats.totalUnsubmitted > 0
                        ? `Masih ada ${summaryStats.totalUnsubmitted} akun target yang belum mengisi formulir.`
                        : 'Seluruh target responden telah mengisi formulir ini.'}
                    </div>
                  </div>
                  {summaryStats.totalUnsubmitted > 0 && (
                    <button
                      type="button"
                      onClick={handleRemindAll}
                      disabled={Boolean(sendingPushKey)}
                      className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <IconBellRinging className="w-4 h-4" />
                      {sendingPushKey === '__ALL__'
                        ? 'Mengirim Pengingat...'
                        : `Ingatkan Semua Belum Mengisi (${summaryStats.totalUnsubmitted})`}
                    </button>
                  )}
                </div>

                {progressGroups.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-xs font-semibold text-slate-500">
                    Tidak ada data roster target yang cocok pada tahun ajaran aktif.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {progressGroups.map(group => {
                      const pct = group.total > 0 ? Math.round((group.submitted.length / group.total) * 100) : 0
                      const isExpanded = Boolean(expandedGroups[group.id])
                      return (
                        <div
                          key={group.id}
                          className="bg-white border border-slate-200 rounded-2xl overflow-hidden"
                        >
                          <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex-1 min-w-[220px]">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-extrabold text-slate-900">
                                  {group.label}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                                  {group.role}
                                </span>
                                <span className="text-xs font-extrabold text-slate-700 ml-auto sm:ml-2">
                                  {group.submitted.length} / {group.total} ({pct}%)
                                </span>
                              </div>
                              <div className="mt-2 h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    pct === 100 ? 'bg-emerald-600' : 'bg-[#0F3460]'
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              {group.unsubmitted.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemindGroup(group)}
                                  disabled={Boolean(sendingPushKey)}
                                  className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                  <IconBellRinging className="w-3.5 h-3.5" />
                                  {sendingPushKey === group.id
                                    ? 'Mengirim...'
                                    : `Ingatkan (${group.unsubmitted.length})`}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => toggleGroupExpand(group.id)}
                                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                Detail
                                {isExpanded ? (
                                  <IconChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <IconChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="border-t border-slate-200 bg-[#F9F7F7] p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                              {/* Belum Mengisi */}
                              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                                <div className="text-xs font-extrabold text-rose-600 mb-2">
                                  Belum Mengisi ({group.unsubmitted.length})
                                </div>
                                {form.is_anonymous ? (
                                  <p className="text-xs text-slate-500 leading-relaxed">
                                    Daftar nama individu disembunyikan karena Mode Anonim aktif. Gunakan tombol &quot;Ingatkan&quot; untuk mengirim notifikasi langsung ke akun yang belum mengisi.
                                  </p>
                                ) : group.unsubmitted.length === 0 ? (
                                  <p className="text-xs text-emerald-600 font-semibold">
                                    Semua sudah mengisi!
                                  </p>
                                ) : (
                                  <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                                    {group.unsubmitted.map(u => (
                                      <li key={u.key} className="py-1.5 flex items-center justify-between gap-2">
                                        <span className="font-semibold text-slate-800">{u.nama}</span>
                                        <span className="font-mono text-[11px] text-slate-400">{u.key}</span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>

                              {/* Sudah Mengisi */}
                              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                                <div className="text-xs font-extrabold text-emerald-600 mb-2">
                                  Sudah Mengisi ({group.submitted.length})
                                </div>
                                {form.is_anonymous ? (
                                  <p className="text-xs text-slate-500 leading-relaxed">
                                    Tercatat {group.submitted.length} responden anonim telah mengirimkan jawaban dari kelompok ini.
                                  </p>
                                ) : group.submitted.length === 0 ? (
                                  <p className="text-xs text-slate-400">Belum ada yang mengisi.</p>
                                ) : (
                                  <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                                    {group.submitted.map(s => (
                                      <li key={s.key} className="py-1.5 flex items-center justify-between gap-2">
                                        <span className="font-semibold text-slate-800">{s.nama}</span>
                                        <span className="text-[11px] text-slate-400">
                                          {formatDateTime(s.submitted_at)}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : activeTab === 'summary' ? (
              <div className="space-y-4">
                {responses.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm font-bold text-slate-500">
                    Belum ada jawaban yang masuk untuk dirangkum.
                  </div>
                ) : (
                  questions.map((q, qIdx) => {
                    const rawAnswers = responses
                      .map(r => ({
                        resp: r,
                        value: r.answers && typeof r.answers === 'object' ? r.answers[q.id] : undefined
                      }))
                      .filter(item => {
                        if (item.value === null || item.value === undefined || item.value === '') return false
                        if (Array.isArray(item.value) && item.value.length === 0) return false
                        return true
                      })

                    const isBarType = ['multiple_choice', 'dropdown', 'checkbox', 'linear_scale'].includes(q.type)
                    const isMediaType = q.type === 'file_upload' || q.type === 'signature'

                    let barItems = []
                    if (isBarType) {
                      const counts = new Map()
                      if (q.type === 'linear_scale') {
                        const min = q.scaleMin === 0 ? 0 : 1
                        const max = Number(q.scaleMax) || 5
                        for (let n = min; n <= max; n++) counts.set(String(n), 0)
                      } else {
                        ;(q.options || []).forEach(opt => {
                          const lbl = typeof opt === 'string' ? opt : opt.label
                          if (lbl) counts.set(lbl, 0)
                        })
                      }

                      rawAnswers.forEach(({ value }) => {
                        if (Array.isArray(value)) {
                          value.forEach(v => {
                            const key = String(v)
                            counts.set(key, (counts.get(key) || 0) + 1)
                          })
                        } else {
                          const key = String(value)
                          counts.set(key, (counts.get(key) || 0) + 1)
                        }
                      })

                      const denom = rawAnswers.length || 1
                      barItems = Array.from(counts.entries()).map(([label, count]) => ({
                        label,
                        count,
                        pct: Math.round((count / denom) * 100)
                      }))
                    }

                    return (
                      <div key={q.id} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            {sectionTitleMap[q.sectionId] && (form.sections || []).length > 1 && (
                              <div className="text-[11px] font-bold text-[#0F3460] uppercase tracking-wider mb-0.5">
                                {sectionTitleMap[q.sectionId]}
                              </div>
                            )}
                            <h4 className="text-sm font-extrabold text-slate-900">
                              {qIdx + 1}. {stripRichHtml(q.label) || 'Pertanyaan'}
                            </h4>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {QUESTION_TYPE_LABELS[q.type] && (
                              <span className="px-2.5 py-1 rounded-lg bg-[#F9F7F7] border border-slate-200 text-slate-600 text-[11px] font-bold">
                                {QUESTION_TYPE_LABELS[q.type]}
                              </span>
                            )}
                            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                              {rawAnswers.length} jawaban
                            </span>
                          </div>
                        </div>

                        {rawAnswers.length === 0 ? (
                          <div className="text-xs text-slate-400">Belum ada responden menjawab pertanyaan ini.</div>
                        ) : isBarType ? (
                          <div className="space-y-2.5 pt-1">
                            {barItems.map(item => (
                              <div key={item.label} className="space-y-1">
                                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                                  <span>{item.label}</span>
                                  <span>
                                    {item.count} ({item.pct}%)
                                  </span>
                                </div>
                                <div className="h-3 w-full rounded-full bg-slate-200 overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-[#0F3460]"
                                    style={{ width: `${item.pct}%` }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : isMediaType ? (
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1">
                            {rawAnswers.map(({ resp, value }, idx) => {
                              const url = extractMediaUrl(value)
                              const labelName = form.is_anonymous
                                ? `Anonim #${idx + 1}`
                                : resp.respondent_nama || resp.respondent_key
                              return (
                                <a
                                  key={`${resp.id}_${idx}`}
                                  href={url || '#'}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="group block rounded-xl border border-slate-200 bg-[#F9F7F7] overflow-hidden hover:border-[#0F3460] transition-colors"
                                >
                                  {isImageUrl(url) ? (
                                    <div className="h-28 bg-white flex items-center justify-center p-2">
                                      <img
                                        src={url}
                                        alt={labelName}
                                        className="max-h-full max-w-full object-contain"
                                      />
                                    </div>
                                  ) : (
                                    <div className="h-28 bg-white flex flex-col items-center justify-center p-2 text-slate-500 text-xs font-bold gap-1">
                                      <IconExternalLink className="w-5 h-5" />
                                      <span>Buka Lampiran</span>
                                    </div>
                                  )}
                                  <div className="px-2.5 py-2 border-t border-slate-200 flex items-center justify-between gap-1 text-[11px] font-bold text-slate-700">
                                    <span className="truncate">{labelName}</span>
                                    <IconExternalLink className="w-3.5 h-3.5 shrink-0 text-slate-400 group-hover:text-[#0F3460]" />
                                  </div>
                                </a>
                              )
                            })}
                          </div>
                        ) : (
                          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-[#F9F7F7]">
                            {rawAnswers.map(({ resp, value }, idx) => (
                              <div key={`${resp.id}_${idx}`} className="p-3 text-xs space-y-1">
                                <div className="text-slate-900 font-semibold whitespace-pre-wrap">
                                  {formatAnswerText(value)}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {form.is_anonymous ? 'Anonim' : resp.respondent_nama || resp.respondent_key}
                                  {resp.respondent_kelas ? ` • ${resp.respondent_kelas}` : ''}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            ) : (
              /* Tab 3: Tabel Responden */
              <div className="space-y-4">
                <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex items-center gap-2.5">
                  <IconSearch className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={e => setTableSearch(e.target.value)}
                    placeholder="Cari nama responden, kelas, role, atau isi jawaban..."
                    className="w-full text-xs font-semibold text-slate-900 bg-transparent focus:outline-none"
                  />
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#1A1A2E] text-white">
                          <th className="px-3.5 py-3 font-bold whitespace-nowrap">Waktu</th>
                          <th className="px-3.5 py-3 font-bold whitespace-nowrap">Responden</th>
                          <th className="px-3.5 py-3 font-bold whitespace-nowrap">Role</th>
                          <th className="px-3.5 py-3 font-bold whitespace-nowrap">Kelas</th>
                          {questions.map((q, idx) => (
                            <th key={q.id} className="px-3.5 py-3 font-bold min-w-[180px]">
                              {idx + 1}. {stripRichHtml(q.label) || 'Pertanyaan'}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredResponses.length === 0 ? (
                          <tr>
                            <td
                              colSpan={4 + questions.length}
                              className="px-4 py-8 text-center text-slate-400 font-semibold"
                            >
                              Tidak ada data respons yang cocok.
                            </td>
                          </tr>
                        ) : (
                          filteredResponses.map(r => {
                            const ans = r.answers && typeof r.answers === 'object' ? r.answers : {}
                            return (
                              <tr key={r.id} className="hover:bg-[#F9F7F7]">
                                <td className="px-3.5 py-3 whitespace-nowrap text-slate-500">
                                  {formatDateTime(r.submitted_at)}
                                </td>
                                <td className="px-3.5 py-3 whitespace-nowrap font-bold text-slate-900">
                                  {form.is_anonymous ? 'Anonim' : r.respondent_nama || r.respondent_key}
                                </td>
                                <td className="px-3.5 py-3 whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold text-[11px]">
                                    {r.respondent_role}
                                  </span>
                                </td>
                                <td className="px-3.5 py-3 whitespace-nowrap font-semibold text-slate-700">
                                  {r.respondent_kelas || '-'}
                                </td>
                                {questions.map(q => {
                                  const raw = ans[q.id]
                                  const isMedia = q.type === 'file_upload' || q.type === 'signature'
                                  const url = isMedia ? extractMediaUrl(raw) : ''
                                  return (
                                    <td key={q.id} className="px-3.5 py-3 text-slate-700 align-top">
                                      {isMedia && url ? (
                                        <a
                                          href={url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-2 text-[#0F3460] font-bold hover:underline"
                                        >
                                          {isImageUrl(url) && (
                                            <img
                                              src={url}
                                              alt="Lampiran"
                                              className="w-10 h-10 object-contain rounded border border-slate-200 bg-white p-0.5"
                                            />
                                          )}
                                          <span className="inline-flex items-center gap-1">
                                            Lihat <IconExternalLink className="w-3.5 h-3.5" />
                                          </span>
                                        </a>
                                      ) : (
                                        <span className="whitespace-pre-wrap">{formatAnswerText(raw)}</span>
                                      )}
                                    </td>
                                  )
                                })}
                              </tr>
                            )
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      {ToastComponent}
      {ConfirmModalComponent}
    </>,
    document.body
  )
}
