-- ==============================================================================
-- 🛡️ LOCKDOWN PRIVASI: admin_access_logs & tabel guru
-- Tanggal : 2026-12-08
-- Menutup 2 celah baca anonim yang terdeteksi pada audit keamanan:
--   1. admin_access_logs : sebelumnya bisa dibaca anon (berisi IP, GPS, email, foto).
--      Sekarang SELECT/UPDATE/DELETE HANYA untuk Staf/Admin terverifikasi;
--      INSERT tetap terbuka untuk pencatatan forensik pengunjung halaman login.
--   2. guru : sebelumnya bisa dibaca publik tanpa login (termasuk user_name, no_hp, kode_akses).
--      Sekarang wajib login sah (Staf/Admin atau Siswa/Ortu terverifikasi app_sessions).
--      Pengunjung anonim tanpa login mendapat 0 baris ([]).
-- Jalankan 1 kali di Supabase SQL Editor. Aman diulang (idempotent).
-- ==============================================================================

-- 1. LOCKDOWN admin_access_logs
ALTER TABLE public.admin_access_logs ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_pol RECORD;
BEGIN
  FOR v_pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'admin_access_logs'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.admin_access_logs;', v_pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "rls_admin_access_logs_select_staff" ON public.admin_access_logs
  FOR SELECT TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()));

CREATE POLICY "rls_admin_access_logs_insert_any" ON public.admin_access_logs
  FOR INSERT TO anon, authenticated
  WITH CHECK (true);

CREATE POLICY "rls_admin_access_logs_update_staff" ON public.admin_access_logs
  FOR UPDATE TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

CREATE POLICY "rls_admin_access_logs_delete_staff" ON public.admin_access_logs
  FOR DELETE TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()));

-- 2. LOCKDOWN tabel guru (tutup baca anonim tanpa login; tetap zero-breaking untuk guru/siswa/ortu login)
ALTER TABLE public.guru ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_pol RECORD;
BEGIN
  FOR v_pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'guru'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.guru;', v_pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "rls_guru_select_logged_in" ON public.guru
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR (SELECT public.fn_get_verified_student_nisn()) IS NOT NULL
  );

CREATE POLICY "rls_guru_write_staff" ON public.guru
  FOR ALL TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname = 'public' AND tablename IN ('admin_access_logs', 'guru')
ORDER BY tablename, cmd;
