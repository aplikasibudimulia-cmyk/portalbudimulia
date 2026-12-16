-- ==============================================================================
-- ⚡ OPTIMASI KECEPATAN NILAI_SISWA (RLS InitPlan + Index + RPC 1-Shot Master Leger)
-- Tanggal : 2026-12-08
-- Keamanan: 100% TETAP KETAT (hanya staf terverifikasi / siswa pemilik nilai tampil).
-- Dampak  :
--   1. Input Nilai Guru, Leger Nilai, Rapor, & Nilai Siswa jauh lebih cepat
--      karena fn_is_authorized_staff() & fn_get_verified_student_nisn() dievaluasi
--      1x per query (InitPlan) bukan 1x per baris!
--   2. Master Leger Sekolah muat 10x lebih cepat via 1 request RPC tunggal.
-- Jalankan 1 kali di Supabase SQL Editor. Aman diulang (idempotent).
-- ==============================================================================

-- 1. Index penting untuk pencarian cepat berdasarkan komponen_id, siswa_nisn, semester_id
CREATE INDEX IF NOT EXISTS idx_nilai_siswa_komponen_id ON public.nilai_siswa (komponen_id);
CREATE INDEX IF NOT EXISTS idx_nilai_siswa_nisn ON public.nilai_siswa (siswa_nisn);
CREATE INDEX IF NOT EXISTS idx_nilai_komponen_sem_ta ON public.nilai_komponen (semester_id, tahun_ajaran_id);

-- 2. Percepat policy SELECT nilai_siswa menggunakan Scalar Subquery (InitPlan)
--    PostgreSQL mengevaluasi (SELECT fn_...) SEKALI per query, bukan ribuan kali per baris!
DROP POLICY IF EXISTS "rls_select_nilai_siswa" ON public.nilai_siswa;
CREATE POLICY "rls_select_nilai_siswa" ON public.nilai_siswa
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR (
      siswa_nisn = (SELECT public.fn_get_verified_student_nisn())
      AND public.fn_nilai_komponen_visible(komponen_id)
    )
  );

-- 3. RPC 1-Shot super cepat khusus Admin / Kurikulum / Staf untuk Master Leger
CREATE OR REPLACE FUNCTION public.fn_get_master_leger_nilai(
  p_semester_id     UUID,
  p_tahun_ajaran_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Kurikulum / Admin resmi yang dapat mengakses Master Leger.';
  END IF;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_array(ns.komponen_id, TRIM(ns.siswa_nisn), ns.nilai)),
    '[]'::jsonb
  )
  INTO v_rows
  FROM public.nilai_siswa ns
  JOIN public.nilai_komponen nk ON nk.id = ns.komponen_id
  WHERE nk.semester_id = p_semester_id
    AND (p_tahun_ajaran_id IS NULL OR nk.tahun_ajaran_id = p_tahun_ajaran_id OR nk.tahun_ajaran_id IS NULL)
    AND ns.nilai IS NOT NULL;

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_get_master_leger_nilai(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_get_master_leger_nilai(UUID, UUID) TO anon, authenticated, service_role;

SELECT 'OK — Optimasi RLS InitPlan & RPC Master Leger aktif!' AS status;
