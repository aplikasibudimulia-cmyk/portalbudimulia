-- ==============================================================================
-- PATCH KEAMANAN PROFESIONAL: PRESENSI QR OFFLINE + ZERO FRONTEND SECRET
-- Tanggal: 2026-12-24
-- ==============================================================================
-- Tujuan:
-- 1. Menghapus kebutuhan secret key (EBM_TV_QR_SEC_2026) di frontend.
-- 2. Tetap mendukung siswa yang scan QR TV saat offline (tanpa kuota/sinyal).
-- 3. Memastikan 100% verifikasi keaslian QR token dilakukan di SISI SERVER:
--    - Saat online  : fn_verify_qr_token(p_token)        -> wajib aktif (expires_at > now())
--    - Saat sync    : fn_verify_qr_token_for_sync(...)   -> wajib benar-benar pernah
--                                                           diterbitkan TV sekolah hari ini
-- 4. Token TV tetap disimpan selama 24 jam di qr_tokens (tidak dihapus setelah 2 menit)
--    agar antrean offline siswa yang scan pagi hari tetap terverifikasi saat dapat Wi-Fi.
-- 5. Akses SELECT/WRITE langsung publik pada tabel qr_tokens tetap DIBLOKIR total.
-- ==============================================================================

-- 1. Verifikasi Real-Time (Online Scan): hanya return TRUE jika token masih aktif
CREATE OR REPLACE FUNCTION public.fn_verify_qr_token(p_token TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_token IS NULL OR LENGTH(BTRIM(p_token)) < 16 THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.qr_tokens
    WHERE token = BTRIM(p_token)
      AND expires_at > now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_verify_qr_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_verify_qr_token(TEXT) TO anon, authenticated, service_role;


-- 2. Verifikasi Offline Queue Sync: hanya return TRUE jika token benar-benar
--    pernah diterbitkan oleh TV sekolah pada tanggal WIB yang sama (p_tanggal).
CREATE OR REPLACE FUNCTION public.fn_verify_qr_token_for_sync(
  p_token TEXT,
  p_tanggal DATE
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_token IS NULL OR LENGTH(BTRIM(p_token)) < 16 OR p_tanggal IS NULL THEN
    RETURN FALSE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.qr_tokens
    WHERE token = BTRIM(p_token)
      AND (expires_at AT TIME ZONE 'Asia/Jakarta')::date = p_tanggal
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_verify_qr_token_for_sync(TEXT, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_verify_qr_token_for_sync(TEXT, DATE) TO anon, authenticated, service_role;


-- 3. Rotasi Token TV: simpan riwayat token selama 24 jam untuk verifikasi antrean offline
CREATE OR REPLACE FUNCTION public.fn_presensi_tv_push_token(
  p_token TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_token IS NULL OR LENGTH(BTRIM(p_token)) < 16 THEN
    RETURN FALSE;
  END IF;

  -- Simpan token hingga 24 jam ke belakang agar antrean offline siswa hari ini tetap bisa diverifikasi
  DELETE FROM public.qr_tokens
  WHERE expires_at < (now() - interval '24 hours');

  INSERT INTO public.qr_tokens (token, expires_at)
  VALUES (BTRIM(p_token), COALESCE(p_expires_at, now() + interval '90 seconds'));

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_presensi_tv_push_token(TEXT, TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_presensi_tv_push_token(TEXT, TIMESTAMPTZ) TO anon, authenticated, service_role;


-- 4. Pastikan RLS tabel qr_tokens tetap terkunci hanya untuk Staff resmi (anti-scraping)
ALTER TABLE public.qr_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public select qr_tokens" ON public.qr_tokens;
DROP POLICY IF EXISTS "Public modify qr_tokens" ON public.qr_tokens;
DROP POLICY IF EXISTS "qr_tokens_read" ON public.qr_tokens;
DROP POLICY IF EXISTS "qr_tokens_staff_write" ON public.qr_tokens;
DROP POLICY IF EXISTS "qr_tokens_staff_only" ON public.qr_tokens;

CREATE POLICY "qr_tokens_staff_only"
  ON public.qr_tokens
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

DROP TRIGGER IF EXISTS trg_guard_staff_qr_tokens ON public.qr_tokens;
CREATE TRIGGER trg_guard_staff_qr_tokens
  BEFORE INSERT OR UPDATE OR DELETE ON public.qr_tokens
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_staff_only_write();
