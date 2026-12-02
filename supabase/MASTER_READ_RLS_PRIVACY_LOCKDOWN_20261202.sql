-- ==============================================================================
-- 🛡️ MASTER READ (SELECT) RLS PRIVACY LOCKDOWN — TUTUP SEMUA BOCORAN SELECT *
-- ==============================================================================
-- Tanggal   : 2026-12-02
-- Prioritas : KRITIS — JALANKAN 1 KALI DI SUPABASE SQL EDITOR!
--
-- APA YANG DITUTUP OLEH SCRIPT INI?
-- Lockdown semalam menutup 100% operasi TULIS (INSERT / UPDATE / DELETE).
-- Script ini menutup 100% operasi BACA (SELECT *) pada 18 tabel & view sensitif:
--   1. presensi_harian          (hanya Staf atau NISN sendiri)
--   2. nilai_siswa              (hanya Staf atau NISN sendiri)
--   3. nilai_ekskul_siswa       (hanya Staf atau NISN sendiri)
--   4. point_records            (hanya Staf atau NISN sendiri)
--   5. student_points           (hanya Staf atau NISN sendiri)
--   6. tagihan_spp              (hanya Staf atau NISN sendiri)
--   7. pengajuan_poin_positif   (hanya Staf atau NISN sendiri)
--   8. laporan_kendala_presensi (hanya Staf atau NISN sendiri)
--   9. notifikasi_read          (hanya Staf atau NISN sendiri)
--  10. foto                     (hanya Staf atau NISN sendiri)
--  11. tabungan_transaksi       (hanya Staf, NISN sendiri, atau Bendahara kelasnya)
--  12. tabungan_rekening        (hanya Staf, NISN sendiri, atau Bendahara kelasnya)
--  13. cbt_peserta_ujian        (hanya Staf atau NISN sendiri)
--  14. cbt_jawaban_siswa        (hanya Staf atau jawaban milik sendiri)
--  15. cbt_penilaian_jawaban    (hanya Staf atau penilaian milik sendiri)
--  16. cbt_soal                 (hanya Staf atau peserta CBT aktif/selesai)
--  17. cbt_bank_soal            (hanya Staf atau peserta CBT terkait)
--  18. siswa_permanent & VIEW siswa_lengkap (tutup kebocoran biodata & kode_akses!)
--
-- ZERO-BREAKING:
--   - Guru / Admin / Piket (fn_is_authorized_staff() = true): tetap akses penuh.
--   - Siswa / Orang Tua login (fn_get_verified_student_nisn()): hanya melihat data
--     miliknya sendiri (dan Bendahara Kelas tetap bisa melihat tabungan kelasnya).
--   - Pengguna anonim tanpa login: 0 baris ([]) pada seluruh 18 tabel/view di atas.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- BAGIAN 1: HELPER BENDAHARA KELAS (UNTUK TABUNGAN SISWA ZERO-BREAKING)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_is_bendahara_for_kelas(p_kelas TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_nisn TEXT;
BEGIN
  v_nisn := public.fn_get_verified_student_nisn();
  IF v_nisn IS NULL OR p_kelas IS NULL THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.bendahara_kelas bk
    JOIN public.tahun_ajaran ta ON ta.id = bk.tahun_ajaran_id
    WHERE bk.siswa_nisn = v_nisn
      AND bk.kelas = p_kelas
      AND ta.is_aktif = true
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_is_bendahara_for_nisn(p_target_nisn TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_nisn TEXT;
BEGIN
  v_nisn := public.fn_get_verified_student_nisn();
  IF v_nisn IS NULL OR p_target_nisn IS NULL THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.bendahara_kelas bk
    JOIN public.tahun_ajaran ta ON ta.id = bk.tahun_ajaran_id AND ta.is_aktif = true
    JOIN public.enrollment e ON e.tahun_ajaran_id = bk.tahun_ajaran_id
      AND e.kelas = bk.kelas
      AND e.nisn = p_target_nisn
    WHERE bk.siswa_nisn = v_nisn
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_is_bendahara_for_kelas(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_is_bendahara_for_nisn(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_is_bendahara_for_kelas(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_is_bendahara_for_nisn(TEXT) TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- BAGIAN 2: BERSIHKAN SEMUA POLICY LAMA YANG TERLALU TERBUKA PADA 18 TABEL SENSITIF
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_tables TEXT[] := ARRAY[
    'presensi_harian',
    'nilai_siswa',
    'nilai_ekskul_siswa',
    'point_records',
    'student_points',
    'tagihan_spp',
    'pengajuan_poin_positif',
    'laporan_kendala_presensi',
    'notifikasi_read',
    'foto',
    'tabungan_transaksi',
    'tabungan_rekening',
    'cbt_peserta_ujian',
    'cbt_jawaban_siswa',
    'cbt_penilaian_jawaban',
    'cbt_soal',
    'cbt_bank_soal',
    'siswa_permanent'
  ];
  v_tbl TEXT;
  v_pol RECORD;
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    IF EXISTS (
      SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);

      FOR v_pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public' AND tablename = v_tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', v_pol.policyname, v_tbl);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- BAGIAN 3: PASANG POLICY KETAT (SELECT & WRITE) UNTUK SETIAP TABEL SENSITIF
-- ------------------------------------------------------------------------------

-- 1. presensi_harian
CREATE POLICY "rls_select_presensi_harian" ON public.presensi_harian
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_write_presensi_harian" ON public.presensi_harian
  FOR INSERT TO anon, authenticated
  WITH CHECK (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_modify_presensi_harian" ON public.presensi_harian
  FOR UPDATE TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

CREATE POLICY "rls_delete_presensi_harian" ON public.presensi_harian
  FOR DELETE TO anon, authenticated
  USING (public.fn_is_authorized_staff());

-- 2. nilai_siswa
CREATE POLICY "rls_select_nilai_siswa" ON public.nilai_siswa
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_staff_write_nilai_siswa" ON public.nilai_siswa
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 3. nilai_ekskul_siswa
CREATE POLICY "rls_select_nilai_ekskul_siswa" ON public.nilai_ekskul_siswa
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_staff_write_nilai_ekskul_siswa" ON public.nilai_ekskul_siswa
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 4. point_records
CREATE POLICY "rls_select_point_records" ON public.point_records
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_staff_write_point_records" ON public.point_records
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 5. student_points
CREATE POLICY "rls_select_student_points" ON public.student_points
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_staff_write_student_points" ON public.student_points
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 6. tagihan_spp
CREATE POLICY "rls_select_tagihan_spp" ON public.tagihan_spp
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_staff_write_tagihan_spp" ON public.tagihan_spp
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 7. pengajuan_poin_positif
CREATE POLICY "rls_select_pengajuan_poin_positif" ON public.pengajuan_poin_positif
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_insert_pengajuan_poin_positif" ON public.pengajuan_poin_positif
  FOR INSERT TO anon, authenticated
  WITH CHECK (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_modify_pengajuan_poin_positif" ON public.pengajuan_poin_positif
  FOR UPDATE TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

CREATE POLICY "rls_delete_pengajuan_poin_positif" ON public.pengajuan_poin_positif
  FOR DELETE TO anon, authenticated
  USING (public.fn_is_authorized_staff());

-- 8. laporan_kendala_presensi
CREATE POLICY "rls_select_laporan_kendala_presensi" ON public.laporan_kendala_presensi
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_insert_laporan_kendala_presensi" ON public.laporan_kendala_presensi
  FOR INSERT TO anon, authenticated
  WITH CHECK (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_modify_laporan_kendala_presensi" ON public.laporan_kendala_presensi
  FOR UPDATE TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

CREATE POLICY "rls_delete_laporan_kendala_presensi" ON public.laporan_kendala_presensi
  FOR DELETE TO anon, authenticated
  USING (public.fn_is_authorized_staff());

-- 9. notifikasi_read
CREATE POLICY "rls_select_notifikasi_read" ON public.notifikasi_read
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_write_notifikasi_read" ON public.notifikasi_read
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn())
  WITH CHECK (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn());

-- 10. foto
CREATE POLICY "rls_select_foto" ON public.foto
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_staff_write_foto" ON public.foto
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 11. tabungan_transaksi
CREATE POLICY "rls_select_tabungan_transaksi" ON public.tabungan_transaksi
  FOR SELECT TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR siswa_nisn = public.fn_get_verified_student_nisn()
    OR public.fn_is_bendahara_for_kelas(kelas)
  );

CREATE POLICY "rls_insert_tabungan_transaksi" ON public.tabungan_transaksi
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    public.fn_is_authorized_staff()
    OR public.fn_is_bendahara_for_kelas(kelas)
  );

CREATE POLICY "rls_modify_tabungan_transaksi" ON public.tabungan_transaksi
  FOR UPDATE TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

CREATE POLICY "rls_delete_tabungan_transaksi" ON public.tabungan_transaksi
  FOR DELETE TO anon, authenticated
  USING (public.fn_is_authorized_staff());

-- 12. tabungan_rekening
CREATE POLICY "rls_select_tabungan_rekening" ON public.tabungan_rekening
  FOR SELECT TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR siswa_nisn = public.fn_get_verified_student_nisn()
    OR public.fn_is_bendahara_for_nisn(siswa_nisn)
  );

CREATE POLICY "rls_staff_write_tabungan_rekening" ON public.tabungan_rekening
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 13. cbt_peserta_ujian
CREATE POLICY "rls_select_cbt_peserta_ujian" ON public.cbt_peserta_ujian
  FOR SELECT TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_write_cbt_peserta_ujian" ON public.cbt_peserta_ujian
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn())
  WITH CHECK (public.fn_is_authorized_staff() OR siswa_nisn = public.fn_get_verified_student_nisn());

-- 14. cbt_jawaban_siswa
CREATE POLICY "rls_select_cbt_jawaban_siswa" ON public.cbt_jawaban_siswa
  FOR SELECT TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR EXISTS (
      SELECT 1 FROM public.cbt_peserta_ujian p
      WHERE p.id = peserta_id
        AND p.siswa_nisn = public.fn_get_verified_student_nisn()
    )
  );

CREATE POLICY "rls_write_cbt_jawaban_siswa" ON public.cbt_jawaban_siswa
  FOR ALL TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR EXISTS (
      SELECT 1 FROM public.cbt_peserta_ujian p
      WHERE p.id = peserta_id
        AND p.siswa_nisn = public.fn_get_verified_student_nisn()
    )
  )
  WITH CHECK (
    public.fn_is_authorized_staff()
    OR EXISTS (
      SELECT 1 FROM public.cbt_peserta_ujian p
      WHERE p.id = peserta_id
        AND p.siswa_nisn = public.fn_get_verified_student_nisn()
    )
  );

-- 15. cbt_penilaian_jawaban
CREATE POLICY "rls_select_cbt_penilaian_jawaban" ON public.cbt_penilaian_jawaban
  FOR SELECT TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR EXISTS (
      SELECT 1
      FROM public.cbt_jawaban_siswa j
      JOIN public.cbt_peserta_ujian p ON p.id = j.peserta_id
      WHERE j.id = jawaban_id
        AND p.siswa_nisn = public.fn_get_verified_student_nisn()
    )
  );

CREATE POLICY "rls_staff_write_cbt_penilaian_jawaban" ON public.cbt_penilaian_jawaban
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 16. cbt_soal (ANTI BOCOR SOAL UJIAN SEBELUM MASUK SESI!)
CREATE POLICY "rls_select_cbt_soal" ON public.cbt_soal
  FOR SELECT TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR EXISTS (
      SELECT 1
      FROM public.cbt_peserta_ujian p
      JOIN public.cbt_sesi_ujian s ON s.id = p.sesi_id
      WHERE p.siswa_nisn = public.fn_get_verified_student_nisn()
        AND s.bank_soal_id = cbt_soal.bank_soal_id
        AND LOWER(COALESCE(p.status, '')) IN ('mengerjakan', 'selesai', 'sedang_mengerjakan')
    )
  );

CREATE POLICY "rls_staff_write_cbt_soal" ON public.cbt_soal
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 17. cbt_bank_soal
CREATE POLICY "rls_select_cbt_bank_soal" ON public.cbt_bank_soal
  FOR SELECT TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR EXISTS (
      SELECT 1
      FROM public.cbt_peserta_ujian p
      JOIN public.cbt_sesi_ujian s ON s.id = p.sesi_id
      WHERE p.siswa_nisn = public.fn_get_verified_student_nisn()
        AND s.bank_soal_id = cbt_bank_soal.id
    )
  );

CREATE POLICY "rls_staff_write_cbt_bank_soal" ON public.cbt_bank_soal
  FOR ALL TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 18. siswa_permanent
CREATE POLICY "rls_select_siswa_permanent" ON public.siswa_permanent
  FOR SELECT TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR nisn = public.fn_get_verified_student_nisn()
    OR public.fn_is_bendahara_for_nisn(nisn)
  );

CREATE POLICY "rls_update_siswa_permanent" ON public.siswa_permanent
  FOR UPDATE TO anon, authenticated
  USING (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn())
  WITH CHECK (public.fn_is_authorized_staff() OR nisn = public.fn_get_verified_student_nisn());

CREATE POLICY "rls_staff_insert_siswa_permanent" ON public.siswa_permanent
  FOR INSERT TO anon, authenticated
  WITH CHECK (public.fn_is_authorized_staff());

CREATE POLICY "rls_staff_delete_siswa_permanent" ON public.siswa_permanent
  FOR DELETE TO anon, authenticated
  USING (public.fn_is_authorized_staff());

-- ------------------------------------------------------------------------------
-- BAGIAN 4: KUNCI VIEW siswa_lengkap (TUTUP KEBOCORAN kode_akses & BIODATA!)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.siswa_lengkap AS
SELECT
  sp.nisn,
  sp.nipd,
  sp.nama_lengkap,
  sp.email_aktif,
  sp.no_whatsapp,
  CASE
    WHEN public.fn_is_authorized_staff() THEN sp.kode_akses
    ELSE NULL::text
  END AS kode_akses,
  sp.tahun_lulus,
  sp.created_at,
  sp.telegram_ortu,
  e.kelas,
  e.kode,
  e.tahun_ajaran_id,
  ta.nama AS tahun_ajaran,
  ta.is_aktif
FROM public.siswa_permanent sp
LEFT JOIN public.enrollment e ON e.nisn = sp.nisn
LEFT JOIN public.tahun_ajaran ta ON ta.id = e.tahun_ajaran_id
WHERE (
  public.fn_is_authorized_staff()
  OR sp.nisn = public.fn_get_verified_student_nisn()
  OR public.fn_is_bendahara_for_nisn(sp.nisn)
);

GRANT SELECT ON public.siswa_lengkap TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- BAGIAN 5: RELOAD POSTGREST SCHEMA CACHE
-- ------------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';
