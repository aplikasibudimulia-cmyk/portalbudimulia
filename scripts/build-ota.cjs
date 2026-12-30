#!/usr/bin/env node
/**
 * scripts/build-ota.cjs
 *
 * 1x Build langsung jadi Web (`dist/`) + paket OTA (`dist/ota/` & `ota-release/`)!
 * Cukup upload isi folder `dist/` ke Hostinger (`public_html/edu/`):
 *   - Web eBudiMulia langsung terupdate (`index.html`, `assets/`, `.htaccess`, ...)
 *   - Aplikasi HP Android (v2.0.4+) & iOS (v2.0.6+) otomatis menerima OTA dari `edu/ota/`
 *
 * Catatan: `npm run build` (yang dipakai `build:android` & `build:ios`) tetap murni
 * tanpa `dist/ota/` agar file `.zip` tidak pernah ikut membengkakkan ukuran AAB / IPA.
 *
 * Penggunaan:
 *   npm run build:ota
 *   npm run build:ota -- --version=2.0.4-ota.1
 *   npm run build:ota -- --version=2.0.4-ota.2 --mandatory
 *   npm run build:ota -- --min-native=2.0.4
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { execSync } = require('child_process')

const rootDir = path.resolve(__dirname, '..')
const distDir = path.join(rootDir, 'dist')
const distOtaDir = path.join(distDir, 'ota')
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

// Baca versi iOS (MARKETING_VERSION) agar 1 paket OTA otomatis lebih tinggi dari Android & iOS sekaligus
function compareSemver(a, b) {
  const pa = String(a || '').split(/[^0-9]+/).filter(Boolean).map(Number)
  const pb = String(b || '').split(/[^0-9]+/).filter(Boolean).map(Number)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na < nb) return -1
    if (na > nb) return 1
  }
  return 0
}

let iosMarketingVersion = pkg.version
try {
  const pbxPath = path.join(rootDir, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj')
  const pbxText = fs.readFileSync(pbxPath, 'utf8')
  const match = pbxText.match(/MARKETING_VERSION\s*=\s*([0-9.]+)\s*;/)
  if (match?.[1]) iosMarketingVersion = match[1]
} catch {
  // fallback ke pkg.version jika pbxproj tidak ada
}

// Versi native minimum yang sudah memiliki mesin OTA (@capgo/capacitor-updater) & plugin native kompatibel.
// Naikkan angka ini HANYA jika suatu saat menambah plugin native Capacitor baru.
const OTA_COMPATIBLE_MIN_NATIVE = '2.0.5'

const highestNativeVer = compareSemver(iosMarketingVersion, pkg.version) >= 0 ? iosMarketingVersion : pkg.version
const lowestNativeVer = compareSemver(iosMarketingVersion, pkg.version) <= 0 ? iosMarketingVersion : pkg.version
const defaultMinNative = compareSemver(OTA_COMPATIBLE_MIN_NATIVE, lowestNativeVer) <= 0
  ? OTA_COMPATIBLE_MIN_NATIVE
  : lowestNativeVer

const version = getArg('version') || `${highestNativeVer}-ota.${timestampTag}`
const minNativeVersion = getArg('min-native') || defaultMinNative
const mandatory = args.includes('--mandatory')
const baseUrl = (getArg('base-url') || 'https://edu.smpbudimuliajakarta.sch.id/ota').replace(/\/+$/, '')

console.log(`\n🚀 [Unified Web + OTA Builder] Memulai build eBudiMulia versi ${version}...`)

// 1. Build production bundle (otomatis menjalankan npm run validate lewat prebuild & mengosongkan dist/)
execSync('npm run build', { cwd: rootDir, stdio: 'inherit' })

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('❌ [OTA Builder] dist/index.html tidak ditemukan. Build gagal.')
  process.exit(1)
}

// 2. Bersihkan folder output ota-release/ agar tidak ada zip versi lama yang ikut tercopy
fs.rmSync(outDir, { recursive: true, force: true })
fs.mkdirSync(outDir, { recursive: true })
const zipName = `ebudimulia-ota-${version}.zip`
const zipPath = path.join(outDir, zipName)

// 3. Zip isi dist/ (index.html di root zip, mengecualikan folder ota/ agar tidak pernah rekursif)
console.log(`📦 [OTA Builder] Mengemas ${zipName}...`)
if (process.platform === 'win32') {
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${distDir}\\*' -DestinationPath '${zipPath}' -Force"`,
    { stdio: 'inherit' }
  )
} else {
  execSync(`zip -r -q "${zipPath}" . -x "ota/*" -x "*.DS_Store" -x "*/.DS_Store"`, { cwd: distDir, stdio: 'inherit' })
}

// 4. Hitung SHA-256 checksum (WAJIB untuk @capgo/capacitor-updater v8+ di Android & iOS) & buat manifest.json + .htaccess
const checksum = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex')
const manifest = {
  version,
  url: `${baseUrl}/${zipName}`,
  checksum,
  minNativeVersion,
  mandatory,
  releasedAt: now.toISOString()
}
const manifestPath = path.join(outDir, 'manifest.json')
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')

const otaHtaccess = `# Pastikan OTA manifest & bundle bisa diakses langsung oleh Capacitor Android/iOS
<IfModule mod_rewrite.c>
  RewriteEngine Off
</IfModule>

<IfModule mod_headers.c>
  Header set Access-Control-Allow-Origin "*"
  Header set Access-Control-Allow-Methods "GET, HEAD, OPTIONS"
  <FilesMatch "^manifest\\.json$">
    Header set Cache-Control "no-cache, no-store, must-revalidate"
    Header set Pragma "no-cache"
    Header set Expires "0"
  </FilesMatch>
</IfModule>
`
fs.writeFileSync(path.join(outDir, '.htaccess'), otaHtaccess, 'utf8')

// 5. Salin otomatis ke dist/ota/ sehingga 1x upload dist/ ke Hostinger (public_html/edu/) langsung mencakup Web + OTA!
fs.rmSync(distOtaDir, { recursive: true, force: true })
fs.mkdirSync(distOtaDir, { recursive: true })
fs.copyFileSync(zipPath, path.join(distOtaDir, zipName))
fs.copyFileSync(manifestPath, path.join(distOtaDir, 'manifest.json'))
fs.copyFileSync(path.join(outDir, '.htaccess'), path.join(distOtaDir, '.htaccess'))

const sizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2)
console.log('\n✅ [Unified Web + OTA Builder] Selesai! Web & OTA siap dalam 1 folder dist/!')
console.log(`   • Web + OTA : dist/ (termasuk dist/ota/${zipName} — ${sizeMb} MB)`)
console.log(`   • SHA-256   : ${checksum}`)
console.log(`   • Salinan   : ota-release/ (jika sewaktu-waktu hanya ingin upload folder ota/)`)
console.log(`   • Mode OTA  : ${mandatory ? 'WAJIB (langsung reload)' : 'OPSIONAL (aktif saat buka ulang / klik Mulai Ulang)'}`)
console.log('\n📤 Cukup upload isi folder dist/ ke Hostinger: public_html/edu/ — Web & HP langsung terupdate!\n')
