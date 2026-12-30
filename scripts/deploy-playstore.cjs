#!/usr/bin/env node
/**
 * scripts/deploy-playstore.cjs
 *
 * Upload file .aab eBudiMulia langsung ke Google Play Console via Android Publisher API v3.
 * Tanpa dependensi eksternal (pure Node.js crypto + fetch).
 * Kredensial dibaca dari ~/.googleplay/ebudimulia-play-service-account.json (di luar repo Git).
 *
 * Penggunaan:
 *   npm run deploy:playstore
 *   npm run deploy:playstore -- --draft
 *   npm run deploy:playstore -- --track=production --status=completed
 *   npm run deploy:playstore -- --track=internal --draft
 *   npm run deploy:playstore -- --aab=eBudiMulia-v2.0.5-b31.aab --notes="Pembaruan fitur baru"
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')

const rootDir = path.resolve(__dirname, '..')
const defaultKeyPath = path.join(os.homedir(), '.googleplay', 'ebudimulia-play-service-account.json')
const keyPath = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT || defaultKeyPath

const args = process.argv.slice(2)
const getArg = (name) => {
  const found = args.find((a) => a.startsWith(`--${name}=`))
  return found ? found.slice(name.length + 3).trim() : null
}

function base64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8')
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

async function getGoogleAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claim = base64Url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  }))

  const signingInput = `${header}.${claim}`
  const signer = crypto.createSign('RSA-SHA256')
  signer.update(signingInput)
  signer.end()
  const signature = base64Url(signer.sign(sa.private_key))
  const assertion = `${signingInput}.${signature}`

  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok || !json.access_token) {
    throw new Error(`OAuth2 token gagal (${res.status}): ${json.error_description || json.error || JSON.stringify(json)}`)
  }
  return json.access_token
}

function resolvePackageName() {
  try {
    const capCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'capacitor.config.json'), 'utf8'))
    if (capCfg.appId) return capCfg.appId
  } catch {
    // fallback
  }
  return 'com.ebudimulia.portal'
}

function resolveAndroidMeta() {
  let versionName = ''
  let versionCode = ''
  try {
    const gradle = fs.readFileSync(path.join(rootDir, 'android', 'app', 'build.gradle'), 'utf8')
    const vn = gradle.match(/versionName\s+["']([^"']+)["']/)
    const vc = gradle.match(/versionCode\s+(\d+)/)
    if (vn?.[1]) versionName = vn[1]
    if (vc?.[1]) versionCode = vc[1]
  } catch {
    // ignore
  }
  return { versionName, versionCode }
}

function resolveAabPath(meta) {
  const aabArg = getArg('aab')
  if (aabArg) {
    return path.isAbsolute(aabArg) ? aabArg : path.join(rootDir, aabArg)
  }
  if (meta.versionName && meta.versionCode) {
    const expected = path.join(rootDir, `eBudiMulia-v${meta.versionName}-b${meta.versionCode}.aab`)
    if (fs.existsSync(expected)) return expected
  }
  const candidates = fs
    .readdirSync(rootDir)
    .filter((f) => /^eBudiMulia-.*\.aab$/i.test(f))
    .map((f) => {
      const full = path.join(rootDir, f)
      return { full, mtime: fs.statSync(full).mtimeMs }
    })
    .sort((a, b) => b.mtime - a.mtime)
  return candidates[0]?.full || ''
}

async function apiFetch(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = { raw: text }
  }
  if (!res.ok) {
    const msg = json?.error?.message || text || `HTTP ${res.status}`
    const err = new Error(`Google Play API Error (${res.status}): ${msg}`)
    err.status = res.status
    err.body = json
    throw err
  }
  return json
}

async function main() {
  if (!fs.existsSync(keyPath)) {
    console.error(`❌ File Service Account JSON tidak ditemukan: ${keyPath}`)
    process.exit(1)
  }

  const sa = JSON.parse(fs.readFileSync(keyPath, 'utf8'))
  if (!sa.client_email || !sa.private_key) {
    console.error('❌ File Service Account JSON tidak valid (client_email / private_key kosong).')
    process.exit(1)
  }

  const packageName = resolvePackageName()
  const meta = resolveAndroidMeta()
  const aabPath = resolveAabPath(meta)
  if (!aabPath || !fs.existsSync(aabPath)) {
    console.error('❌ File .aab tidak ditemukan. Jalankan build Android terlebih dahulu atau tentukan --aab=...')
    process.exit(1)
  }

  const track = getArg('track') || 'production'
  const status = args.includes('--draft') ? 'draft' : (getArg('status') || 'completed')
  const notesArg = getArg('notes')
  const defaultNotesId =
    'Pembaruan eBudiMulia:\n' +
    '• Info Tugas, PR & Ulangan Kelas dengan pengingat otomatis H-2 & H-1 dan ceklist selesai.\n' +
    '• Penyempurnaan Budi Mulia Space & Wrapped: 6 kecepatan timelapse selfie (0,5x-2x) lebih mulus.\n' +
    '• Peningkatan keamanan akun, performa aplikasi lebih ringan, serta perbaikan kestabilan.'
  const releaseNotesText = (notesArg || defaultNotesId).slice(0, 495)

  const aabBuf = fs.readFileSync(aabPath)
  const sizeMb = (aabBuf.length / (1024 * 1024)).toFixed(2)
  console.log(`\n🤖 [Deploy Google Play] Memulai upload ${path.basename(aabPath)} (${sizeMb} MB)...`)
  console.log(`   • Package : ${packageName}`)
  console.log(`   • Track   : ${track} (${status})`)
  console.log(`   • Akun SA : ${sa.client_email}\n`)

  // 1. OAuth2 Access Token
  const token = await getGoogleAccessToken(sa)
  const baseApi = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}`
  const uploadBase = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${encodeURIComponent(packageName)}`

  // 2. Buat Edit session
  console.log('1/4 Membuka sesi edit Play Console...')
  const edit = await apiFetch(`${baseApi}/edits`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  })
  const editId = edit.id

  // 3. Upload AAB bundle
  console.log(`2/4 Mengunggah ${path.basename(aabPath)} (${sizeMb} MB)...`)
  const bundle = await apiFetch(`${uploadBase}/edits/${editId}/bundles?uploadType=media`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: aabBuf
  })
  const uploadedCode = String(bundle.versionCode)
  console.log(`    ✓ Bundle diterima Play Console (versionCode: ${uploadedCode})`)

  // 4. Pasang ke track release
  const releaseName = meta.versionName ? `${meta.versionName} (${uploadedCode})` : uploadedCode
  console.log(`3/4 Menyiapkan rilis "${releaseName}" di track "${track}" (status: ${status})...`)
  await apiFetch(`${baseApi}/edits/${editId}/tracks/${encodeURIComponent(track)}`, token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      track,
      releases: [
        {
          name: releaseName,
          versionCodes: [uploadedCode],
          status,
          releaseNotes: [
            { language: 'id', text: releaseNotesText },
            { language: 'en-US', text: releaseNotesText }
          ]
        }
      ]
    })
  })

  // 5. Commit Edit (otomatis fallback changesNotSentForReview=true jika Managed Publishing / antrean review aktif)
  console.log('4/4 Menyimpan & mengirim perubahan ke Google Play Console...')
  let committedWithQueue = false
  try {
    await apiFetch(`${baseApi}/edits/${editId}:commit`, token, { method: 'POST' })
  } catch (commitErr) {
    if (String(commitErr.message || '').includes('changesNotSentForReview')) {
      await apiFetch(`${baseApi}/edits/${editId}:commit?changesNotSentForReview=true`, token, { method: 'POST' })
      committedWithQueue = true
    } else {
      throw commitErr
    }
  }

  console.log(`\n✅ [Deploy Google Play] BERHASIL! Versi ${releaseName} sudah masuk ke track "${track}".`)
  if (committedWithQueue) {
    console.log('   ℹ️ Catatan: Tersimpan di Publishing Overview (Managed Publishing) — tinggal klik "Send for review" di Play Console.\n')
  } else if (status === 'draft') {
    console.log('   ℹ️ Catatan: Tersimpan sebagai Draft release — tinggal cek & klik Rollout di Play Console.\n')
  } else {
    console.log('   🚀 Rilis sudah dikirim ke review Google Play!\n')
  }
}

main().catch((err) => {
  console.error('\n❌ [Deploy Google Play] Gagal:', err.message)
  process.exit(1)
})
