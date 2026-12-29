#!/usr/bin/env node
/**
 * scripts/build-ota.cjs
 *
 * Membuat paket OTA Live Update (zip + manifest.json) siap upload ke Hostinger:
 *   public_html/ota/manifest.json
 *   public_html/ota/ebudimulia-ota-<version>.zip
 *
 * Penggunaan:
 *   npm run build:ota
 *   npm run build:ota -- --version=2.0.4-ota.1
 *   npm run build:ota -- --version=2.0.4-ota.2 --mandatory
 *   npm run build:ota -- --min-native=2.0.4
 */
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const rootDir = path.resolve(__dirname, '..')
const distDir = path.join(rootDir, 'dist')
const outDir = path.join(rootDir, 'ota-release')
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))

const args = process.argv.slice(2)
const getArg = (name) => {
  const found = args.find((a) => a.startsWith(`--${name}=`))
  return found ? found.slice(name.length + 3).trim() : null
}

const now = new Date()
const pad = (n) => String(n).padStart(2, '0')
const timestampTag = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.${pad(now.getHours())}${pad(now.getMinutes())}`

const version = getArg('version') || `${pkg.version}-ota.${timestampTag}`
const minNativeVersion = getArg('min-native') || pkg.version
const mandatory = args.includes('--mandatory')
const baseUrl = (getArg('base-url') || 'https://edu.smpbudimuliajakarta.sch.id/ota').replace(/\/+$/, '')

console.log(`\n🚀 [OTA Builder] Memulai build OTA eBudiMulia versi ${version}...`)

// 1. Build production bundle (otomatis menjalankan npm run validate lewat prebuild)
execSync('npm run build', { cwd: rootDir, stdio: 'inherit' })

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('❌ [OTA Builder] dist/index.html tidak ditemukan. Build gagal.')
  process.exit(1)
}

// 2. Siapkan folder output ota-release/
fs.mkdirSync(outDir, { recursive: true })
const zipName = `ebudimulia-ota-${version}.zip`
const zipPath = path.join(outDir, zipName)
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath)

// 3. Zip isi dist/ (index.html berada di root zip sesuai spesifikasi @capgo/capacitor-updater)
console.log(`📦 [OTA Builder] Mengemas ${zipName}...`)
if (process.platform === 'win32') {
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${distDir}\\*' -DestinationPath '${zipPath}' -Force"`,
    { stdio: 'inherit' }
  )
} else {
  execSync(`zip -r -q "${zipPath}" .`, { cwd: distDir, stdio: 'inherit' })
}

// 4. Buat manifest.json
const manifest = {
  version,
  url: `${baseUrl}/${zipName}`,
  minNativeVersion,
  mandatory,
  releasedAt: now.toISOString()
}
const manifestPath = path.join(outDir, 'manifest.json')
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')

const sizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2)
console.log('\n✅ [OTA Builder] Paket OTA berhasil dibuat!')
console.log(`   • Zip      : ota-release/${zipName} (${sizeMb} MB)`)
console.log(`   • Manifest : ota-release/manifest.json`)
console.log(`   • Mode     : ${mandatory ? 'WAJIB (langsung reload)' : 'OPSIONAL (aktif saat buka ulang / klik Mulai Ulang)'}`)
console.log('\n📤 Upload kedua file di folder ota-release/ ke Hostinger: public_html/ota/\n')
