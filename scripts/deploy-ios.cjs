#!/usr/bin/env node
/**
 * scripts/deploy-ios.cjs
 *
 * Upload file .ipa eBudiMulia ke Apple App Store Connect sekaligus OTOMATIS:
 *   1. Upload .ipa via xcrun altool
 *   2. Menunggu Apple selesai memproses build (processingState === 'VALID')
 *   3. Mengisi Export Compliance (usesNonExemptEncryption = false) jika belum terisi
 *   4. Membuat / memperbarui App Store Version sesuai MARKETING_VERSION Xcode
 *   5. Memasang build + mengisi Release Notes (whatsNew) pada semua lokalisasi
 *   6. Mengirim langsung ke App Review (Submit for Review -> Waiting for Review!)
 *
 * Kredensial dibaca dari ~/.appstoreconnect/ebudimulia-ios.json (di luar repo Git)
 * dan kunci privat dari ~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8.
 *
 * Penggunaan:
 *   npm run deploy:ios                             (Upload + Otomatis Submit Review!)
 *   npm run deploy:ios -- --draft                  (Upload + pasang build + isi What's New, TANPA Submit)
 *   npm run deploy:ios -- --upload-only            (Hanya upload ke App Store Connect / TestFlight)
 *   npm run deploy:ios -- --submit-only            (Skip upload, langsung submit build terbaru)
 *   npm run deploy:ios -- --notes="Catatan rilis"  (Custom What's New)
 *   npm run deploy:ios -- --ipa=eBudiMulia-v2.0.8-b32.ipa
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const rootDir = path.resolve(__dirname, '..')
const ascDir = path.join(os.homedir(), '.appstoreconnect')
const cfgPath = path.join(ascDir, 'ebudimulia-ios.json')

const args = process.argv.slice(2)
const getArg = (name) => {
  const found = args.find((a) => a.startsWith(`--${name}=`))
  return found ? found.slice(name.length + 3).trim() : null
}
const uploadOnly = args.includes('--upload-only')
const submitOnly = args.includes('--submit-only')
const draftOnly = args.includes('--draft')

function base64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8')
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function createAscJwt(apiKeyId, apiIssuerId, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000)
  const header = base64Url(JSON.stringify({ alg: 'ES256', kid: apiKeyId, typ: 'JWT' }))
  const payload = base64Url(JSON.stringify({
    iss: apiIssuerId,
    iat: now,
    exp: now + 900,
    aud: 'appstoreconnect-v1'
  }))
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${payload}`), {
    key: privateKeyPem,
    dsaEncoding: 'ieee-p1363'
  })
  return `${header}.${payload}.${base64Url(sig)}`
}

function resolveBundleId() {
  try {
    const capCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'capacitor.config.json'), 'utf8'))
    if (capCfg.appId) return capCfg.appId
  } catch {
    // fallback
  }
  return 'com.ebudimulia.portal'
}

function resolveIosMeta() {
  let versionString = ''
  let buildNumber = ''
  try {
    const pbx = fs.readFileSync(path.join(rootDir, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj'), 'utf8')
    const verMatch = pbx.match(/MARKETING_VERSION\s*=\s*([0-9.]+)\s*;/)
    const bldMatch = pbx.match(/CURRENT_PROJECT_VERSION\s*=\s*([0-9]+)\s*;/)
    if (verMatch?.[1]) versionString = verMatch[1]
    if (bldMatch?.[1]) buildNumber = bldMatch[1]
  } catch {
    // ignore
  }
  return { versionString, buildNumber }
}

function resolveIpaPath(meta) {
  const ipaArg = getArg('ipa')
  if (ipaArg) {
    return path.isAbsolute(ipaArg) ? ipaArg : path.join(rootDir, ipaArg)
  }
  if (meta.versionString && meta.buildNumber) {
    const expected = path.join(rootDir, `eBudiMulia-v${meta.versionString}-b${meta.buildNumber}.ipa`)
    if (fs.existsSync(expected)) return expected
  }
  const candidates = fs
    .readdirSync(rootDir)
    .filter((f) => /^eBudiMulia-.*\.ipa$/i.test(f))
    .map((f) => {
      const full = path.join(rootDir, f)
      return { full, mtime: fs.statSync(full).mtimeMs }
    })
    .sort((a, b) => b.mtime - a.mtime)
  return candidates[0]?.full || ''
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main() {
  let fileCfg = {}
  if (fs.existsSync(cfgPath)) {
    fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
  }

  const apiKeyId = process.env.ASC_API_KEY_ID || fileCfg.apiKeyId || ''
  const apiIssuerId = process.env.ASC_API_ISSUER_ID || fileCfg.apiIssuerId || ''
  if (!apiKeyId || !apiIssuerId) {
    console.error('❌ Konfigurasi App Store Connect API belum lengkap.')
    console.error(`   Pastikan ${cfgPath} berisi { "apiKeyId": "...", "apiIssuerId": "..." }`)
    process.exit(1)
  }

  const p8Path = path.join(ascDir, 'private_keys', `AuthKey_${apiKeyId}.p8`)
  if (!fs.existsSync(p8Path)) {
    console.error(`❌ File kunci privat tidak ditemukan: ${p8Path}`)
    process.exit(1)
  }
  const privateKeyPem = fs.readFileSync(p8Path, 'utf8')

  const bundleId = resolveBundleId()
  const meta = resolveIosMeta()
  const versionString = getArg('version') || meta.versionString
  const buildNumber = getArg('build') || meta.buildNumber
  const releaseType = getArg('release-type') || 'AFTER_APPROVAL'
  const notesArg = getArg('notes')
  const defaultNotes =
    'Pembaruan eBudiMulia:\n' +
    '• Info Tugas, PR & Ulangan Kelas lengkap dengan pengingat otomatis H-2 & H-1 dan ceklist selesai.\n' +
    '• Penyempurnaan Budi Mulia Space & eBudiMulia Wrapped: 6 kecepatan timelapse selfie (0,5x-2x) lebih mulus.\n' +
    '• Peningkatan keamanan akun, performa aplikasi lebih ringan, serta perbaikan kestabilan.'
  const whatsNew = (notesArg || defaultNotes).slice(0, 3900)

  const ascFetch = async (endpoint, options = {}) => {
    const jwt = createAscJwt(apiKeyId, apiIssuerId, privateKeyPem)
    const url = endpoint.startsWith('http') ? endpoint : `https://api.appstoreconnect.apple.com${endpoint}`
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${jwt}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    })
    const text = await res.text()
    let json = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      json = { raw: text }
    }
    if (!res.ok) {
      const firstErr = json?.errors?.[0]
      const detail = firstErr ? `${firstErr.title}: ${firstErr.detail}` : text || `HTTP ${res.status}`
      const err = new Error(`App Store Connect API Error (${res.status}): ${detail}`)
      err.status = res.status
      err.body = json
      throw err
    }
    return json
  }

  // ── TAHAP 1: UPLOAD .IPA VIA ALTOOL ──
  if (!submitOnly) {
    const ipaPath = resolveIpaPath(meta)
    if (!ipaPath || !fs.existsSync(ipaPath)) {
      console.error('❌ File .ipa tidak ditemukan. Jalankan build iOS terlebih dahulu atau tentukan --ipa=...')
      process.exit(1)
    }

    const sizeMb = (fs.statSync(ipaPath).size / (1024 * 1024)).toFixed(2)
    console.log(`\n🍎 [Deploy App Store Connect] Mengunggah ${path.basename(ipaPath)} (${sizeMb} MB)...`)
    console.log(`   • Bundle ID : ${bundleId}`)
    console.log(`   • Versi     : ${versionString || '-'} (build ${buildNumber || '-'})`)
    console.log(`   • Mode      : ${uploadOnly ? 'UPLOAD ONLY' : draftOnly ? 'DRAFT (TANPA SUBMIT REVIEW)' : 'UPLOAD + AUTO SUBMIT REVIEW'}\n`)

    execFileSync(
      'xcrun',
      [
        'altool',
        '--upload-app',
        '--type',
        'ios',
        '--file',
        ipaPath,
        '--apiKey',
        apiKeyId,
        '--apiIssuer',
        apiIssuerId
      ],
      { cwd: rootDir, stdio: 'inherit' }
    )
    console.log('\n✓ Upload .ipa selesai diterima Apple.')
  }

  if (uploadOnly) {
    console.log('\n✅ [Deploy App Store Connect] Mode --upload-only selesai!\n')
    return
  }

  if (!versionString || !buildNumber) {
    throw new Error('Versi (MARKETING_VERSION) atau nomor build (CURRENT_PROJECT_VERSION) tidak terdeteksi.')
  }

  // ── TAHAP 2: CARI APP ID DI APP STORE CONNECT ──
  console.log('\n1/5 Mengambil info aplikasi di App Store Connect...')
  const appsRes = await ascFetch(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`)
  const app = appsRes.data?.[0]
  if (!app?.id) {
    throw new Error(`Aplikasi dengan bundleId "${bundleId}" tidak ditemukan di App Store Connect.`)
  }
  const appId = app.id
  console.log(`    ✓ Aplikasi: ${app.attributes?.name} (ID: ${appId})`)

  // ── TAHAP 3: TUNGGU BUILD SELESAI DIPROSES APPLE (VALID) ──
  console.log(`2/5 Menunggu Apple memproses build ${versionString} (${buildNumber}) sampai VALID...`)
  let targetBuild = null
  const maxPollMinutes = 15
  const pollStartedAt = Date.now()
  while (Date.now() - pollStartedAt < maxPollMinutes * 60 * 1000) {
    const buildsRes = await ascFetch(
      `/v1/builds?filter[app]=${appId}&filter[version]=${encodeURIComponent(buildNumber)}&sort=-uploadedDate&limit=5`
    )
    const found = (buildsRes.data || [])[0]
    if (found) {
      const state = found.attributes?.processingState
      if (state === 'VALID') {
        targetBuild = found
        break
      }
      if (state === 'INVALID' || state === 'FAILED') {
        throw new Error(`Apple menolak build ${buildNumber} dengan status: ${state}`)
      }
      const elapsedSec = Math.round((Date.now() - pollStartedAt) / 1000)
      console.log(`    ⏳ Build ${buildNumber} masih ${state} (${elapsedSec} dtk)... cek lagi 15 detik`)
    } else {
      const elapsedSec = Math.round((Date.now() - pollStartedAt) / 1000)
      console.log(`    ⏳ Menunggu build ${buildNumber} muncul di Apple (${elapsedSec} dtk)... cek lagi 15 detik`)
    }
    await sleep(15000)
  }

  if (!targetBuild) {
    throw new Error(`Build ${buildNumber} belum VALID setelah ${maxPollMinutes} menit. Jalankan lagi dengan --submit-only nanti.`)
  }
  console.log(`    ✓ Build ${buildNumber} VALID (ID: ${targetBuild.id})`)

  // Set Export Compliance otomatis (standar HTTPS saja) jika belum terisi
  if (targetBuild.attributes?.usesNonExemptEncryption === null || targetBuild.attributes?.usesNonExemptEncryption === undefined) {
    console.log('    • Mengatur Export Compliance (usesNonExemptEncryption = false)...')
    await ascFetch(`/v1/builds/${targetBuild.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data: {
          type: 'builds',
          id: targetBuild.id,
          attributes: { usesNonExemptEncryption: false }
        }
      })
    })
  }

  // ── TAHAP 4: SIAPKAN APP STORE VERSION + PASANG BUILD + RELEASE NOTES ──
  console.log(`3/5 Menyiapkan versi App Store ${versionString}...`)
  const versionsRes = await ascFetch(`/v1/apps/${appId}/appStoreVersions?filter[platform]=IOS&limit=10`)
  const allVersions = versionsRes.data || []

  const alreadySubmitted = allVersions.find(
    (v) =>
      v.attributes?.versionString === versionString &&
      ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE', 'READY_FOR_SALE'].includes(v.attributes?.appStoreState)
  )
  if (alreadySubmitted) {
    console.log(`\nℹ️ Versi ${versionString} sudah berstatus "${alreadySubmitted.attributes.appStoreState}" di App Store Connect. Tidak perlu submit ulang.\n`)
    return
  }

  let editableVersion = allVersions.find((v) =>
    ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED'].includes(v.attributes?.appStoreState)
  )

  if (!editableVersion) {
    const created = await ascFetch('/v1/appStoreVersions', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'appStoreVersions',
          attributes: {
            platform: 'IOS',
            versionString,
            releaseType
          },
          relationships: {
            app: { data: { type: 'apps', id: appId } }
          }
        }
      })
    })
    editableVersion = created.data
    console.log(`    ✓ Versi baru ${versionString} dibuat (ID: ${editableVersion.id})`)
  } else if (editableVersion.attributes?.versionString !== versionString) {
    const updated = await ascFetch(`/v1/appStoreVersions/${editableVersion.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data: {
          type: 'appStoreVersions',
          id: editableVersion.id,
          attributes: { versionString, releaseType }
        }
      })
    })
    editableVersion = updated.data
    console.log(`    ✓ Draft versi diperbarui menjadi ${versionString} (ID: ${editableVersion.id})`)
  } else {
    console.log(`    ✓ Memakai draft versi ${versionString} yang ada (ID: ${editableVersion.id})`)
  }

  console.log(`4/5 Memasang build ${buildNumber} & mengisi catatan rilis (What's New)...`)
  await ascFetch(`/v1/appStoreVersions/${editableVersion.id}/relationships/build`, {
    method: 'PATCH',
    body: JSON.stringify({
      data: { type: 'builds', id: targetBuild.id }
    })
  })

  const locRes = await ascFetch(`/v1/appStoreVersions/${editableVersion.id}/appStoreVersionLocalizations`)
  for (const loc of locRes.data || []) {
    await ascFetch(`/v1/appStoreVersionLocalizations/${loc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data: {
          type: 'appStoreVersionLocalizations',
          id: loc.id,
          attributes: { whatsNew }
        }
      })
    })
  }
  console.log(`    ✓ Build terpasang & catatan rilis diperbarui (${(locRes.data || []).length} bahasa)`)

  if (draftOnly) {
    console.log(`\n✅ [Deploy App Store Connect] Mode --draft selesai!`)
    console.log(`   • Versi ${versionString} (${buildNumber}) sudah terpasang beserta What's New di App Store Connect.`)
    console.log('   • Belum dikirim ke review — silakan cek What\'s New lalu klik "Submit for Review" secara manual, atau jalankan `npm run deploy:ios -- --submit-only`.\n')
    return
  }

  // ── TAHAP 5: SUBMIT FOR APP REVIEW (Review Submissions API v1) ──
  console.log('5/5 Mengirim versi ke Apple App Review (Submit for Review)...')
  const openSubsRes = await ascFetch(
    `/v1/apps/${appId}/reviewSubmissions?filter[platform]=IOS&filter[state]=READY_FOR_REVIEW,UNRESOLVED_ISSUES`
  )
  let reviewSub = (openSubsRes.data || [])[0]

  if (!reviewSub) {
    const createdSub = await ascFetch('/v1/reviewSubmissions', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'reviewSubmissions',
          attributes: { platform: 'IOS' },
          relationships: {
            app: { data: { type: 'apps', id: appId } }
          }
        }
      })
    })
    reviewSub = createdSub.data
  }

  // Pastikan item versi terpasang pada reviewSubmission ini
  const itemsRes = await ascFetch(`/v1/reviewSubmissions/${reviewSub.id}/items`)
  const hasItem = (itemsRes.data || []).some(
    (it) => it.relationships?.appStoreVersion?.data?.id === editableVersion.id
  )
  if (!hasItem) {
    await ascFetch('/v1/reviewSubmissionItems', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'reviewSubmissionItems',
          relationships: {
            reviewSubmission: { data: { type: 'reviewSubmissions', id: reviewSub.id } },
            appStoreVersion: { data: { type: 'appStoreVersions', id: editableVersion.id } }
          }
        }
      })
    })
  }

  await ascFetch(`/v1/reviewSubmissions/${reviewSub.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      data: {
        type: 'reviewSubmissions',
        id: reviewSub.id,
        attributes: { submitted: true }
      }
    })
  })

  console.log(`\n✅ [Deploy App Store Connect] BERHASIL! Versi ${versionString} (${buildNumber}) sudah langsung masuk "Waiting for Review" di Apple!\n`)
}

main().catch((err) => {
  console.error('\n❌ [Deploy App Store Connect] Gagal:', err.message)
  process.exit(1)
})
