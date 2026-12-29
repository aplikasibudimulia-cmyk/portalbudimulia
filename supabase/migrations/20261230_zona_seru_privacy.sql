-- ============================================================================
-- Patch Privasi Ulang Tahun untuk Budi Mulia Space
-- Memungkinkan siswa menyembunyikan ulang tahunnya agar tidak tampil di radar teman.
-- Aman dijalankan ulang (idempoten) di Supabase SQL Editor.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.siswa_zona_preferensi (
  nisn text PRIMARY KEY,
  hide_birthday boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.siswa_zona_preferensi ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.siswa_zona_preferensi TO anon, authenticated;

DROP POLICY IF EXISTS rls_select_siswa_zona_preferensi ON public.siswa_zona_preferensi;
CREATE POLICY rls_select_siswa_zona_preferensi
  ON public.siswa_zona_preferensi
  FOR SELECT
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR nisn = public.fn_get_verified_student_nisn()
  );

DROP POLICY IF EXISTS rls_insert_siswa_zona_preferensi ON public.siswa_zona_preferensi;
CREATE POLICY rls_insert_siswa_zona_preferensi
  ON public.siswa_zona_preferensi
  FOR INSERT
  TO authenticated, anon
  WITH CHECK (
    nisn = public.fn_get_verified_student_nisn()
  );

DROP POLICY IF EXISTS rls_update_siswa_zona_preferensi ON public.siswa_zona_preferensi;
CREATE POLICY rls_update_siswa_zona_preferensi
  ON public.siswa_zona_preferensi
  FOR UPDATE
  TO authenticated, anon
  USING (nisn = public.fn_get_verified_student_nisn())
  WITH CHECK (nisn = public.fn_get_verified_student_nisn());

DROP POLICY IF EXISTS rls_delete_siswa_zona_preferensi ON public.siswa_zona_preferensi;
CREATE POLICY rls_delete_siswa_zona_preferensi
  ON public.siswa_zona_preferensi
  FOR DELETE
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR nisn = public.fn_get_verified_student_nisn()
  );

-- Perbarui RPC fn_get_today_birthdays agar mengecualikan siswa yang mengaktifkan hide_birthday = true dari radar teman
CREATE OR REPLACE FUNCTION public.fn_get_today_birthdays(p_today date DEFAULT NULL)
RETURNS TABLE (
  nisn text,
  nama_lengkap text,
  kelas text,
  ucapan_count integer,
  already_wished boolean,
  is_me boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := COALESCE(p_today, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_month integer := EXTRACT(MONTH FROM v_today)::integer;
  v_day integer := EXTRACT(DAY FROM v_today)::integer;
  v_year integer := EXTRACT(YEAR FROM v_today)::integer;
  v_caller_nisn text := public.fn_get_verified_student_nisn();
  v_is_staff boolean := public.fn_is_authorized_staff();
  v_active_ta_id uuid;
BEGIN
  IF v_caller_nisn IS NULL AND NOT v_is_staff THEN
    RETURN;
  END IF;

  SELECT ta.id INTO v_active_ta_id
  FROM public.tahun_ajaran ta
  WHERE ta.is_aktif = true
  ORDER BY ta.created_at DESC NULLS LAST
  LIMIT 1;

  RETURN QUERY
  SELECT
    sp.nisn::text,
    sp.nama_lengkap::text,
    COALESCE(enr.kelas, '')::text AS kelas,
    COALESCE((
      SELECT count(*)::integer
      FROM public.siswa_ucapan_ultah u
      WHERE u.target_nisn = sp.nisn
        AND u.tahun = v_year
    ), 0) AS ucapan_count,
    CASE
      WHEN v_caller_nisn IS NULL THEN false
      ELSE EXISTS (
        SELECT 1
        FROM public.siswa_ucapan_ultah u2
        WHERE u2.target_nisn = sp.nisn
          AND u2.sender_nisn = v_caller_nisn
          AND u2.tahun = v_year
      )
    END AS already_wished,
    (v_caller_nisn IS NOT NULL AND sp.nisn = v_caller_nisn) AS is_me
  FROM public.siswa_permanent sp
  INNER JOIN public.enrollment enr
    ON enr.nisn = sp.nisn
    AND (v_active_ta_id IS NULL OR enr.tahun_ajaran_id = v_active_ta_id)
  LEFT JOIN public.siswa_zona_preferensi pref
    ON pref.nisn = sp.nisn
  WHERE sp.tanggal_lahir IS NOT NULL
    AND EXTRACT(MONTH FROM sp.tanggal_lahir)::integer = v_month
    AND EXTRACT(DAY FROM sp.tanggal_lahir)::integer = v_day
    AND (
      COALESCE(pref.hide_birthday, false) = false
      OR (v_caller_nisn IS NOT NULL AND sp.nisn = v_caller_nisn)
    )
  ORDER BY
    (v_caller_nisn IS NOT NULL AND sp.nisn = v_caller_nisn) DESC,
    enr.kelas ASC,
    sp.nama_lengkap ASC;
END;
$$;
