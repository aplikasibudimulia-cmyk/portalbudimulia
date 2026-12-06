-- ==============================================================================
-- 🔧 FIX TOTAL: app_sessions TRUSTED RPC, IMPERSONATE, & BENDAHARA TABUNGAN
-- ==============================================================================
-- Tanggal : 2026-12-03
-- ZERO APP UPDATE NEEDED — 100% PERBAIKAN DI SERVER SUPABASE!
--
-- Akar Masalah yang Ditemukan:
--   1. fn_issue_session_token() & fn_consume_impersonate_token() belum memanggil
--      set_config('app.trusted_rpc', 'true', true), sehingga INSERT ke tabel
--      app_sessions sempat terblokir oleh trigger trg_guard_staff_only_write!
--   2. get_siswa_by_kelas() belum memfilter tahun_ajaran.is_aktif = true,
--      sehingga NISN alumni tahun lalu (2025/2026) ikut muncul di dropdown.
-- ==============================================================================

-- 1. PERBAIKI fn_issue_session_token() — SET app.trusted_rpc = 'true'
CREATE OR REPLACE FUNCTION public.fn_issue_session_token(
  p_akun_id    UUID,
  p_role       TEXT,
  p_foreign_id TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token TEXT;
BEGIN
  -- Izinkan fungsi internal tepercaya ini menulis ke app_sessions melewati trigger write-guard
  PERFORM set_config('app.trusted_rpc', 'true', true);

  -- Bersihkan sesi yang sudah kadaluarsa milik akun ini
  DELETE FROM public.app_sessions
  WHERE expires_at < now()
     OR (akun_id = p_akun_id AND created_at < now() - interval '30 days');

  -- Jika sudah ada sesi aktif milik akun_id & role ini yang masih berlaku > 7 hari, gunakan kembali
  SELECT session_token INTO v_token
  FROM public.app_sessions
  WHERE akun_id = p_akun_id
    AND LOWER(role) = LOWER(p_role)
    AND TRIM(COALESCE(foreign_id, '')) = TRIM(COALESCE(p_foreign_id, ''))
    AND expires_at > (now() + interval '7 days')
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_token IS NOT NULL THEN
    UPDATE public.app_sessions
    SET expires_at = now() + interval '30 days'
    WHERE session_token = v_token;
    RETURN v_token;
  END IF;

  -- Buat token baru 64 karakter acak
  v_token := md5(gen_random_uuid()::text || clock_timestamp()::text || random()::text)
          || md5(gen_random_uuid()::text || COALESCE(p_akun_id::text, '') || random()::text);

  INSERT INTO public.app_sessions (session_token, akun_id, role, foreign_id, created_at, expires_at)
  VALUES (v_token, p_akun_id, LOWER(p_role), TRIM(COALESCE(p_foreign_id, '')), now(), now() + interval '30 days');

  RETURN v_token;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_issue_session_token(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;


-- 2. PERBAIKI HELPER BENDAHARA KELAS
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
  v_nisn := TRIM(COALESCE(public.fn_get_verified_student_nisn(), ''));
  IF v_nisn = '' OR p_kelas IS NULL OR TRIM(p_kelas) = '' THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.bendahara_kelas bk
    LEFT JOIN public.tahun_ajaran ta ON ta.id::text = bk.tahun_ajaran_id::text
    WHERE TRIM(COALESCE(bk.siswa_nisn, '')) = v_nisn
      AND UPPER(REPLACE(COALESCE(bk.kelas, ''), ' ', '')) = UPPER(REPLACE(COALESCE(p_kelas, ''), ' ', ''))
      AND (bk.tahun_ajaran_id IS NULL OR ta.is_aktif = true)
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
  v_nisn := TRIM(COALESCE(public.fn_get_verified_student_nisn(), ''));
  IF v_nisn = '' OR p_target_nisn IS NULL OR TRIM(p_target_nisn) = '' THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.bendahara_kelas bk
    LEFT JOIN public.tahun_ajaran ta ON ta.id::text = bk.tahun_ajaran_id::text
    JOIN public.enrollment e
      ON UPPER(REPLACE(COALESCE(e.kelas, ''), ' ', '')) = UPPER(REPLACE(COALESCE(bk.kelas, ''), ' ', ''))
     AND TRIM(COALESCE(e.nisn, '')) = TRIM(p_target_nisn)
     AND (bk.tahun_ajaran_id IS NULL OR e.tahun_ajaran_id::text = bk.tahun_ajaran_id::text)
    WHERE TRIM(COALESCE(bk.siswa_nisn, '')) = v_nisn
      AND (bk.tahun_ajaran_id IS NULL OR ta.is_aktif = true)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_is_bendahara_for_kelas(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_is_bendahara_for_nisn(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_is_bendahara_for_kelas(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_is_bendahara_for_nisn(TEXT) TO anon, authenticated, service_role;


-- 3. PERBAIKI get_siswa_by_kelas() — FILTER TAHUN AJARAN AKTIF (ANTI ALUMNI NISN)
CREATE OR REPLACE FUNCTION public.get_siswa_by_kelas(p_kelas TEXT)
RETURNS TABLE (
  nisn VARCHAR,
  nama_lengkap VARCHAR,
  kelas VARCHAR
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF NOT (public.fn_is_authorized_staff() OR public.fn_is_bendahara_for_kelas(p_kelas)) THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Staf atau Bendahara Kelas resmi yang dapat memuat daftar siswa kelas.';
  END IF;

  RETURN QUERY
  SELECT
    e.nisn::VARCHAR,
    COALESCE(sp.nama_lengkap, e.nisn)::VARCHAR AS nama_lengkap,
    e.kelas::VARCHAR
  FROM public.enrollment e
  JOIN public.tahun_ajaran ta ON ta.id::text = e.tahun_ajaran_id::text AND ta.is_aktif = true
  LEFT JOIN public.siswa_permanent sp ON sp.nisn = e.nisn
  WHERE UPPER(REPLACE(COALESCE(e.kelas, ''), ' ', '')) = UPPER(REPLACE(COALESCE(p_kelas, ''), ' ', ''))
  ORDER BY COALESCE(sp.nama_lengkap, e.nisn) ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_siswa_by_kelas(TEXT) TO anon, authenticated;


-- 4. PERBAIKI fn_consume_impersonate_token() — SET app.trusted_rpc & TERBITKAN session_token
CREATE OR REPLACE FUNCTION public.fn_consume_impersonate_token(p_token UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_rec           impersonate_tokens%ROWTYPE;
  v_akun_id       UUID := NULL;
  v_akun_raw      TEXT;
  v_foreign_id    TEXT;
  v_session_token TEXT := NULL;
BEGIN
  IF p_token IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Token tidak valid.');
  END IF;

  PERFORM set_config('app.trusted_rpc', 'true', true);

  SELECT * INTO v_rec
  FROM public.impersonate_tokens
  WHERE id = p_token
    AND expires_at > now()
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Token sudah kadaluarsa atau tidak ditemukan.');
  END IF;

  IF LOWER(COALESCE(v_rec.role, '')) IN ('murid', 'siswa', 'orang_tua') THEN
    v_foreign_id := TRIM(COALESCE(v_rec.session_data ->> 'nisn', v_rec.session_data ->> 'id', ''));
  ELSE
    v_foreign_id := TRIM(COALESCE(v_rec.session_data ->> 'id', v_rec.session_data ->> 'nisn', ''));
  END IF;

  v_akun_raw := TRIM(COALESCE(v_rec.session_data ->> 'akun_id', ''));
  IF v_akun_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_akun_id := v_akun_raw::uuid;
  END IF;

  IF v_akun_id IS NULL AND v_foreign_id <> '' THEN
    SELECT ap.id INTO v_akun_id
    FROM public.akun_pengguna ap
    WHERE TRIM(COALESCE(ap.foreign_id, '')) = v_foreign_id
    ORDER BY (LOWER(ap.role) = LOWER(v_rec.role)) DESC
    LIMIT 1;
  END IF;

  IF v_akun_id IS NULL THEN
    v_akun_id := gen_random_uuid();
  END IF;

  IF v_foreign_id <> '' THEN
    v_session_token := public.fn_issue_session_token(v_akun_id, v_rec.role, v_foreign_id);
  END IF;

  RETURN jsonb_build_object(
    'ok',            true,
    'session_token', v_session_token,
    'data',          to_jsonb(v_rec)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_consume_impersonate_token(UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
