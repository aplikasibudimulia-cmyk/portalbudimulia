-- ============================================================================
-- Jadwal Otomatis Ucapan Ulang Tahun Siswa Pukul 06.00 WIB (Khusus Akun Siswa)
-- ============================================================================
-- Langkah Aktivasi:
-- 1. Deploy Edge Function dulu dari terminal:
--      npx supabase functions deploy birthday-push --no-verify-jwt --project-ref ftnmlsuwevctifxdqtkb
-- 2. Pastikan ekstensi `pg_cron` dan `pg_net` aktif (otomatis diaktifkan skrip ini).
-- 3. Ganti `<ISI_SERVICE_ROLE_KEY_SUPABASE_ANDA>` di bawah dengan Service Role Key
--    dari Supabase Dashboard -> Project Settings -> API, lalu jalankan skrip ini
--    di SQL Editor Supabase!
-- ============================================================================

-- 1. Tabel log anti-dobel (1 siswa maksimal menerima ucapan otomatis 1x per tahun)
CREATE TABLE IF NOT EXISTS public.siswa_ultah_push_log (
  nisn text NOT NULL,
  tahun integer NOT NULL,
  tanggal_kirim date NOT NULL,
  sent_devices integer NOT NULL DEFAULT 0,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (nisn, tahun)
);

ALTER TABLE public.siswa_ultah_push_log ENABLE ROW LEVEL SECURITY;

-- Hanya staff/admin (atau service_role) yang boleh membaca log ini
DROP POLICY IF EXISTS rls_staff_siswa_ultah_push_log ON public.siswa_ultah_push_log;
CREATE POLICY rls_staff_siswa_ultah_push_log
  ON public.siswa_ultah_push_log
  FOR ALL
  TO authenticated, anon
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 2. Aktifkan ekstensi penjadwalan & HTTP request bawaan Supabase
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- 3. Hapus jadwal lama jika sudah pernah dibuat agar tidak duplikat
DO $$
BEGIN
  PERFORM cron.unschedule('ebm-birthday-push-06wib');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 4. Jadwalkan eksekusi setiap hari tepat pukul 06:00 WIB (= 23:00 UTC)
-- PENTING: Ganti <ISI_SERVICE_ROLE_KEY_SUPABASE_ANDA> sebelum menekan Run!
SELECT cron.schedule(
  'ebm-birthday-push-06wib',
  '0 23 * * *',
  $$
  SELECT net.http_post(
    url := 'https://ftnmlsuwevctifxdqtkb.supabase.co/functions/v1/birthday-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <ISI_SERVICE_ROLE_KEY_SUPABASE_ANDA>'
    ),
    body := '{}'::jsonb
  );
  $$
);
