import React, { useState, useEffect, useMemo, useCallback } from 'react'
import {
  IconPlus,
  IconSearch,
  IconLink,
  IconChartBar,
  IconEdit,
  IconCopy,
  IconTrash,
  IconLock,
  IconLockOpen,
  IconUser,
  IconUsers,
  IconCalendarTime,
  IconShieldLock,
  IconForms,
  IconEye
} from '@tabler/icons-react'
import { supabase } from '../../supabaseClient'
import { useConfirm } from '../../utils/useConfirm'
import { useToast } from '../../utils/useToast'
import { fetchActiveTahunAjaranClasses } from '../../utils/cbt/cbtKelasHelper'
import { stripRichHtml } from './EbmRichTextEditor'
import EbmFormBuilderModal from './EbmFormBuilderModal'
import EbmFormAnalyticsModal from './EbmFormAnalyticsModal'
import EbmFormPreviewModal from './EbmFormPreviewModal'

const FORM_PUBLIC_BASE_URL = 'https://edu.smpbudimuliajakarta.sch.id/form/'

function formatShortDate(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function makeDuplicateSlug(baseSlug) {
  const clean = String(baseSlug || 'formulir').replace(/-[a-z0-9]{4}$/i, '').slice(0, 44)
  const rand = Math.random().toString(36).replace(/[^a-z0-9]/g, '').slice(0, 4).padEnd(4, 'x')
  return `${clean}-copy-${rand}`
}

export default function EbmFormManagerSection({ session, isAdmin = false }) {
  const { requestConfirm, ConfirmModalComponent } = useConfirm()
  const { showToast, ToastComponent } = useToast()

  const [forms, setForms] = useState([])
  const [responseCounts, setResponseCounts] = useState({})
  const [availableClasses, setAvailableClasses] = useState([])
  const [loading, setLoading] = useState(true)

  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [creatorFilter, setCreatorFilter] = useState('ALL')

  const [builderOpen, setBuilderOpen] = useState(false)
  const [editingForm, setEditingForm] = useState(null)
  const [analyticsForm, setAnalyticsForm] = useState(null)
  const [previewForm, setPreviewForm] = useState(null)
  const [busyFormId, setBusyFormId] = useState('')

  const loadFormsAndCounts = useCallback(async () => {
    setLoading(true)
    try {
      let query = supabase
        .from('ebm_forms')
        .select('*')
        .order('created_at', { ascending: false })

      if (!isAdmin) {
        query = query.eq('creator_id', String(session?.id || ''))
      }

      const { data: formRows, error: formErr } = await query
      if (formErr) throw formErr

      const list = formRows || []
      setForms(list)

      if (list.length > 0) {
        const formIds = list.map(f => f.id)
        const { data: respRows, error: respErr } = await supabase
          .from('ebm_form_responses')
          .select('form_id')
          .in('form_id', formIds)

        if (!respErr && respRows) {
          const counts = {}
          respRows.forEach(r => {
            counts[r.form_id] = (counts[r.form_id] || 0) + 1
          })
          setResponseCounts(counts)
        }
      } else {
        setResponseCounts({})
      }
    } catch (err) {
      console.error('[EbmFormManagerSection] Gagal memuat formulir:', err)
      showToast('Gagal memuat daftar formulir: ' + (err?.message || 'Error'), 'error')
    } finally {
      setLoading(false)
    }
  }, [isAdmin, session?.id, showToast])

  useEffect(() => {
    loadFormsAndCounts()
  }, [loadFormsAndCounts])

  useEffect(() => {
    let active = true
    fetchActiveTahunAjaranClasses().then(res => {
      if (active && Array.isArray(res?.classes)) {
        setAvailableClasses(res.classes)
      }
    })
    return () => {
      active = false
    }
  }, [])

  const distinctCreators = useMemo(() => {
    const names = new Set()
    forms.forEach(f => {
      if (f.creator_nama) names.add(f.creator_nama)
    })
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'id'))
  }, [forms])

  const filteredForms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return forms.filter(f => {
      if (statusFilter === 'ACTIVE' && !f.is_active) return false
      if (statusFilter === 'CLOSED' && f.is_active) return false
      if (isAdmin && creatorFilter !== 'ALL' && f.creator_nama !== creatorFilter) return false
      if (!q) return true
      return (
        String(f.judul || '').toLowerCase().includes(q) ||
        stripRichHtml(f.deskripsi).toLowerCase().includes(q) ||
        String(f.slug || '').toLowerCase().includes(q) ||
        String(f.creator_nama || '').toLowerCase().includes(q)
      )
    })
  }, [forms, searchQuery, statusFilter, isAdmin, creatorFilter])

  const handleCopyLink = async form => {
    const url = `${FORM_PUBLIC_BASE_URL}${form.slug}`
    try {
      await navigator.clipboard.writeText(url)
      showToast(`Tautan "${form.judul}" disalin ke clipboard!`, 'success')
    } catch {
      showToast(url, 'info')
    }
  }

  const handleToggleActive = async form => {
    setBusyFormId(form.id)
    try {
      const nextActive = !form.is_active
      const { error } = await supabase
        .from('ebm_forms')
        .update({ is_active: nextActive })
        .eq('id', form.id)
      if (error) throw error
      setForms(prev => prev.map(f => (f.id === form.id ? { ...f, is_active: nextActive } : f)))
      showToast(
        nextActive ? `Formulir "${form.judul}" dibuka kembali.` : `Formulir "${form.judul}" ditutup.`,
        'success'
      )
    } catch (err) {
      showToast('Gagal mengubah status formulir: ' + (err?.message || 'Error'), 'error')
    } finally {
      setBusyFormId('')
    }
  }

  const handleDuplicate = async form => {
    setBusyFormId(form.id)
    try {
      const creatorId = String(session?.id || (isAdmin ? 'admin' : ''))
      const creatorNama =
        session?.nama_guru ||
        session?.nama ||
        session?.username ||
        (isAdmin ? 'Administrator' : 'Guru')
      const creatorRole = isAdmin ? 'Admin' : 'Guru'

      const payload = {
        slug: makeDuplicateSlug(form.slug),
        judul: `${form.judul} (Salinan)`,
        deskripsi: form.deskripsi || '',
        header_color: form.header_color || '#1A1A2E',
        creator_role: creatorRole,
        creator_id: creatorId,
        creator_nama: creatorNama,
        target_roles: form.target_roles || ['Siswa'],
        target_kelas: form.target_kelas || ['SEMUA'],
        sections: form.sections || [],
        questions: form.questions || [],
        is_active: false,
        is_anonymous: Boolean(form.is_anonymous),
        allow_edit_response: Boolean(form.allow_edit_response),
        show_on_dashboard: Boolean(form.show_on_dashboard),
        max_responses: form.max_responses ?? null,
        deadline_at: form.deadline_at ?? null
      }

      const { error } = await supabase.from('ebm_forms').insert([payload])
      if (error) throw error
      showToast(`Formulir "${form.judul}" berhasil diduplikat (status Ditutup).`, 'success')
      loadFormsAndCounts()
    } catch (err) {
      showToast('Gagal menduplikat formulir: ' + (err?.message || 'Error'), 'error')
    } finally {
      setBusyFormId('')
    }
  }

  const handleDelete = async form => {
    const confirmed = await requestConfirm({
      title: 'Hapus Formulir?',
      message: `Formulir "${form.judul}" beserta seluruh respons (${responseCounts[form.id] || 0} respons) akan dihapus permanen.`,
      confirmLabel: 'Ya, Hapus',
      cancelLabel: 'Batal',
      confirmColor: 'red',
      icon: 'danger'
    })
    if (!confirmed) return

    setBusyFormId(form.id)
    try {
      const { error } = await supabase.from('ebm_forms').delete().eq('id', form.id)
      if (error) throw error
      setForms(prev => prev.filter(f => f.id !== form.id))
      showToast(`Formulir "${form.judul}" berhasil dihapus.`, 'success')
    } catch (err) {
      showToast('Gagal menghapus formulir: ' + (err?.message || 'Error'), 'error')
    } finally {
      setBusyFormId('')
    }
  }

  const handleOpenCreate = () => {
    setEditingForm(null)
    setBuilderOpen(true)
  }

  const handleOpenEdit = form => {
    setEditingForm(form)
    setBuilderOpen(true)
  }

  const handleSavedForm = () => {
    setBuilderOpen(false)
    setEditingForm(null)
    showToast(editingForm ? 'Perubahan formulir berhasil disimpan.' : 'Formulir baru berhasil dibuat!', 'success')
    loadFormsAndCounts()
  }

  return (
    <div className="min-h-full bg-[#F9F7F7] p-4 sm:p-6 space-y-5">
      {/* Header Panel */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-extrabold text-slate-900">eBudiMulia Form</h1>
            <span
              className={`px-3 py-1 rounded-full text-[11px] font-extrabold ${
                isAdmin ? 'bg-[#0F3460] text-white' : 'bg-[#7AE582] text-[#0f172a]'
              }`}
            >
              {isAdmin ? 'Administrator (Semua Form)' : 'Portal Guru'}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Buat formulir, survei, angket, atau pendaftaran terintegrasi dengan data kelas, progres real-time, dan pengingat push notification.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          className="px-4 py-2.5 rounded-xl bg-[#1A1A2E] hover:bg-[#0F3460] text-white text-xs font-extrabold inline-flex items-center gap-2 transition-colors cursor-pointer"
        >
          <IconPlus className="w-4 h-4" />
          Buat Formulir Baru
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px] flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#F9F7F7] border border-slate-200">
          <IconSearch className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Cari judul formulir, deskripsi, slug, atau pembuat..."
            className="w-full text-xs font-semibold text-slate-900 bg-transparent focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5">
          {[
            { id: 'ALL', label: 'Semua' },
            { id: 'ACTIVE', label: 'Aktif' },
            { id: 'CLOSED', label: 'Ditutup' }
          ].map(pill => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                statusFilter === pill.id
                  ? 'bg-[#1A1A2E] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        {isAdmin && (
          <select
            value={creatorFilter}
            onChange={e => setCreatorFilter(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-[#F9F7F7] border border-slate-200 text-xs font-bold text-slate-800 focus:outline-none focus:border-[#0F3460]"
          >
            <option value="ALL">Semua Pembuat</option>
            {distinctCreators.map(name => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Form Cards Grid */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-sm font-bold text-slate-500">
          Memuat daftar formulir...
        </div>
      ) : filteredForms.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <IconForms className="w-6 h-6" />
          </div>
          <div className="text-sm font-extrabold text-slate-900">
            {forms.length === 0 ? 'Belum Ada Formulir' : 'Tidak Ada Formulir yang Cocok'}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {forms.length === 0
              ? 'Mulai buat formulir pertama Anda untuk mengumpulkan data, survei, atau konfirmasi dari Siswa, Orang Tua, maupun Guru.'
              : 'Coba ubah kata kunci pencarian atau filter status di atas.'}
          </p>
          {forms.length === 0 && (
            <button
              type="button"
              onClick={handleOpenCreate}
              className="px-4 py-2.5 rounded-xl bg-[#1A1A2E] hover:bg-[#0F3460] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <IconPlus className="w-4 h-4" />
              Buat Formulir Baru
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredForms.map(form => {
            const respCount = responseCounts[form.id] || 0
            const isExpired = form.deadline_at ? new Date(form.deadline_at).getTime() < Date.now() : false
            const isBusy = busyFormId === form.id
            const targetRoles = Array.isArray(form.target_roles) ? form.target_roles : []
            const targetKelas = Array.isArray(form.target_kelas) ? form.target_kelas : ['SEMUA']
            const kelasLabel =
              targetKelas.includes('SEMUA') || targetKelas.length === 0
                ? 'Semua Kelas'
                : targetKelas.length <= 3
                  ? `Kelas ${targetKelas.join(', ')}`
                  : `${targetKelas.length} Kelas`

            return (
              <div
                key={form.id}
                className="bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col"
              >
                {/* Color accent strip */}
                <div
                  className="h-2 w-full shrink-0"
                  style={{ backgroundColor: form.header_color || '#1A1A2E' }}
                />

                <div className="p-4 flex-1 flex flex-col gap-3">
                  {/* Top status & response count */}
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold ${
                        form.is_active
                          ? 'bg-[#7AE582] text-[#0f172a]'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {form.is_active ? 'Aktif' : 'Ditutup'}
                    </span>

                    <span className="px-2.5 py-1 rounded-full bg-[#1A1A2E] text-white text-[11px] font-extrabold">
                      {respCount} Respons
                    </span>
                  </div>

                  {/* Title & description */}
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 leading-snug line-clamp-2">
                      {form.judul}
                    </h3>
                    {stripRichHtml(form.deskripsi) && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                        {stripRichHtml(form.deskripsi)}
                      </p>
                    )}
                  </div>

                  {/* Creator Badge */}
                  <div className="px-3 py-2 rounded-xl bg-[#F9F7F7] border border-slate-200 flex items-center gap-2 text-[11px] font-bold text-slate-700">
                    <IconUser className="w-3.5 h-3.5 text-[#0F3460] shrink-0" />
                    <span className="truncate">
                      Dibuat oleh: <strong className="text-slate-900">{form.creator_nama || '-'}</strong> ({form.creator_role || 'Guru'})
                    </span>
                  </div>

                  {/* Target & Mode Badges */}
                  <div className="flex flex-wrap gap-1.5">
                    {targetRoles.map(role => (
                      <span
                        key={role}
                        className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <IconUsers className="w-3 h-3" />
                        {role}
                      </span>
                    ))}
                    {(targetRoles.includes('Siswa') || targetRoles.includes('Orang Tua')) && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                        {kelasLabel}
                      </span>
                    )}
                    {form.is_anonymous && (
                      <span className="px-2 py-0.5 rounded-md bg-[#1A1A2E] text-white text-[11px] font-bold inline-flex items-center gap-1">
                        <IconShieldLock className="w-3 h-3" />
                        Anonim
                      </span>
                    )}
                    {form.max_responses && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500 text-white text-[11px] font-bold">
                        Kuota {respCount}/{form.max_responses}
                      </span>
                    )}
                    {form.deadline_at && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 ${
                          isExpired ? 'bg-rose-600 text-white' : 'bg-slate-200 text-slate-800'
                        }`}
                      >
                        <IconCalendarTime className="w-3 h-3" />
                        {isExpired ? 'Lewat: ' : 'Deadline: '}
                        {formatShortDate(form.deadline_at)}
                      </span>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="mt-auto pt-3 border-t border-slate-200 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreviewForm(form)}
                      className="px-2.5 py-2 rounded-xl bg-[#7AE582] hover:bg-emerald-400 text-[#0f172a] text-[11px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <IconEye className="w-3.5 h-3.5" />
                      Pratinjau
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyLink(form)}
                      className="flex-1 min-w-[110px] px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <IconLink className="w-3.5 h-3.5" />
                      Bagikan Link
                    </button>
                    <button
                      type="button"
                      onClick={() => setAnalyticsForm(form)}
                      className="flex-1 min-w-[125px] px-2.5 py-2 rounded-xl bg-[#0F3460] hover:bg-[#1A1A2E] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <IconChartBar className="w-3.5 h-3.5" />
                      Analitik & Progres
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(form)}
                      disabled={isBusy}
                      className="px-2.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <IconEdit className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleActive(form)}
                      disabled={isBusy}
                      className="px-2.5 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {form.is_active ? (
                        <>
                          <IconLock className="w-3.5 h-3.5" />
                          Tutup
                        </>
                      ) : (
                        <>
                          <IconLockOpen className="w-3.5 h-3.5" />
                          Buka
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDuplicate(form)}
                      disabled={isBusy}
                      className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Duplikat formulir"
                    >
                      <IconCopy className="w-3.5 h-3.5" />
                      Duplikat
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(form)}
                      disabled={isBusy}
                      className="px-2.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Hapus formulir"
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

      {/* Modals */}
      <EbmFormBuilderModal
        isOpen={builderOpen}
        initialForm={editingForm}
        session={session}
        isAdmin={isAdmin}
        availableClasses={availableClasses}
        onClose={() => {
          setBuilderOpen(false)
          setEditingForm(null)
        }}
        onSaved={handleSavedForm}
      />

      {analyticsForm && (
        <EbmFormAnalyticsModal
          form={analyticsForm}
          onClose={() => setAnalyticsForm(null)}
        />
      )}

      {previewForm && (
        <EbmFormPreviewModal
          form={previewForm}
          onClose={() => setPreviewForm(null)}
        />
      )}

      {ConfirmModalComponent}
      {ToastComponent}
    </div>
  )
}
