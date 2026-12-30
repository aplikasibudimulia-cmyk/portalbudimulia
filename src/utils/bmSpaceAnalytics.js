/**
 * bmSpaceAnalytics.js
 * Pelacakan progres pengguna Budi Mulia Space & eBudiMulia Wrapped yang super hemat egress:
 * - Fire-and-forget ke RPC `fn_track_bm_space_event` (1 baris per siswa per TA, ~250 byte/event).
 * - Deduplikasi otomatis per sesi untuk `open_space`, `open_wrapped`, dan `view_slide`
 *   agar tidak pernah mengirim request berulang saat siswa bolak-balik layar.
 */
import { Capacitor } from '@capacitor/core'
import { supabase } from '../supabaseClient'

const sentOnceKeys = new Set()
const highestSlideByTa = new Map()
let rpcUnavailable = false

function detectPlatform() {
  try {
    const p = Capacitor.getPlatform()
    if (p === 'android' || p === 'ios') return p
  } catch {
    // ignore
  }
  return 'web'
}

export function trackBmSpaceEvent({ taKey, event, slide = null } = {}) {
  if (rpcUnavailable || !event) return
  const cleanTa = String(taKey || 'default').trim() || 'default'

  // Deduplikasi per sesi untuk event buka/slide agar sangat hemat egress
  if (event === 'open_space' || event === 'open_wrapped') {
    const dedupKey = `${cleanTa}:${event}`
    if (sentOnceKeys.has(dedupKey)) return
    sentOnceKeys.add(dedupKey)
  } else if (event === 'view_slide') {
    const slideNum = Number(slide) || 0
    const prevMax = highestSlideByTa.get(cleanTa) || 1
    if (slideNum <= prevMax) return
    highestSlideByTa.set(cleanTa, slideNum)
  }

  // Fire-and-forget di background (tidak pernah memblokir UI siswa)
  Promise.resolve(
    supabase.rpc('fn_track_bm_space_event', {
      p_ta_key: cleanTa,
      p_event: event,
      p_slide: slide !== null && slide !== undefined ? Number(slide) : null,
      p_platform: detectPlatform(),
    })
  )
    .then(({ error }) => {
      if (error) {
        const msg = String(error.message || '').toLowerCase()
        if (error.code === 'PGRST202' || msg.includes('does not exist') || msg.includes('could not find the function')) {
          rpcUnavailable = true
        }
      }
    })
    .catch(() => {})
}
