import { useState, useEffect, useCallback, useMemo } from 'react'
import { supabase } from '../supabaseClient'
import { getTodayWIB } from '../utils/dateUtils'
import { MOOD_OPTIONS } from '../utils/zonaSeruUtils'

export default function BKMoodRadarCard() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [tableMissing, setTableMissing] = useState(false)
  const [expanded, setExpanded] = useState(true)

  const todayStr = getTodayWIB()

  const fetchMoodRadar = useCallback(async () => {
    setLoading(true)
    try {
      const startDateObj = new Date(`${todayStr}T00:00:00`)
      startDateObj.setDate(startDateObj.getDate() - 6)
      const sevenDaysAgo = startDateObj.toISOString().slice(0, 10)

      const { data, error } = await supabase
        .from('siswa_mood_harian')
        .select('nisn, nama_siswa, kelas, tanggal, mood')
        .gte('tanggal', sevenDaysAgo)
        .order('tanggal', { ascending: false })
        .limit(1000)

      if (error) {
        if (error.code === '42P01' || String(error.message || '').includes('siswa_mood_harian')) {
          setTableMissing(true)
          setRows([])
          return
        }
        throw error
      }
      setTableMissing(false)
      setRows(data || [])
    } catch {
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [todayStr])

  useEffect(() => {
    fetchMoodRadar()
  }, [fetchMoodRadar])

  const todayCounts = useMemo(() => {
    const counts = { semangat: 0, santai: 0, capek: 0, butuh_cerita: 0, total: 0 }
    rows.forEach(r => {
      if (r.tanggal === todayStr && counts[r.mood] !== undefined) {
        counts[r.mood] += 1
        counts.total += 1
      }
    })
    return counts
  }, [rows, todayStr])

  // Siswa yang klik "Butuh Cerita" hari ini atau >= 2x dalam 7 hari terakhir
  const needAttentionList = useMemo(() => {
    const map = new Map()
    rows.forEach(r => {
      if (r.mood !== 'butuh_cerita') return
      const existing = map.get(r.nisn) || {
        nisn: r.nisn,
        nama_siswa: r.nama_siswa,
        kelas: r.kelas,
        count7d: 0,
        today: false,
        lastDate: r.tanggal,
      }
      existing.count7d += 1
      if (r.tanggal === todayStr) existing.today = true
      if (r.tanggal > existing.lastDate) existing.lastDate = r.tanggal
      map.set(r.nisn, existing)
    })
    return Array.from(map.values())
      .filter(item => item.today || item.count7d >= 2)
      .sort((a, b) => (b.today ? 1 : 0) - (a.today ? 1 : 0) || b.count7d - a.count7d)
  }, [rows, todayStr])

  if (tableMissing) return null

  return (
    <div className="bg-white border border-slate-200 border-l-4 border-l-[#1A1A2E] rounded-2xl overflow-hidden">
      <div className="px-5 py-3.5 bg-white border-b border-slate-100 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            style={{ backgroundColor: '#1A1A2E', color: '#7AE582' }}
            className="w-8 h-8 rounded-xl flex items-center justify-center text-sm font-black shrink-0"
          >
            🫂
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-extrabold text-slate-900 leading-tight">
                Radar Mood Pagi Siswa
              </h3>
              {needAttentionList.length > 0 && (
                <span
                  style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                  className="px-2 py-0.5 rounded-md text-[10px] font-extrabold"
                >
                  {needAttentionList.length} Butuh Cerita
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Ringkasan check-in hari ini ({todayCounts.total} siswa) &amp; radar lembut 7 hari terakhir
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={fetchMoodRadar}
            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setExpanded(e => !e)}
            className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
          >
            {expanded ? 'Sembunyikan' : 'Tampilkan'}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 sm:p-5 space-y-4">
          {loading ? (
            <p className="text-xs text-slate-400">Memuat data mood siswa...</p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {MOOD_OPTIONS.map(m => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        style={{ backgroundColor: m.bg, color: m.fg }}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-base shrink-0"
                      >
                        {m.emoji}
                      </span>
                      <span className="text-xs font-bold text-slate-700 truncate">{m.label}</span>
                    </div>
                    <span className="text-base font-black text-slate-900 tabular-nums shrink-0">
                      {todayCounts[m.id] || 0}
                    </span>
                  </div>
                ))}
              </div>

              {needAttentionList.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                    Sinyal Lembut — Siswa Memilih &ldquo;Butuh Cerita&rdquo;
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {needAttentionList.map(st => (
                      <div
                        key={st.nisn}
                        className="p-3 rounded-xl bg-white border border-slate-200 border-l-4 border-l-[#E94560] flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-slate-900 truncate">
                            {st.nama_siswa}{' '}
                            {st.kelas && <span className="font-bold text-slate-500">({st.kelas})</span>}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {st.count7d}× dalam 7 hari terakhir • Terakhir {st.lastDate}
                          </p>
                        </div>
                        {st.today && (
                          <span
                            style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                            className="px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0"
                          >
                            Hari Ini
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Belum ada siswa yang memilih &ldquo;Butuh Cerita&rdquo; hari ini atau berulang dalam 7 hari terakhir.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
