import React, { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import {
  IconClipboardList,
  IconEdit,
  IconCheck,
  IconEye,
  IconCalendarTime,
  IconArrowRight,
  IconX,
  IconRefresh,
  IconLock
} from '@tabler/icons-react'
import { supabase } from '../../supabaseClient'
import { stripRichHtml } from './EbmRichTextEditor'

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
  }) + ' WIB'
}

function formatAnswerDisplay(val) {
  if (val === null || val === undefined || val === '') return '-'
  if (Array.isArray(val)) return val.length > 0 ? val.join(', ') : '-'
  if (typeof val === 'object') {
    if (val.url) return val.url
    if (val.label) return val.label
    return JSON.stringify(val)
  }
  return String(val)
}

function isImageUrl(val) {
  if (typeof val !== 'string') return false
  return /^data:image\//i.test(val) || /^https?:\/\/.+\.(png|jpg|jpeg|webp|gif)(\?.*)?$/i.test(val)
}

/**
 * Halaman Menu "eBudiMulia Form" untuk Responden (Siswa, Orang Tua, & Guru).
 * Menampilkan:
 * 1. Tab "Perlu Diisi" — formulir aktif yang belum diisi oleh responden.
 * 2. Tab "Riwayat Terisi" — formulir yang sudah pernah diisi, lengkap dengan tombol
 *    "Edit Jawaban" (jika pembuat mengizinkan perubahan & form masih aktif/belum deadline)
 *    serta modal "Lihat Jawaban" (read-only).
 */
export default function EbmFormRespondentSection({ role, respondentKey, kelas = '' }) {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState('pending') // 'pending' | 'history'
  const [loading, setLoading] = useState(true)
  const [pendingForms, setPendingForms] = useState([])
  const [historyItems, setHistoryItems] = useState([])
  const [viewDetail, setViewDetail] = useState(null) // { form, response }

  const loadData = useCallback(async () => {
    if (!role || !respondentKey) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const [activeFormsRes, myRespRes] = await Promise.all([
        supabase
          .from('ebm_forms')
          .select('id, slug, judul, deskripsi, header_color, creator_nama, creator_role, target_roles, target_kelas, questions, is_active, is_anonymous, allow_edit_response, deadline_at, created_at')
          .eq('is_active', true)
          .order('created_at', { ascending: false }),
        supabase
          .from('ebm_form_responses')
          .select('id, form_id, answers, submitted_at, updated_at')
          .eq('respondent_role', role)
          .eq('respondent_key', String(respondentKey))
          .order('submitted_at', { ascending: false })
      ])

      const activeForms = activeFormsRes.error ? [] : (activeFormsRes.data || [])
      const myResponses = myRespRes.error ? [] : (myRespRes.data || [])
      const submittedFormIds = new Set(myResponses.map(r => r.form_id))

      // Ambil metadata form untuk riwayat yang mungkin sudah tidak aktif (ditutup)
      const activeById = {}
      activeForms.forEach(f => { activeById[f.id] = f })

      const missingIds = myResponses
        .map(r => r.form_id)
        .filter(id => !activeById[id])

      if (missingIds.length > 0) {
        const { data: extraForms } = await supabase
          .from('ebm_forms')
          .select('id, slug, judul, deskripsi, header_color, creator_nama, creator_role, target_roles, target_kelas, questions, is_active, is_anonymous, allow_edit_response, deadline_at, created_at')
          .in('id', missingIds)
        ;(extraForms || []).forEach(f => { activeById[f.id] = f })
      }

      const now = Date.now()
      const cleanKelas = String(kelas || '').trim().toLowerCase()

      // Filter form aktif yang menargetkan responden ini & belum diisi
      const pending = activeForms.filter(f => {
        if (submittedFormIds.has(f.id)) return false
        const roles = Array.isArray(f.target_roles) ? f.target_roles : []
        if (!roles.includes(role)) return false
        if (f.deadline_at && new Date(f.deadline_at).getTime() < now) return false
        if (role === 'Siswa' || role === 'Orang Tua') {
          const tKelas = Array.isArray(f.target_kelas) ? f.target_kelas : ['SEMUA']
          const isAll = tKelas.length === 0 || tKelas.some(k => String(k).toUpperCase() === 'SEMUA')
          if (!isAll && cleanKelas) {
            const match = tKelas.some(k => String(k).trim().toLowerCase() === cleanKelas)
            if (!match) return false
          }
        }
        return true
      })

      // Susun riwayat terisi
      const history = myResponses
        .map(resp => ({
          response: resp,
          form: activeById[resp.form_id] || null
        }))
        .filter(item => item.form !== null)

      setPendingForms(pending)
      setHistoryItems(history)

      // Jika tidak ada form perlu diisi tapi ada riwayat, otomatis buka tab riwayat saat pertama kali
      if (pending.length === 0 && history.length > 0) {
        setActiveTab(prev => (prev === 'pending' ? 'history' : prev))
      }
    } catch (err) {
      console.warn('[EbmFormRespondentSection] loadData error:', err)
    } finally {
      setLoading(false)
    }
  }, [role, respondentKey, kelas])

  useEffect(() => {
    loadData()
  }, [loadData])

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-extrabold text-slate-900">eBudiMulia Form</h2>
            <span className="px-2.5 py-0.5 rounded-full bg-[#0F3460] text-white text-[11px] font-bold">
              {role}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Daftar formulir sekolah yang perlu Anda isi serta riwayat formulir yang sudah pernah dikirim.
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <IconRefresh className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Segarkan
        </button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveTab('pending')}
          className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
            activeTab === 'pending'
              ? 'bg-[#1A1A2E] text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
          }`}
        >
          Perlu Diisi ({pendingForms.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${
            activeTab === 'history'
              ? 'bg-[#1A1A2E] text-white'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
          }`}
        >
          Riwayat Terisi ({historyItems.length})
        </button>
      </div>

      {/* Content */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs font-bold text-slate-400">
          Memuat daftar formulir...
        </div>
      ) : activeTab === 'pending' ? (
        pendingForms.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
            <div className="w-11 h-11 rounded-2xl bg-[#7AE582] text-[#0f172a] flex items-center justify-center mx-auto">
              <IconCheck className="w-6 h-6" />
            </div>
            <div className="text-sm font-extrabold text-slate-900">Semua Formulir Sudah Diisi</div>
            <p className="text-xs text-slate-500">
              Tidak ada formulir baru yang perlu Anda isi saat ini.
            </p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100">
            {pendingForms.map(form => (
              <div
                key={form.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-l-4"
                style={{ borderLeftColor: form.header_color || '#1A1A2E' }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-extrabold text-slate-900">{form.judul}</h3>
                    {form.is_anonymous && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-800 text-white text-[10px] font-bold">
                        Anonim
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 font-medium">
                    <span>Oleh <strong className="text-slate-700">{form.creator_nama}</strong></span>
                    {form.deadline_at && (
                      <>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1 text-amber-700 font-bold">
                          <IconCalendarTime className="w-3.5 h-3.5" />
                          Batas: {formatDateTime(form.deadline_at)}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => navigate(`/form/${form.slug}`)}
                  className="px-4 py-2 rounded-xl bg-[#1A1A2E] hover:bg-[#0F3460] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  Isi Formulir
                  <IconArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )
      ) : historyItems.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
          <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <IconClipboardList className="w-6 h-6" />
          </div>
          <div className="text-sm font-extrabold text-slate-900">Belum Ada Riwayat</div>
          <p className="text-xs text-slate-500">
            Formulir yang pernah Anda isi akan tersimpan otomatis di sini.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100">
          {historyItems.map(({ form, response }) => {
            const isExpired = form.deadline_at ? new Date(form.deadline_at).getTime() < Date.now() : false
            const canEdit = Boolean(form.allow_edit_response && form.is_active && !isExpired)

            return (
              <div
                key={response.id}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-l-4"
                style={{ borderLeftColor: form.header_color || '#1A1A2E' }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-extrabold text-slate-900">{form.judul}</h3>
                    <span className="px-2 py-0.5 rounded-md bg-[#7AE582] text-[#0f172a] text-[10.5px] font-extrabold inline-flex items-center gap-1">
                      <IconCheck className="w-3 h-3" />
                      Sudah Diisi
                    </span>
                    {!form.is_active && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-700 text-[10.5px] font-bold">
                        Ditutup
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 font-medium">
                    <span>Oleh <strong className="text-slate-700">{form.creator_nama}</strong></span>
                    <span>•</span>
                    <span>Dikirim: <strong className="text-slate-700">{formatDateTime(response.updated_at || response.submitted_at)}</strong></span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setViewDetail({ form, response })}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <IconEye className="w-3.5 h-3.5" />
                    Lihat Jawaban
                  </button>
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => navigate(`/form/${form.slug}`)}
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <IconEdit className="w-3.5 h-3.5" />
                      Edit Jawaban
                    </button>
                  ) : (
                    <span className="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-500 text-[11px] font-bold inline-flex items-center gap-1">
                      <IconLock className="w-3 h-3" />
                      Final
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Modal Lihat Jawaban Read-Only */}
      {viewDetail && createPortal(
        <div className="fixed inset-0 z-[9999] bg-slate-950/60 cbt-fullpage-backdrop flex items-center justify-center p-3 sm:p-5">
          <div className="w-full max-w-2xl max-h-[88vh] bg-[#F9F7F7] rounded-2xl border border-slate-200 flex flex-col overflow-hidden">
            <div
              className="px-5 py-4 text-white flex items-start justify-between gap-3 shrink-0"
              style={{ backgroundColor: viewDetail.form.header_color || '#1A1A2E' }}
            >
              <div className="min-w-0">
                <span className="text-[10.5px] font-extrabold uppercase tracking-wider opacity-85">
                  Ringkasan Jawaban Anda
                </span>
                <h3 className="text-base font-extrabold leading-snug mt-0.5">
                  {viewDetail.form.judul}
                </h3>
                <p className="text-[11px] opacity-85 mt-1">
                  Dikirim: {formatDateTime(viewDetail.response.updated_at || viewDetail.response.submitted_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewDetail(null)}
                className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white cursor-pointer shrink-0"
              >
                <IconX className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
              {(Array.isArray(viewDetail.form.questions) ? viewDetail.form.questions : []).map((q, idx) => {
                const rawVal = viewDetail.response.answers?.[q.id]
                const textVal = formatAnswerDisplay(rawVal)
                const isImg = isImageUrl(rawVal)

                return (
                  <div key={q.id || idx} className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
                    <div className="text-xs font-bold text-slate-600">
                      {idx + 1}. {stripRichHtml(q.label) || `Pertanyaan #${idx + 1}`}
                    </div>
                    {isImg ? (
                      <img
                        src={rawVal}
                        alt="Lampiran jawaban"
                        className="max-h-36 rounded-lg border border-slate-200 bg-white p-1 object-contain"
                      />
                    ) : (
                      <div className="text-sm font-bold text-slate-900 break-words whitespace-pre-wrap">
                        {textVal}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              {viewDetail.form.allow_edit_response && viewDetail.form.is_active &&
                !(viewDetail.form.deadline_at && new Date(viewDetail.form.deadline_at).getTime() < Date.now()) && (
                <button
                  type="button"
                  onClick={() => {
                    const slug = viewDetail.form.slug
                    setViewDetail(null)
                    navigate(`/form/${slug}`)
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <IconEdit className="w-3.5 h-3.5" />
                  Edit Jawaban
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewDetail(null)}
                className="px-4 py-2 rounded-xl bg-[#1A1A2E] hover:bg-[#0F3460] text-white text-xs font-extrabold cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
