import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../supabaseClient'
import { getTodayWIB } from '../utils/dateUtils'
import {
  AGENDA_JENIS_BY_ID,
  AGENDA_JENIS_OPTIONS,
  getDaysDiffFromTodayWIB,
  getOffsetDateWIB,
  formatAgendaFullDate,
  buildAgendaHeadline,
  getCountdownMeta,
} from '../utils/agendaKelasUtils'

/**
 * Kartu Pengingat Ringkas di Beranda Siswa & Orang Tua.
 * Otomatis hanya tampil bila ada Tugas / PR / Ulangan pada Hari Ini (0), Besok (H-1), atau 2 Hari Lagi (H-2)
 * yang belum dicentang selesai oleh siswa.
 */
export default function InfoTugasBerandaCard({
  studentData,
  isOrangTua = false,
  enabled = true,
  onOpenInfoTugas,
}) {
  const kelas = studentData?.kelas ? String(studentData.kelas).trim() : ''
  const nisn = studentData?.nisn ? String(studentData.nisn).trim() : ''

  const [urgentItems, setUrgentItems] = useState([])
  const [doneIds, setDoneIds] = useState(() => new Set())
  const [togglingId, setTogglingId] = useState(null)

  const fetchUrgent = useCallback(async () => {
    if (!enabled || !kelas) {
      setUrgentItems([])
      return
    }
    try {
      const todayStr = getTodayWIB()
      const maxDateStr = getOffsetDateWIB(2) // Hari Ini, Besok (H-1), 2 Hari Lagi (H-2)

      const [agendaRes, doneRes] = await Promise.all([
        supabase
          .from('agenda_kelas')
          .select('id, jenis, mapel, tanggal, judul, catatan')
          .ilike('kelas', kelas)
          .gte('tanggal', todayStr)
          .lte('tanggal', maxDateStr)
          .order('tanggal', { ascending: true })
          .limit(12),
        nisn
          ? supabase
              .from('agenda_kelas_selesai')
              .select('agenda_id')
              .eq('siswa_nisn', nisn)
              .then(r => r)
              .catch(() => ({ data: [] }))
          : Promise.resolve({ data: [] }),
      ])

      if (agendaRes.error) {
        setUrgentItems([])
        return
      }

      const nextDone = new Set((doneRes?.data || []).map(d => d.agenda_id))
      setDoneIds(nextDone)

      const pending = (agendaRes.data || []).filter(item => !nextDone.has(item.id))
      setUrgentItems(pending)
    } catch {
      setUrgentItems([])
    }
  }, [enabled, kelas, nisn])

  useEffect(() => {
    fetchUrgent()
  }, [fetchUrgent])

  const handleQuickDone = async (e, item) => {
    e.stopPropagation()
    if (isOrangTua || !nisn || togglingId) return
    setTogglingId(item.id)
    try {
      const { error } = await supabase
        .from('agenda_kelas_selesai')
        .upsert(
          { agenda_id: item.id, siswa_nisn: nisn, completed_at: new Date().toISOString() },
          { onConflict: 'agenda_id,siswa_nisn' }
        )
      if (!error) {
        setDoneIds(prev => new Set(prev).add(item.id))
        setUrgentItems(prev => prev.filter(x => x.id !== item.id))
      }
    } finally {
      setTogglingId(null)
    }
  }

  if (!enabled || urgentItems.length === 0) return null

  const hasTodayOrTomorrow = urgentItems.some(x => getDaysDiffFromTodayWIB(x.tanggal) <= 1)

  return (
    <div
      style={{
        borderLeftColor: hasTodayOrTomorrow ? '#E94560' : '#FF9248',
      }}
      className="bg-white border border-slate-200 border-l-4 rounded-2xl p-4 sm:p-5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            style={
              hasTodayOrTomorrow
                ? { backgroundColor: '#E94560', color: '#F9F7F7' }
                : { backgroundColor: '#FF9248', color: '#0F172A' }
            }
            className="px-2.5 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider"
          >
            {hasTodayOrTomorrow ? '⏰ Pengingat Dekat' : '📚 Pengingat H-2'}
          </span>
          <h3 className="text-sm font-extrabold text-slate-900">
            {isOrangTua
              ? `Tugas & Ulangan Anak (${urgentItems.length})`
              : `Tugas & Ulangan Terdekat (${urgentItems.length})`}
          </h3>
        </div>

        <button
          type="button"
          onClick={() => onOpenInfoTugas?.()}
          style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
          className="px-3 py-1.5 rounded-xl text-[11px] font-extrabold hover:opacity-90 cursor-pointer shrink-0"
        >
          Lihat Semua →
        </button>
      </div>

      <div className="space-y-2">
        {urgentItems.slice(0, 3).map(item => {
          const jMeta = AGENDA_JENIS_BY_ID[item.jenis] || AGENDA_JENIS_OPTIONS[0]
          const cd = getCountdownMeta(item.tanggal, doneIds.has(item.id))
          return (
            <div
              key={item.id}
              onClick={() => onOpenInfoTugas?.()}
              className="p-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-start justify-between gap-2.5 cursor-pointer transition-colors"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    style={{ backgroundColor: jMeta.bg, color: jMeta.fg }}
                    className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase"
                  >
                    {jMeta.icon} {jMeta.shortLabel}
                  </span>
                  <span
                    style={{ backgroundColor: cd.bg, color: cd.fg }}
                    className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase"
                  >
                    {cd.label}
                  </span>
                </div>
                <p className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">
                  {buildAgendaHeadline(item)}
                </p>
                <p className="text-[11px] font-semibold text-slate-600">
                  {formatAgendaFullDate(item.tanggal)}
                  {item.catatan && item.catatan.trim() ? ` • ${item.catatan.trim()}` : ''}
                </p>
              </div>

              {!isOrangTua && nisn && (
                <button
                  type="button"
                  disabled={togglingId === item.id}
                  onClick={(e) => handleQuickDone(e, item)}
                  title="Tandai sudah selesai agar tidak diingatkan lagi"
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-2.5 py-1.5 rounded-lg text-[10px] font-black hover:opacity-90 cursor-pointer shrink-0 disabled:opacity-50"
                >
                  ✓ Selesai
                </button>
              )}
            </div>
          )
        })}
        {urgentItems.length > 3 && (
          <p className="text-[11px] font-bold text-slate-500 text-center pt-0.5">
            +{urgentItems.length - 3} info tugas/ulangan lainnya di menu Jadwal Pelajaran
          </p>
        )}
      </div>
    </div>
  )
}
