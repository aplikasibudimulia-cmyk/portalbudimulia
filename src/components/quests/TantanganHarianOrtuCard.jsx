import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../supabaseClient'

const STORAGE_KEY = 'ebm_ortu_tantangan_open_v1'

export default function TantanganHarianOrtuCard({ studentData }) {
  const nisn = studentData?.nisn ? String(studentData.nisn).trim() : ''
  const namaAnak = studentData?.nama_lengkap || studentData?.nama || 'Ananda'

  const [isOpen, setIsOpen] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true'
    } catch {
      return false
    }
  })
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  const toggleOpen = () => {
    setIsOpen((prev) => {
      const next = !prev
      try {
        localStorage.setItem(STORAGE_KEY, String(next))
      } catch {}
      return next
    })
  }

  const fetchProgress = useCallback(async () => {
    if (!nisn) return
    setLoading(true)
    try {
      const { data: res, error } = await supabase.rpc('fn_quest_get_student_dashboard', {
        p_nisn: nisn,
      })
      if (!error && res) {
        setData(res)
      }
    } catch {
      // Abaikan secara senyap jika migrasi SQL belum dijalankan
    } finally {
      setLoading(false)
    }
  }, [nisn])

  useEffect(() => {
    fetchProgress()
  }, [fetchProgress])

  if (loading || !data || !data.enabled || data?.settings?.parent_panel_enabled === false) {
    return null
  }

  const settings = data.settings || {}
  const presensi = data.presensi || {}
  const quiz = data.quiz || {}
  const todayQuiz = quiz.today || {}
  const points = data.points || {}
  const claimable = Array.isArray(data.claimable) ? data.claimable : []
  const cutoffLabel = data?.student?.early_bird_cutoff || settings.early_bird_cutoff || '06:40'

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header Panel dengan Tombol Lihat / Tutup */}
      <div className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-base font-black shrink-0"
          >
            🎯
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 leading-tight">
                Progres Tantangan Harian Ananda
              </h3>
              {claimable.length > 0 && (
                <span
                  style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                  className="px-2 py-0.5 rounded-md text-[10px] font-extrabold"
                >
                  {claimable.length} Belum Diklaim
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 truncate">
              Streak Presensi {presensi.current_streak || 0} hari &bull; Pejuang Pagi {presensi.early_bird_count || 0}× bulan ini &bull; +{points.total_claimed_ta || 0} poin
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleOpen}
          style={isOpen ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
          className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold transition-colors cursor-pointer shrink-0 ${
            isOpen ? '' : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200'
          }`}
        >
          {isOpen ? 'Tutup ▲' : 'Lihat ▼'}
        </button>
      </div>

      {/* Isi Detail (Hanya tampil saat dibuka oleh Orang Tua) */}
      {isOpen && (
        <div className="px-4 sm:px-5 pb-4 pt-2 border-t border-slate-100 space-y-3 bg-slate-50">
          {claimable.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
              🎁 {namaAnak} memiliki <strong>{claimable.length} hadiah poin tantangan</strong> yang sudah tercapai namun belum diklik <strong>Klaim</strong> di akun siswa.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {settings.streak_enabled && (
              <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                <p className="text-[11px] font-bold text-slate-500">🔥 Streak Presensi</p>
                <p className="text-lg font-black text-slate-900 mt-0.5">
                  {presensi.current_streak || 0} Hari
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  ❄️ Pelindung Freeze: <strong>{presensi.freeze_stock || 0}/{presensi.freeze_max_stock || 2}</strong>
                </p>
              </div>
            )}

            {settings.early_bird_enabled && (
              <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                <p className="text-[11px] font-bold text-slate-500">
                  🌅 Pejuang Pagi (&le; {cutoffLabel} WIB)
                </p>
                <p className="text-lg font-black text-emerald-700 mt-0.5">
                  {presensi.early_bird_count || 0}× Bulan Ini
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {presensi.today_early_bird
                    ? '✓ Tercapai hari ini'
                    : presensi.today_valid_presensi
                    ? `Presensi hari ini pukul ${presensi.today_waktu || '-'}`
                    : 'Belum presensi pagi ini'}
                </p>
              </div>
            )}

            {settings.quiz_enabled && (
              <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                <p className="text-[11px] font-bold text-slate-500">⚡ Kuis Kilat 30 Detik</p>
                <p className="text-sm font-black text-slate-900 mt-1">
                  {todayQuiz.state === 'correct'
                    ? '✓ Dijawab Benar Hari Ini'
                    : todayQuiz.state === 'wrong' || todayQuiz.state === 'timeout'
                    ? 'Sudah Dikerjakan Hari Ini'
                    : todayQuiz.state === 'ready'
                    ? `Belum Dikerjakan (s/d ${settings.quiz_close_time || '18:00'} WIB)`
                    : todayQuiz.state === 'closed_18'
                    ? 'Lewat Batas 18:00 WIB'
                    : 'Hari Libur / Non-Efektif'}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Minggu ini: <strong>{quiz.week_correct_count || 0}/{quiz.week_effective_count || 0}</strong> hari efektif benar
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1">
            <span>
              Poin Tantangan Diklaim: <strong>Minggu ini {points.weekly_claimed || 0}/{points.weekly_cap || 10}</strong> &bull; <strong>Bulan ini {points.monthly_claimed || 0}/{points.monthly_cap || 30}</strong>
            </span>
            <span>Total TA Ini: <strong className="text-emerald-700">+{points.total_claimed_ta || 0} poin</strong></span>
          </div>
        </div>
      )}
    </div>
  )
}
