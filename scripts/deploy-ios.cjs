#!/usr/bin/env node
/**
 * scripts/deploy-ios.cjs
 *
 * Upload file .ipa eBudiMulia langsung ke Apple App Store Connect via xcrun altool.
 * Kredensial dibaca dari ~/.appstoreconnect/ebudimulia-ios.json (di luar repo Git)
 * dan kunci privat dari ~/.appstoreconnect/private_keys/AuthKey_<KEY_ID>.p8.
 *
 * Penggunaan:
 *   npm run deploy:ios
 *   npm run deploy:ios -- --ipa=eBudiMulia-v2.0.7-b31.ipa
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const rootDir = path.resolve(__dirname, '..')
const ascDir = path.join(os.homedir(), '.appstoreconnect')
const cfgPath = path.join(ascDir, 'ebudimulia-ios.json')

let fileCfg = {}
if (fs.existsSync(cfgPath)) {
  try {
    fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
  } catch (err) {
    console.error(`❌ Gagal membaca ${cfgPath}:`, err.message)
    process.exit(1)
  }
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

const args = process.argv.slice(2)
const ipaArg = args.find((a) => a.startsWith('--ipa='))?.slice('--ipa='.length).trim()

let ipaPath = ''
if (ipaArg) {
  ipaPath = path.isAbsolute(ipaArg) ? ipaArg : path.join(rootDir, ipaArg)
} else {
  // Prioritaskan IPA yang sesuai MARKETING_VERSION & CURRENT_PROJECT_VERSION di Xcode project
  try {
    const pbx = fs.readFileSync(path.join(rootDir, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj'), 'utf8')
    const verMatch = pbx.match(/MARKETING_VERSION\s*=\s*([0-9.]+)\s*;/)
    const bldMatch = pbx.match(/CURRENT_PROJECT_VERSION\s*=\s*([0-9]+)\s*;/)
    if (verMatch?.[1] && bldMatch?.[1]) {
      const expected = path.join(rootDir, `eBudiMulia-v${verMatch[1]}-b${bldMatch[1]}.ipa`)
      if (fs.existsSync(expected)) ipaPath = expected
    }
  } catch {
    // fallback ke file .ipa terbaru di root
  }

  if (!ipaPath) {
    const candidates = fs
      .readdirSync(rootDir)
      .filter((f) => /^eBudiMulia-.*\.ipa$/i.test(f))
      .map((f) => {
        const full = path.join(rootDir, f)
        return { full, mtime: fs.statSync(full).mtimeMs }
      })
      .sort((a, b) => b.mtime - a.mtime)
    if (candidates.length > 0) ipaPath = candidates[0].full
  }
}

if (!ipaPath || !fs.existsSync(ipaPath)) {
  console.error('❌ File .ipa tidak ditemukan. Jalankan build iOS terlebih dahulu atau tentukan --ipa=...')
  process.exit(1)
}

const sizeMb = (fs.statSync(ipaPath).size / (1024 * 1024)).toFixed(2)
console.log(`\n🍎 [Deploy App Store Connect] Mengunggah ${path.basename(ipaPath)} (${sizeMb} MB)...`)
console.log(`   • Key ID    : ${apiKeyId}`)
console.log(`   • Issuer ID : ${apiIssuerId.slice(0, 8)}...`)
console.log('')

try {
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
  console.log('\n✅ [Deploy App Store Connect] Upload selesai! Build akan muncul di App Store Connect dalam ±5-10 menit.\n')
} catch (err) {
  console.error('\n❌ [Deploy App Store Connect] Upload gagal:', err.message)
  process.exit(err.status || 1)
}
