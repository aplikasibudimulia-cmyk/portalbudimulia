-- ============================================================================
-- Keamanan Login (Anti Brute-Force Server-Side) & Forensik Pelacakan Perangkat
-- ----------------------------------------------------------------------------
-- 1. public.login_rate_limits       : Pencatat gagal login & kunci sementara
-- 2. public.fn_login                : Upgrade dengan rate-limit anti brute-force:
--                                     - Per-username : maks 5 gagal / 15 menit -> kunci 15 menit
--                                     - Per-IP Staff : maks 8 gagal / 15 menit -> kunci 15 menit
--                                       (mencegah tebak banyak username guru dari 1 HP)
-- 3. public.fn_admin_list_login_locks & public.fn_admin_unlock_login
--                                   : Kontrol buka kunci dari halaman Admin
-- 4. public.fn_forensic_lookup_device: RPC forensik 1-klik untuk mencocokkan
--                                     HP/OS/IP/Sesi/GPS dengan push_device_tokens,
--                                     cbt_peserta_ujian, alamat siswa, foto profil,
--                                     serta deteksi berbagi 1 FCM token (Multi-Akun)
-- Aman dijalankan ulang (idempoten) di Supabase SQL Editor.
-- ============================================================================

-- 1. TABEL RATE LIMIT LOGIN (Tertutup total untuk anon/authenticated, hanya via SECURITY DEFINER)
CREATE TABLE IF NOT EXISTS public.login_rate_limits (
  rate_key      TEXT PRIMARY KEY,
  fail_count    INT NOT NULL DEFAULT 0,
  first_fail_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_fail_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_until  TIMESTAMPTZ NULL,
  last_role     TEXT NULL,
  last_username TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_rate_limits_locked_until
  ON public.login_rate_limits (locked_until)
  WHERE locked_until IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_login_rate_limits_last_fail
  ON public.login_rate_limits (last_fail_at);

ALTER TABLE public.login_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.login_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.login_rate_limits TO service_role;

-- 2. HELPER INTERNAL: Ekstrak IP klien dari request headers PostgREST
CREATE OR REPLACE FUNCTION public.fn_extract_client_ip()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_headers JSONB;
  v_ip      TEXT;
BEGIN
  BEGIN
    v_headers := COALESCE(NULLIF(current_setting('request.headers', true), ''), '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    RETURN '';
  END;

  v_ip := COALESCE(
    NULLIF(TRIM(v_headers ->> 'cf-connecting-ip'), ''),
    NULLIF(TRIM(v_headers ->> 'x-real-ip'), ''),
    NULLIF(TRIM(SPLIT_PART(COALESCE(v_headers ->> 'x-forwarded-for', ''), ',', 1)), '')
  );

  RETURN LOWER(COALESCE(v_ip, ''));
END;
$$;

REVOKE ALL ON FUNCTION public.fn_extract_client_ip() FROM PUBLIC, anon, authenticated;

-- 3. HELPER INTERNAL: Catat kegagalan login secara atomik & hitung lockout
CREATE OR REPLACE FUNCTION public.fn_record_login_failure(
  p_rate_key       TEXT,
  p_max_attempts   INT,
  p_window_minutes INT,
  p_lock_minutes   INT,
  p_role           TEXT,
  p_username       TEXT
)
RETURNS TABLE(is_locked BOOLEAN, remaining_attempts INT, retry_after_seconds INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now      TIMESTAMPTZ := now();
  v_window   INTERVAL    := make_interval(mins => GREATEST(p_window_minutes, 1));
  v_lock_dur INTERVAL    := make_interval(mins => GREATEST(p_lock_minutes, 1));
  v_row      public.login_rate_limits%ROWTYPE;
BEGIN
  INSERT INTO public.login_rate_limits (
    rate_key, fail_count, first_fail_at, last_fail_at, locked_until, last_role, last_username
  )
  VALUES (
    p_rate_key,
    1,
    v_now,
    v_now,
    CASE WHEN 1 >= p_max_attempts THEN v_now + v_lock_dur ELSE NULL END,
    p_role,
    LEFT(COALESCE(p_username, ''), 120)
  )
  ON CONFLICT (rate_key) DO UPDATE SET
    fail_count = CASE
      WHEN public.login_rate_limits.locked_until IS NOT NULL AND public.login_rate_limits.locked_until > v_now
        THEN public.login_rate_limits.fail_count + 1
      WHEN public.login_rate_limits.first_fail_at < v_now - v_window
        THEN 1
      ELSE public.login_rate_limits.fail_count + 1
    END,
    first_fail_at = CASE
      WHEN public.login_rate_limits.locked_until IS NOT NULL AND public.login_rate_limits.locked_until > v_now
        THEN public.login_rate_limits.first_fail_at
      WHEN public.login_rate_limits.first_fail_at < v_now - v_window
        THEN v_now
      ELSE public.login_rate_limits.first_fail_at
    END,
    last_fail_at = v_now,
    locked_until = CASE
      WHEN public.login_rate_limits.locked_until IS NOT NULL AND public.login_rate_limits.locked_until > v_now
        THEN public.login_rate_limits.locked_until
      WHEN (
        CASE
          WHEN public.login_rate_limits.first_fail_at < v_now - v_window THEN 1
          ELSE public.login_rate_limits.fail_count + 1
        END
      ) >= p_max_attempts
        THEN v_now + v_lock_dur
      ELSE NULL
    END,
    last_role = p_role,
    last_username = LEFT(COALESCE(p_username, ''), 120)
  RETURNING * INTO v_row;

  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
    RETURN QUERY SELECT
      TRUE,
      0,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.locked_until - v_now)))::INT);
  ELSE
    RETURN QUERY SELECT
      FALSE,
      GREATEST(0, p_max_attempts - v_row.fail_count),
      0;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_record_login_failure(TEXT, INT, INT, INT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

-- 4. UPGRADE fn_login DENGAN ANTI BRUTE-FORCE (100% kompatibel dengan web, Android, & iOS)
CREATE OR REPLACE FUNCTION public.fn_login(
  p_username TEXT,
  p_password TEXT,
  p_role     TEXT
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
SET statement_timeout = '15s'
AS $$
DECLARE
  v_akun          akun_pengguna%ROWTYPE;
  v_siswa         siswa_permanent%ROWTYPE;
  v_guru          guru%ROWTYPE;
  v_ta            tahun_ajaran%ROWTYPE;
  v_enrol         enrollment%ROWTYPE;
  v_roles         JSON;
  v_kelas         JSON;
  v_guru_mapel    JSON;
  v_db_hash       TEXT;
  v_clean_input   TEXT;
  v_session_token TEXT;
  v_client_ip     TEXT;
  v_user_key      TEXT;
  v_staff_ip_key  TEXT;
  v_locked_until  TIMESTAMPTZ;
  v_retry_secs    INT;
  v_retry_mins    INT;
  v_fail_user     RECORD;
  v_fail_ip       RECORD;
  v_final_rem     INT;
BEGIN
  v_clean_input := LOWER(TRIM(COALESCE(p_username, '')));
  IF v_clean_input = '' OR COALESCE(TRIM(p_password), '') = '' THEN
    RETURN json_build_object('ok', false, 'msg', 'Username dan Kata Sandi wajib diisi.');
  END IF;

  v_client_ip    := public.fn_extract_client_ip();
  v_user_key     := 'user:' || v_clean_input;
  v_staff_ip_key := CASE
    WHEN LOWER(COALESCE(p_role, '')) = 'staff' AND v_client_ip <> ''
      THEN 'staff_ip:' || v_client_ip
    ELSE NULL
  END;

  -- CEK LOCKOUT SEBELUM BCRYPT (Hemat CPU & blokir brute-force instan)
  SELECT MAX(locked_until) INTO v_locked_until
  FROM public.login_rate_limits
  WHERE rate_key IN (v_user_key, COALESCE(v_staff_ip_key, ''))
    AND locked_until IS NOT NULL
    AND locked_until > now();

  IF v_locked_until IS NOT NULL THEN
    v_retry_secs := GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_locked_until - now())))::INT);
    v_retry_mins := GREATEST(1, CEIL(v_retry_secs / 60.0)::INT);
    RETURN json_build_object(
      'ok', false,
      'locked', true,
      'retry_after_seconds', v_retry_secs,
      'msg', format('Terlalu banyak percobaan login gagal. Coba lagi dalam %s menit atau hubungi Admin sekolah.', v_retry_mins)
    );
  END IF;

  -- STEP 1: Exact username match WITH role filter
  SELECT * INTO v_akun
  FROM akun_pengguna
  WHERE LOWER(TRIM(username)) = v_clean_input
    AND status = 'aktif'
    AND (
      (p_role = 'murid'     AND role = 'murid') OR
      (p_role = 'orang_tua' AND role = 'orang_tua') OR
      (p_role = 'staff'     AND role IN ('guru','admin','staff','staf','piket'))
    )
  LIMIT 1;

  -- STEP 2: (murid only) Cari via email_aktif di siswa_permanent
  IF NOT FOUND AND p_role = 'murid' THEN
    SELECT ap.* INTO v_akun
    FROM akun_pengguna ap
    JOIN siswa_permanent sp ON sp.nisn = ap.foreign_id
    WHERE LOWER(TRIM(sp.email_aktif)) = v_clean_input
      AND ap.role = 'murid'
      AND ap.status = 'aktif'
    LIMIT 1;
  END IF;

  -- STEP 3: (murid only) SPLIT_PART email prefix match + role filter
  IF NOT FOUND AND p_role = 'murid' AND v_clean_input LIKE '%@%' THEN
    SELECT * INTO v_akun
    FROM akun_pengguna
    WHERE SPLIT_PART(LOWER(TRIM(username)), '@', 1) = SPLIT_PART(v_clean_input, '@', 1)
      AND role = 'murid'
      AND status = 'aktif'
    LIMIT 1;
  END IF;

  -- STEP 4: Fallback exact match tanpa role filter
  IF NOT FOUND THEN
    SELECT * INTO v_akun
    FROM akun_pengguna
    WHERE LOWER(TRIM(username)) = v_clean_input
      AND status = 'aktif'
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    -- Catat kegagalan untuk mencegah tebak-tebakan username Guru/Staff beruntun
    SELECT * INTO v_fail_user FROM public.fn_record_login_failure(v_user_key, 5, 15, 15, p_role, v_clean_input);
    IF v_staff_ip_key IS NOT NULL THEN
      SELECT * INTO v_fail_ip FROM public.fn_record_login_failure(v_staff_ip_key, 8, 15, 15, p_role, v_clean_input);
      IF v_fail_ip.is_locked THEN
        RETURN json_build_object(
          'ok', false,
          'locked', true,
          'retry_after_seconds', v_fail_ip.retry_after_seconds,
          'msg', 'Terlalu banyak percobaan login Guru/Staff gagal dari perangkat ini. Dikunci sementara 15 menit.'
        );
      END IF;
    END IF;
    IF v_fail_user.is_locked THEN
      RETURN json_build_object(
        'ok', false,
        'locked', true,
        'retry_after_seconds', v_fail_user.retry_after_seconds,
        'msg', 'Terlalu banyak percobaan gagal. Silakan tunggu 15 menit sebelum mencoba lagi.'
      );
    END IF;
    RETURN json_build_object('ok', false, 'msg', 'Akun tidak ditemukan atau tidak aktif.');
  END IF;

  -- Validasi role
  IF p_role = 'murid' AND v_akun.role <> 'murid' THEN
    RETURN json_build_object('ok', false, 'msg',
      CASE WHEN v_akun.role = 'orang_tua'
        THEN 'Username ini milik akun Orang Tua (ebmortu), bukan Siswa. Silakan pilih tab "Orang Tua" untuk login.'
        ELSE 'Username ini terdaftar sebagai ' || v_akun.role || ', bukan Siswa. Silakan pilih tab login yang sesuai.'
      END);
  ELSIF p_role = 'orang_tua' AND v_akun.role <> 'orang_tua' THEN
    RETURN json_build_object('ok', false, 'msg',
      CASE WHEN v_akun.role = 'murid'
        THEN 'Username ini milik akun Siswa (ebmsiswa), bukan Orang Tua. Silakan pilih tab "Siswa" untuk login.'
        ELSE 'Username ini terdaftar sebagai ' || v_akun.role || ', bukan Orang Tua. Silakan pilih tab login yang sesuai.'
      END);
  ELSIF p_role = 'staff' AND v_akun.role NOT IN ('guru','admin','staff','staf','piket') THEN
    IF v_staff_ip_key IS NOT NULL THEN
      PERFORM public.fn_record_login_failure(v_staff_ip_key, 8, 15, 15, p_role, v_clean_input);
    END IF;
    RETURN json_build_object('ok', false, 'msg', 'Akun ini bukan milik Guru / Staff / Piket.');
  END IF;

  -- Verifikasi password
  IF v_akun.password IS NULL OR v_akun.password = '' THEN
    RETURN json_build_object('ok', false, 'msg', 'Akun belum memiliki password.');
  END IF;

  v_db_hash := REGEXP_REPLACE(v_akun.password, '^\$2b\$', '$2a$');

  IF extensions.crypt(p_password, v_db_hash) <> v_db_hash THEN
    SELECT * INTO v_fail_user FROM public.fn_record_login_failure(v_user_key, 5, 15, 15, p_role, v_clean_input);
    v_final_rem := v_fail_user.remaining_attempts;

    IF v_staff_ip_key IS NOT NULL THEN
      SELECT * INTO v_fail_ip FROM public.fn_record_login_failure(v_staff_ip_key, 8, 15, 15, p_role, v_clean_input);
      IF v_fail_ip.is_locked THEN
        RETURN json_build_object(
          'ok', false,
          'locked', true,
          'retry_after_seconds', v_fail_ip.retry_after_seconds,
          'msg', 'Terlalu banyak percobaan login Guru/Staff gagal dari perangkat ini. Dikunci sementara selama 15 menit.'
        );
      END IF;
      v_final_rem := LEAST(v_final_rem, v_fail_ip.remaining_attempts);
    END IF;

    IF v_fail_user.is_locked THEN
      RETURN json_build_object(
        'ok', false,
        'locked', true,
        'retry_after_seconds', v_fail_user.retry_after_seconds,
        'msg', 'Kata sandi salah 5 kali. Demi keamanan, login akun ini dikunci sementara selama 15 menit.'
      );
    END IF;

    IF v_final_rem <= 2 THEN
      RETURN json_build_object(
        'ok', false,
        'remaining_attempts', v_final_rem,
        'msg', format('Kata sandi salah. Sisa %s percobaan lagi sebelum dikunci sementara 15 menit.', v_final_rem)
      );
    END IF;

    RETURN json_build_object('ok', false, 'msg', 'Kata sandi salah. Silakan coba lagi.');
  END IF;

  -- Login BERHASIL -> bersihkan penghitung gagal akun ini
  DELETE FROM public.login_rate_limits WHERE rate_key = v_user_key;

  -- Sinkronisasi ke auth.users
  BEGIN
    UPDATE auth.users
    SET encrypted_password = v_akun.password,
        updated_at = now()
    WHERE id = v_akun.id;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  -- Terbitkan session_token kriptografis resmi di server
  v_session_token := public.fn_issue_session_token(v_akun.id, v_akun.role, v_akun.foreign_id);

  -- ── LOGIN SISWA / ORANG TUA ──────────────────────────────
  IF v_akun.role IN ('murid', 'orang_tua') THEN
    SELECT * INTO v_siswa FROM siswa_permanent
    WHERE nisn = v_akun.foreign_id LIMIT 1;

    IF NOT FOUND THEN
      RETURN json_build_object('ok', false, 'msg',
        CASE WHEN v_akun.role = 'murid'
             THEN 'Biodata Siswa tidak ditemukan.'
             ELSE 'Data Anak tidak ditemukan.' END);
    END IF;

    SELECT * INTO v_ta FROM tahun_ajaran WHERE is_aktif = true ORDER BY created_at DESC LIMIT 1;

    IF v_ta.id IS NOT NULL THEN
      SELECT * INTO v_enrol FROM enrollment
      WHERE nisn = v_siswa.nisn AND tahun_ajaran_id = v_ta.id LIMIT 1;
    END IF;

    RETURN json_build_object(
      'ok',              true,
      'role',            v_akun.role,
      'akun_id',         v_akun.id,
      'session_token',   v_session_token,
      'siswa',           to_jsonb(v_siswa) - 'kode_akses' - 'ortu_password',
      'kode',            v_enrol.kode,
      'kelas',           v_enrol.kelas,
      'tahun_ajaran_id', v_ta.id,
      'tahun_ajaran',    v_ta.nama
    );
  END IF;

  -- ── LOGIN GURU / STAFF ───────────────────────────────────
  SELECT * INTO v_guru FROM guru WHERE id = v_akun.foreign_id::uuid LIMIT 1;
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'msg', 'Data pegawai tidak ditemukan.');
  END IF;

  SELECT json_agg(json_build_object('id', gr.role_id, 'nama', r.nama))
  INTO v_roles
  FROM guru_role gr
  LEFT JOIN roles r ON r.id = gr.role_id
  WHERE gr.guru_id = v_guru.id;

  SELECT json_agg(json_build_object('kelas', gk.kelas, 'tahun_ajaran_id', gk.tahun_ajaran_id))
  INTO v_kelas
  FROM guru_kelas gk
  WHERE gk.guru_id = v_guru.id;

  SELECT json_agg(json_build_object(
    'kelas', gm.kelas,
    'tahun_ajaran_id', gm.tahun_ajaran_id,
    'mata_pelajaran_id', gm.mata_pelajaran_id,
    'mata_pelajaran', json_build_object('nama', mp.nama)
  ))
  INTO v_guru_mapel
  FROM guru_mapel gm
  LEFT JOIN mata_pelajaran mp ON mp.id = gm.mata_pelajaran_id
  WHERE gm.guru_id = v_guru.id;

  RETURN json_build_object(
    'ok',            true,
    'role',          v_akun.role,
    'akun_id',       v_akun.id,
    'session_token', v_session_token,
    'guru', json_build_object(
      'id',         v_guru.id,
      'kode',       v_guru.kode,
      'nama_guru',  v_guru.nama_guru,
      'user_name',  v_guru.user_name,
      'foto_url',   v_guru.foto_url,
      'roles',      COALESCE(v_roles, '[]'::json),
      'kelas',      COALESCE(v_kelas, '[]'::json),
      'guru_mapel', COALESCE(v_guru_mapel, '[]'::json)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_login(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_login(TEXT, TEXT, TEXT) TO anon, authenticated;

-- 5. KONTROL ADMIN: Lihat & Buka Kunci Rate-Limit Login
CREATE OR REPLACE FUNCTION public.fn_admin_list_login_locks()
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
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'rate_key', rate_key,
      'fail_count', fail_count,
      'last_role', last_role,
      'last_username', last_username,
      'first_fail_at', first_fail_at,
      'last_fail_at', last_fail_at,
      'locked_until', locked_until,
      'remaining_seconds', GREATEST(0, CEIL(EXTRACT(EPOCH FROM (locked_until - now())))::INT)
    ) ORDER BY locked_until DESC
  ), '[]'::jsonb)
  INTO v_rows
  FROM public.login_rate_limits
  WHERE locked_until IS NOT NULL
    AND locked_until > now();

  RETURN v_rows;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_list_login_locks() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_login_locks() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_admin_unlock_login(p_rate_key TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted INT := 0;
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_rate_key IS NULL OR TRIM(p_rate_key) = '' THEN
    DELETE FROM public.login_rate_limits WHERE locked_until IS NOT NULL;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  ELSE
    DELETE FROM public.login_rate_limits WHERE rate_key = TRIM(p_rate_key);
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object('ok', true, 'unlocked_count', v_deleted);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_admin_unlock_login(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_unlock_login(TEXT) TO authenticated, service_role;

-- 6. RPC FORENSIK ADMIN: Lacak Kandidat Pemilik Perangkat (1-Klik di Detail Forensik)
CREATE OR REPLACE FUNCTION public.fn_forensic_lookup_device(
  p_device     TEXT DEFAULT NULL,
  p_os         TEXT DEFAULT NULL,
  p_ip         TEXT DEFAULT NULL,
  p_session_id TEXT DEFAULT NULL,
  p_city       TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ta_id         UUID;
  v_model_kw      TEXT := '';
  v_os_kw         TEXT := '';
  v_gps_kw        TEXT := '';
  v_is_real_gps   BOOLEAN := FALSE;
  v_push_matches  JSONB := '[]'::jsonb;
  v_cbt_matches   JSONB := '[]'::jsonb;
  v_session_hist  JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT id INTO v_ta_id
  FROM public.tahun_ajaran
  WHERE is_aktif = true
  ORDER BY created_at DESC
  LIMIT 1;

  -- Ekstrak model HP dari format "HP Infinix X6853 (450x1015)" atau "HP SM-A576B (384x832)"
  IF p_device IS NOT NULL THEN
    v_model_kw := TRIM(REGEXP_REPLACE(p_device, '\s*\([^)]*\)\s*$', ''));
    v_model_kw := TRIM(REGEXP_REPLACE(v_model_kw, '^HP\s+', '', 'i'));
    IF LOWER(v_model_kw) IN ('', 'smartphone', 'desktop / pc', 'tablet / ipad', 'android', 'iphone', 'ipad') THEN
      v_model_kw := '';
    END IF;
  END IF;

  -- Ekstrak OS (mis. "Android 16", "Android 17", "iOS 18")
  IF p_os IS NOT NULL AND TRIM(p_os) <> '' AND LOWER(TRIM(p_os)) <> 'unknown os' THEN
    v_os_kw := TRIM(p_os);
  END IF;

  -- Ekstrak kata kunci kelurahan/kecamatan HANYA jika lokasi berasal dari GPS presisi (🎯), BUKAN estimasi IP (📍)
  IF p_city IS NOT NULL AND POSITION('🎯' IN p_city) > 0 THEN
    v_is_real_gps := TRUE;
    v_gps_kw := TRIM(REGEXP_REPLACE(p_city, '^[^A-Za-z0-9]+', ''));
    -- Ambil segmen terakhir sebelum tanda kurung kota, mis. "Jalan Tamansari I C, RW 03, Taman Sari (Jakarta)" -> "Taman Sari"
    v_gps_kw := TRIM(REGEXP_REPLACE(v_gps_kw, '\s*\([^)]*\)\s*$', ''));
    IF POSITION(',' IN v_gps_kw) > 0 THEN
      v_gps_kw := TRIM(REVERSE(SPLIT_PART(REVERSE(v_gps_kw), ',', 1)));
    END IF;
    IF LENGTH(v_gps_kw) < 4 THEN
      v_gps_kw := '';
    END IF;
  END IF;

  -- A. Pencarian di push_device_tokens (paling akurat: berisi model HP + OS + FCM token fisik)
  IF v_model_kw <> '' THEN
    SELECT COALESCE(jsonb_agg(row_obj ORDER BY score DESC, updated_at DESC), '[]'::jsonb)
    INTO v_push_matches
    FROM (
      SELECT
        p.updated_at,
        (
          CASE WHEN v_os_kw <> '' AND p.device_info ILIKE ('%' || v_os_kw || '%') THEN 40 ELSE 0 END +
          CASE WHEN v_is_real_gps AND v_gps_kw <> '' AND (
            COALESCE(sp.alamat, '') ILIKE ('%' || v_gps_kw || '%') OR
            COALESCE(sp.kelurahan, '') ILIKE ('%' || v_gps_kw || '%') OR
            COALESCE(sp.kecamatan, '') ILIKE ('%' || v_gps_kw || '%') OR
            REPLACE(LOWER(COALESCE(sp.alamat, '')), ' ', '') LIKE ('%' || REPLACE(LOWER(v_gps_kw), ' ', '') || '%')
          ) THEN 50 ELSE 0 END +
          CASE WHEN p.updated_at >= now() - interval '24 hours' THEN 25
               WHEN p.updated_at >= now() - interval '7 days' THEN 10
               ELSE 0 END +
          CASE WHEN (
            SELECT COUNT(*) FROM public.push_device_tokens p2
            WHERE p2.token = p.token AND (p2.nisn <> p.nisn OR p2.role <> p.role)
          ) > 0 THEN 15 ELSE 0 END
        ) AS score,
        jsonb_build_object(
          'nisn', p.nisn,
          'role', p.role,
          'platform', p.platform,
          'nama', COALESCE(sp.nama_lengkap, g.nama_guru, p.nisn),
          'kelas', COALESCE(e.kelas, CASE WHEN g.id IS NOT NULL THEN 'Guru/Staff' ELSE '-' END),
          'alamat', NULLIF(CONCAT_WS(', ', NULLIF(TRIM(sp.alamat), ''), NULLIF(TRIM(sp.kelurahan), ''), NULLIF(TRIM(sp.kecamatan), '')), ''),
          'foto_url', COALESCE(
            (
              SELECT f.cloudinary_url
              FROM public.foto f
              LEFT JOIN public.tahun_ajaran ta ON ta.id = f.tahun_ajaran_id
              WHERE f.nisn = p.nisn AND f.cloudinary_url IS NOT NULL
              ORDER BY ta.nama DESC NULLS LAST
              LIMIT 1
            ),
            g.foto_url
          ),
          'device_info', p.device_info,
          'updated_at', p.updated_at,
          'same_os', (v_os_kw <> '' AND p.device_info ILIKE ('%' || v_os_kw || '%')),
          'gps_area_match', (v_is_real_gps AND v_gps_kw <> '' AND (
            COALESCE(sp.alamat, '') ILIKE ('%' || v_gps_kw || '%') OR
            COALESCE(sp.kelurahan, '') ILIKE ('%' || v_gps_kw || '%') OR
            COALESCE(sp.kecamatan, '') ILIKE ('%' || v_gps_kw || '%') OR
            REPLACE(LOWER(COALESCE(sp.alamat, '')), ' ', '') LIKE ('%' || REPLACE(LOWER(v_gps_kw), ' ', '') || '%')
          )),
          'token_fingerprint', LEFT(p.token, 14),
          'shared_fcm_accounts', COALESCE(
            (
              SELECT jsonb_agg(jsonb_build_object(
                'role', p2.role,
                'nisn', p2.nisn,
                'nama', COALESCE(sp2.nama_lengkap, g2.nama_guru, p2.nisn),
                'updated_at', p2.updated_at
              ) ORDER BY p2.updated_at DESC)
              FROM public.push_device_tokens p2
              LEFT JOIN public.siswa_permanent sp2 ON sp2.nisn = p2.nisn
              LEFT JOIN public.guru g2 ON g2.id::text = p2.nisn OR LOWER(g2.user_name) = LOWER(p2.nisn) OR g2.kode = p2.nisn
              WHERE p2.token = p.token
                AND (p2.nisn <> p.nisn OR p2.role <> p.role)
            ),
            '[]'::jsonb
          )
        ) AS row_obj
      FROM public.push_device_tokens p
      LEFT JOIN public.siswa_permanent sp ON sp.nisn = p.nisn
      LEFT JOIN public.enrollment e ON e.nisn = p.nisn AND e.tahun_ajaran_id = v_ta_id
      LEFT JOIN public.guru g ON g.id::text = p.nisn OR LOWER(g.user_name) = LOWER(p.nisn) OR g.kode = p.nisn
      WHERE p.device_info ILIKE ('%' || v_model_kw || '%')
      ORDER BY p.updated_at DESC
      LIMIT 35
    ) sub;
  END IF;

  -- B. Pencarian di cbt_peserta_ujian (menangkap pengguna browser Chrome yang belum install APK)
  IF v_model_kw <> '' THEN
    SELECT COALESCE(jsonb_agg(row_obj ORDER BY created_at DESC), '[]'::jsonb)
    INTO v_cbt_matches
    FROM (
      SELECT DISTINCT ON (c.siswa_nisn)
        c.created_at,
        jsonb_build_object(
          'nisn', c.siswa_nisn,
          'nama', COALESCE(sp.nama_lengkap, c.siswa_nisn),
          'kelas', COALESCE(c.kelas, '-'),
          'alamat', NULLIF(CONCAT_WS(', ', NULLIF(TRIM(sp.alamat), ''), NULLIF(TRIM(sp.kelurahan), ''), NULLIF(TRIM(sp.kecamatan), '')), ''),
          'foto_url', (
            SELECT f.cloudinary_url
            FROM public.foto f
            LEFT JOIN public.tahun_ajaran ta ON ta.id = f.tahun_ajaran_id
            WHERE f.nisn = c.siswa_nisn AND f.cloudinary_url IS NOT NULL
            ORDER BY ta.nama DESC NULLS LAST
            LIMIT 1
          ),
          'device_info', c.device_info,
          'created_at', c.created_at
        ) AS row_obj
      FROM public.cbt_peserta_ujian c
      LEFT JOIN public.siswa_permanent sp ON sp.nisn = c.siswa_nisn
      WHERE c.device_info ILIKE ('%' || v_model_kw || '%')
      ORDER BY c.siswa_nisn, c.created_at DESC
      LIMIT 25
    ) sub;
  END IF;

  -- C. Riwayat Sesi atau IP yang sama di admin_access_logs (apakah pernah login membawa device_identity)
  IF (p_session_id IS NOT NULL AND TRIM(p_session_id) <> '')
     OR (p_ip IS NOT NULL AND TRIM(p_ip) <> '' AND LOWER(TRIM(p_ip)) NOT IN ('unknown ip', 'lokasi lokal / sekolah')) THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'created_at', a.created_at,
        'session_id', a.session_id,
        'email', a.email,
        'ip_address', a.ip_address,
        'device', a.device,
        'city', a.city,
        'device_identity', a.device_identity
      ) ORDER BY a.created_at DESC
    ), '[]'::jsonb)
    INTO v_session_hist
    FROM (
      SELECT created_at, session_id, email, ip_address, device, city, device_identity
      FROM public.admin_access_logs
      WHERE (p_session_id IS NOT NULL AND TRIM(p_session_id) <> '' AND session_id = TRIM(p_session_id))
         OR (p_ip IS NOT NULL AND TRIM(p_ip) <> '' AND ip_address = TRIM(p_ip))
      ORDER BY created_at DESC
      LIMIT 20
    ) a;
  END IF;

  RETURN jsonb_build_object(
    'model_keyword', v_model_kw,
    'os_keyword', v_os_kw,
    'gps_keyword', v_gps_kw,
    'is_real_gps', v_is_real_gps,
    'push_matches', v_push_matches,
    'cbt_matches', v_cbt_matches,
    'session_ip_history', v_session_hist
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_forensic_lookup_device(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_forensic_lookup_device(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;
