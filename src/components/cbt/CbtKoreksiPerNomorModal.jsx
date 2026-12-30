import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../../supabaseClient'
import { renderFormattedMath } from './CbtSoalRenderer'
import { useToast } from '../../utils/useToast'

const TIPE_META = {
  pg: { label: 'Pilihan Ganda', needsManual: false },
  pg_kompleks: { label: 'PG Kompleks', needsManual: false },
  benar_salah: { label: 'Benar / Salah', needsManual: false },
  menjodohkan: { label: 'Menjodohkan', needsManual: false },
  isian: { label: 'Isian Singkat', needsManual: true },
  uraian: { label: 'Uraian (Essay)', needsManual: true }
}

const isAnswerFilled = (val) => {
  if (val === null || val === undefined) return false
  if (typeof val === 'string') {
    const trimmed = val.trim()
    return trimmed !== '' && trimmed !== '[]' && trimmed !== '{}'
  }
  if (Array.isArray(val)) return val.length > 0
  if (typeof val === 'object') return Object.keys(val).length > 0
  return true
}

const formatAnswerText = (val, tipe) => {
  if (!isAnswerFilled(val)) return null
  if (tipe === 'pg_kompleks') {
    try {
      const arr = Array.isArray(val) ? val : JSON.parse(val)
      if (Array.isArray(arr)) return arr.join(', ')
    } catch {
      return String(val)
    }
  }
  if (tipe === 'menjodohkan' && typeof val === 'object') {
    return JSON.stringify(val)
  }
  return String(val)
}

export default function CbtKoreksiPerNomorModal({ sesi, onClose, onSaved }) {
  const { showToast, ToastComponent } = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [soalList, setSoalList] = useState([])
  const [kunciMap, setKunciMap] = useState({})
  const [pesertaList, setPesertaList] = useState([])
  // Map `${peserta_id}::${soal_id}` -> jawaban row
  const [jawabanByKey, setJawabanByKey] = useState({})
  // Map peserta_id -> array of jawaban_id
  const [jawabanIdsByPeserta, setJawabanIdsByPeserta] = useState({})
  // Map jawaban_id -> penilaian row
  const [penilaianMap, setPenilaianMap] = useState({})

  // Selected question index
  const [selectedIdx, setSelectedIdx] = useState(0)
  // Filter
  const [onlyUngraded, setOnlyUngraded] = useState(false)
  const [searchStudent, setSearchStudent] = useState('')

  // Draft input state keyed by jawaban_id: { skor: string, catatan: string, dirty: boolean }
  const [drafts, setDrafts] = useState({})

  const fetchAllData = useCallback(async () => {
    if (!sesi?.id) return
    setLoading(true)
    try {
      let bankSoalId = sesi.bank_soal_id
      if (!bankSoalId) {
        const { data: sRow } = await supabase
          .from('cbt_sesi_ujian')
          .select('bank_soal_id')
          .eq('id', sesi.id)
          .single()
        bankSoalId = sRow?.bank_soal_id
      }

      if (!bankSoalId) {
        setSoalList([])
        setPesertaList([])
        return
      }

      // 1. Batch query: Soal + Peserta secara paralel
      const [soalRes, pesertaRes] = await Promise.all([
        supabase
          .from('cbt_soal')
          .select('id, nomor_urut, tipe_soal, pertanyaan, opsi, bobot')
          .eq('bank_soal_id', bankSoalId)
          .order('nomor_urut', { ascending: true }),
        supabase
          .from('cbt_peserta_ujian')
          .select('id, siswa_nisn, siswa_nama, kelas, status, waktu_selesai, nilai_akhir')
          .eq('sesi_id', sesi.id)
      ])

      if (soalRes.error) throw soalRes.error
      if (pesertaRes.error) throw pesertaRes.error

      const qList = soalRes.data || []
      const rawPeserta = (pesertaRes.data || []).filter(
        p => p.status === 'selesai' || !!p.waktu_selesai || p.status === 'sedang_mengerjakan'
      )

      // Enrich nama siswa yang kosong dalam 1 batch query
      const missingNisns = rawPeserta
        .filter(p => !p.siswa_nama || !p.kelas)
        .map(p => p.siswa_nisn)
        .filter(Boolean)

      const siswaLookup = {}
      const soalIds = qList.map(q => q.id)
      const pesertaIds = rawPeserta.map(p => p.id)

      // 2. Batch query paralel: kunci jawaban, siswa_lengkap (jika perlu), dan seluruh jawaban siswa
      const [kunciRes, siswaRes, jawabanRes] = await Promise.all([
        soalIds.length > 0
          ? supabase
              .from('cbt_soal_kunci')
              .select('soal_id, kunci_jawaban, pembahasan')
              .in('soal_id', soalIds)
          : Promise.resolve({ data: [] }),
        missingNisns.length > 0
          ? supabase
              .from('siswa_lengkap')
              .select('nisn, nama_lengkap, kelas')
              .in('nisn', missingNisns)
          : Promise.resolve({ data: [] }),
        pesertaIds.length > 0
          ? supabase
              .from('cbt_jawaban_siswa')
              .select('id, peserta_id, soal_id, jawaban_terpilih, is_ragu, waktu_jawab')
              .in('peserta_id', pesertaIds)
          : Promise.resolve({ data: [] })
      ])

      if (jawabanRes.error) throw jawabanRes.error

      ;(siswaRes.data || []).forEach(s => {
        siswaLookup[s.nisn] = s
      })

      const enrichedPeserta = rawPeserta
        .map(p => {
          const s = siswaLookup[p.siswa_nisn]
          return {
            ...p,
            siswa_nama: p.siswa_nama || s?.nama_lengkap || p.siswa_nisn,
            kelas: p.kelas || s?.kelas || '-'
          }
        })
        .sort((a, b) => (a.siswa_nama || '').localeCompare(b.siswa_nama || ''))

      const kMap = {}
      ;(kunciRes.data || []).forEach(k => {
        kMap[k.soal_id] = k
      })

      const jList = jawabanRes.data || []
      const jByKey = {}
      const jIdsByPeserta = {}
      const allJawabanIds = []

      jList.forEach(j => {
        jByKey[`${j.peserta_id}::${j.soal_id}`] = j
        if (!jIdsByPeserta[j.peserta_id]) jIdsByPeserta[j.peserta_id] = []
        jIdsByPeserta[j.peserta_id].push(j.id)
        allJawabanIds.push(j.id)
      })

      // 3. Batch query penilaian untuk semua jawaban_id sekaligus
      const penMap = {}
      if (allJawabanIds.length > 0) {
        const { data: penData, error: penErr } = await supabase
          .from('cbt_penilaian_jawaban')
          .select('id, jawaban_id, skor, is_correct, catatan_guru, dinilai_oleh')
          .in('jawaban_id', allJawabanIds)
        if (penErr) throw penErr
        ;(penData || []).forEach(pen => {
          penMap[pen.jawaban_id] = pen
        })
      }

      // Inisialisasi draft dari penilaianMap yang sudah ada
      const initialDrafts = {}
      jList.forEach(j => {
        const pen = penMap[j.id]
        initialDrafts[j.id] = {
          skor: pen?.skor !== null && pen?.skor !== undefined ? String(pen.skor) : '',
          catatan: pen?.catatan_guru || '',
          dirty: false
        }
      })

      setSoalList(qList)
      setKunciMap(kMap)
      setPesertaList(enrichedPeserta)
      setJawabanByKey(jByKey)
      setJawabanIdsByPeserta(jIdsByPeserta)
      setPenilaianMap(penMap)
      setDrafts(initialDrafts)

      // Pilih soal uraian/isian pertama secara default jika ada
      const firstManualIdx = qList.findIndex(q => q.tipe_soal === 'uraian' || q.tipe_soal === 'isian')
      setSelectedIdx(firstManualIdx >= 0 ? firstManualIdx : 0)
    } catch (err) {
      console.error('Gagal memuat data koreksi per nomor:', err)
      showToast('Gagal memuat data koreksi: ' + err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [sesi?.id, sesi?.bank_soal_id, showToast])

  useEffect(() => {
    fetchAllData()
  }, [fetchAllData])

  const totalBobotAll = useMemo(() => {
    return soalList.reduce((acc, q) => acc + Number(q.bobot || 1), 0)
  }, [soalList])

  const currentSoal = soalList[selectedIdx] || null

  // Hitung jumlah jawaban belum dinilai per soal
  const ungradedCountBySoal = useMemo(() => {
    const map = {}
    soalList.forEach(q => {
      let ungraded = 0
      pesertaList.forEach(p => {
        const j = jawabanByKey[`${p.id}::${q.id}`]
        if (j && isAnswerFilled(j.jawaban_terpilih)) {
          const pen = penilaianMap[j.id]
          if (!pen || pen.skor === null || pen.skor === undefined) {
            ungraded++
          }
        }
      })
      map[q.id] = ungraded
    })
    return map
  }, [soalList, pesertaList, jawabanByKey, penilaianMap])

  // Baris peserta untuk soal aktif
  const rowsForCurrentSoal = useMemo(() => {
    if (!currentSoal) return []
    const q = searchStudent.trim().toLowerCase()

    return pesertaList
      .map(p => {
        const j = jawabanByKey[`${p.id}::${currentSoal.id}`] || null
        const pen = j ? penilaianMap[j.id] || null : null
        const answered = j ? isAnswerFilled(j.jawaban_terpilih) : false
        const isGraded = Boolean(pen && pen.skor !== null && pen.skor !== undefined)
        const draft = j ? drafts[j.id] || { skor: '', catatan: '', dirty: false } : null

        return {
          peserta: p,
          jawaban: j,
          penilaian: pen,
          answered,
          isGraded,
          draft
        }
      })
      .filter(row => {
        if (onlyUngraded) {
          // Hanya tampilkan yang belum dinilai (dan sudah menjawab)
          if (!row.answered || row.isGraded) return false
        }
        if (q) {
          const matchNama = (row.peserta.siswa_nama || '').toLowerCase().includes(q)
          const matchKelas = (row.peserta.kelas || '').toLowerCase().includes(q)
          const matchNisn = (row.peserta.siswa_nisn || '').toLowerCase().includes(q)
          if (!matchNama && !matchKelas && !matchNisn) return false
        }
        return true
      })
  }, [currentSoal, pesertaList, jawabanByKey, penilaianMap, drafts, onlyUngraded, searchStudent])

  // Hitung berapa baris yang diubah (dirty) pada soal aktif
  const dirtyRowsCurrentSoal = useMemo(() => {
    if (!currentSoal) return []
    const list = []
    pesertaList.forEach(p => {
      const j = jawabanByKey[`${p.id}::${currentSoal.id}`]
      if (!j) return
      const d = drafts[j.id]
      if (d?.dirty) {
        list.push({ peserta: p, jawaban: j, draft: d })
      }
    })
    return list
  }, [currentSoal, pesertaList, jawabanByKey, drafts])

  const updateDraft = (jawabanId, patch) => {
    setDrafts(prev => ({
      ...prev,
      [jawabanId]: {
        skor: prev[jawabanId]?.skor ?? '',
        catatan: prev[jawabanId]?.catatan ?? '',
        ...patch,
        dirty: true
      }
    }))
  }

  const handleQuickScore = (jawabanId, scoreValue) => {
    const rounded = Math.round(Number(scoreValue) * 100) / 100
    updateDraft(jawabanId, { skor: String(rounded) })
  }

  const handleSaveScores = async () => {
    if (!currentSoal) return
    const maxBobot = Number(currentSoal.bobot || 1)

    // Ambil semua baris dirty untuk soal aktif
    const targets = dirtyRowsCurrentSoal
    if (targets.length === 0) {
      showToast('Tidak ada perubahan nilai pada soal ini untuk disimpan.', 'info')
      return
    }

    // Validasi skor 0..bobot
    const upsertPayloads = []
    for (const item of targets) {
      const rawScore = item.draft.skor === '' ? 0 : Number(item.draft.skor)
      if (isNaN(rawScore) || rawScore < 0 || rawScore > maxBobot) {
        showToast(
          `Skor untuk ${item.peserta.siswa_nama} harus di antara 0 dan ${maxBobot}.`,
          'error'
        )
        return
      }
      upsertPayloads.push({
        jawaban_id: item.jawaban.id,
        skor: Math.round(rawScore * 100) / 100,
        is_correct: rawScore >= maxBobot,
        dinilai_oleh: sesi?.guru_id || null,
        catatan_guru: item.draft.catatan?.trim() || 'Koreksi manual per nomor oleh guru'
      })
    }

    setSaving(true)
    try {
      // 1. Batch upsert cbt_penilaian_jawaban (sama persis dengan CbtDetailPengerjaanSiswaModal)
      const { error: penErr } = await supabase
        .from('cbt_penilaian_jawaban')
        .upsert(upsertPayloads, { onConflict: 'jawaban_id' })

      if (penErr) throw penErr

      // 2. Perbarui penilaianMap lokal
      const updatedPenMap = { ...penilaianMap }
      upsertPayloads.forEach(payload => {
        updatedPenMap[payload.jawaban_id] = {
          ...(updatedPenMap[payload.jawaban_id] || {}),
          ...payload
        }
      })

      // 3. Recompute nilai_akhir untuk semua peserta yang terdampak secara paralel
      const affectedPesertaIds = [...new Set(targets.map(t => t.peserta.id))]
      const newScoreByPeserta = {}

      await Promise.all(
        affectedPesertaIds.map(async (pId) => {
          const pJawabanIds = jawabanIdsByPeserta[pId] || []
          const newTotal = pJawabanIds.reduce((sum, jId) => {
            return sum + Number(updatedPenMap[jId]?.skor || 0)
          }, 0)
          const finalScore = Math.min(
            100,
            Math.round((newTotal / (totalBobotAll || 1)) * 10000) / 100
          )
          newScoreByPeserta[pId] = finalScore

          const { error: updErr } = await supabase
            .from('cbt_peserta_ujian')
            .update({ nilai_akhir: finalScore })
            .eq('id', pId)

          if (updErr) throw updErr
        })
      )

      // 4. Sync state lokal & reset dirty flag
      setPenilaianMap(updatedPenMap)
      setPesertaList(prev =>
        prev.map(p =>
          newScoreByPeserta[p.id] !== undefined
            ? { ...p, nilai_akhir: newScoreByPeserta[p.id] }
            : p
        )
      )
      setDrafts(prev => {
        const next = { ...prev }
        upsertPayloads.forEach(payload => {
          next[payload.jawaban_id] = {
            skor: String(payload.skor),
            catatan: payload.catatan_guru || '',
            dirty: false
          }
        })
        return next
      })

      showToast(
        `${upsertPayloads.length} nilai pada Soal #${currentSoal.nomor_urut || selectedIdx + 1} berhasil disimpan & nilai akhir diperbarui!`,
        'success'
      )
      onSaved?.()
    } catch (err) {
      console.error('Gagal menyimpan koreksi per nomor:', err)
      showToast('Gagal menyimpan nilai: ' + err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const maxBobot = Number(currentSoal?.bobot || 1)
  const halfBobot = Math.round((maxBobot / 2) * 100) / 100
  const currentKunci = currentSoal ? kunciMap[currentSoal.id] : null
  const currentMeta = currentSoal ? TIPE_META[currentSoal.tipe_soal] || { label: currentSoal.tipe_soal, needsManual: false } : null

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])

  return createPortal(
    <div className="fixed inset-0 z-[9999] bg-slate-950/60 cbt-fullpage-backdrop flex items-center justify-center p-3 sm:p-5">
      {ToastComponent}
      <div className="bg-[#F9F7F7] w-full max-w-6xl max-h-[94vh] rounded-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* TOP HEADER */}
        <div className="bg-white border-b border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-lg bg-[#1A1A2E] text-white text-[11px] font-extrabold uppercase tracking-wider">
                Koreksi Per Nomor
              </span>
              <span className="px-2.5 py-0.5 rounded-lg bg-[#0F3460] text-white text-[11px] font-extrabold">
                {sesi?.mapel || 'Mapel'}
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 truncate mt-1">
              {sesi?.judul || 'Sesi Ujian'}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedIdx(i => Math.max(0, i - 1))}
              disabled={selectedIdx <= 0 || loading}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-extrabold disabled:opacity-40 cursor-pointer"
            >
              ← Prev
            </button>
            <span className="px-3 py-2 rounded-xl bg-[#1A1A2E] text-white text-xs font-extrabold">
              Soal {soalList.length > 0 ? selectedIdx + 1 : 0} / {soalList.length}
            </span>
            <button
              type="button"
              onClick={() => setSelectedIdx(i => Math.min(soalList.length - 1, i + 1))}
              disabled={selectedIdx >= soalList.length - 1 || loading}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-extrabold disabled:opacity-40 cursor-pointer"
            >
              Next →
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 flex items-center justify-center font-extrabold text-sm cursor-pointer"
              title="Tutup"
            >
              ✕
            </button>
          </div>
        </div>

        {/* BODY */}
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
            <div className="w-8 h-8 border-4 border-slate-300 border-t-[#1A1A2E] rounded-full animate-spin" />
            <p className="text-xs font-bold">Memuat seluruh soal &amp; jawaban siswa...</p>
          </div>
        ) : soalList.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center py-20 text-slate-500">
            <p className="text-sm font-bold text-slate-700">Tidak ada butir soal ditemukan untuk sesi ini.</p>
          </div>
        ) : (
          <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
            {/* LEFT: QUESTION PICKER */}
            <div className="lg:col-span-3 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 p-4 overflow-y-auto max-h-48 lg:max-h-none space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                  Pilih Nomor Soal
                </span>
                <span className="text-[11px] font-bold text-slate-500">
                  {soalList.length} Butir
                </span>
              </div>
              <div className="text-[11px] text-slate-500 flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
                  Uraian/Isian
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#1A1A2E] inline-block" />
                  Aktif
                </span>
              </div>

              <div className="grid grid-cols-5 sm:grid-cols-8 lg:grid-cols-4 gap-2">
                {soalList.map((q, idx) => {
                  const isActive = idx === selectedIdx
                  const isManual = q.tipe_soal === 'uraian' || q.tipe_soal === 'isian'
                  const ungraded = ungradedCountBySoal[q.id] || 0

                  let cls = 'bg-slate-100 text-slate-800 border-slate-200 hover:bg-slate-200'
                  if (isActive) {
                    cls = 'bg-[#1A1A2E] text-white border-[#1A1A2E]'
                  } else if (isManual) {
                    cls = 'bg-amber-500 text-slate-950 border-amber-600 hover:bg-amber-600'
                  }

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setSelectedIdx(idx)}
                      className={`relative h-11 rounded-xl border font-extrabold text-xs flex flex-col items-center justify-center transition-colors cursor-pointer ${cls}`}
                      title={`Soal ${q.nomor_urut || idx + 1} (${TIPE_META[q.tipe_soal]?.label || q.tipe_soal})`}
                    >
                      <span>{q.nomor_urut || idx + 1}</span>
                      {isManual && (
                        <span className={`text-[9px] font-black leading-none mt-0.5 ${isActive ? 'text-[#7AE582]' : 'text-slate-900'}`}>
                          {q.tipe_soal === 'uraian' ? 'UR' : 'IS'}
                        </span>
                      )}
                      {ungraded > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center">
                          {ungraded}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* RIGHT: QUESTION DETAIL + STUDENT ANSWERS TABLE */}
            <div className="lg:col-span-9 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                {/* Question Card */}
                {currentSoal && (
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-1 rounded-lg bg-[#1A1A2E] text-white text-xs font-extrabold">
                          Soal #{currentSoal.nomor_urut || selectedIdx + 1}
                        </span>
                        <span
                          className={`px-2.5 py-1 rounded-lg text-xs font-extrabold ${
                            currentMeta?.needsManual
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-slate-100 text-slate-800 border border-slate-200'
                          }`}
                        >
                          {currentMeta?.label}
                        </span>
                        {currentMeta?.needsManual && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">
                            Perlu Koreksi Manual
                          </span>
                        )}
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-[#7AE582] text-[#0f172a] text-xs font-extrabold">
                        Bobot Maks: {maxBobot}
                      </span>
                    </div>

                    <div
                      className="text-sm text-slate-900 leading-relaxed"
                      dangerouslySetInnerHTML={{ __html: renderFormattedMath(currentSoal.pertanyaan) }}
                    />

                    {currentKunci?.kunci_jawaban && (
                      <div className="bg-slate-50 border border-slate-200 border-l-4 border-l-emerald-600 rounded-xl p-3 text-xs">
                        <span className="font-extrabold text-slate-900">Kunci / Pedoman Jawaban: </span>
                        <span className="font-semibold text-slate-800 whitespace-pre-wrap">
                          {currentKunci.kunci_jawaban}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Filter & Search Bar */}
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setOnlyUngraded(prev => !prev)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer border ${
                        onlyUngraded
                          ? 'bg-amber-500 text-slate-950 border-amber-600'
                          : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      {onlyUngraded ? '✓ Filter: Belum Dinilai' : 'Filter: Belum Dinilai'}
                      {' '}({currentSoal ? ungradedCountBySoal[currentSoal.id] || 0 : 0})
                    </button>
                    <span className="text-xs font-bold text-slate-500">
                      Menampilkan {rowsForCurrentSoal.length} dari {pesertaList.length} siswa
                    </span>
                  </div>

                  <input
                    type="text"
                    value={searchStudent}
                    onChange={(e) => setSearchStudent(e.target.value)}
                    placeholder="Cari nama / kelas siswa..."
                    className="w-full sm:w-60 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:border-slate-900"
                  />
                </div>

                {/* Flat Table / List All Students */}
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  {rowsForCurrentSoal.length === 0 ? (
                    <div className="p-10 text-center text-xs font-bold text-slate-500">
                      {onlyUngraded
                        ? 'Semua jawaban siswa pada nomor soal ini sudah dinilai.'
                        : 'Belum ada peserta yang cocok dengan filter.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200">
                      {rowsForCurrentSoal.map((row, rIdx) => {
                        const jId = row.jawaban?.id
                        const formattedAns = row.jawaban
                          ? formatAnswerText(row.jawaban.jawaban_terpilih, currentSoal.tipe_soal)
                          : null

                        return (
                          <div
                            key={row.peserta.id}
                            className={`p-4 grid grid-cols-1 md:grid-cols-12 gap-4 items-start ${
                              row.draft?.dirty ? 'bg-slate-50' : 'bg-white'
                            }`}
                          >
                            {/* Student Info (3 cols) */}
                            <div className="md:col-span-3 space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-extrabold text-slate-500">
                                  {rIdx + 1}.
                                </span>
                                <span className="text-xs font-extrabold text-slate-900">
                                  {row.peserta.siswa_nama}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-extrabold text-slate-700">
                                  {row.peserta.kelas}
                                </span>
                                {!row.answered ? (
                                  <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-700 text-[10px] font-extrabold">
                                    Tidak Dijawab
                                  </span>
                                ) : row.isGraded ? (
                                  <span className="px-2 py-0.5 rounded-md bg-[#7AE582] text-[#0f172a] text-[10px] font-extrabold">
                                    Dinilai: {row.penilaian.skor}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 text-[10px] font-extrabold">
                                    Belum Dinilai
                                  </span>
                                )}
                                {row.draft?.dirty && (
                                  <span className="px-2 py-0.5 rounded-md bg-[#0F3460] text-white text-[10px] font-extrabold">
                                    Diubah
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Answer Text (4 cols) */}
                            <div className="md:col-span-4">
                              <div className="text-[11px] font-bold text-slate-500 mb-1">
                                Jawaban Siswa:
                              </div>
                              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 whitespace-pre-wrap break-words min-h-[48px] leading-relaxed">
                                {formattedAns || (
                                  <span className="text-slate-400 italic">Tidak ada jawaban.</span>
                                )}
                              </div>
                            </div>

                            {/* Score Input, Quick Buttons & Note (5 cols) */}
                            <div className="md:col-span-5 space-y-2">
                              {jId ? (
                                <>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="number"
                                        min="0"
                                        max={maxBobot}
                                        step="0.1"
                                        value={row.draft?.skor ?? ''}
                                        onChange={(e) => updateDraft(jId, { skor: e.target.value })}
                                        placeholder="0"
                                        className="w-20 px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-extrabold text-center text-slate-900 focus:outline-none focus:border-slate-900"
                                      />
                                      <span className="text-xs font-bold text-slate-500">
                                        / {maxBobot}
                                      </span>
                                    </div>

                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleQuickScore(jId, maxBobot)}
                                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer"
                                      >
                                        Penuh
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleQuickScore(jId, halfBobot)}
                                        className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-[11px] font-extrabold cursor-pointer"
                                      >
                                        Setengah
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleQuickScore(jId, 0)}
                                        className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-extrabold cursor-pointer"
                                      >
                                        0
                                      </button>
                                    </div>
                                  </div>

                                  <input
                                    type="text"
                                    value={row.draft?.catatan ?? ''}
                                    onChange={(e) => updateDraft(jId, { catatan: e.target.value })}
                                    placeholder="Catatan guru (opsional)..."
                                    className="w-full px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-slate-900"
                                  />
                                </>
                              ) : (
                                <div className="text-xs text-slate-400 italic py-2">
                                  Siswa belum memiliki baris jawaban untuk soal ini (skor otomatis 0).
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* STICKY FOOTER SAVE BAR */}
              <div className="bg-white border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="text-xs font-bold text-slate-600">
                  {dirtyRowsCurrentSoal.length > 0 ? (
                    <span className="text-slate-900">
                      {dirtyRowsCurrentSoal.length} perubahan belum disimpan pada Soal #{currentSoal?.nomor_urut || selectedIdx + 1}
                    </span>
                  ) : (
                    <span>Semua perubahan pada soal ini sudah tersimpan.</span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-extrabold cursor-pointer"
                  >
                    Tutup
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveScores}
                    disabled={saving || dirtyRowsCurrentSoal.length === 0}
                    className="px-5 py-2 rounded-xl bg-[#1A1A2E] hover:bg-[#0F3460] text-white text-xs font-extrabold disabled:opacity-40 cursor-pointer"
                  >
                    {saving ? 'Menyimpan...' : `Simpan Nilai (${dirtyRowsCurrentSoal.length})`}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
