import React, { useState, useMemo } from 'react'
import { supabase } from '../supabaseClient'
import { useThemeMode } from './ThemeModeToggle'

/**
 * Modal Katrol Nilai Adil per Kolom Nilai (TP / PSTS / PSAS) + Persistent Undo
 * - Menyimpan snapshot nilai asli pertama di tabel `nilai_katrol_backup`
 * - 3 metode adil: Proporsional Linear (Min-Max), Kurva Akar Kuadrat, Tambah Poin Rata
 * - Live preview sebelum diterapkan & 1-klik Undo kapan saja
 */
export default function KatrolNilaiModal({
  komponen,
  kelas,
  students,
  currentScores = {},
  existingBackup = null,
  kkm = 75,
  activeTaId = null,
  semesterId = null,
  guruId = null,
  onClose,
  onApplied,
  onUndone
}) {
  const { isDark } = useThemeMode()

  // Jika sudah pernah dikatrol, hitung dari nilai asli pada backup agar tidak menumpuk (double-katrol)
  const baseScores = useMemo(() => {
    const out = {}
    const backupScores = existingBackup?.original_scores || null
    ;(students || []).forEach(s => {
      const nisn = String(s.nisn)
      if (backupScores && backupScores[nisn] !== undefined && backupScores[nisn] !== null && backupScores[nisn] !== '') {
        out[nisn] = Number(backupScores[nisn])
      } else {
        const v = currentScores[nisn]
        if (v !== undefined && v !== null && v !== '' && !Number.isNaN(Number(v))) {
          out[nisn] = Number(v)
        }
      }
    })
    return out
  }, [students, currentScores, existingBackup])

  const statsAsli = useMemo(() => {
    const vals = Object.values(baseScores).filter(v => typeof v === 'number' && !Number.isNaN(v))
    if (vals.length === 0) return { count: 0, min: 0, max: 0, avg: 0, tuntas: 0 }
    const min = Math.min(...vals)
    const max = Math.max(...vals)
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length
    const tuntas = vals.filter(v => v >= kkm).length
    return { count: vals.length, min, max, avg: +avg.toFixed(1), tuntas }
  }, [baseScores, kkm])

  const [metode, setMetode] = useState(existingBackup?.metode || 'linear')
  const [targetMin, setTargetMin] = useState(() => {
    if (existingBackup?.params?.targetMin !== undefined) return Number(existingBackup.params.targetMin)
    return Number(kkm) || 75
  })
  const [targetMax, setTargetMax] = useState(() => {
    if (existingBackup?.params?.targetMax !== undefined) return Number(existingBackup.params.targetMax)
    return Math.min(100, Math.max(statsAsli.max || 95, 95))
  })
  const [plusPoin, setPlusPoin] = useState(() => {
    if (existingBackup?.params?.plusPoin !== undefined) return Number(existingBackup.params.plusPoin)
    return 10
  })
  const [neverLower, setNeverLower] = useState(true)
  const [processing, setProcessing] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  // Hitung preview nilai baru untuk setiap siswa
  const previewRows = useMemo(() => {
    const minA = statsAsli.min
    const maxA = statsAsli.max
    const tMin = Math.max(0, Math.min(100, Number(targetMin) || 0))
    const tMax = Math.max(tMin, Math.min(100, Number(targetMax) || 100))
    const pAdd = Math.max(0, Math.min(100, Number(plusPoin) || 0))

    return (students || []).map(s => {
      const nisn = String(s.nisn)
      const orig = baseScores[nisn]
      if (orig === undefined) {
        return { nisn, nama: s.nama_lengkap, orig: null, next: null, delta: null }
      }

      let rawNext = orig
      if (metode === 'linear') {
        if (maxA === minA) {
          rawNext = tMin
        } else {
          rawNext = tMin + ((orig - minA) / (maxA - minA)) * (tMax - tMin)
        }
      } else if (metode === 'sqrt') {
        rawNext = Math.sqrt(Math.max(0, orig)) * 10
      } else if (metode === 'plus') {
        rawNext = orig + pAdd
      }

      let rounded = Math.round(rawNext)
      if (neverLower && rounded < orig) rounded = Math.round(orig)
      rounded = Math.max(0, Math.min(100, rounded))

      return {
        nisn,
        nama: s.nama_lengkap,
        orig,
        next: rounded,
        delta: rounded - orig
      }
    })
  }, [students, baseScores, statsAsli, metode, targetMin, targetMax, plusPoin, neverLower])

  const statsBaru = useMemo(() => {
    const vals = previewRows.map(r => r.next).filter(v => v !== null)
    if (vals.length === 0) return { count: 0, min: 0, max: 0, avg: 0, tuntas: 0 }
    const min = Math.min(...vals)
    const max = Math.max(...vals)
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length
    const tuntas = vals.filter(v => v >= kkm).length
    return { count: vals.length, min, max, avg: +avg.toFixed(1), tuntas }
  }, [previewRows, kkm])

  const handleApplyKatrol = async () => {
    if (processing || statsAsli.count === 0) return
    setProcessing(true)
    setErrorMsg('')

    try {
      const params =
        metode === 'linear'
          ? { targetMin: Number(targetMin), targetMax: Number(targetMax), neverLower }
          : metode === 'plus'
            ? { plusPoin: Number(plusPoin), neverLower }
            : { neverLower }

      // 1. Simpan/pertahankan backup nilai asli PERTAMA di `nilai_katrol_backup`
      const originalSnapshot = existingBackup?.original_scores || baseScores
      const backupPayload = {
        tahun_ajaran_id: activeTaId || null,
        semester_id: semesterId,
        komponen_id: komponen.id,
        kelas,
        metode,
        params,
        original_scores: originalSnapshot,
        updated_by: guruId || null
      }

      const { data: savedBackup, error: backupErr } = await supabase
        .from('nilai_katrol_backup')
        .upsert(backupPayload, { onConflict: 'komponen_id,kelas' })
        .select('*')
        .single()

      if (backupErr) {
        if (backupErr.code === '42P01' || String(backupErr.message || '').includes('nilai_katrol_backup')) {
          throw new Error('Tabel nilai_katrol_backup belum dibuat di Supabase. Silakan jalankan file SQL CREATE_NILAI_KATROL_BACKUP_20261209.sql terlebih dahulu.')
        }
        throw backupErr
      }

      // 2. Batch upsert nilai hasil katrol ke `nilai_siswa`
      const upserts = previewRows
        .filter(r => r.next !== null)
        .map(r => ({
          komponen_id: komponen.id,
          siswa_nisn: r.nisn,
          nilai: r.next,
          updated_at: new Date().toISOString()
        }))

      const { error: nilaiErr } = await supabase
        .from('nilai_siswa')
        .upsert(upserts, { onConflict: 'komponen_id,siswa_nisn' })

      if (nilaiErr) throw nilaiErr

      const newScoreMap = { ...currentScores }
      upserts.forEach(u => { newScoreMap[u.siswa_nisn] = u.nilai })

      onApplied?.(komponen.id, newScoreMap, savedBackup)
      onClose?.()
    } catch (err) {
      console.error('[KatrolNilai] Apply error:', err)
      setErrorMsg(err?.message || 'Gagal menerapkan katrol nilai.')
    } finally {
      setProcessing(false)
    }
  }

  const handleUndoKatrol = async () => {
    if (processing || !existingBackup) return
    setProcessing(true)
    setErrorMsg('')

    try {
      const origScores = existingBackup.original_scores || {}
      const restoreUpserts = Object.entries(origScores)
        .filter(([, v]) => v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v)))
        .map(([nisn, v]) => ({
          komponen_id: komponen.id,
          siswa_nisn: String(nisn),
          nilai: Number(v),
          updated_at: new Date().toISOString()
        }))

      if (restoreUpserts.length > 0) {
        const { error: nilaiErr } = await supabase
          .from('nilai_siswa')
          .upsert(restoreUpserts, { onConflict: 'komponen_id,siswa_nisn' })
        if (nilaiErr) throw nilaiErr
      }

      const { error: delErr } = await supabase
        .from('nilai_katrol_backup')
        .delete()
        .eq('komponen_id', komponen.id)
        .eq('kelas', kelas)
      if (delErr) throw delErr

      const restoredMap = { ...currentScores }
      restoreUpserts.forEach(u => { restoredMap[u.siswa_nisn] = u.nilai })

      onUndone?.(komponen.id, restoredMap)
      onClose?.()
    } catch (err) {
      console.error('[KatrolNilai] Undo error:', err)
      setErrorMsg(err?.message || 'Gagal mengembalikan nilai asli.')
    } finally {
      setProcessing(false)
    }
  }

  const bgModal = isDark ? 'bg-[#0F172A] text-slate-100 border-slate-700' : 'bg-white text-slate-900 border-slate-200'
  const bgCard = isDark ? 'bg-[#1E293B] border-slate-700' : 'bg-slate-50 border-slate-200'

  return (
    <div
      className="fixed inset-0 z-[320] flex items-center justify-center bg-slate-950/65 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className={`w-full max-w-2xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${bgModal}`}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#0F3460] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-extrabold truncate">
                Katrol Nilai Adil — {komponen.bab_nama} ({komponen.nama})
              </h3>
              <span className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-black">
                Kelas {kelas}
              </span>
              {existingBackup && (
                <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-black uppercase">
                  Terkatrol
                </span>
              )}
            </div>
            <p className="text-[11px] text-sky-200 mt-0.5">
              {existingBackup
                ? 'Nilai asli tersimpan aman di server. Anda bisa ubah parameter katrol atau klik Undo kapan saja.'
                : 'Nilai asli akan otomatis di-backup sebelum dikatrol sehingga bisa di-Undo 100% kapan saja.'}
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
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {statsAsli.count === 0 ? (
            <div className={`p-6 rounded-xl border text-center text-sm font-semibold text-slate-500 ${bgCard}`}>
              Belum ada siswa yang memiliki nilai pada kolom ini di Kelas {kelas}.
            </div>
          ) : (
            <>
              {/* Metode Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: 'linear', title: 'Proporsional (Min–Max)', desc: 'Paling adil, urutan peringkat terjaga' },
                  { id: 'sqrt', title: 'Kurva Akar (√N × 10)', desc: 'Angkat nilai rendah lebih besar' },
                  { id: 'plus', title: 'Tambah Poin (+X)', desc: 'Tambah poin seragam (maks 100)' }
                ].map(opt => {
                  const active = metode === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMetode(opt.id)}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#0F3460] border-[#0F3460] text-white'
                          : isDark
                            ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                            : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-extrabold">{opt.title}</div>
                      <div className={`text-[10.5px] mt-0.5 ${active ? 'text-sky-200' : 'text-slate-400'}`}>
                        {opt.desc}
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* Parameter Controls */}
              <div className={`p-3.5 rounded-xl border space-y-3 ${bgCard}`}>
                {metode === 'linear' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold mb-1">Target Nilai Terendah (Min)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={targetMin}
                        onChange={e => setTargetMin(e.target.value)}
                        className={`w-full px-3 py-1.5 rounded-lg border text-sm font-black outline-none ${isDark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold mb-1">Target Nilai Tertinggi (Max)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={targetMax}
                        onChange={e => setTargetMax(e.target.value)}
                        className={`w-full px-3 py-1.5 rounded-lg border text-sm font-black outline-none ${isDark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                      />
                    </div>
                  </div>
                )}

                {metode === 'sqrt' && (
                  <div className="text-xs font-semibold text-slate-500 dark:text-slate-300">
                    Rumus: <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">√(Nilai Asli) × 10</span> — contoh: 49 → 70, 64 → 80, 81 → 90, 100 → 100.
                  </div>
                )}

                {metode === 'plus' && (
                  <div className="max-w-xs">
                    <label className="block text-[11px] font-bold mb-1">Tambah Poin (+)</label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={plusPoin}
                      onChange={e => setPlusPoin(e.target.value)}
                      className={`w-full px-3 py-1.5 rounded-lg border text-sm font-black outline-none ${isDark ? 'bg-slate-900 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-900'}`}
                    />
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs font-bold cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={neverLower}
                    onChange={e => setNeverLower(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#0F3460]"
                  />
                  <span>Jangan turunkan nilai siswa yang aslinya sudah lebih tinggi dari hasil katrol</span>
                </label>
              </div>

              {/* Before vs After KPI Strip */}
              <div className="grid grid-cols-3 gap-2">
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Rata-rata Kelas</div>
                  <div className="text-xs sm:text-sm font-black mt-0.5">
                    <span className="text-slate-400">{statsAsli.avg}</span>
                    <span className="mx-1.5 text-slate-400">→</span>
                    <span className="text-emerald-600 dark:text-emerald-400">{statsBaru.avg}</span>
                  </div>
                </div>
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Tuntas ≥ KKM ({kkm})</div>
                  <div className="text-xs sm:text-sm font-black mt-0.5">
                    <span className="text-slate-400">{statsAsli.tuntas}/{statsAsli.count}</span>
                    <span className="mx-1.5 text-slate-400">→</span>
                    <span className="text-emerald-600 dark:text-emerald-400">{statsBaru.tuntas}/{statsBaru.count}</span>
                  </div>
                </div>
                <div className={`p-2.5 rounded-xl border text-center ${bgCard}`}>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Rentang (Min–Max)</div>
                  <div className="text-xs sm:text-sm font-black mt-0.5">
                    <span className="text-slate-400">{statsAsli.min}–{statsAsli.max}</span>
                    <span className="mx-1 text-slate-400">→</span>
                    <span className="text-indigo-600 dark:text-indigo-400">{statsBaru.min}–{statsBaru.max}</span>
                  </div>
                </div>
              </div>

              {/* Preview Table */}
              <div className={`rounded-xl border overflow-hidden ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                <div className="max-h-60 overflow-y-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-[#0F3460] text-white text-[11px] uppercase font-extrabold">
                        <th className="px-2.5 py-2 text-center w-10">No</th>
                        <th className="px-3 py-2 text-left">Nama Siswa</th>
                        <th className="px-2.5 py-2 text-center w-20">Asli</th>
                        <th className="px-2.5 py-2 text-center w-24">Hasil Katrol</th>
                        <th className="px-2.5 py-2 text-center w-20">Selisih</th>
                      </tr>
                    </thead>
                    <tbody className={isDark ? 'divide-y divide-slate-800' : 'divide-y divide-slate-200'}>
                      {previewRows.map((r, idx) => (
                        <tr key={r.nisn} className={isDark ? (idx % 2 === 1 ? 'bg-slate-800/50' : 'bg-[#0F172A]') : (idx % 2 === 1 ? 'bg-slate-50' : 'bg-white')}>
                          <td className="px-2.5 py-1.5 text-center text-slate-400 font-semibold">{idx + 1}</td>
                          <td className="px-3 py-1.5 font-bold truncate max-w-[220px]">{r.nama}</td>
                          <td className={`px-2.5 py-1.5 text-center font-bold ${r.orig !== null && r.orig < kkm ? 'text-rose-500' : 'text-slate-500'}`}>
                            {r.orig ?? '—'}
                          </td>
                          <td className={`px-2.5 py-1.5 text-center font-black ${r.next === null ? 'text-slate-400' : r.next >= kkm ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600'}`}>
                            {r.next ?? '—'}
                          </td>
                          <td className={`px-2.5 py-1.5 text-center font-extrabold ${r.delta === null ? 'text-slate-400' : r.delta > 0 ? 'text-emerald-600' : r.delta < 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                            {r.delta === null ? '—' : r.delta > 0 ? `+${r.delta}` : String(r.delta)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/50 text-xs font-bold text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className={`px-5 py-3 border-t flex flex-wrap items-center justify-between gap-2 shrink-0 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
          <div>
            {existingBackup && (
              <button
                type="button"
                onClick={handleUndoKatrol}
                disabled={processing}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 text-xs font-extrabold cursor-pointer transition-colors"
              >
                {processing ? 'Memproses...' : '↩ Kembalikan Nilai Asli (Undo)'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={processing}
              className={`px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer ${isDark ? 'border-slate-600 text-slate-200 hover:bg-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-100'}`}
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleApplyKatrol}
              disabled={processing || statsAsli.count === 0}
              className="px-4 py-2 rounded-xl bg-[#0F3460] hover:bg-[#16457A] disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer transition-colors"
            >
              {processing ? 'Menyimpan...' : existingBackup ? 'Terapkan Katrol Ulang' : 'Terapkan Katrol'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
