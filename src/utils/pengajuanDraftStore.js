// Persistent auto-draft storage for SiswaPengajuanPoinSection.
// Stores lightweight form metadata in localStorage and compressed file buffers in IndexedDB
// so switching apps/tabs or mobile browser RAM eviction never wipes a student's work.

const DRAFT_META_PREFIX = 'ebm_pengajuan_poin_draft_v1_'
const IDB_NAME = 'ebm_pengajuan_draft_db'
const IDB_VERSION = 1
const IDB_STORE = 'files'
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours

function openDraftDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null)
      return
    }
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function serializeEntry(entry) {
  if (!entry || !entry.file) return null
  try {
    const buffer = typeof entry.file.arrayBuffer === 'function'
      ? await entry.file.arrayBuffer()
      : null
    if (!buffer) return null
    return {
      buffer,
      preview: entry.preview || null,
      name: entry.name || entry.file.name || 'bukti.jpg',
      size: entry.size || entry.file.size || buffer.byteLength,
      type: entry.type || entry.file.type || 'image/jpeg',
    }
  } catch {
    return null
  }
}

function deserializeEntry(raw) {
  if (!raw || !raw.buffer) return null
  try {
    const file = new File([raw.buffer], raw.name || 'bukti.jpg', {
      type: raw.type || 'image/jpeg',
      lastModified: Date.now(),
    })
    return {
      file,
      preview: raw.preview || null,
      name: raw.name || file.name,
      size: raw.size || file.size,
      type: raw.type || file.type,
    }
  } catch {
    return null
  }
}

export async function savePengajuanDraft(nisn, meta, filePayload) {
  if (!nisn || !meta) return
  try {
    const payload = { ...meta, savedAt: Date.now() }
    localStorage.setItem(`${DRAFT_META_PREFIX}${nisn}`, JSON.stringify(payload))
  } catch {}

  try {
    const db = await openDraftDb()
    if (!db) return

    const serializedFiles = []
    if (Array.isArray(filePayload?.files)) {
      for (const f of filePayload.files) {
        const s = await serializeEntry(f)
        if (s) serializedFiles.push(s)
      }
    }

    const serializedSlotFiles = {}
    if (filePayload?.slotFiles && typeof filePayload.slotFiles === 'object') {
      for (const [k, v] of Object.entries(filePayload.slotFiles)) {
        const s = await serializeEntry(v)
        if (s) serializedSlotFiles[k] = s
      }
    }

    const serializedResubmitNewFiles = []
    if (Array.isArray(filePayload?.resubmitNewFiles)) {
      for (const f of filePayload.resubmitNewFiles) {
        const s = await serializeEntry(f)
        if (s) serializedResubmitNewFiles.push(s)
      }
    }

    await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite')
        tx.objectStore(IDB_STORE).put(
          {
            savedAt: Date.now(),
            files: serializedFiles,
            slotFiles: serializedSlotFiles,
            resubmitNewFiles: serializedResubmitNewFiles,
          },
          `draft_${nisn}`
        )
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
      } catch {
        resolve()
      }
    })
    db.close()
  } catch {}
}

export async function loadPengajuanDraft(nisn) {
  if (!nisn) return null
  let meta = null
  try {
    const raw = localStorage.getItem(`${DRAFT_META_PREFIX}${nisn}`)
    if (!raw) return null
    meta = JSON.parse(raw)
    if (!meta || !meta.savedAt || Date.now() - meta.savedAt > DRAFT_TTL_MS) {
      await clearPengajuanDraft(nisn)
      return null
    }
  } catch {
    return null
  }

  const restored = {
    meta,
    files: [],
    slotFiles: {},
    resubmitNewFiles: [],
  }

  try {
    const db = await openDraftDb()
    if (!db) return restored

    const record = await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly')
        const req = tx.objectStore(IDB_STORE).get(`draft_${nisn}`)
        req.onsuccess = () => resolve(req.result || null)
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
    db.close()

    if (record) {
      if (Array.isArray(record.files)) {
        restored.files = record.files.map(deserializeEntry).filter(Boolean)
      }
      if (record.slotFiles && typeof record.slotFiles === 'object') {
        const map = {}
        for (const [k, v] of Object.entries(record.slotFiles)) {
          const item = deserializeEntry(v)
          if (item) map[k] = item
        }
        restored.slotFiles = map
      }
      if (Array.isArray(record.resubmitNewFiles)) {
        restored.resubmitNewFiles = record.resubmitNewFiles.map(deserializeEntry).filter(Boolean)
      }
    }
  } catch {}

  return restored
}

export async function clearPengajuanDraft(nisn) {
  if (!nisn) return
  try {
    localStorage.removeItem(`${DRAFT_META_PREFIX}${nisn}`)
  } catch {}

  try {
    const db = await openDraftDb()
    if (!db) return
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite')
        tx.objectStore(IDB_STORE).delete(`draft_${nisn}`)
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
      } catch {
        resolve()
      }
    })
    db.close()
  } catch {}
}
