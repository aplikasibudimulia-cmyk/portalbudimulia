import { get, set } from 'idb-keyval'
import { supabase, forceRefreshServerSession } from '../supabaseClient'
import { sendFCMPushNotification } from './fcmSender'
import { getTodayWIB, getServerNow } from './dateUtils'

const QUEUE_STORAGE_KEY = 'ebm_presensi_pending_queue'
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

let isProcessingQueue = false
let processingStartedAt = 0

// Batas waktu tiap request ke server agar antrean tidak macet selamanya
function withTimeout(promise, ms, label = 'TIMEOUT_SERVER') {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(label)), ms))
  ])
}

function friendlyError(err) {
  const msg = (err && (err.message || err.details || err.hint)) || String(err || '')
  if (msg === 'TIMEOUT_SERVER') return 'Server tidak merespons (timeout)'
  if (/failed to fetch|network|load failed/i.test(msg)) return 'Koneksi ke server gagal'
  if (/sesi siswa tidak valid|row-level security|42501/i.test(msg)) {
    return 'Sesi login perlu diperbarui. Silakan Keluar (Logout) lalu Login ulang 1 kali.'
  }
  return msg || 'Kesalahan tidak diketahui'
}

function isAuthOrRlsError(err) {
  const raw = (err && (err.message || err.code || err.details)) || String(err || '')
  return /sesi siswa tidak valid|row-level security|42501/i.test(raw)
}

function isPastDateError(err) {
  const raw = (err && (err.message || err.details)) || String(err || '')
  return /tanggal hari ini/i.test(raw)
}

function pruneExpiredQueueItems(queue) {
  const todayWib = getTodayWIB(getServerNow())
  let removedCount = 0
  const cleaned = queue.filter(q => {
    const isStalePending = (q.syncStatus === 'pending' || q.syncStatus === 'failed') && q.tanggal && q.tanggal < todayWib
    if (isStalePending) {
      removedCount++
      return false
    }
    return true
  })
  return { cleaned, removedCount }
}

function isInvalidQrError(err) {
  const raw = (err && (err.message || err.details)) || String(err || '')
  return /INVALID_QR_TOKEN|qr code tidak valid|qr code sudah kadaluarsa/i.test(raw)
}

/**
 * Verifikasi token QR di sisi server (ZERO client-side secret/bypass).
 * - mode 'online': wajib masih aktif (expires_at > now()) via fn_verify_qr_token
 * - mode 'sync': wajib pernah diterbitkan TV sekolah pada tanggal p_tanggal via fn_verify_qr_token_for_sync
 * Return: { valid: true } | { valid: false, definitive: true } | { valid: false, definitive: false } (network error)
 */
async function verifyQrTokenOnServer(token, tanggal, mode = 'online') {
  const cleanToken = typeof token === 'string' ? token.trim() : ''
  if (!cleanToken) return { valid: false, definitive: true }

  if (mode === 'sync') {
    const { data, error } = await supabase.rpc('fn_verify_qr_token_for_sync', {
      p_token: cleanToken,
      p_tanggal: tanggal
    })
    if (!error && typeof data === 'boolean') {
      return { valid: data, definitive: true }
    }
    // Fallback jika SQL patch fn_verify_qr_token_for_sync belum dijalankan di Supabase
    const fallback = await supabase.rpc('fn_verify_qr_token', { p_token: cleanToken })
    if (!fallback.error && typeof fallback.data === 'boolean') {
      return { valid: fallback.data, definitive: true }
    }
    return { valid: false, definitive: false }
  }

  const { data, error } = await supabase.rpc('fn_verify_qr_token', { p_token: cleanToken })
  if (!error && typeof data === 'boolean') {
    return { valid: data, definitive: true }
  }
  return { valid: false, definitive: false }
}

async function upsertPresensiWithAutoRefresh(payload) {
  let { error } = await supabase.from('presensi_harian').upsert(payload, { onConflict: 'tanggal,siswa_nisn,tipe' })
  if (error && isAuthOrRlsError(error)) {
    const refreshed = await forceRefreshServerSession().catch(() => '')
    if (refreshed) {
      const retry = await supabase.from('presensi_harian').upsert(payload, { onConflict: 'tanggal,siswa_nisn,tipe' })
      error = retry.error
    }
  }
  return { error }
}

/**
 * Mengambil seluruh daftar antrean presensi dari IndexedDB
 */
export async function getPresensiQueue() {
  try {
    const queue = await get(QUEUE_STORAGE_KEY)
    return Array.isArray(queue) ? queue : []
  } catch (err) {
    console.warn('[PresensiQueue] Gagal membaca antrean:', err)
    return []
  }
}

/**
 * Menyimpan seluruh daftar antrean ke IndexedDB
 */
async function savePresensiQueue(queue) {
  try {
    await set(QUEUE_STORAGE_KEY, queue)
  } catch (err) {
    console.warn('[PresensiQueue] Gagal menyimpan antrean:', err)
  }
}

/**
 * Cari item presensi lokal untuk siswa pada tanggal dan tipe tertentu
 */
export async function getPresensiLocalItem(nisn, tanggal, tipe) {
  if (!nisn || !tanggal) return null
  try {
    const queue = await getPresensiQueue()
    return queue.find(
      q => q.siswa_nisn === nisn && q.tanggal === tanggal && (!tipe || q.tipe === tipe)
    ) || null
  } catch {
    return null
  }
}

/**
 * Ambil semua presensi siswa hari ini dari antrean lokal
 */
export async function getLocalPresensiForToday(nisn, tanggal) {
  if (!nisn || !tanggal) return { masuk: null, pulang: null }
  try {
    const queue = await getPresensiQueue()
    const items = queue.filter(q => q.siswa_nisn === nisn && q.tanggal === tanggal)
    const masuk = items.find(q => q.tipe === 'masuk') || null
    const pulang = items.find(q => q.tipe === 'pulang') || null
    return { masuk, pulang }
  } catch {
    return { masuk: null, pulang: null }
  }
}

/**
 * Hapus data presensi dari antrean lokal (misal ketika dihapus/dibatalkan oleh Piket/Admin)
 */
export async function removeLocalPresensi(nisn, tanggal, tipe) {
  if (!nisn) return
  try {
    const queue = await getPresensiQueue()
    const filtered = queue.filter(
      q => !(q.siswa_nisn === nisn && (!tanggal || q.tanggal === tanggal) && (!tipe || q.tipe === tipe))
    )
    await savePresensiQueue(filtered)
  } catch (err) {
    console.warn('[PresensiQueue] Gagal menghapus antrean lokal:', err)
  }
}

/**
 * Simpan data presensi baru ke antrean lokal (Optimistic UI - Instant < 10ms)
 */
export async function enqueuePresensi(item) {
  try {
    const queue = await getPresensiQueue()
    
    // Cegah duplikat jika sudah ada untuk tanggal & tipe yang sama
    const filtered = queue.filter(
      q => !(q.siswa_nisn === item.siswa_nisn && q.tanggal === item.tanggal && q.tipe === item.tipe)
    )

    const queueItem = {
      id: item.id || `pq_${item.siswa_nisn}_${item.tanggal}_${item.tipe}_${Date.now()}`,
      tanggal: item.tanggal,
      tipe: item.tipe,
      siswa_nisn: item.siswa_nisn,
      nama_lengkap: item.nama_lengkap || '',
      kelas: item.kelas || '-',
      tahun_ajaran_id: item.tahun_ajaran_id || null,
      status: item.status || 'H',
      waktu: item.waktu || '07:00',
      metode: item.metode || 'qr_scan',
      keterangan: item.keterangan || '',
      selfieBlob: item.selfieBlob || null,
      selfiePreview: item.selfiePreview || null,
      selfieUrl: item.selfieUrl || null,
      syncStatus: 'pending', // 'pending' | 'syncing' | 'synced' | 'failed'
      attempts: 0,
      lastError: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }

    filtered.unshift(queueItem)
    await savePresensiQueue(filtered)

    // Trigger background sync secara hening (non-blocking)
    setTimeout(() => {
      processPresensiQueue().catch(err => console.warn('[PresensiQueue] Background sync error:', err))
    }, 100)

    return queueItem
  } catch (err) {
    console.error('[PresensiQueue] Gagal enqueue presensi:', err)
    return null
  }
}

/**
 * Upload foto selfie ke Supabase Storage
 */
async function uploadSelfieBlob(blob, nisn, tipe, tanggal) {
  if (!blob) return null
  try {
    const fileName = `${nisn}_${tipe}_${tanggal}_${Date.now()}.jpg`
    const { error } = await supabase.storage
      .from('selfie-presensi')
      .upload(fileName, blob, { contentType: 'image/jpeg', upsert: true, cacheControl: '31536000' })

    if (error) {
      console.warn('[PresensiQueue] Upload selfie storage error:', error.message)
      return null
    }

    const { data: urlData } = supabase.storage.from('selfie-presensi').getPublicUrl(fileName)
    return urlData?.publicUrl || null
  } catch (err) {
    console.warn('[PresensiQueue] Error saat upload selfie blob:', err)
    return null
  }
}

/**
 * Kirim notifikasi ke orang tua di background setelah data tersimpan di server
 */
async function triggerNotifications(item, selfieUrl) {
  try {
    const tipeLabel = item.tipe === 'pulang' ? 'Pulang' : 'Masuk'
    const statusLabel = item.status === 'T' ? 'Terlambat' : item.status === 'H' ? 'Hadir' : item.status

    // 1. Broadcast ke channel orang tua di Supabase Realtime
    const channelsToSend = [`notif-ortu-${item.siswa_nisn}`, `app-notif-${item.siswa_nisn}`]
    channelsToSend.forEach(chName => {
      const broadcastCh = supabase.channel(chName, { config: { broadcast: { self: true } } })
      broadcastCh.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await broadcastCh.send({
            type: 'broadcast',
            event: 'presensi_update',
            payload: {
              nisn: item.siswa_nisn,
              namaLengkap: item.nama_lengkap,
              kelas: item.kelas,
              status: item.status,
              statusLabel,
              waktu: item.waktu,
              tipe: item.tipe,
              tipeLabel,
              tanggal: item.tanggal,
              selfieUrl,
              lokasi: item.keterangan || ''
            }
          })
          setTimeout(() => supabase.removeChannel(broadcastCh), 3000)
        }
      })
    })

    // 2. Kirim Google FCM Push Notification
    sendFCMPushNotification({
      nisn: item.siswa_nisn,
      title: `Presensi ${tipeLabel} Siswa (${statusLabel} - ${item.waktu} WIB)`,
      body: `${item.nama_lengkap} - Presensi ${tipeLabel} pukul ${item.waktu} WIB (${statusLabel}).`,
      image: selfieUrl || undefined,
      targetMenu: 'PRESENSI',
      data: { tag: `presensi-${item.siswa_nisn}-${item.tipe}`, tipe: item.tipe }
    }).catch(err => console.warn('[PresensiQueue FCM] Error:', err))

    // 3. Webhook LINE Notify (pakai supabase.functions.invoke agar header x-client-info / ebm_token ikut terkirim)
    supabase.functions.invoke('line-notify', {
      body: {
        nisn: item.siswa_nisn,
        nama: item.nama_lengkap,
        kelas: item.kelas,
        status: item.status,
        waktu: item.waktu,
        tipe: item.tipe,
        fotoUrl: selfieUrl,
        keterangan: item.keterangan || '-'
      }
    }).catch(err => console.warn('[PresensiQueue LINE] Error:', err))
  } catch (err) {
    console.warn('[PresensiQueue] Gagal kirim notifikasi background:', err)
  }
}

/**
 * Mencoba mengirim presensi langsung ke Supabase terlebih dahulu (Online-first).
 * Jika berhasil dalam waktu timeout (default 3.5 detik):
 *   - Mengembalikan { success: true, isServerSynced: true, queueItem }
 * Jika timeout / offline / gagal:
 *   - Otomatis menyimpan ke antrean lokal IndexedDB (Optimistic Fallback)
 *   - Mengembalikan { success: true, isServerSynced: false, queueItem }
 */
export async function submitPresensiDirectOrQueue(item, timeoutMs = 12000) {
  const queueItem = {
    id: item.id || `pq_${item.siswa_nisn}_${item.tanggal}_${item.tipe}_${Date.now()}`,
    tanggal: item.tanggal,
    tipe: item.tipe,
    siswa_nisn: item.siswa_nisn,
    nama_lengkap: item.nama_lengkap || '',
    kelas: item.kelas || '-',
    tahun_ajaran_id: item.tahun_ajaran_id || null,
    status: item.status || 'H',
    waktu: item.waktu || '07:00',
    metode: item.metode || 'qr_scan',
    keterangan: item.keterangan || '',
    qr_token: item.qr_token || null,
    selfieBlob: item.selfieBlob || null,
    selfiePreview: item.selfiePreview || null,
    selfieUrl: item.selfieUrl || null,
    syncStatus: 'pending', // 'pending' | 'syncing' | 'synced' | 'failed'
    attempts: 0,
    lastError: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }

  // Selalu coba kirim langsung (navigator.onLine tidak akurat di WebView HP)
  if (true) {
    try {
      // 0. WAJIB verifikasi token QR di sisi server jika metode = qr_scan
      if (queueItem.metode === 'qr_scan') {
        const qrCheck = await withTimeout(
          verifyQrTokenOnServer(queueItem.qr_token, queueItem.tanggal, 'online'),
          timeoutMs
        )
        if (!qrCheck.valid && qrCheck.definitive) {
          return {
            success: false,
            isServerSynced: false,
            error: 'QR Code tidak valid atau sudah kadaluarsa. Silakan scan ulang QR terbaru dari TV sekolah.',
            queueItem
          }
        }
        if (!qrCheck.valid && !qrCheck.definitive) {
          throw new Error('TIMEOUT_SERVER')
        }
      }

      // 1. FAST DIRECT UPSERT KE SUPABASE DENGAN TIMEOUT + AUTO REFRESH TOKEN
      const upsertPromise = upsertPresensiWithAutoRefresh({
        tanggal: queueItem.tanggal,
        tahun_ajaran_id: queueItem.tahun_ajaran_id || null,
        kelas: queueItem.kelas || '-',
        siswa_nisn: queueItem.siswa_nisn,
        status: queueItem.status,
        waktu: queueItem.waktu,
        metode: queueItem.metode,
        tipe: queueItem.tipe,
        selfie_url: queueItem.selfieUrl || null,
        keterangan: queueItem.keterangan || '',
        updated_at: new Date().toISOString()
      })

      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('TIMEOUT_SERVER')), timeoutMs)
      )

      const { error: upsertErr } = await Promise.race([upsertPromise, timeoutPromise])

      if (!upsertErr) {
        // BERHASIL LANGSUNG TERVERIFIKASI DI SERVER!
        queueItem.syncStatus = 'synced'

        // Simpan ke IndexedDB lokal sebagai status synced
        const queue = await getPresensiQueue()
        const filtered = queue.filter(
          q => !(q.siswa_nisn === queueItem.siswa_nisn && q.tanggal === queueItem.tanggal && q.tipe === queueItem.tipe)
        )
        filtered.unshift(queueItem)
        await savePresensiQueue(filtered)

        // Upload selfie & kirim notifikasi secara asynchronous di background
        setTimeout(async () => {
          let finalSelfieUrl = queueItem.selfieUrl
          if (!finalSelfieUrl && queueItem.selfieBlob) {
            try {
              finalSelfieUrl = await uploadSelfieBlob(queueItem.selfieBlob, queueItem.siswa_nisn, queueItem.tipe, queueItem.tanggal)
              if (finalSelfieUrl) {
                await supabase.from('presensi_harian').update({
                  selfie_url: finalSelfieUrl,
                  updated_at: new Date().toISOString()
                }).eq('tanggal', queueItem.tanggal).eq('siswa_nisn', queueItem.siswa_nisn).eq('tipe', queueItem.tipe)

                const qCurrent = await getPresensiQueue()
                const tIdx = qCurrent.findIndex(q => q.id === queueItem.id)
                if (tIdx !== -1) {
                  qCurrent[tIdx].selfieUrl = finalSelfieUrl
                  qCurrent[tIdx].selfieBlob = null
                  await savePresensiQueue(qCurrent)
                }
              }
            } catch (err) {
              console.warn('[PresensiQueue] Gagal upload selfie background:', err)
            }
          }
          triggerNotifications(queueItem, finalSelfieUrl).catch(() => {})
        }, 100)

        return { success: true, isServerSynced: true, queueItem }
      } else {
        const errMsg = friendlyError(upsertErr)
        queueItem.lastError = errMsg
        console.warn('[PresensiQueue] Upsert langsung ditolak server:', upsertErr.message)
        if (isAuthOrRlsError(upsertErr) || isPastDateError(upsertErr)) {
          return { success: false, isServerSynced: false, error: errMsg, queueItem }
        }
      }
    } catch (err) {
      queueItem.lastError = friendlyError(err)
      console.warn('[PresensiQueue] Pengiriman langsung ke server gagal/timeout, beralih ke antrean lokal:', err.message)
    }
  }

  // JIKA OFFLINE / TIMEOUT: SIMPAN KE ANTRIAN LOKAL INDEXEDDB
  queueItem.syncStatus = 'pending'
  const queue = await getPresensiQueue()
  const filtered = queue.filter(
    q => !(q.siswa_nisn === queueItem.siswa_nisn && q.tanggal === queueItem.tanggal && q.tipe === queueItem.tipe)
  )
  filtered.unshift(queueItem)
  await savePresensiQueue(filtered)

  // Picu background sync untuk mencoba terus saat internet siap
  setTimeout(() => {
    processPresensiQueue().catch(err => console.warn('[PresensiQueue] Background sync error:', err))
  }, 500)

  return { success: true, isServerSynced: false, queueItem }
}

/**
 * Worker Background Sync: Mengunggah antrean yang tertunda ke Supabase
 */
export async function processPresensiQueue() {
  if (isProcessingQueue) {
    // Jika proses sebelumnya macet > 60 detik, paksa lepas kuncinya
    if (Date.now() - processingStartedAt < 60000) return
    console.warn('[PresensiQueue] Kunci proses macet, direset.')
  }

  isProcessingQueue = true
  processingStartedAt = Date.now()

  try {
    let queue = await getPresensiQueue()
    const { cleaned, removedCount } = pruneExpiredQueueItems(queue)
    if (removedCount > 0) {
      await savePresensiQueue(cleaned)
      queue = cleaned
    }
    const pendingItems = queue.filter(q => q.syncStatus === 'pending' || q.syncStatus === 'failed')

    if (pendingItems.length === 0) {
      isProcessingQueue = false
      return
    }

    console.log(`[PresensiQueue] Memulai silent sync untuk ${pendingItems.length} data...`)

    for (const item of pendingItems) {
      try {
        // 0. KHUSUS OFFLINE SYNC QR: Server WAJIB memverifikasi bahwa token benar-benar
        // pernah diterbitkan oleh TV sekolah pada hari tersebut (ANTI-QR PALSU PYTHON!)
        if (item.metode === 'qr_scan') {
          const qrCheck = await withTimeout(
            verifyQrTokenOnServer(item.qr_token, item.tanggal, 'sync'),
            12000
          )
          if (!qrCheck.valid && qrCheck.definitive) {
            throw new Error('INVALID_QR_TOKEN: QR Code tidak sah atau tidak pernah diterbitkan oleh TV sekolah.')
          }
          if (!qrCheck.valid && !qrCheck.definitive) {
            throw new Error('TIMEOUT_SERVER')
          }
        }

        // 1. FAST UPSERT KE TABEL presensi_harian TERLEBIH DAHULU (Prioritas Utama: Data Kehadiran Teks Masuk Server)
        let finalSelfieUrl = item.selfieUrl || null
        const { error: upsertErr } = await withTimeout(upsertPresensiWithAutoRefresh({
          tanggal: item.tanggal,
          tahun_ajaran_id: item.tahun_ajaran_id || null,
          kelas: item.kelas || '-',
          siswa_nisn: item.siswa_nisn,
          status: item.status,
          waktu: item.waktu,
          metode: item.metode,
          tipe: item.tipe,
          selfie_url: finalSelfieUrl,
          keterangan: item.keterangan || '',
          updated_at: new Date().toISOString()
        }), 15000)

        if (upsertErr) throw upsertErr

        // 2. Tandai status antrean lokal menjadi 'synced' SEGERA setelah record database tersimpan
        queue = await getPresensiQueue()
        let targetIndex = queue.findIndex(q => q.id === item.id)
        if (targetIndex !== -1) {
          queue[targetIndex] = {
            ...queue[targetIndex],
            syncStatus: 'synced',
            lastError: null,
            updatedAt: new Date().toISOString()
          }
          await savePresensiQueue(queue)
        }

        // 3. Upload selfie jika ada blob dan belum ada selfieUrl (Non-blocking terhadap pencatatan kehadiran)
        if (!finalSelfieUrl && item.selfieBlob) {
          try {
            finalSelfieUrl = await uploadSelfieBlob(item.selfieBlob, item.siswa_nisn, item.tipe, item.tanggal)
            if (finalSelfieUrl) {
              await supabase.from('presensi_harian').update({
                selfie_url: finalSelfieUrl,
                updated_at: new Date().toISOString()
              }).eq('tanggal', item.tanggal).eq('siswa_nisn', item.siswa_nisn).eq('tipe', item.tipe)

              queue = await getPresensiQueue()
              targetIndex = queue.findIndex(q => q.id === item.id)
              if (targetIndex !== -1) {
                queue[targetIndex].selfieUrl = finalSelfieUrl
                queue[targetIndex].selfieBlob = null // Hapus blob untuk menghemat storage IndexedDB
                await savePresensiQueue(queue)
              }
            }
          } catch (selfieErr) {
            console.warn('[PresensiQueue] Gagal upload selfie blob (namun kehadiran teks telah aman tersimpan):', selfieErr)
          }
        }

        // 4. Kirim notifikasi non-blocking
        triggerNotifications(item, finalSelfieUrl).catch(() => {})

        // 5. Beri sinyal ke UI bahwa data sudah tersinkronisasi
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('ebm-presensi-synced', {
              detail: {
                id: item.id,
                siswa_nisn: item.siswa_nisn,
                tanggal: item.tanggal,
                tipe: item.tipe,
                selfieUrl: finalSelfieUrl,
                status: item.status
              }
            })
          )
        }

        console.log(`[PresensiQueue] ✅ Sukses sinkronisasi presensi ${item.tipe} untuk ${item.siswa_nisn}`)
      } catch (err) {
        console.warn(`[PresensiQueue] Gagal sinkronisasi item ${item.id}:`, err)
        queue = await getPresensiQueue()
        if (isPastDateError(err) || isInvalidQrError(err)) {
          await savePresensiQueue(queue.filter(q => q.id !== item.id))
          if (isInvalidQrError(err) && typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('ebm-presensi-rejected', {
                detail: {
                  id: item.id,
                  siswa_nisn: item.siswa_nisn,
                  tanggal: item.tanggal,
                  tipe: item.tipe,
                  reason: friendlyError(err)
                }
              })
            )
          }
        } else {
          const targetIndex = queue.findIndex(q => q.id === item.id)
          if (targetIndex !== -1) {
            queue[targetIndex].attempts = (queue[targetIndex].attempts || 0) + 1
            queue[targetIndex].lastError = friendlyError(err)
            queue[targetIndex].syncStatus = 'failed'
            queue[targetIndex].updatedAt = new Date().toISOString()
            await savePresensiQueue(queue)
          }
        }
      }
    }
  } finally {
    isProcessingQueue = false
  }
}

/**
 * Pemicu sinkronisasi manual dari tombol UI
 */
export async function forceSyncPendingQueue() {
  try {
    const queue = await getPresensiQueue()
    const pending = queue.filter(q => q.syncStatus === 'pending' || q.syncStatus === 'failed')
    if (pending.length === 0) {
      return { success: true, count: 0, message: 'Semua data telah tersinkronisasi.' }
    }
    await processPresensiQueue()
    // Bila worker lain sedang berjalan, tunggu sebentar lalu cek ulang
    await new Promise(r => setTimeout(r, 1500))
    const queueAfter = await getPresensiQueue()
    const remaining = queueAfter.filter(q => q.syncStatus === 'pending' || q.syncStatus === 'failed')
    if (remaining.length === 0) {
      return { success: true, count: pending.length, message: 'Seluruh data berhasil disinkronkan ke server sekolah!' }
    } else {
      const reason = remaining.find(q => q.lastError)?.lastError
      return {
        success: false,
        count: remaining.length,
        message: `${remaining.length} data masih belum terkirim.${reason ? `\n\nPenyebab: ${reason}` : ''}\n\nPastikan internet aktif, lalu coba lagi. Jika tetap gagal, screenshot pesan ini ke guru/IT.`
      }
    }
  } catch (err) {
    return { success: false, count: 0, message: err.message || 'Gagal sinkronisasi' }
  }
}

// Inisialisasi otomatis: Pasang listener online untuk memproses antrean saat sinyal pulih
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    console.log('[PresensiQueue] Koneksi internet kembali aktif. Menjalankan sinkronisasi...')
    processPresensiQueue().catch(() => {})
  })

  // Jalankan pengecekan berkala setiap 20 detik jika ada antrean tertunda
  setInterval(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      processPresensiQueue().catch(() => {})
    }
  }, 20000)
}
