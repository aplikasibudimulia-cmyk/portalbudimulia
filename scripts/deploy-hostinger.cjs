#!/usr/bin/env node
/**
 * scripts/deploy-hostinger.cjs
 *
 * Deploy cepat 1-klik ke Hostinger (`https://edu.smpbudimuliajakarta.sch.id/`)
 * menggunakan rsync over SSH (autentikasi SSH key lokal `~/.ssh/ebudimulia_hostinger`,
 * tanpa password di kode/repo).
 *
 * Penggunaan:
 *   npm run deploy:hostinger          # Upload isi dist/ (termasuk dist/ota/) ke Hostinger
 *   npm run deploy:all                # 1x build Web + OTA lalu langsung upload ke Hostinger
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const rootDir = path.resolve(__dirname, '..')
const distDir = path.join(rootDir, 'dist')

const HOST = process.env.HOSTINGER_SSH_HOST || '46.202.138.97'
const PORT = process.env.HOSTINGER_SSH_PORT || '65002'
const USER = process.env.HOSTINGER_SSH_USER || 'u455615374'
const REMOTE_PATH =
  process.env.HOSTINGER_REMOTE_PATH ||
  '/home/u455615374/domains/smpbudimuliajakarta.sch.id/public_html/edu/'
const KEY_PATH =
  process.env.HOSTINGER_SSH_KEY ||
  path.join(os.homedir(), '.ssh', 'ebudimulia_hostinger')

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('❌ [Deploy Hostinger] dist/index.html tidak ditemukan. Jalankan `npm run build:ota` dulu.')
  process.exit(1)
}

if (!fs.existsSync(KEY_PATH)) {
  console.error(`❌ [Deploy Hostinger] SSH key tidak ditemukan di: ${KEY_PATH}`)
  process.exit(1)
}

const hasOta = fs.existsSync(path.join(distDir, 'ota', 'manifest.json'))
console.log('\n🚀 [Deploy Hostinger] Menyinkronkan dist/ ke edu.smpbudimuliajakarta.sch.id...')
console.log(`   • Target : ${USER}@${HOST}:${PORT} → ${REMOTE_PATH}`)
console.log(`   • OTA    : ${hasOta ? 'TERMASUK (dist/ota/manifest.json + zip)' : 'TIDAK ADA (hanya Web)'}`)

const sshCmd = `ssh -i "${KEY_PATH}" -p ${PORT} -o BatchMode=yes -o StrictHostKeyChecking=yes`

execFileSync(
  'rsync',
  [
    '-az',
    '--delete',
    '--delete-excluded',
    '--exclude=.DS_Store',
    '--exclude=**/.DS_Store',
    '--exclude=.env*',
    '--human-readable',
    '--stats',
    '-e',
    sshCmd,
    `${distDir}/`,
    `${USER}@${HOST}:${REMOTE_PATH}`,
  ],
  { stdio: 'inherit' }
)

console.log('\n✅ [Deploy Hostinger] Selesai! Web & OTA sudah live di https://edu.smpbudimuliajakarta.sch.id/\n')
