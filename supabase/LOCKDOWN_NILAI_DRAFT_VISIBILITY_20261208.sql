-- ==============================================================================
-- 🛡️ LOCKDOWN NILAI DRAFT — Siswa/Ortu hanya bisa baca nilai miliknya SENDIRI
--    DAN hanya jika komponen nilai sudah ditampilkan guru (is_nilai_visible = true)
-- Tanggal : 2026-12-08
-- Jalankan 1 kali di Supabase SQL Editor. Aman diulang (idempotent).
-- Guru / Admin / Piket (fn_is_authorized_staff) tetap akses penuh.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.fn_nilai_komponen_visible(p_komponen_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT k.is_nilai_visible FROM public.nilai_komponen k WHERE k.id = p_komponen_id),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.fn_nilai_komponen_visible(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_nilai_komponen_visible(UUID) TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "rls_select_nilai_siswa" ON public.nilai_siswa;
CREATE POLICY "rls_select_nilai_siswa" ON public.nilai_siswa
  FOR SELECT TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR (
      siswa_nisn = public.fn_get_verified_student_nisn()
      AND public.fn_nilai_komponen_visible(komponen_id)
    )
  );

-- Verifikasi: harus 1 policy SELECT + 1 policy staff write
SELECT policyname, cmd FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'nilai_siswa';
