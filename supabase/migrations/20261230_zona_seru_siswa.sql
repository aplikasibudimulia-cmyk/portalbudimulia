-- ============================================================================
-- Fitur: Zona Seru Siswa (Check-in Mood Pagi + Radar Ulang Tahun 1-Tap + Saklar Wrapped)
-- Jalankan file ini di Supabase SQL Editor (idempoten / aman dijalankan ulang).
-- ============================================================================

-- 1. Tabel Check-in Mood Pagi Siswa
CREATE TABLE IF NOT EXISTS public.siswa_mood_harian (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nisn text NOT NULL,
  nama_siswa text NOT NULL,
  kelas text NULL,
  tanggal date NOT NULL,
  mood text NOT NULL CHECK (mood IN ('semangat', 'santai', 'capek', 'butuh_cerita')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_siswa_mood_harian UNIQUE (nisn, tanggal)
);

CREATE INDEX IF NOT EXISTS idx_siswa_mood_tanggal_mood
  ON public.siswa_mood_harian (tanggal DESC, mood);

CREATE INDEX IF NOT EXISTS idx_siswa_mood_nisn_tanggal
  ON public.siswa_mood_harian (nisn, tanggal DESC);

-- 2. Tabel Ucapan Ulang Tahun 1-Tap (tanpa teks bebas agar 100% aman dari ejekan)
CREATE TABLE IF NOT EXISTS public.siswa_ucapan_ultah (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_nisn text NOT NULL,
  sender_nisn text NOT NULL,
  sender_nama text NOT NULL,
  sender_kelas text NULL,
  tahun integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_siswa_ucapan_ultah UNIQUE (target_nisn, sender_nisn, tahun),
  CONSTRAINT chk_siswa_ucapan_not_self CHECK (target_nisn <> sender_nisn)
);

CREATE INDEX IF NOT EXISTS idx_siswa_ucapan_target_tahun
  ON public.siswa_ucapan_ultah (target_nisn, tahun);

CREATE INDEX IF NOT EXISTS idx_siswa_ucapan_sender_tahun
  ON public.siswa_ucapan_ultah (sender_nisn, tahun);

-- 3. RPC Aman Radar Ulang Tahun Hari Ini (Hanya mengembalikan nama & kelas siswa yang ultah HARI INI — tanpa tahun lahir/data sensitif)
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
  -- Hanya pengguna terverifikasi (siswa/ortu/staff) yang dapat membaca radar ultah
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
  WHERE sp.tanggal_lahir IS NOT NULL
    AND EXTRACT(MONTH FROM sp.tanggal_lahir)::integer = v_month
    AND EXTRACT(DAY FROM sp.tanggal_lahir)::integer = v_day
  ORDER BY
    (v_caller_nisn IS NOT NULL AND sp.nisn = v_caller_nisn) DESC,
    enr.kelas ASC,
    sp.nama_lengkap ASC;
END;
$$;

-- 4. RPC Kirim Ucapan Ulang Tahun 1-Tap (dengan notifikasi lembut pada ucapan pertama)
CREATE OR REPLACE FUNCTION public.fn_send_birthday_wish(
  p_target_nisn text,
  p_sender_nama text,
  p_sender_kelas text DEFAULT NULL,
  p_today date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := COALESCE(p_today, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_year integer := EXTRACT(YEAR FROM v_today)::integer;
  v_sender_nisn text := public.fn_get_verified_student_nisn();
  v_inserted boolean := false;
  v_total integer := 0;
BEGIN
  IF v_sender_nisn IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Sesi siswa tidak valid.');
  END IF;

  IF p_target_nisn IS NULL OR btrim(p_target_nisn) = '' OR btrim(p_target_nisn) = v_sender_nisn THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Target ucapan tidak valid.');
  END IF;

  INSERT INTO public.siswa_ucapan_ultah (target_nisn, sender_nisn, sender_nama, sender_kelas, tahun)
  VALUES (
    btrim(p_target_nisn),
    v_sender_nisn,
    COALESCE(NULLIF(btrim(p_sender_nama), ''), 'Teman Sekolah'),
    NULLIF(btrim(COALESCE(p_sender_kelas, '')), ''),
    v_year
  )
  ON CONFLICT (target_nisn, sender_nisn, tahun) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT count(*)::integer INTO v_total
  FROM public.siswa_ucapan_ultah
  WHERE target_nisn = btrim(p_target_nisn) AND tahun = v_year;

  -- Kirim notifikasi in-app lembut pada ucapan ke-1 atau kelipatan 5 agar tidak spam
  IF v_inserted AND (v_total = 1 OR v_total % 5 = 0) THEN
    BEGIN
      INSERT INTO public.notifikasi (target_nisn, judul, pesan, tipe, dibuat_oleh)
      VALUES (
        btrim(p_target_nisn),
        'Selamat Ulang Tahun!',
        CASE
          WHEN v_total = 1 THEN COALESCE(NULLIF(btrim(p_sender_nama), ''), 'Temanmu') || ' mengucapkan selamat ulang tahun untukmu! Cek Zona Seru di sebelah kanan.'
          ELSE 'Sudah ada ' || v_total::text || ' teman yang mengucapkan selamat ulang tahun untukmu di eBudiMulia!'
        END,
        'ultah',
        'Sistem'
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'inserted', v_inserted, 'ucapan_count', v_total);
END;
$$;

-- 5. Row Level Security (RLS) & Explicit Grants
ALTER TABLE public.siswa_mood_harian ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.siswa_ucapan_ultah ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.siswa_mood_harian TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.siswa_ucapan_ultah TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_get_today_birthdays(date) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_send_birthday_wish(text, text, text, date) TO anon, authenticated;

-- Policies untuk public.siswa_mood_harian
DROP POLICY IF EXISTS rls_select_siswa_mood_harian ON public.siswa_mood_harian;
CREATE POLICY rls_select_siswa_mood_harian
  ON public.siswa_mood_harian
  FOR SELECT
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR nisn = public.fn_get_verified_student_nisn()
  );

DROP POLICY IF EXISTS rls_insert_siswa_mood_harian ON public.siswa_mood_harian;
CREATE POLICY rls_insert_siswa_mood_harian
  ON public.siswa_mood_harian
  FOR INSERT
  TO authenticated, anon
  WITH CHECK (
    nisn = public.fn_get_verified_student_nisn()
  );

DROP POLICY IF EXISTS rls_update_siswa_mood_harian ON public.siswa_mood_harian;
CREATE POLICY rls_update_siswa_mood_harian
  ON public.siswa_mood_harian
  FOR UPDATE
  TO authenticated, anon
  USING (nisn = public.fn_get_verified_student_nisn())
  WITH CHECK (nisn = public.fn_get_verified_student_nisn());

DROP POLICY IF EXISTS rls_delete_siswa_mood_harian ON public.siswa_mood_harian;
CREATE POLICY rls_delete_siswa_mood_harian
  ON public.siswa_mood_harian
  FOR DELETE
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR nisn = public.fn_get_verified_student_nisn()
  );

-- Policies untuk public.siswa_ucapan_ultah
DROP POLICY IF EXISTS rls_select_siswa_ucapan_ultah ON public.siswa_ucapan_ultah;
CREATE POLICY rls_select_siswa_ucapan_ultah
  ON public.siswa_ucapan_ultah
  FOR SELECT
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR target_nisn = public.fn_get_verified_student_nisn()
    OR sender_nisn = public.fn_get_verified_student_nisn()
  );

DROP POLICY IF EXISTS rls_insert_siswa_ucapan_ultah ON public.siswa_ucapan_ultah;
CREATE POLICY rls_insert_siswa_ucapan_ultah
  ON public.siswa_ucapan_ultah
  FOR INSERT
  TO authenticated, anon
  WITH CHECK (
    sender_nisn = public.fn_get_verified_student_nisn()
    AND target_nisn <> sender_nisn
  );

DROP POLICY IF EXISTS rls_delete_siswa_ucapan_ultah ON public.siswa_ucapan_ultah;
CREATE POLICY rls_delete_siswa_ucapan_ultah
  ON public.siswa_ucapan_ultah
  FOR DELETE
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR sender_nisn = public.fn_get_verified_student_nisn()
  );

-- 6. Default pengaturan saklar eBudiMulia Wrapped (bisa di-ON/OFF dari Admin -> Pengaturan Beranda)
INSERT INTO public.pengaturan_sekolah (setting_key, setting_value)
SELECT 'show_feature_wrapped', 'true'
WHERE NOT EXISTS (
  SELECT 1 FROM public.pengaturan_sekolah WHERE setting_key = 'show_feature_wrapped'
);
