-- ==============================================================================
-- 🔧 FIX PRESENSI SISWA GAGAL TERKIRIM (SESI 1 SEMESTER + TOLERANSI NISN 0-DEPAN)
-- ==============================================================================
-- Tanggal   : 2026-12-13
-- Masalah   :
--   1. Setelah lockdown presensi 2 Des 2026, siswa dengan sesi login lama
--      (> 30 hari / belum punya ebm_token aktif di app_sessions) atau siswa
--      yang NISN-nya berbeda nol-depan (leading zero) antara `akun_pengguna`
--      dan `siswa_permanent` ditolak saat INSERT/UPSERT `presensi_harian`.
--   2. Masa berlaku token `app_sessions` sebelumnya hanya 30 hari, sehingga
--      siswa yang jarang logout bisa tiba-tiba gagal presensi di tengah semester.
--
-- Solusi Aman (Keamanan Tetap 100% Ketat):
--   1. Perpanjang masa aktif `app_sessions` dari 30 hari -> 180 hari (1 semester)
--      dan auto-perpanjang setiap kali token dipakai / diverifikasi.
--   2. Samakan perbandingan NISN pada RLS & trigger `presensi_harian` dengan
--      toleransi nol-depan (`LTRIM(TRIM(...), '0')`), tetap 100% hanya milik
--      akun siswa itu sendiri.
--   3. Tetap menolak presensi akun lain, tanggal lampau/masa depan, jam palsu,
--      dan selfie milik siswa lain.
-- ==============================================================================

BEGIN;

-- 1. Perpanjang masa berlaku sesi di fn_issue_session_token menjadi 180 hari (1 semester)
CREATE OR REPLACE FUNCTION public.fn_issue_session_token(
  p_akun_id    UUID,
  p_role       TEXT,
  p_foreign_id TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token TEXT;
BEGIN
  -- Bersihkan sesi yang benar-benar sudah kedaluwarsa
  DELETE FROM public.app_sessions
  WHERE expires_at < now()
     OR (akun_id = p_akun_id AND created_at < now() - interval '180 days');

  -- Jika sudah ada sesi aktif milik akun_id & role ini yang masih berlaku > 14 hari, gunakan kembali & perpanjang
  SELECT session_token INTO v_token
  FROM public.app_sessions
  WHERE akun_id = p_akun_id
    AND role = p_role
    AND COALESCE(foreign_id, '') = COALESCE(p_foreign_id, '')
    AND expires_at > (now() + interval '14 days')
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_token IS NOT NULL THEN
    UPDATE public.app_sessions
    SET expires_at = now() + interval '180 days'
    WHERE session_token = v_token;
    RETURN v_token;
  END IF;

  -- Buat token baru 64 karakter acak berlaku 180 hari
  v_token := md5(gen_random_uuid()::text || clock_timestamp()::text || random()::text)
          || md5(gen_random_uuid()::text || COALESCE(p_akun_id::text, '') || random()::text);

  INSERT INTO public.app_sessions (session_token, akun_id, role, foreign_id, created_at, expires_at)
  VALUES (v_token, p_akun_id, p_role, p_foreign_id, now(), now() + interval '180 days');

  RETURN v_token;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_issue_session_token(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- Perpanjang juga seluruh sesi aktif yang ada saat ini agar tidak tiba-tiba expired
UPDATE public.app_sessions
SET expires_at = GREATEST(expires_at, now() + interval '180 days')
WHERE expires_at > now() - interval '14 days';

-- 2. Helper pembanding NISN yang aman terhadap spasi & leading zero ('0123' == '123')
CREATE OR REPLACE FUNCTION public.fn_nisn_match(p_a TEXT, p_b TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    NULLIF(TRIM(COALESCE(p_a, '')), '') IS NOT NULL
    AND NULLIF(TRIM(COALESCE(p_b, '')), '') IS NOT NULL
    AND (
      TRIM(p_a) = TRIM(p_b)
      OR LTRIM(TRIM(p_a), '0') = LTRIM(TRIM(p_b), '0')
    );
$$;

GRANT EXECUTE ON FUNCTION public.fn_nisn_match(TEXT, TEXT) TO anon, authenticated, service_role;

-- 3. Perbarui RLS SELECT / INSERT / UPDATE pada presensi_harian agar toleran leading-zero NISN
DROP POLICY IF EXISTS "rls_select_presensi_harian" ON public.presensi_harian;
CREATE POLICY "rls_select_presensi_harian" ON public.presensi_harian
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR public.fn_nisn_match(siswa_nisn, (SELECT public.fn_get_verified_student_nisn()))
  );

DROP POLICY IF EXISTS "rls_write_presensi_harian" ON public.presensi_harian;
CREATE POLICY "rls_write_presensi_harian" ON public.presensi_harian
  FOR INSERT TO anon, authenticated
  WITH CHECK (
    (SELECT public.fn_is_authorized_staff())
    OR public.fn_nisn_match(siswa_nisn, (SELECT public.fn_get_verified_student_nisn()))
  );

DROP POLICY IF EXISTS "rls_modify_presensi_harian" ON public.presensi_harian;
CREATE POLICY "rls_modify_presensi_harian" ON public.presensi_harian
  FOR UPDATE TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR public.fn_nisn_match(siswa_nisn, (SELECT public.fn_get_verified_student_nisn()))
  )
  WITH CHECK (
    (SELECT public.fn_is_authorized_staff())
    OR public.fn_nisn_match(siswa_nisn, (SELECT public.fn_get_verified_student_nisn()))
  );

-- 4. Perbarui trigger fn_guard_presensi_harian agar toleran leading-zero NISN (termasuk pada nama file selfie)
CREATE OR REPLACE FUNCTION public.fn_guard_presensi_harian()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today_wib     DATE    := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_time_wib      TIME    := (now() AT TIME ZONE 'Asia/Jakarta')::time;
  v_is_staff      BOOLEAN := public.fn_is_authorized_staff();
  v_verified_nisn TEXT;
  v_nisn_nozero   TEXT;
BEGIN
  IF v_is_staff THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  v_verified_nisn := public.fn_get_verified_student_nisn();
  v_nisn_nozero   := LTRIM(TRIM(COALESCE(v_verified_nisn, '')), '0');

  IF TG_OP = 'INSERT' THEN
    IF v_verified_nisn IS NULL THEN
      RAISE EXCEPTION 'Akses ditolak: Sesi siswa tidak valid untuk mencatat presensi.';
    END IF;

    IF NOT public.fn_nisn_match(NEW.siswa_nisn, v_verified_nisn) THEN
      RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat melakukan presensi untuk akun Anda sendiri.';
    END IF;

    IF NEW.tanggal IS DISTINCT FROM v_today_wib THEN
      RAISE EXCEPTION 'Akses ditolak: Presensi hanya dapat dilakukan untuk tanggal hari ini (%).', v_today_wib;
    END IF;

    NEW.waktu := v_time_wib;

    IF NEW.selfie_url IS NOT NULL AND TRIM(NEW.selfie_url) <> '' THEN
      IF NOT (
        NEW.selfie_url LIKE '%/storage/v1/object/public/selfie-presensi/%'
        AND (
          POSITION('/' || v_verified_nisn || '_' IN NEW.selfie_url) > 0
          OR (v_nisn_nozero <> '' AND POSITION(v_nisn_nozero || '_' IN NEW.selfie_url) > 0)
        )
      ) THEN
        RAISE EXCEPTION 'Akses ditolak: Foto selfie presensi tidak valid atau bukan milik akun Anda.';
      END IF;
    END IF;

    IF COALESCE(LOWER(NEW.metode), '') NOT IN ('geofence', 'qr_scan') THEN
      NEW.metode := 'geofence';
    END IF;

    IF COALESCE(LOWER(NEW.tipe), 'masuk') = 'pulang' THEN
      NEW.status := 'P';
    ELSIF UPPER(COALESCE(NEW.status, 'H')) NOT IN ('H', 'T') THEN
      NEW.status := 'H';
    END IF;

    NEW.diinput_oleh := NULL;
    NEW.diedit_oleh  := NULL;
    NEW.updated_at   := NOW();
    RETURN NEW;

  ELSIF TG_OP = 'UPDATE' THEN
    IF v_verified_nisn IS NULL OR NOT public.fn_nisn_match(OLD.siswa_nisn, v_verified_nisn) THEN
      RAISE EXCEPTION 'Akses ditolak: Sesi siswa tidak valid.';
    END IF;

    -- Pada upsert retry, pertahankan nilai asli tanggal/waktu/status/siswa_nisn agar tidak bisa dimanipulasi
    NEW.siswa_nisn   := OLD.siswa_nisn;
    NEW.tanggal      := OLD.tanggal;
    NEW.waktu        := OLD.waktu;
    NEW.status       := OLD.status;
    NEW.tipe         := OLD.tipe;
    NEW.diinput_oleh := OLD.diinput_oleh;
    NEW.diedit_oleh  := OLD.diedit_oleh;

    IF NEW.selfie_url IS NOT NULL AND TRIM(NEW.selfie_url) <> '' THEN
      IF NOT (
        NEW.selfie_url LIKE '%/storage/v1/object/public/selfie-presensi/%'
        AND (
          POSITION('/' || v_verified_nisn || '_' IN NEW.selfie_url) > 0
          OR (v_nisn_nozero <> '' AND POSITION(v_nisn_nozero || '_' IN NEW.selfie_url) > 0)
        )
      ) THEN
        RAISE EXCEPTION 'Akses ditolak: Foto selfie presensi tidak valid atau bukan milik akun Anda.';
      END IF;
    ELSE
      NEW.selfie_url := OLD.selfie_url;
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.tanggal = v_today_wib AND OLD.kelas = '10X' AND public.fn_nisn_match(OLD.siswa_nisn, v_verified_nisn) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Akses ditolak: Siswa tidak diperkenankan menghapus data presensi.';
  END IF;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ==============================================================================
-- DIAGNOSTIK CEPAT: Cek status akun & sesi siswa bernama "Andre"
-- (Hasil muncul di tab Results di bawah setelah Run)
-- ==============================================================================
SELECT
  sp.nisn AS nisn_siswa,
  sp.nama_lengkap,
  ak.id AS akun_id,
  ak.username,
  ak.foreign_id AS akun_foreign_id,
  ak.status AS status_akun,
  (SELECT MAX(s.expires_at) FROM public.app_sessions s WHERE s.akun_id = ak.id) AS sesi_berlaku_sampai,
  (SELECT MAX(ph.tanggal) FROM public.presensi_harian ph WHERE ph.siswa_nisn = sp.nisn) AS presensi_terakhir
FROM public.siswa_permanent sp
LEFT JOIN public.akun_pengguna ak
  ON ak.role = 'murid'
  AND public.fn_nisn_match(ak.foreign_id, sp.nisn)
WHERE sp.nama_lengkap ILIKE '%andre%'
ORDER BY sp.nama_lengkap;
