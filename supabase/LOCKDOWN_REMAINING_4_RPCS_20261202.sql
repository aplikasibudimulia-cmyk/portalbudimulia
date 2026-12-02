-- ==============================================================================
-- 🛡️ LOCKDOWN 4 RPC TERAKHIR YANG DITEMUKAN SAAT AUDIT MENDALAM ASSETS & RPC
-- ==============================================================================
-- Tanggal   : 2026-12-02
-- Menutup 4 RPC SECURITY DEFINER yang sebelumnya bisa dipanggil tanpa sesi sah:
--   1. fn_simpan_biodata_kartu_pelajar (dulu bisa ubah biodata siswa lain jika p_akun_id = NULL!)
--   2. fn_get_biodata_kartu_pelajar    (dulu bisa baca alamat/HP/ortu semua siswa jika p_akun_id = NULL!)
--   3. cbt_proctor_reset_device        (dulu bisa reset kunci perangkat CBT tanpa sesi pengawas!)
--   4. get_siswa_by_kelas              (dulu bisa dump daftar NISN + nama semua kelas tanpa login!)
-- ==============================================================================

-- 1. KUNCI cbt_proctor_reset_device (HANYA STAF / GURU / PENGAWAS RESMI)
CREATE OR REPLACE FUNCTION public.cbt_proctor_reset_device(
    p_peserta_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_waktu_mulai TIMESTAMPTZ;
    v_new_status VARCHAR(30);
BEGIN
    IF NOT public.fn_is_authorized_staff() THEN
        RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin resmi yang dapat mereset perangkat ujian.';
    END IF;

    PERFORM set_config('app.trusted_rpc', 'true', true);

    SELECT waktu_mulai INTO v_waktu_mulai
    FROM public.cbt_peserta_ujian
    WHERE id = p_peserta_id;

    IF v_waktu_mulai IS NOT NULL THEN
        v_new_status := 'belum_melanjutkan';
    ELSE
        v_new_status := 'belum_mulai';
    END IF;

    UPDATE public.cbt_peserta_ujian
    SET
        device_id = NULL,
        device_info = NULL,
        browser_info = NULL,
        ip_address = NULL,
        status = v_new_status,
        is_blocked = false,
        block_reason = NULL
    WHERE id = p_peserta_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'message', 'Peserta ujian tidak ditemukan.');
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'cbt_audit_logs') THEN
        INSERT INTO public.cbt_audit_logs (peserta_id, event_type, payload)
        VALUES (p_peserta_id, 'DEVICE_RESET_BY_PROCTOR', jsonb_build_object('timestamp', now(), 'status', v_new_status));
    END IF;

    RETURN jsonb_build_object('success', true, 'message', 'Kunci perangkat berhasil di-reset. Status diatur ke ' || v_new_status || '.');
END;
$$;

GRANT EXECUTE ON FUNCTION public.cbt_proctor_reset_device(UUID) TO authenticated, anon;


-- 2. KUNCI get_siswa_by_kelas (HANYA STAF ATAU BENDAHARA KELAS TERSEBUT)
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
  LEFT JOIN public.siswa_permanent sp ON sp.nisn = e.nisn
  WHERE UPPER(REPLACE(e.kelas, ' ', '')) = UPPER(REPLACE(p_kelas, ' ', ''))
  ORDER BY sp.nama_lengkap ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_siswa_by_kelas(TEXT) TO anon, authenticated;


-- 3. KUNCI fn_get_biodata_kartu_pelajar (WAJIB STAF ATAU SISWA/ORTU PEMILIK NISN SENDIRI)
CREATE OR REPLACE FUNCTION public.fn_get_biodata_kartu_pelajar(
  p_nisn      TEXT,
  p_akun_id   UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_nisn    TEXT := TRIM(p_nisn);
  v_verified_nisn TEXT;
  v_res           JSONB;
BEGIN
  IF v_clean_nisn IS NULL OR v_clean_nisn = '' THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'NISN tidak valid.');
  END IF;

  -- WAJIB: Staf resmi ATAU sesi siswa/ortu yang NISN-nya cocok dengan p_nisn!
  IF NOT public.fn_is_authorized_staff() THEN
    v_verified_nisn := public.fn_get_verified_student_nisn();
    IF v_verified_nisn IS NULL OR v_verified_nisn <> v_clean_nisn THEN
      RETURN jsonb_build_object('ok', false, 'msg', 'Akses ditolak: Anda hanya berwenang melihat biodata milik Anda sendiri.');
    END IF;
  END IF;

  SELECT to_jsonb(sp.*) - 'kode_akses' - 'ortu_password'
  INTO v_res
  FROM public.siswa_permanent sp
  WHERE sp.nisn = v_clean_nisn;

  IF v_res IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Data siswa tidak ditemukan.');
  END IF;

  RETURN jsonb_build_object('ok', true, 'data', v_res);
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_get_biodata_kartu_pelajar(TEXT, UUID) TO anon, authenticated;


-- 4. KUNCI fn_simpan_biodata_kartu_pelajar (WAJIB STAF ATAU SISWA/ORTU PEMILIK NISN SENDIRI; SISWA TIDAK BISA UBAH NAMA!)
CREATE OR REPLACE FUNCTION public.fn_simpan_biodata_kartu_pelajar(
  p_nisn      TEXT,
  p_payload   JSONB,
  p_akun_id   UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_nisn    TEXT := TRIM(p_nisn);
  v_is_staff      BOOLEAN := FALSE;
  v_verified_nisn TEXT;
  v_siswa         RECORD;
  v_res           JSONB;
BEGIN
  IF v_clean_nisn IS NULL OR v_clean_nisn = '' THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'NISN siswa tidak valid.');
  END IF;

  v_is_staff := public.fn_is_authorized_staff();

  -- WAJIB: Staf resmi ATAU sesi siswa/ortu pemilik NISN sendiri!
  IF NOT v_is_staff THEN
    v_verified_nisn := public.fn_get_verified_student_nisn();
    IF v_verified_nisn IS NULL OR v_verified_nisn <> v_clean_nisn THEN
      RETURN jsonb_build_object('ok', false, 'msg', 'Akses ditolak: Anda hanya berwenang mengubah biodata milik Anda sendiri.');
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.siswa_permanent WHERE nisn = v_clean_nisn) THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Data siswa tidak ditemukan di sistem.');
  END IF;

  PERFORM set_config('app.trusted_rpc', 'true', true);

  UPDATE public.siswa_permanent
  SET
    -- Hanya staf yang boleh mengubah nama_lengkap
    nama_lengkap    = CASE
      WHEN v_is_staff THEN COALESCE(NULLIF(TRIM(p_payload->>'nama_lengkap'), ''), nama_lengkap)
      ELSE nama_lengkap
    END,
    tempat_lahir    = COALESCE(NULLIF(TRIM(p_payload->>'tempat_lahir'), ''), tempat_lahir),
    tanggal_lahir   = CASE
      WHEN p_payload ? 'tanggal_lahir' AND NULLIF(p_payload->>'tanggal_lahir', '') IS NOT NULL
      THEN (p_payload->>'tanggal_lahir')::DATE
      ELSE tanggal_lahir
    END,
    jenis_kelamin   = COALESCE(NULLIF(TRIM(p_payload->>'jenis_kelamin'), ''), jenis_kelamin),
    alamat          = COALESCE(NULLIF(TRIM(p_payload->>'alamat'), ''), alamat),
    kelurahan       = COALESCE(NULLIF(TRIM(p_payload->>'kelurahan'), ''), kelurahan),
    kecamatan       = COALESCE(NULLIF(TRIM(p_payload->>'kecamatan'), ''), kecamatan),
    kota            = COALESCE(NULLIF(TRIM(p_payload->>'kota'), ''), kota),
    tinggal_bersama = COALESCE(NULLIF(TRIM(p_payload->>'tinggal_bersama'), ''), tinggal_bersama),
    no_whatsapp     = COALESCE(NULLIF(TRIM(p_payload->>'no_whatsapp'), ''), no_whatsapp),
    no_hp           = COALESCE(NULLIF(TRIM(p_payload->>'no_hp'), ''), no_hp),
    kontak_ortu     = CASE
      WHEN p_payload ? 'kontak_ortu' AND jsonb_typeof(p_payload->'kontak_ortu') = 'array'
      THEN p_payload->'kontak_ortu'
      ELSE kontak_ortu
    END,
    no_hp_ortu      = COALESCE(NULLIF(TRIM(p_payload->>'no_hp_ortu'), ''), no_hp_ortu),
    nama_ortu       = COALESCE(NULLIF(TRIM(p_payload->>'nama_ortu'), ''), nama_ortu)
  WHERE nisn = v_clean_nisn
  RETURNING * INTO v_siswa;

  v_res := to_jsonb(v_siswa) - 'kode_akses' - 'ortu_password';

  RETURN jsonb_build_object(
    'ok', true,
    'message', 'Biodata siswa berhasil disimpan dan dikunci.',
    'data', v_res
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'msg', SQLERRM);
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_simpan_biodata_kartu_pelajar(TEXT, JSONB, UUID) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
