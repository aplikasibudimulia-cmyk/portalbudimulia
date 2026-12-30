import { useState, useEffect, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { sendFCMPushNotification } from '../utils/fcmSender'
import {
  MOTIVASI_MIN_LENGTH,
  MOTIVASI_MAX_LENGTH,
  formatMotivasiText,
  formatMotivasiAuthor,
  getMotivasiCycleDateWIB,
  fetchDailyMotivasi,
} from '../utils/motivasiUtils'

export default function AdminMotivasiHarianSection({ onPendingCountChange, activeTa = null, students = [] }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [tableMissing, setTableMissing] = useState(false)
  const [todayQuote, setTodayQuote] = useState(null)

  const [filterStatus, setFilterStatus] = useState('pending') // 'pending' | 'approved' | 'rejected' | 'all'
  const [search, setSearch] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [feedback, setFeedback] = useState(null) // { type: 'success'|'error', text: string }

  // Modal Daftar Siswa yang Menyukai Motivasi
  const [likesModalQuote, setLikesModalQuote] = useState(null)
  const [likesLoading, setLikesLoading] = useState(false)
  const [likesList, setLikesList] = useState([])
  const [likesError, setLikesError] = useState('')

  // Lookup nama & kelas siswa (prioritas TA aktif)
  const studentLookup = useMemo(() => {
    const taId = activeTa?.id || null
    const best = new Map()
    ;(students || []).forEach(s => {
      const nisn = String(s?.nisn || '').trim()
      if (!nisn) return
      const score =
        (taId && s.tahun_ajaran_id === taId ? 4 : 0) +
        (s.is_aktif ? 2 : 0) +
        (s.kelas && s.kelas !== '-' ? 1 : 0)
      const prev = best.get(nisn)
      if (!prev || score > prev.score) {
        best.set(nisn, { score, nama: s.nama_lengkap || s.nama || nisn, kelas: s.kelas || '-' })
      }
    })
    return best
  }, [students, activeTa?.id])

  const handleOpenLikes = async (quote) => {
    if (!quote?.id) return
    setLikesModalQuote(quote)
    setLikesLoading(true)
    setLikesError('')
    setLikesList([])
    try {
      const { data, error } = await supabase
        .from('motivasi_harian_likes')
        .select('id, voter_key, created_at')
        .eq('motivasi_id', quote.id)
        .order('created_at', { ascending: false })
        .limit(500)

      if (error) throw error
      const rawRows = data || []

      // Jika ada NISN yang tidak ada di prop students, ambil namanya dari siswa_permanent
      const missingNisns = Array.from(
        new Set(
          rawRows
            .map(r => String(r.voter_key || '').trim())
            .filter(n => n && !studentLookup.has(n))
        )
      )
      const extraMap = new Map()
      if (missingNisns.length > 0) {
        const { data: spRows } = await supabase
          .from('siswa_permanent')
          .select('nisn, nama_lengkap')
          .in('nisn', missingNisns.slice(0, 200))
        ;(spRows || []).forEach(sp => {
          extraMap.set(String(sp.nisn || '').trim(), sp.nama_lengkap || sp.nisn)
        })
      }

      const resolved = rawRows.map(r => {
        const nisn = String(r.voter_key || '').trim()
        const info = studentLookup.get(nisn)
        return {
          id: r.id,
          nisn,
          nama: info?.nama || extraMap.get(nisn) || nisn,
          kelas: info?.kelas || '-',
          createdAt: r.created_at,
        }
      })
      setLikesList(resolved)
    } catch (err) {
      setLikesError(err?.message || 'Gagal memuat daftar siswa yang menyukai.')
    } finally {
      setLikesLoading(false)
    }
  }

  // Inline Edit & Reject
  const [editingId, setEditingId] = useState(null)
  const [editText, setEditText] = useState('')
  const [rejectingId, setRejectingId] = useState(null)
  const [rejectNote, setRejectNote] = useState('')

  // Modal Tambah Manual oleh Admin / Guru
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [addAuthor, setAddAuthor] = useState('SMP Budi Mulia')
  const [addKelas, setAddKelas] = useState('')
  const [addText, setAddText] = useState('')
  const [addPinToday, setAddPinToday] = useState(false)
  const [addSaving, setAddSaving] = useState(false)

  const showFeedback = (type, text) => {
    setFeedback({ type, text })
    setTimeout(() => setFeedback(prev => (prev?.text === text ? null : prev)), 4500)
  }

  const fetchAll = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('motivasi_harian')
        .select('*')
        .order('created_at', { ascending: false })

      if (error) {
        if (error.code === '42P01' || String(error.message || '').toLowerCase().includes('motivasi_harian')) {
          setTableMissing(true)
          setItems([])
          return
        }
        throw error
      }

      setTableMissing(false)
      const list = data || []
      setItems(list)
      if (typeof onPendingCountChange === 'function') {
        onPendingCountChange(list.filter(x => x.status === 'pending').length)
      }

      const activeDaily = await fetchDailyMotivasi(getMotivasiCycleDateWIB())
      setTodayQuote(activeDaily)
    } catch (err) {
      showFeedback('error', err?.message || 'Gagal memuat data motivasi.')
    } finally {
      setLoading(false)
    }
  }, [onPendingCountChange])

  useEffect(() => {
    fetchAll()
  }, [fetchAll])

  const counts = useMemo(() => {
    const pending = items.filter(i => i.status === 'pending').length
    const approved = items.filter(i => i.status === 'approved').length
    const rejected = items.filter(i => i.status === 'rejected').length
    return { pending, approved, rejected, all: items.length }
  }, [items])

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter(item => {
      if (filterStatus !== 'all' && item.status !== filterStatus) return false
      if (!q) return true
      return (
        String(item.isi_motivasi || '').toLowerCase().includes(q) ||
        String(item.nama_penulis || '').toLowerCase().includes(q) ||
        String(item.kelas || '').toLowerCase().includes(q) ||
        String(item.nisn || '').toLowerCase().includes(q)
      )
    })
  }, [items, filterStatus, search])

  const notifyStudent = async (item, { title, body }) => {
    if (!item?.nisn) return
    try {
      await supabase.from('notifikasi').insert({
        target_nisn: String(item.nisn),
        judul: title,
        pesan: body,
        tipe: 'motivasi',
        dibuat_oleh: 'Admin',
      })
    } catch {}
    try {
      await sendFCMPushNotification({
        nisn: String(item.nisn),
        role: 'Siswa',
        title: `[Siswa] ${title}`,
        body,
        data: { url: '/dashboard', targetMenu: '', role: 'Siswa', nisn: String(item.nisn) },
      })
    } catch {}
  }

  const handleApprove = async (item, { pinToday = false, overrideText = null } = {}) => {
    setBusyId(item.id)
    try {
      const todayStr = getMotivasiCycleDateWIB()
      const cleanText = formatMotivasiText(overrideText !== null ? overrideText : item.isi_motivasi)
      if (cleanText.length < MOTIVASI_MIN_LENGTH) {
        showFeedback('error', `Minimal ${MOTIVASI_MIN_LENGTH} karakter.`)
        setBusyId(null)
        return
      }

      if (pinToday) {
        // Lepas pin lama untuk hari ini agar hanya 1 kutipan yang di-pin hari ini
        await supabase
          .from('motivasi_harian')
          .update({ pinned_date: null, updated_at: new Date().toISOString() })
          .eq('pinned_date', todayStr)
      }

      const payload = {
        isi_motivasi: cleanText,
        status: 'approved',
        catatan_admin: null,
        reviewed_by: 'Admin',
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      if (pinToday) {
        payload.pinned_date = todayStr
        payload.last_shown_date = todayStr
        payload.shown_count = (Number(item.shown_count) || 0) + (item.last_shown_date === todayStr ? 0 : 1)
      }

      const { error } = await supabase.from('motivasi_harian').update(payload).eq('id', item.id)
      if (error) throw error

      setEditingId(null)
      setRejectingId(null)

      if (item.nisn) {
        await notifyStudent(item, {
          title: pinToday ? 'Motivasi Karyamu Tayang Hari Ini!' : 'Motivasi Karyamu Disetujui!',
          body: pinToday
            ? `Keren! Kata motivasimu "${cleanText.slice(0, 70)}${cleanText.length > 70 ? '...' : ''}" disetujui dan langsung tayang di Beranda seluruh siswa hari ini.`
            : `Kata motivasimu telah disetujui Admin dan masuk antrean tayang harian di Beranda eBudiMulia.`,
        })
      }

      showFeedback(
        'success',
        pinToday
          ? 'Motivasi disetujui & langsung tayang hari ini!'
          : 'Motivasi disetujui & masuk antrean tayang otomatis mulai pukul 05.00 WIB esok pagi.'
      )
      await fetchAll()
    } catch (err) {
      showFeedback('error', err?.message || 'Gagal menyetujui motivasi.')
    } finally {
      setBusyId(null)
    }
  }

  const handleReject = async (item) => {
    setBusyId(item.id)
    try {
      const { error } = await supabase
        .from('motivasi_harian')
        .update({
          status: 'rejected',
          pinned_date: null,
          catatan_admin: rejectNote.trim() || null,
          reviewed_by: 'Admin',
          reviewed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', item.id)
      if (error) throw error

      setRejectingId(null)
      setRejectNote('')
      showFeedback('success', 'Pengajuan motivasi ditolak.')
      await fetchAll()
    } catch (err) {
      showFeedback('error', err?.message || 'Gagal menolak motivasi.')
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveEditOnly = async (item) => {
    const cleanText = formatMotivasiText(editText)
    if (cleanText.length < MOTIVASI_MIN_LENGTH || cleanText.length > MOTIVASI_MAX_LENGTH) {
      showFeedback('error', `Panjang motivasi harus antara ${MOTIVASI_MIN_LENGTH}–${MOTIVASI_MAX_LENGTH} karakter.`)
      return
    }
    setBusyId(item.id)
    try {
      const { error } = await supabase
        .from('motivasi_harian')
        .update({ isi_motivasi: cleanText, updated_at: new Date().toISOString() })
        .eq('id', item.id)
      if (error) throw error
      setEditingId(null)
      showFeedback('success', 'Teks motivasi berhasil diperbarui.')
      await fetchAll()
    } catch (err) {
      showFeedback('error', err?.message || 'Gagal menyimpan perubahan.')
    } finally {
      setBusyId(null)
    }
  }

  const handleTogglePinToday = async (item) => {
    const todayStr = getMotivasiCycleDateWIB()
    const isCurrentlyPinnedToday = item.pinned_date === todayStr
    setBusyId(item.id)
    try {
      if (isCurrentlyPinnedToday) {
        const { error } = await supabase
          .from('motivasi_harian')
          .update({ pinned_date: null, updated_at: new Date().toISOString() })
          .eq('id', item.id)
        if (error) throw error
        showFeedback('success', 'Pin hari ini dilepas.')
      } else {
        await supabase
          .from('motivasi_harian')
          .update({ pinned_date: null, updated_at: new Date().toISOString() })
          .eq('pinned_date', todayStr)

        const { error } = await supabase
          .from('motivasi_harian')
          .update({
            pinned_date: todayStr,
            last_shown_date: todayStr,
            shown_count: (Number(item.shown_count) || 0) + (item.last_shown_date === todayStr ? 0 : 1),
            updated_at: new Date().toISOString(),
          })
          .eq('id', item.id)
        if (error) throw error

        if (item.nisn) {
          await notifyStudent(item, {
            title: 'Motivasi Karyamu Tayang Hari Ini!',
            body: `Keren! Admin memilih kata motivasimu untuk tampil di Beranda seluruh siswa SMP Budi Mulia hari ini.`,
          })
        }
        showFeedback('success', 'Motivasi di-pin untuk tayang hari ini!')
      }
      await fetchAll()
    } catch (err) {
      showFeedback('error', err?.message || 'Gagal mengatur pin hari ini.')
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (item) => {
    if (!window.confirm(`Hapus motivasi dari ${item.nama_penulis}?`)) return
    setBusyId(item.id)
    try {
      const { error } = await supabase.from('motivasi_harian').delete().eq('id', item.id)
      if (error) throw error
      showFeedback('success', 'Motivasi dihapus.')
      await fetchAll()
    } catch (err) {
      showFeedback('error', err?.message || 'Gagal menghapus motivasi.')
    } finally {
      setBusyId(null)
    }
  }

  const handleAddManual = async (e) => {
    e.preventDefault()
    const cleanText = formatMotivasiText(addText)
    const cleanAuthor = addAuthor.trim() || 'SMP Budi Mulia'
    if (cleanText.length < MOTIVASI_MIN_LENGTH || cleanText.length > MOTIVASI_MAX_LENGTH) {
      showFeedback('error', `Panjang motivasi harus ${MOTIVASI_MIN_LENGTH}–${MOTIVASI_MAX_LENGTH} karakter.`)
      return
    }
    setAddSaving(true)
    try {
      const todayStr = getMotivasiCycleDateWIB()
      if (addPinToday) {
        await supabase
          .from('motivasi_harian')
          .update({ pinned_date: null, updated_at: new Date().toISOString() })
          .eq('pinned_date', todayStr)
      }

      const { error } = await supabase.from('motivasi_harian').insert({
        nisn: null,
        nama_penulis: cleanAuthor,
        kelas: addKelas.trim() || null,
        isi_motivasi: cleanText,
        status: 'approved',
        reviewed_by: 'Admin',
        reviewed_at: new Date().toISOString(),
        pinned_date: addPinToday ? todayStr : null,
        last_shown_date: addPinToday ? todayStr : null,
        shown_count: addPinToday ? 1 : 0,
      })
      if (error) throw error

      setAddModalOpen(false)
      setAddText('')
      setAddPinToday(false)
      showFeedback('success', addPinToday ? 'Motivasi ditambahkan & langsung tayang hari ini!' : 'Motivasi sekolah/guru berhasil ditambahkan!')
      setFilterStatus('approved')
      await fetchAll()
    } catch (err) {
      showFeedback('error', err?.message || 'Gagal menambahkan motivasi.')
    } finally {
      setAddSaving(false)
    }
  }

  const todayWib = getMotivasiCycleDateWIB()
  const addPreview = formatMotivasiText(addText)

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
              Motivasi Hari Ini
            </h1>
            {counts.pending > 0 && (
              <span className="px-2.5 py-0.5 rounded-lg bg-amber-500 text-white text-xs font-extrabold">
                {counts.pending} Menunggu
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Moderasi kata motivasi kiriman siswa — berganti otomatis setiap pukul 05.00 WIB secara adil di Beranda
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              setAddAuthor('SMP Budi Mulia')
              setAddKelas('')
              setAddText('')
              setAddPinToday(false)
              setAddModalOpen(true)
            }}
            style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
            className="px-4 py-2 rounded-xl text-xs font-bold hover:opacity-90 cursor-pointer inline-flex items-center gap-1.5"
          >
            <span>+</span>
            <span>Tambah Motivasi</span>
          </button>
          <button
            type="button"
            onClick={fetchAll}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`bg-white border border-slate-200 border-l-4 rounded-xl px-4 py-3 text-xs font-bold ${
            feedback.type === 'error' ? 'border-l-[#E94560] text-red-700' : 'border-l-[#7AE582] text-slate-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Peringatan jika SQL migrasi belum dijalankan */}
      {tableMissing && (
        <div className="bg-white border border-slate-200 border-l-4 border-l-amber-500 rounded-2xl p-5 space-y-2 text-xs text-slate-700">
          <p className="font-extrabold text-slate-900 text-sm">Tabel Database Belum Dibuat</p>
          <p className="leading-relaxed">
            Jalankan file migrasi <code className="px-1.5 py-0.5 bg-slate-100 rounded font-mono text-[11px]">supabase/migrations/20261230_motivasi_harian.sql</code> di SQL Editor Supabase terlebih dahulu agar fitur Motivasi Hari Ini aktif.
          </p>
        </div>
      )}

      {/* Kartu Tayang Hari Ini */}
      {!tableMissing && todayQuote && (
        <div className="bg-white border border-slate-200 border-l-4 border-l-[#1A1A2E] rounded-2xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                className="px-2.5 py-0.5 rounded-lg text-[10px] font-extrabold uppercase tracking-wider"
              >
                Tayang Hari Ini ({todayWib} • Reset 05.00 WIB)
              </span>
              {todayQuote.pinned_date === todayWib && (
                <span style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="px-2 py-0.5 rounded-lg text-[10px] font-bold">
                  Di-Pin Admin
                </span>
              )}
              {todayQuote.isFallback && (
                <span className="px-2 py-0.5 rounded-lg bg-slate-200 text-slate-700 text-[10px] font-bold">
                  {counts.approved > 0
                    ? 'Kutipan Bawaan (antrean siswa mulai tayang pukul 05.00 WIB)'
                    : 'Kutipan Bawaan (belum ada yang disetujui)'}
                </span>
              )}
            </div>
            {!todayQuote.isFallback && (
              <div className="flex items-center gap-2.5 text-xs font-bold text-slate-600">
                <span>Tayang {todayQuote.shown_count || 1}x</span>
                <button
                  type="button"
                  onClick={() => handleOpenLikes(todayQuote)}
                  title="Klik untuk melihat siapa saja yang menyukai"
                  style={
                    (todayQuote.likes_count || 0) > 0
                      ? { backgroundColor: '#E94560', color: '#F9F7F7' }
                      : undefined
                  }
                  className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition-opacity hover:opacity-90 cursor-pointer inline-flex items-center gap-1 ${
                    (todayQuote.likes_count || 0) > 0 ? '' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>♥ {todayQuote.likes_count || 0}</span>
                  {(todayQuote.likes_count || 0) > 0 && <span className="text-[10px] opacity-90">• Lihat</span>}
                </button>
              </div>
            )}
          </div>
          <p className="text-sm sm:text-base font-bold text-slate-900 leading-relaxed">
            &ldquo;{todayQuote.isi_motivasi}&rdquo;
          </p>
          <p className="text-xs font-semibold text-slate-500 mt-1.5">
            — {formatMotivasiAuthor(todayQuote.nama_penulis, todayQuote.kelas)}
          </p>
        </div>
      )}

      {/* Filter Bar */}
      {!tableMissing && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'pending', label: `Menunggu (${counts.pending})` },
              { id: 'approved', label: `Disetujui (${counts.approved})` },
              { id: 'rejected', label: `Ditolak (${counts.rejected})` },
              { id: 'all', label: `Semua (${counts.all})` },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterStatus(tab.id)}
                style={filterStatus === tab.id ? { backgroundColor: '#1A1A2E', color: '#F9F7F7' } : undefined}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  filterStatus === tab.id
                    ? 'border-[#1A1A2E]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari kalimat, nama siswa, atau kelas..."
            className="w-full sm:w-64 px-3.5 py-2 bg-white border border-slate-200 focus:border-slate-900 rounded-xl text-xs text-slate-800 outline-none"
          />
        </div>
      )}

      {/* Daftar Moderasi */}
      {!tableMissing && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {loading ? (
            <div className="py-14 flex justify-center">
              <div className="w-7 h-7 border-3 border-slate-200 border-t-slate-900 rounded-full animate-spin" />
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-14 text-center px-4 space-y-1">
              <p className="text-sm font-bold text-slate-600">Tidak ada data motivasi di tab ini</p>
              <p className="text-xs text-slate-400">
                {filterStatus === 'pending'
                  ? 'Semua pengajuan motivasi dari siswa sudah ditinjau.'
                  : 'Belum ada motivasi yang sesuai filter pencarian.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredItems.map(item => {
                const isEditing = editingId === item.id
                const isRejecting = rejectingId === item.id
                const isBusy = busyId === item.id
                const isPinnedToday = item.pinned_date === todayWib
                const isShownToday = item.last_shown_date === todayWib && item.status === 'approved'

                return (
                  <div key={item.id} className="p-4 sm:p-5 space-y-3">
                    {/* Baris Meta */}
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="font-extrabold text-slate-900 text-sm">
                          {item.nama_penulis}
                        </span>
                        {item.kelas && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-extrabold">
                            {item.kelas}
                          </span>
                        )}
                        {!item.nisn && (
                          <span style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="px-2 py-0.5 rounded-md text-[10px] font-bold">
                            Sekolah / Guru
                          </span>
                        )}
                        <span className="text-[11px] text-slate-400">
                          {new Date(item.created_at).toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        {isShownToday && (
                          <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-2 py-0.5 rounded-lg text-[10px] font-extrabold">
                            Tayang Hari Ini
                          </span>
                        )}
                        {isPinnedToday && (
                          <span style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="px-2 py-0.5 rounded-lg text-[10px] font-bold">
                            Pin
                          </span>
                        )}
                        {item.status === 'approved' && (
                          <>
                            <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[10px] font-bold">
                              Tayang {item.shown_count || 0}x
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenLikes(item)}
                              title="Klik untuk melihat siapa saja yang menyukai"
                              style={
                                (item.likes_count || 0) > 0
                                  ? { backgroundColor: '#E94560', color: '#F9F7F7' }
                                  : undefined
                              }
                              className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold transition-opacity hover:opacity-90 cursor-pointer ${
                                (item.likes_count || 0) > 0
                                  ? ''
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              ♥ {item.likes_count || 0}
                            </button>
                          </>
                        )}
                        {item.status === 'pending' && (
                          <span className="px-2 py-0.5 rounded-lg bg-amber-500 text-white text-[10px] font-bold">
                            Menunggu
                          </span>
                        )}
                        {item.status === 'approved' && (
                          <span style={{ backgroundColor: '#7AE582', color: '#0F172A' }} className="px-2 py-0.5 rounded-lg text-[10px] font-extrabold">
                            Disetujui
                          </span>
                        )}
                        {item.status === 'rejected' && (
                          <span style={{ backgroundColor: '#E94560', color: '#F9F7F7' }} className="px-2 py-0.5 rounded-lg text-[10px] font-bold">
                            Ditolak
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Isi Motivasi atau Inline Editor */}
                    {isEditing ? (
                      <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-xl p-3">
                        <textarea
                          rows={2}
                          value={editText}
                          onChange={e => setEditText(e.target.value)}
                          maxLength={MOTIVASI_MAX_LENGTH + 20}
                          className="w-full px-3 py-2 bg-white border border-slate-300 focus:border-slate-900 rounded-xl text-xs sm:text-sm text-slate-900 outline-none resize-none"
                        />
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setEditText(prev => formatMotivasiText(prev))}
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-[11px] font-bold cursor-pointer"
                          >
                            Rapikan Ejaan Otomatis
                          </button>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setEditingId(null)}
                              className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                            >
                              Batal
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleSaveEditOnly(item)}
                              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer"
                            >
                              Simpan
                            </button>
                            {item.status !== 'approved' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleApprove(item, { overrideText: editText })}
                                style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                                className="px-3 py-1.5 rounded-lg hover:opacity-90 text-xs font-extrabold cursor-pointer"
                              >
                                Simpan &amp; Setujui
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 leading-relaxed">
                        &ldquo;{item.isi_motivasi}&rdquo;
                      </p>
                    )}

                    {/* Catatan Penolakan jika ada */}
                    {item.status === 'rejected' && item.catatan_admin && (
                      <p className="text-xs text-slate-600">
                        <span className="font-bold text-slate-800">Catatan:</span> {item.catatan_admin}
                      </p>
                    )}

                    {/* Form Penolakan Singkat */}
                    {isRejecting && (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                        <input
                          type="text"
                          value={rejectNote}
                          onChange={e => setRejectNote(e.target.value)}
                          placeholder="Catatan singkat untuk siswa (opsional, mis. gunakan bahasa yang lebih sopan)..."
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 outline-none focus:border-slate-900"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => { setRejectingId(null); setRejectNote('') }}
                            className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                          >
                            Batal
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReject(item)}
                            style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                            className="px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer"
                          >
                            Konfirmasi Tolak
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Tombol Aksi */}
                    {!isEditing && !isRejecting && (
                      <div className="flex items-center gap-2 flex-wrap pt-0.5">
                        {item.status !== 'approved' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApprove(item)}
                              style={{ backgroundColor: '#7AE582', color: '#0F172A' }}
                              className="px-3 py-1.5 rounded-lg hover:opacity-90 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                            >
                              ✓ Setujui
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleApprove(item, { pinToday: true })}
                              style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                              className="px-3 py-1.5 rounded-lg hover:opacity-90 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              Setujui &amp; Tayangkan Hari Ini
                            </button>
                          </>
                        )}

                        {item.status === 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleTogglePinToday(item)}
                            style={isPinnedToday ? undefined : { backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer disabled:opacity-50 ${
                              isPinnedToday
                                ? 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50'
                                : 'hover:opacity-90'
                            }`}
                          >
                            {isPinnedToday ? 'Lepas Pin Hari Ini' : 'Pin untuk Hari Ini'}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setEditingId(item.id)
                            setEditText(item.isi_motivasi || '')
                            setRejectingId(null)
                          }}
                          className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          Edit
                        </button>

                        {item.status === 'pending' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(item.id)
                              setRejectNote('')
                              setEditingId(null)
                            }}
                            className="px-3 py-1.5 rounded-lg bg-white hover:bg-red-50 border border-red-200 text-red-700 text-xs font-bold cursor-pointer"
                          >
                            Tolak
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDelete(item)}
                          className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-500 hover:text-red-600 text-xs font-bold cursor-pointer ml-auto"
                        >
                          Hapus
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal Tambah Motivasi Manual (Sekolah / Guru) */}
      {addModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/60 flex items-center justify-center p-4 animate-fade-in"
          onClick={e => e.target === e.currentTarget && !addSaving && setAddModalOpen(false)}
        >
          <div className="bg-white w-full max-w-lg rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                Tambah Motivasi (Sekolah / Guru)
              </h3>
              <button
                type="button"
                disabled={addSaving}
                onClick={() => setAddModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddManual} className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">Nama Penulis *</label>
                  <input
                    type="text"
                    required
                    value={addAuthor}
                    onChange={e => setAddAuthor(e.target.value)}
                    placeholder="mis. Pak Ansel / Kepala Sekolah"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-900 outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-800 mb-1">Keterangan / Peran (opsional)</label>
                  <input
                    type="text"
                    value={addKelas}
                    onChange={e => setAddKelas(e.target.value)}
                    placeholder="mis. Guru / Wali Kelas / 8C"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-900 outline-none focus:border-slate-900"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-800">Kalimat Motivasi *</label>
                  <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                    {addPreview.length}/{MOTIVASI_MAX_LENGTH}
                  </span>
                </div>
                <textarea
                  rows={3}
                  required
                  value={addText}
                  onChange={e => setAddText(e.target.value)}
                  placeholder="Tulis kalimat motivasi..."
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-xs sm:text-sm text-slate-900 outline-none focus:border-slate-900 resize-none"
                />
              </div>

              {addPreview && (
                <div className="bg-slate-50 border border-slate-200 border-l-4 border-l-[#1A1A2E] rounded-xl p-3">
                  <p className="text-xs font-semibold text-slate-900 leading-relaxed">&ldquo;{addPreview}&rdquo;</p>
                  <p className="text-[11px] font-bold text-slate-500 mt-1">
                    — {formatMotivasiAuthor(addAuthor, addKelas)}
                  </p>
                </div>
              )}

              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={addPinToday}
                  onChange={e => setAddPinToday(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 accent-slate-900"
                />
                <span className="font-bold text-slate-800">Langsung tayangkan (Pin) untuk hari ini</span>
              </label>

              <div className="flex gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={addSaving}
                  onClick={() => setAddModalOpen(false)}
                  className="px-4 py-2.5 bg-white border border-slate-300 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={addSaving || addPreview.length < MOTIVASI_MIN_LENGTH || addPreview.length > MOTIVASI_MAX_LENGTH}
                  style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                  className="flex-1 py-2.5 hover:opacity-90 disabled:opacity-40 font-bold rounded-xl cursor-pointer"
                >
                  {addSaving ? 'Menyimpan...' : 'Simpan Motivasi'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
      {/* Modal Daftar Siswa yang Menyukai Motivasi */}
      {likesModalQuote && createPortal(
        <div
          className="fixed inset-0 z-[9990] bg-slate-950/65 flex items-center justify-center p-4"
          onClick={() => setLikesModalQuote(null)}
        >
          <div
            className="w-full max-w-md max-h-[82vh] bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            <div style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }} className="px-5 py-4 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm sm:text-base font-extrabold text-white">Daftar Apresiasi Suka</h3>
                  <span
                    style={{ backgroundColor: '#E94560', color: '#F9F7F7' }}
                    className="px-2 py-0.5 rounded-md text-[10px] font-black tabular-nums"
                  >
                    ♥ {likesLoading ? (likesModalQuote.likes_count || 0) : likesList.length}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                  Karya {formatMotivasiAuthor(likesModalQuote.nama_penulis, likesModalQuote.kelas)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLikesModalQuote(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white font-black text-sm cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 shrink-0">
              <p className="text-xs font-bold text-slate-800 leading-relaxed line-clamp-3">
                &ldquo;{likesModalQuote.isi_motivasi}&rdquo;
              </p>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {likesLoading ? (
                <div className="py-12 flex justify-center">
                  <div className="w-6 h-6 border-3 border-slate-200 border-t-slate-900 rounded-full animate-spin" />
                </div>
              ) : likesError ? (
                <p className="p-6 text-center text-xs font-bold text-red-600">{likesError}</p>
              ) : likesList.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-400">
                  Belum ada siswa yang menyukai motivasi ini.
                </p>
              ) : (
                likesList.map((row, idx) => (
                  <div key={row.id || `${row.nisn}-${idx}`} className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-6 h-6 rounded-md bg-slate-100 text-slate-600 text-[10px] font-black flex items-center justify-center shrink-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">{row.nama}</p>
                        <p className="text-[10px] text-slate-500">
                          Kelas {row.kelas} • <span className="font-mono">{row.nisn}</span>
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] font-semibold text-slate-400 whitespace-nowrap shrink-0">
                      {row.createdAt
                        ? new Date(row.createdAt).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setLikesModalQuote(null)}
                style={{ backgroundColor: '#1A1A2E', color: '#F9F7F7' }}
                className="px-4 py-2 rounded-xl text-xs font-bold hover:opacity-90 cursor-pointer"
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
