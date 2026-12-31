import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../supabaseClient'

function formatDeadlineShort(iso) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    })
  } catch (_) {
    return ''
  }
}

export default function EbmFormDashboardCard({ role, respondentKey, kelas = '' }) {
  const navigate = useNavigate()
  const [pendingForms, setPendingForms] = useState([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (!role || !respondentKey) {
      setPendingForms([])
      setLoaded(true)
      return
    }

    let mounted = true
    const cleanRole = String(role).trim()
    const cleanKey = String(respondentKey).trim()
    const cleanKelasNorm = String(kelas || '').trim().toUpperCase()

    const loadPendingForms = async () => {
      try {
        const [formsRes, respRes] = await Promise.all([
          supabase
            .from('ebm_forms')
            .select(
              'id, slug, judul, header_color, creator_nama, target_roles, target_kelas, deadline_at, is_anonymous'
            )
            .eq('is_active', true)
            .eq('show_on_dashboard', true)
            .order('created_at', { ascending: false }),
          supabase
            .from('ebm_form_responses')
            .select('form_id')
            .eq('respondent_role', cleanRole)
            .eq('respondent_key', cleanKey)
        ])

        if (!mounted) return

        // Jika tabel belum dibuat atau query gagal, diam-diam sembunyikan kartu tanpa crash
        if (formsRes.error || !Array.isArray(formsRes.data)) {
          setPendingForms([])
          setLoaded(true)
          return
        }

        const submittedIds = new Set(
          Array.isArray(respRes.data) ? respRes.data.map((r) => r.form_id) : []
        )

        const nowMs = Date.now()
        const eligible = formsRes.data.filter((f) => {
          if (!f || !f.id || !f.slug) return false
          if (submittedIds.has(f.id)) return false

          const targetRoles = Array.isArray(f.target_roles) ? f.target_roles : []
          if (!targetRoles.includes(cleanRole)) return false

          if (cleanRole === 'Siswa' || cleanRole === 'Orang Tua') {
            const targetKelas = Array.isArray(f.target_kelas) ? f.target_kelas : ['SEMUA']
            const allowsAll =
              targetKelas.length === 0 ||
              targetKelas.some((k) => String(k).trim().toUpperCase() === 'SEMUA')
            if (!allowsAll) {
              const matched =
                cleanKelasNorm !== '' &&
                targetKelas.some((k) => String(k).trim().toUpperCase() === cleanKelasNorm)
              if (!matched) return false
            }
          }

          if (f.deadline_at && new Date(f.deadline_at).getTime() <= nowMs) {
            return false
          }

          return true
        })

        setPendingForms(eligible)
      } catch (_) {
        if (mounted) setPendingForms([])
      } finally {
        if (mounted) setLoaded(true)
      }
    }

    loadPendingForms()
    return () => {
      mounted = false
    }
  }, [role, respondentKey, kelas])

  if (!loaded || pendingForms.length === 0) {
    return null
  }

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#0F3460] text-white text-[11px] font-bold tracking-wide">
            eBudiMulia Form
          </span>
          <h3 className="text-sm sm:text-base font-bold text-[#1A1A2E]">
            Formulir Perlu Diisi
          </h3>
        </div>
        <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-[#7AE582] text-[#0f172a] text-xs font-bold">
          {pendingForms.length} Belum Diisi
        </span>
      </div>

      <div className="space-y-2.5">
        {pendingForms.map((form) => {
          const deadlineMs = form.deadline_at ? new Date(form.deadline_at).getTime() : null
          const isUrgent = deadlineMs !== null && deadlineMs - Date.now() <= 24 * 60 * 60 * 1000
          const accent = form.header_color || '#1A1A2E'

          return (
            <div
              key={form.id}
              className="bg-[#F9F7F7] border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <span
                  className="w-2.5 h-10 rounded-full shrink-0 mt-0.5"
                  style={{ backgroundColor: accent }}
                />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-bold text-[#1A1A2E] leading-snug break-words">
                    {form.judul}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-slate-600 font-medium">
                      Oleh {form.creator_nama || 'Sekolah'}
                    </span>
                    {form.is_anonymous && (
                      <span className="px-2 py-0.5 rounded bg-[#1A1A2E] text-white font-semibold">
                        Anonim
                      </span>
                    )}
                    {form.deadline_at && (
                      <span
                        className={`px-2 py-0.5 rounded font-bold ${
                          isUrgent
                            ? 'bg-rose-600 text-white'
                            : 'bg-amber-500 text-white'
                        }`}
                      >
                        Batas: {formatDeadlineShort(form.deadline_at)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => navigate(`/form/${form.slug}`)}
                className="shrink-0 w-full sm:w-auto px-4 py-2 rounded-xl bg-[#1A1A2E] text-white text-xs font-bold hover:bg-[#0F3460] text-center"
              >
                Isi Formulir →
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
