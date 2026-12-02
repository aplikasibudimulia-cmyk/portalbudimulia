# Deploy `fcm-send` (Pengaman Push Notification Firebase)

Urutan di bawah **harus dijalankan berurutan**. Jangan rotasi/hapus kunci lama sebelum langkah 4 selesai,
karena aplikasi Android versi lama masih memakai kunci lama.

## 1. Deploy fungsi
```bash
supabase functions deploy fcm-send --no-verify-jwt
```
`--no-verify-jwt` wajib: aplikasi memakai kunci `sb_publishable_...` (bukan JWT), sama seperti fungsi `line-notify`.

## 2. Simpan kunci Firebase di Secrets (bukan di kode)
Firebase Console → Project settings → Service accounts → **Generate new private key** (unduh JSON baru), lalu:
```bash
supabase secrets set FIREBASE_SERVICE_ACCOUNT="$(cat /path/ke/file-service-account-baru.json)"
```

## 3. Uji Keamanan

### A. Uji Coba Tanpa Sesi (Menyerupai Script Siswa / Penyerang)
Harus ditolak `401 Unauthorized`:
```bash
curl -s -X POST "$VITE_SUPABASE_URL/functions/v1/fcm-send" \
  -H "Content-Type: application/json" -H "apikey: $VITE_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $VITE_SUPABASE_ANON_KEY" \
  -d '{"kind":"user","nisn":"1234567890","title":"Tes","body":"Tes"}'
```
Respon server:
```json
{"success":false,"message":"Akses ditolak: Anda harus login dengan sesi resmi untuk mengirim notifikasi (401 Unauthorized)."}
```

### B. Uji Notifikasi Resmi dari Aplikasi
Buka aplikasi web/HP yang sudah login, lakukan aksi presensi atau pencatatan poin guru. Notifikasi terkirim normal karena aplikasi menyertakan header `x-session-token` secara otomatis.

## 4. Keamanan & Proteksi yang Terpasang
Fungsi `fcm-send` kini telah dikunci dengan sistem keamanan:
1. **Verifikasi Sesi Kriptografis (`app_sessions`):** Memastikan request benar-benar berasal dari pengguna terautentikasi di aplikasi. Request dari luar tanpa sesi login sah ditolak 401.
2. **Isolasi Role Siswa:** Siswa hanya diizinkan memicu notifikasi untuk NISN miliknya sendiri. Mencoba mengirim ke NISN lain atau ke Guru langsung ditolak 403 Forbidden.
3. **Isolasi Bendahara Kelas:** Hanya bendahara kelas terdaftar di tabel `bendahara_kelas` yang dapat mengirim notifikasi ke Wali Kelas.
4. **Pembatasan Muatan & Rate Limiting:** Batas panjang judul/pesan, filter URL, dan proteksi spam (maks 20 notifikasi/menit).

