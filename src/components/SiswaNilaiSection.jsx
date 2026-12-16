import React, { useState, useEffect } from 'react'
import { supabase } from '../supabaseClient'
import { getSemesterAktif } from '../utils/semesterUtils'
import { METODE_BOBOT_KOMPONEN, parseBobotKomponen, parsePresisiDesimal, hitungBobotKomponen, roundNilaiAkhir, isKarakterKomponen } from '../utils/nilaiAkhirKomponen'

export default function SiswaNilaiSection({ studentData }) {
  const [semesters, setSemesters] = useState([])
  const [selectedSemesterId, setSelectedSemesterId] = useState(null)
  
  const [mapels, setMapels] = useState([])
  const [komponens, setKomponens] = useState([])
  const [grades, setGrades] = useState([])
  const [configs, setConfigs] = useState({})
  const [masterNilaiAkhir, setMasterNilaiAkhir] = useState({ metode: 'rata_rata', includeKarakter: false, bobot: parseBobotKomponen({}), showNilaiAkhir: false })
  
  const [loading, setLoading] = useState(true)
  const [expandedMapels, setExpandedMapels] = useState({})
  const [expandedBabs, setExpandedBabs] = useState({})
  const [expandedTps, setExpandedTps] = useState({})
  const [selectedMapelId, setSelectedMapelId] = useState('')

  const toggleMapel = (mapelId) => {
    setExpandedMapels(prev => ({
      ...prev,
      [mapelId]: !prev[mapelId]
    }))
  }

  const toggleTp = (tpId) => {
    setExpandedTps(prev => ({
      ...prev,
      [tpId]: !prev[tpId]
    }))
  }
  
  const toggleBab = (babKey) => {
    setExpandedBabs(prev => ({
      ...prev,
      [babKey]: !prev[babKey]
    }))
  }

  useEffect(() => {
    if (studentData) {
      fetchSemesters()
    }
  }, [studentData])

  const fetchSemesters = async () => {
    const { data, error } = await supabase
      .from('semester')
      .select('*')
      .order('tanggal_mulai', { ascending: false })

    if (data && data.length > 0) {
      setSemesters(data)
      const aktif = getSemesterAktif(data)
      if (aktif) {
        setSelectedSemesterId(aktif.id)
      } else {
        setSelectedSemesterId(data[0].id)
      }
    } else {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (selectedSemesterId && studentData?.nisn) {
      fetchAllData()
    }
  }, [selectedSemesterId, studentData])

  const fetchAllData = async () => {
    setLoading(true)
    
    // 1. Fetch all mapels
    const { data: mapelsData } = await supabase.from('mata_pelajaran').select('*').order('nama')
    
    // 2. Fetch all komponen for the active semester
    const { data: kompData } = await supabase.from('nilai_komponen')
      .select('id, nama, bab_nama, mata_pelajaran_id, target_kelas, is_nilai_visible, urutan, deskripsi, instruksi, lampiran_urls')
      .eq('semester_id', selectedSemesterId)
      .order('urutan')
      
    // Filter komponen for this student's exact class (e.g. 9A, 9B).
    const studentKelas = (studentData.kelas || '').trim().toUpperCase()
    const validKomps = (kompData || []).filter(k => {
      if (!k.target_kelas || k.target_kelas.length === 0) return true;
      return k.target_kelas.some(c => String(c || '').trim().toUpperCase() === studentKelas)
    })
    
    // 3. Fetch student's grades
    const { data: gradeData } = await supabase.from('nilai_siswa')
      .select('*')
      .eq('siswa_nisn', studentData.nisn)

    // 4. Standar metode nilai akhir & kunci visibilitas dari Admin (default terkunci = false)
    let showNilaiAkhir = false
    let metode = 'rata_rata'
    let includeKarakter = false
    let bobot = parseBobotKomponen({})
    let presisi = parsePresisiDesimal({})
    try {
      const { data: setts } = await supabase.from('pengaturan_sekolah')
        .select('setting_key, setting_value')
        .in('setting_key', ['metode_hitung_nilai_akhir', 'include_karakter_nilai_akhir', 'bobot_nilai_akhir_bab', 'bobot_nilai_akhir_psts', 'bobot_nilai_akhir_psas', 'desimal_nilai_akhir_bab', 'desimal_nilai_akhir', 'show_nilai_akhir_siswa_ortu'])
      const smap = {}
      ;(setts || []).forEach(s => { smap[s.setting_key] = s.setting_value })
      metode = smap.metode_hitung_nilai_akhir || 'rata_rata'
      includeKarakter = smap.include_karakter_nilai_akhir === 'true'
      bobot = parseBobotKomponen(smap)
      presisi = parsePresisiDesimal(smap)
      showNilaiAkhir = smap.show_nilai_akhir_siswa_ortu === 'true'
    } catch (e) {
      console.warn('Gagal memuat pengaturan nilai akhir:', e)
    }

    // 5. Fetch config akhir hanya jika Admin membuka kunci Nilai Akhir
    const configMap = {}
    if (showNilaiAkhir) {
      const { data: configData } = await supabase.from('nilai_akhir_config')
        .select('*')
        .eq('semester_id', selectedSemesterId)
        .eq('kelas', studentData.kelas)
      if (configData) {
        configData.forEach(c => {
          configMap[c.mata_pelajaran_id] = c
        })
      }
    }

    setMasterNilaiAkhir({ metode, includeKarakter, bobot, presisi, showNilaiAkhir })
    setMapels(mapelsData || [])
    setKomponens(validKomps)
    setGrades(gradeData || [])
    setConfigs(configMap)
    setLoading(false)
  }

  
  const getPredikat = (nilai) => {
    if (nilai === null || isNaN(nilai)) return '-';
    if (nilai >= 90) return 'A';
    if (nilai >= 80) return 'B';
    if (nilai >= 70) return 'C';
    if (nilai >= 60) return 'D';
    return 'E';
  }



  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden animate-fade-in flex flex-col" style={{ maxHeight: 'calc(100vh - 120px)' }}>
      <div className="p-3.5 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0 bg-white z-10 sticky top-0">
        <div className="hidden">
          <h2 className="text-base font-bold text-slate-800">Nilai Saya</h2>
          <p className="text-xs text-slate-500 mt-0.5">Daftar nilai mata pelajaran Anda per semester.</p>
        </div>
        
        <div className="grid grid-cols-2 sm:flex sm:flex-row gap-2 w-full sm:w-auto shrink-0">
          <select 
            value={selectedMapelId} 
            onChange={e => setSelectedMapelId(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-[#0F3460]/30 outline-none w-full sm:w-auto bg-white text-slate-800"
          >
            <option value="">Semua Mapel</option>
            {mapels.filter(m => komponens.some(k => k.mata_pelajaran_id === m.id && k.is_nilai_visible)).map(m => (
              <option key={m.id} value={m.id}>{m.nama}</option>
            ))}
          </select>
          
          {semesters.length > 0 && (
            <select 
              value={selectedSemesterId || ''} 
              onChange={e => setSelectedSemesterId(e.target.value)}
              className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-[#0F3460]/30 outline-none w-full sm:w-auto bg-slate-50 text-slate-800"
            >
              {semesters.map(sem => (
                <option key={sem.id} value={sem.id}>Semester {sem.nomor}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="p-3.5 sm:p-6 bg-slate-50 overflow-y-auto flex-1">
        {loading ? (
          <div className="flex justify-center items-center py-12">
            <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
          </div>
        ) : semesters.length === 0 ? (
          <div className="text-center py-10 bg-white rounded-xl border border-slate-100 shadow-sm">
            <p className="text-slate-500">Belum ada data semester.</p>
          </div>
        ) : mapels.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-xl border border-slate-100 shadow-sm">
            <p className="text-slate-500">Belum ada mata pelajaran terdaftar.</p>
          </div>
        ) : (
          <div className="space-y-4 w-full">
            {mapels.filter(m => {
                // Apply dropdown filter if selected
                if (selectedMapelId && m.id !== selectedMapelId) return false
                // Only show mapel if it has at least one visible komponen for this student's class
                return komponens.some(k => k.mata_pelajaran_id === m.id && k.is_nilai_visible)
              }).map(mapel => {
              // Only show komponen that are visible to students
              const mKomps = komponens.filter(k => k.mata_pelajaran_id === mapel.id && k.is_nilai_visible)
              
              // Only show Babs that have at least one visible TP
              const uniqueBabs = [...new Set(mKomps.map(k => k.bab_nama || 'Tanpa Bab'))].sort((a,b) => {
                const isPstsA = a.toUpperCase().includes('PSTS');
                const isPstsB = b.toUpperCase().includes('PSTS');
                const isPsasA = a.toUpperCase().includes('PSAS') || a.toUpperCase().includes('PSAT');
                const isPsasB = b.toUpperCase().includes('PSAS') || b.toUpperCase().includes('PSAT');
            
                if (isPstsA && !isPstsB) return isPsasB ? -1 : 1;
                if (isPstsB && !isPstsA) return isPsasA ? 1 : -1;
                if (isPsasA && !isPsasB) return 1;
                if (isPsasB && !isPsasA) return -1;
                
                const matchA = a.match(/\d+/);
                const matchB = b.match(/\d+/);
                if (matchA && matchB) {
                  return parseInt(matchA[0]) - parseInt(matchB[0]);
                }
                return a.localeCompare(b);
              });
              const hasKomponen = mKomps.length > 0
              // Mapel is now always expanded
              
              // Group by Bab (only visible TPs)
              const babs = {}
              mKomps.forEach(k => {
                const bName = k.bab_nama || 'Tanpa Bab'
                if (!babs[bName]) babs[bName] = []
                const gradeRow = grades.find(g => g.komponen_id === k.id)
                babs[bName].push({
                  komponen: k,
                  nilai: gradeRow ? gradeRow.nilai : null
                })
              })
              
              let mapelAvgStr = null
              let mapelPred = null

              if (masterNilaiAkhir.showNilaiAkhir) {
                const config = configs[mapel.id] || { metode_hitung: 'rata_rata', bobot_detail: {} }
                const babAveragesMap = {}
                Object.keys(babs).forEach(bab => {
                  const items = babs[bab].filter(i =>
                    i.komponen.is_nilai_visible &&
                    i.nilai !== null &&
                    i.nilai !== undefined &&
                    (masterNilaiAkhir.includeKarakter || !isKarakterKomponen(i.komponen.nama, i.komponen.deskripsi))
                  )
                  if (items.length > 0) {
                    const metodeBab = items[0].komponen.metode_hitung || 'rata_rata'
                    let tBobot = 0, tNilai = 0
                    items.forEach(i => {
                      if (metodeBab === 'bobot_manual') {
                        tNilai += (i.nilai * (i.komponen.bobot || 1))
                        tBobot += (i.komponen.bobot || 1)
                      } else {
                        tNilai += i.nilai
                        tBobot += 1
                      }
                    })
                    if (tBobot > 0) babAveragesMap[bab] = (tNilai / tBobot)
                  }
                })

                const babList = Object.keys(babAveragesMap)
                if (babList.length > 0) {
                  let finalRaw = null
                  if (masterNilaiAkhir.metode === METODE_BOBOT_KOMPONEN) {
                    const babRata = babList.map(bab => ({ bab, rata: babAveragesMap[bab] }))
                    finalRaw = hitungBobotKomponen(babRata, masterNilaiAkhir.bobot, masterNilaiAkhir.presisi).akhirRaw
                  } else if (masterNilaiAkhir.metode === 'bobot_manual') {
                    let tNilai = 0, tBobot = 0
                    babList.forEach(bab => {
                      const bobot = Number(config.bobot_detail?.[bab] || 0)
                      tNilai += babAveragesMap[bab] * bobot
                      tBobot += bobot
                    })
                    if (tBobot > 0) finalRaw = tNilai / tBobot
                  } else {
                    finalRaw = babList.reduce((acc, bab) => acc + babAveragesMap[bab], 0) / babList.length
                  }
                  const rounded = roundNilaiAkhir(finalRaw, masterNilaiAkhir.presisi?.akhir ?? 0)
                  if (rounded !== null) {
                    mapelAvgStr = String(rounded)
                    mapelPred = getPredikat(rounded)
                  }
                }
              }

              const isMapelExpanded = !!expandedMapels[mapel.id];

              return (
                <div key={mapel.id} className="border border-slate-200 bg-white rounded-2xl overflow-hidden">
                  <button 
                    onClick={() => toggleMapel(mapel.id)}
                    className="w-full flex flex-col sm:flex-row sm:items-center justify-between px-4 py-3.5 border-b border-slate-100 bg-white hover:bg-slate-50 transition-colors gap-3 text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                        className="w-9 h-9 rounded-[11px] flex items-center justify-center font-extrabold text-sm shrink-0"
                      >
                        {mapel.nama.charAt(0)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-bold text-sm sm:text-base text-slate-900 leading-snug">{mapel.nama}</h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {hasKomponen ? `${Object.keys(babs).length} Bab Tersedia` : 'Belum ada bab/materi'}
                        </p>
                      </div>
                      <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-transform duration-300 sm:hidden ${isMapelExpanded ? 'bg-slate-900 text-white rotate-180' : 'bg-slate-100 text-slate-500'}`}>
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                      </div>
                    </div>
                    
                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                      {masterNilaiAkhir.showNilaiAkhir && mapelAvgStr && (
                        <div className="flex items-center justify-between sm:justify-start gap-3 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200/80 w-full sm:w-auto">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Nilai Akhir</span>
                            <span className="font-extrabold text-base sm:text-lg text-[#0F3460] leading-none">{mapelAvgStr}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Predikat</span>
                            <span
                              style={
                                mapelPred === 'A' || mapelPred === 'B'
                                  ? { backgroundColor: '#7AE582', color: '#0F172A' }
                                  : mapelPred === 'C'
                                  ? { backgroundColor: '#FFD166', color: '#0F172A' }
                                  : { backgroundColor: '#E94560', color: '#F9F7F7' }
                              }
                              className="w-6 h-6 rounded-lg font-extrabold text-xs flex items-center justify-center leading-none"
                            >
                              {mapelPred}
                            </span>
                          </div>
                        </div>
                      )}
                      <div className={`hidden sm:flex w-7 h-7 rounded-full items-center justify-center shrink-0 transition-transform duration-300 ${isMapelExpanded ? 'bg-slate-900 text-white rotate-180' : 'bg-slate-100 text-slate-500'}`}>
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                      </div>
                    </div>
                  </button>
                  
                  {isMapelExpanded && (
                    <div className="p-3.5 sm:p-5 bg-white animate-fade-in">
                    {!hasKomponen ? (
                      <div className="text-center py-6 bg-slate-50 rounded-xl border border-slate-100">
                        <p className="text-xs text-slate-500 font-medium">Mata pelajaran ini belum memiliki materi/bab untuk semester ini.</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                          {uniqueBabs.map(bab => {
                            const babKey = `${mapel.id}_${bab}`;
                            const isBabExpanded = expandedBabs[babKey];
                            return (
                            <div key={bab} className="border border-slate-200 rounded-xl overflow-hidden">
                              <button 
                                onClick={() => toggleBab(babKey)}
                                className="w-full bg-slate-50 hover:bg-slate-100 transition-colors px-3.5 py-2.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left"
                              >
                                <div className="flex items-center gap-2.5">
                                  <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-transform duration-300 ${isBabExpanded ? 'bg-slate-900 text-white rotate-180' : 'bg-white text-slate-400 border border-slate-200'}`}>
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                                  </div>
                                  <h4 className="font-bold text-xs sm:text-sm text-slate-800">{bab}</h4>
                                </div>
                                {(() => {
                                  const items = babs[bab].filter(i =>
                    i.komponen.is_nilai_visible &&
                    i.nilai !== null &&
                    i.nilai !== undefined &&
                    (masterNilaiAkhir.includeKarakter || !isKarakterKomponen(i.komponen.nama, i.komponen.deskripsi))
                  );
                                  if (items.length === 0) return null;
                                  
                                  const metode = items[0].komponen.metode_hitung || 'rata_rata'
                                  let tBobot = 0, tNilai = 0
                                  items.forEach(i => {
                                    if (metode === 'bobot_manual') {
                                      tNilai += (i.nilai * (i.komponen.bobot || 1))
                                      tBobot += (i.komponen.bobot || 1)
                                    } else {
                                      tNilai += i.nilai
                                      tBobot += 1
                                    }
                                  })
                                  const avg = (tNilai / tBobot).toFixed(1);
                                  const pred = getPredikat(parseFloat(avg));
                                  return (
                                    <div className="flex items-center justify-between sm:justify-start gap-3 bg-white px-3 py-1.5 rounded-lg border border-slate-200 shrink-0 w-full sm:w-auto">
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Rata-rata</span>
                                        <span className="font-extrabold text-sm text-[#0F3460] leading-none">{avg}</span>
                                      </div>
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Predikat</span>
                                        <span
                                          style={
                                            pred === 'A' || pred === 'B'
                                              ? { backgroundColor: '#7AE582', color: '#0F172A' }
                                              : pred === 'C'
                                              ? { backgroundColor: '#FFD166', color: '#0F172A' }
                                              : { backgroundColor: '#E94560', color: '#F9F7F7' }
                                          }
                                          className="w-5 h-5 rounded-md font-extrabold text-[11px] flex items-center justify-center leading-none"
                                        >
                                          {pred}
                                        </span>
                                      </div>
                                    </div>
                                  )
                                })()}
                              </button>
                              
                              {isBabExpanded && (
                              <div className="divide-y divide-slate-100 bg-white animate-fade-in">
                                {(() => {
                                  const visibleTPs = babs[bab].filter(i => i.komponen.is_nilai_visible).sort((a,b) => {
                                    const namaA = (a.komponen.nama || '').toUpperCase().trim();
                                    const namaB = (b.komponen.nama || '').toUpperCase().trim();
                                    const isKarA = namaA.includes('KARAKTER') || namaA === 'NK' || namaA.startsWith('NK ') || namaA.startsWith('N. KARAKTER');
                                    const isKarB = namaB.includes('KARAKTER') || namaB === 'NK' || namaB.startsWith('NK ') || namaB.startsWith('N. KARAKTER');
                                    if (isKarA && !isKarB) return 1;
                                    if (!isKarA && isKarB) return -1;
                                    if (isKarA && isKarB) return (a.komponen.urutan || 0) - (b.komponen.urutan || 0);

                                    const matchA = (a.komponen.nama || '').match(/^TP\s*(\d+)/i);
                                    const matchB = (b.komponen.nama || '').match(/^TP\s*(\d+)/i);
                                    if (matchA && matchB) {
                                      const diff = parseInt(matchA[1], 10) - parseInt(matchB[1], 10);
                                      if (diff !== 0) return diff;
                                    }
                                    return (a.komponen.urutan || 0) - (b.komponen.urutan || 0);
                                  });
                                  if (visibleTPs.length === 0) {
                                    return (
                                      <div className="px-5 py-6 text-center text-slate-500 text-sm">
                                        Materi/Nilai untuk bab ini belum dipublikasikan oleh Guru.
                                      </div>
                                    )
                                  }
                                  return visibleTPs.map((item, idx) => {
                                    const tpId = item.komponen.id || idx;
                                    const isTpExpanded = expandedTps[tpId];
                                    const hasExtraInfo = item.komponen.instruksi || (item.komponen.lampiran_urls && item.komponen.lampiran_urls.length > 0);
                                    
                                    return (
                                    <div key={tpId} className="flex flex-col border-b border-slate-100 last:border-0 hover:bg-slate-50 transition-colors">
                                      <div 
                                        className={`flex items-center justify-between gap-3 px-3.5 sm:px-5 py-3 ${hasExtraInfo ? 'cursor-pointer' : ''}`}
                                        onClick={() => hasExtraInfo && toggleTp(tpId)}
                                      >
                                        <div className="flex flex-col flex-1 min-w-0">
                                          <div className="flex items-center gap-1.5">
                                            <span className="font-bold text-xs sm:text-sm text-slate-900 leading-tight">{item.komponen.nama}</span>
                                            {hasExtraInfo && (
                                              <span
                                                style={{ backgroundColor: '#0F3460', color: '#F9F7F7' }}
                                                className="text-[9px] font-bold px-1.5 py-0.5 rounded-full inline-flex items-center gap-0.5"
                                              >
                                                Info
                                              </span>
                                            )}
                                          </div>
                                          {item.komponen.deskripsi && (
                                            <span className="text-[11px] sm:text-xs text-slate-500 leading-snug mt-0.5">{item.komponen.deskripsi}</span>
                                          )}
                                        </div>
                                        <div className="shrink-0 flex items-center gap-2">
                                          {item.nilai !== null && item.nilai !== undefined ? (
                                            <span
                                              style={
                                                item.nilai >= 75
                                                  ? { backgroundColor: '#7AE582', color: '#0F172A' }
                                                  : item.nilai >= 60
                                                  ? { backgroundColor: '#FFD166', color: '#0F172A' }
                                                  : { backgroundColor: '#E94560', color: '#F9F7F7' }
                                              }
                                              className="min-w-[42px] h-8 px-2.5 rounded-xl font-extrabold text-xs sm:text-sm flex items-center justify-center leading-none"
                                            >
                                              {item.nilai}
                                            </span>
                                          ) : (
                                            <span
                                              style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                                              className="inline-flex items-center px-2.5 py-1 rounded-lg text-[10px] font-bold"
                                            >
                                              Belum ada
                                            </span>
                                          )}
                                          {hasExtraInfo && (
                                            <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 transition-transform duration-300 ${isTpExpanded ? 'bg-slate-900 text-white rotate-180' : 'bg-slate-100 text-slate-500'}`}>
                                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" /></svg>
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                      
                                      {hasExtraInfo && isTpExpanded && (
                                        <div className="px-5 pb-5 pt-1 animate-fade-in">
                                          <div className="bg-indigo-50/50 border border-indigo-100 rounded-xl p-4">
                                            {item.komponen.instruksi && (
                                              <div className="mb-4 last:mb-0">
                                                <h5 className="text-xs font-bold text-indigo-800 uppercase tracking-wider mb-2">Instruksi / Catatan Guru</h5>
                                                <p className="text-sm text-slate-700 whitespace-pre-wrap">{item.komponen.instruksi}</p>
                                              </div>
                                            )}
                                            
                                            {item.komponen.lampiran_urls && item.komponen.lampiran_urls.length > 0 && (
                                              <div>
                                                <h5 className="text-xs font-bold text-indigo-800 uppercase tracking-wider mb-2">Lampiran</h5>
                                                <div className="flex flex-wrap gap-3">
                                                  {item.komponen.lampiran_urls.map((url, i) => (
                                                    <a key={i} href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 bg-white border border-indigo-200 px-3 py-2 rounded-lg text-sm text-indigo-600 hover:bg-indigo-50 transition-colors shadow-sm">
                                                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" /></svg>
                                                      Buka Lampiran {i + 1}
                                                    </a>
                                                  ))}
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                    )
                                  })
                                })()}
                              </div>
                              )}
                            </div>
                          )
                          })}
                        </div>
                    )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
