-- ==============================================================================
-- 🛡️ LOCKDOWN KUNCI SENSITIF pengaturan_sekolah (audit keamanan nilai 2026-12-10)
-- Temuan: setting_key berikut TERBACA oleh anon / siswa / ortu / curl:
--   - kode_pembatalan_presensi : PIN verifikasi admin untuk membuka kunci edit presensi
--   - kode_akses_default       : kata sandi default akun baru
-- Solusi: policy RESTRICTIVE (di-AND dengan semua policy SELECT yang sudah ada,
-- sehingga tidak peduli policy lama apa pun) -> hanya staf resmi yang boleh membaca.
-- Aman diulang (idempotent). Guru / Admin / Piket tetap bisa membaca seperti biasa.
-- ==============================================================================

DROP POLICY IF EXISTS "restrict_sensitive_settings_select" ON public.pengaturan_sekolah;
CREATE POLICY "restrict_sensitive_settings_select"
  ON public.pengaturan_sekolah
  AS RESTRICTIVE
  FOR SELECT
  TO anon, authenticated
  USING (
    setting_key NOT IN (
      'kode_pembatalan_presensi',
      'kode_akses_default',
      'line_channel_access_token',
      'line_channel_secret',
      'telegram_bot_token'
    )
    OR (SELECT public.fn_is_authorized_staff())
  );

-- Verifikasi (jalankan sebagai anon lewat curl: harus mengembalikan []):
--   /rest/v1/pengaturan_sekolah?setting_key=in.(kode_pembatalan_presensi,kode_akses_default)
SELECT policyname, permissive, cmd
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'pengaturan_sekolah';
