-- ==============================================================================
-- 🛡️ HIGH-SECURITY LOCKDOWN: ANTI-KEBOCORAN NILAI, RAPOR QR, CBT, & SESI AKUN
-- ==============================================================================
-- Tanggal   : 2026-12-11
-- Prioritas : KRITIS (Jalankan 1x di Supabase SQL Editor; aman diulang / idempotent)
--
-- YANG DIAMANKAN DALAM PATCH INI:
--   1. Rapor QR & RPC `get_rapor_deskripsi_tp_public`:
--      - Wajib pemanggil sah: Staf (fn_is_authorized_staff), Siswa/Ortu NISN sendiri,
--        ATAU membawa tanda tangan HMAC kriptografis resmi (`p_qr_sig`) yang dicetak
--        pada Rapor oleh Guru/Wali Kelas (`fn_issue_rapor_qr_tokens`).
--      - Untuk non-staf: HANYA komponen dengan `is_nilai_visible = true` yang dikirim
--        (nilai draft/rahasia guru TIDAK PERNAH ikut), PII sensitif siswa dihapus,
--        dan bobot nilai akhir disembunyikan kecuali `show_nilai_akhir_siswa_ortu='true'`.
--   2. `fn_verify_session()` Anti-Bypass:
--      - Menolak mentah-mentah request dengan `ebm_proof` kosong jika belum punya
--        `session_token` aktif atau bukan JWT Admin `authenticated`.
--      - Wajib verifikasi `ebm_proof` untuk SEMUA role (staff, murid, orang_tua).
--   3. Kolom Sensitif Tabel `public.guru`:
--      - Cabut akses SELECT kolom `kode_akses` & `user_name` dari role `anon`.
--        Siswa/Ortu yang login pun tidak dapat membaca password/username guru.
--   4. Lockdown `SELECT` RLS pada `nilai_komponen`, `nilai_akhir_config`, `guru_mapel`:
--      - Pengunjung anonim tanpa login mendapat 0 baris (`[]`).
--      - Siswa/Ortu hanya melihat `nilai_komponen` yang `is_nilai_visible = true`.
--      - Siswa/Ortu hanya melihat `nilai_akhir_config` jika Admin membuka kunci
--        `show_nilai_akhir_siswa_ortu = 'true'`.
--   5. Lockdown `SELECT` RLS pada `cbt_penilaian_jawaban`:
--      - Siswa tidak bisa mengintip skor/koreksi jawaban CBT miliknya via DevTools
--        sebelum sesi diset `instan`, `is_nilai_shared = true`, atau `tampilkan_kunci = true`.
-- ==============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ------------------------------------------------------------------------------
-- BAGIAN 1: PENYIMPANAN SECRET HMAC SERVER (TERTUTUP TOTAL DARI ANON & AUTHENTICATED)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_security_secrets (
  secret_key TEXT PRIMARY KEY,
  secret_val TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.app_security_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.app_security_secrets FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "rls_app_security_secrets_deny_all" ON public.app_security_secrets;
CREATE POLICY "rls_app_security_secrets_deny_all" ON public.app_security_secrets
  FOR ALL TO anon, authenticated
  USING (false)
  WITH CHECK (false);

INSERT INTO public.app_security_secrets (secret_key, secret_val)
VALUES (
  'rapor_qr_hmac_secret',
  md5(gen_random_uuid()::text || clock_timestamp()::text || random()::text)
    || md5(gen_random_uuid()::text || random()::text || clock_timestamp()::text)
)
ON CONFLICT (secret_key) DO NOTHING;

-- Helper internal (TIDAK bisa dipanggil langsung oleh client anon/authenticated)
CREATE OR REPLACE FUNCTION public.fn_compute_rapor_qr_sig(
  p_nisn            TEXT,
  p_semester_id     UUID DEFAULT NULL,
  p_tahun_ajaran_id UUID DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_secret  TEXT;
  v_payload TEXT;
BEGIN
  SELECT secret_val INTO v_secret
  FROM public.app_security_secrets
  WHERE secret_key = 'rapor_qr_hmac_secret'
  LIMIT 1;

  IF v_secret IS NULL OR v_secret = '' OR p_nisn IS NULL OR TRIM(p_nisn) = '' THEN
    RETURN NULL;
  END IF;

  v_payload := TRIM(p_nisn)
    || '|' || COALESCE(p_semester_id::text, '')
    || '|' || COALESCE(p_tahun_ajaran_id::text, '');

  RETURN LEFT(encode(extensions.hmac(v_payload::bytea, v_secret::bytea, 'sha256'), 'hex'), 24);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_compute_rapor_qr_sig(TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;

-- RPC resmi khusus Guru / Wali Kelas / Admin untuk mencetak QR Code Rapor
CREATE OR REPLACE FUNCTION public.fn_issue_rapor_qr_tokens(
  p_nisns           TEXT[],
  p_semester_id     UUID DEFAULT NULL,
  p_tahun_ajaran_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_out  JSONB := '{}'::jsonb;
  v_nisn TEXT;
  v_sig  TEXT;
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Wali Kelas / Admin resmi yang berwenang menerbitkan QR Rapor.';
  END IF;

  IF p_nisns IS NULL THEN
    RETURN v_out;
  END IF;

  FOREACH v_nisn IN ARRAY p_nisns LOOP
    IF v_nisn IS NOT NULL AND TRIM(v_nisn) <> '' THEN
      v_sig := public.fn_compute_rapor_qr_sig(TRIM(v_nisn), p_semester_id, p_tahun_ajaran_id);
      IF v_sig IS NOT NULL THEN
        v_out := v_out || jsonb_build_object(TRIM(v_nisn), v_sig);
      END IF;
    END IF;
  END LOOP;

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_issue_rapor_qr_tokens(TEXT[], UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_issue_rapor_qr_tokens(TEXT[], UUID, UUID) TO anon, authenticated, service_role;


-- ------------------------------------------------------------------------------
-- BAGIAN 2: LOCKDOWN `get_rapor_deskripsi_tp_public` (ANTI SCRAPING & ANTI DRAFT)
-- ------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_rapor_deskripsi_tp_public(TEXT, UUID, UUID);
DROP FUNCTION IF EXISTS public.get_rapor_deskripsi_tp_public(TEXT, UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.get_rapor_deskripsi_tp_public(
  p_nisn            TEXT,
  p_semester_id     UUID DEFAULT NULL,
  p_tahun_ajaran_id UUID DEFAULT NULL,
  p_qr_sig          TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_clean_nisn    TEXT := TRIM(COALESCE(p_nisn, ''));
  v_is_staff      BOOLEAN := FALSE;
  v_verified_nisn TEXT := NULL;
  v_is_self       BOOLEAN := FALSE;
  v_has_valid_sig BOOLEAN := FALSE;
  v_sig_clean     TEXT := TRIM(COALESCE(p_qr_sig, ''));
  v_show_akhir    BOOLEAN := FALSE;
  v_student       JSONB;
  v_ta            JSONB;
  v_sem           JSONB;
  v_mapels        JSONB;
  v_komponen      JSONB;
  v_nilai         JSONB;
  v_configs       JSONB;
  v_target_ta_id  UUID;
  v_target_sem_id UUID;
BEGIN
  IF v_clean_nisn = '' THEN
    RETURN jsonb_build_object('success', false, 'unauthorized', true, 'message', 'NISN tidak valid.');
  END IF;

  -- 1. Cek Otorisasi: Staf Resmi OR Siswa/Ortu Pemilik NISN OR QR Signature Rapor Sah
  v_is_staff := public.fn_is_authorized_staff();
  IF NOT v_is_staff THEN
    v_verified_nisn := public.fn_get_verified_student_nisn();
    v_is_self := (v_verified_nisn IS NOT NULL AND v_verified_nisn = v_clean_nisn);

    IF NOT v_is_self AND v_sig_clean <> '' THEN
      v_has_valid_sig := (
        v_sig_clean = public.fn_compute_rapor_qr_sig(v_clean_nisn, p_semester_id, p_tahun_ajaran_id)
        OR v_sig_clean = public.fn_compute_rapor_qr_sig(v_clean_nisn, p_semester_id, NULL)
      );
    END IF;

    IF NOT (v_is_self OR v_has_valid_sig) THEN
      BEGIN
        INSERT INTO public.activity_log (aktor, aksi, detail, created_at)
        VALUES (
          'SUSPECT_RAPOR_PROBE (' || COALESCE(v_verified_nisn, 'anon') || ')',
          '🚨 Akses Rapor TP Tanpa Otorisasi Diblokir',
          'Percobaan mengakses get_rapor_deskripsi_tp_public untuk NISN ' || v_clean_nisn || ' tanpa sesi/QR sah.',
          NOW()
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;

      RETURN jsonb_build_object(
        'success', false,
        'unauthorized', true,
        'message', 'Akses ditolak: Silakan login atau pindai QR Code resmi pada dokumen Rapor.'
      );
    END IF;
  END IF;

  -- 2. Ambil data siswa dasar (tanpa kolom sensitif untuk non-staf)
  SELECT jsonb_build_object(
    'nisn', sp.nisn,
    'nipd', sp.nipd,
    'nama_lengkap', sp.nama_lengkap,
    'kelas', e.kelas,
    'tahun_ajaran_id', e.tahun_ajaran_id
  )
  INTO v_student
  FROM public.siswa_permanent sp
  LEFT JOIN public.enrollment e
    ON TRIM(e.nisn) = TRIM(sp.nisn)
    AND (p_tahun_ajaran_id IS NULL OR e.tahun_ajaran_id = p_tahun_ajaran_id)
  LEFT JOIN public.tahun_ajaran ta ON ta.id = e.tahun_ajaran_id
  WHERE TRIM(sp.nisn) = v_clean_nisn
  ORDER BY COALESCE(ta.is_aktif, false) DESC, e.tahun_ajaran_id DESC NULLS LAST
  LIMIT 1;

  IF v_student IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Siswa tidak ditemukan.');
  END IF;

  v_target_ta_id := COALESCE(p_tahun_ajaran_id, NULLIF(v_student->>'tahun_ajaran_id', '')::UUID);

  -- 3. Tahun Ajaran & Semester
  IF v_target_ta_id IS NOT NULL THEN
    SELECT to_jsonb(ta) INTO v_ta FROM public.tahun_ajaran ta WHERE ta.id = v_target_ta_id;
  END IF;
  IF v_ta IS NULL THEN
    SELECT to_jsonb(ta) INTO v_ta FROM public.tahun_ajaran ta WHERE ta.is_aktif = true LIMIT 1;
    IF v_ta IS NOT NULL THEN
      v_target_ta_id := (v_ta->>'id')::UUID;
    END IF;
  END IF;

  IF p_semester_id IS NOT NULL THEN
    SELECT to_jsonb(sem) INTO v_sem FROM public.semester sem WHERE sem.id = p_semester_id;
  END IF;
  IF v_sem IS NULL AND v_target_ta_id IS NOT NULL THEN
    SELECT to_jsonb(sem) INTO v_sem
    FROM public.semester sem
    WHERE sem.tahun_ajaran_id = v_target_ta_id
    ORDER BY sem.nomor ASC
    LIMIT 1;
  END IF;
  IF v_sem IS NOT NULL THEN
    v_target_sem_id := (v_sem->>'id')::UUID;
  END IF;

  -- 4. Mata Pelajaran
  SELECT COALESCE(jsonb_agg(to_jsonb(m) ORDER BY m.nama ASC), '[]'::jsonb)
  INTO v_mapels
  FROM public.mata_pelajaran m;

  -- 5. Komponen TP & Nilai: Non-staf HANYA boleh mendapat komponen yang is_nilai_visible = true!
  SELECT COALESCE(jsonb_agg(to_jsonb(k) ORDER BY k.urutan ASC), '[]'::jsonb)
  INTO v_komponen
  FROM public.nilai_komponen k
  WHERE (v_target_sem_id IS NULL OR k.semester_id = v_target_sem_id)
    AND (v_target_ta_id IS NULL OR k.tahun_ajaran_id = v_target_ta_id OR k.tahun_ajaran_id IS NULL)
    AND (v_is_staff OR COALESCE(k.is_nilai_visible, false) = true);

  IF jsonb_array_length(v_komponen) = 0 THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(k) ORDER BY k.urutan ASC), '[]'::jsonb)
    INTO v_komponen
    FROM public.nilai_komponen k
    WHERE (v_target_sem_id IS NULL OR k.semester_id = v_target_sem_id)
      AND (v_is_staff OR COALESCE(k.is_nilai_visible, false) = true);
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('komponen_id', ns.komponen_id, 'nilai', ns.nilai)), '[]'::jsonb)
  INTO v_nilai
  FROM public.nilai_siswa ns
  JOIN public.nilai_komponen k ON k.id = ns.komponen_id
  WHERE TRIM(ns.siswa_nisn) = v_clean_nisn
    AND (v_is_staff OR COALESCE(k.is_nilai_visible, false) = true);

  -- 6. Config PTS: Sembunyikan bobot mentah jika show_nilai_akhir_siswa_ortu terkunci
  SELECT COALESCE((
    SELECT LOWER(TRIM(ps.setting_value)) = 'true'
    FROM public.pengaturan_sekolah ps
    WHERE ps.setting_key = 'show_nilai_akhir_siswa_ortu'
    LIMIT 1
  ), false) INTO v_show_akhir;

  IF v_is_staff OR v_show_akhir THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(cfg)), '[]'::jsonb)
    INTO v_configs
    FROM public.nilai_akhir_config cfg
    WHERE (v_target_sem_id IS NULL OR cfg.semester_id = v_target_sem_id);
  ELSE
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'mata_pelajaran_id', cfg.mata_pelajaran_id,
      'kelas', cfg.kelas,
      'guru_id', cfg.guru_id,
      'bobot_detail', jsonb_build_object(
        'pts_selected_babs', COALESCE(cfg.bobot_detail->'pts_selected_babs', '[]'::jsonb),
        'pts_confirmed', COALESCE(cfg.bobot_detail->'pts_confirmed', 'false'::jsonb)
      )
    )), '[]'::jsonb)
    INTO v_configs
    FROM public.nilai_akhir_config cfg
    WHERE (v_target_sem_id IS NULL OR cfg.semester_id = v_target_sem_id);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'student', v_student,
    'tahun_ajaran', v_ta,
    'semester', v_sem,
    'mata_pelajaran', v_mapels,
    'nilai_komponen', v_komponen,
    'nilai_siswa', v_nilai,
    'nilai_akhir_config', v_configs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_rapor_deskripsi_tp_public(TEXT, UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_rapor_deskripsi_tp_public(TEXT, UUID, UUID, TEXT) TO anon, authenticated, service_role;


-- ------------------------------------------------------------------------------
-- BAGIAN 3: HARDENING `fn_verify_session()` — TOLAK BUKTI KOSONG & SPOOFING TOKEN
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_verify_session(
  p_akun_id    UUID,
  p_role       TEXT,
  p_foreign_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_headers_raw   TEXT;
  v_client_info   TEXT;
  v_akun          akun_pengguna%ROWTYPE;
  v_guru          guru%ROWTYPE;
  v_is_admin      BOOLEAN := false;
  v_has_valid_tok BOOLEAN := false;
  v_client_token  TEXT;
  v_client_proof  TEXT;
  v_session_token TEXT;
BEGIN
  IF p_akun_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'ID Akun tidak valid.');
  END IF;

  -- Wajib berasal dari client resmi supabase-js (tolak curl / script mentah)
  v_headers_raw := COALESCE(current_setting('request.headers', true), '');
  IF v_headers_raw <> '' THEN
    BEGIN
      v_client_info := COALESCE((v_headers_raw::jsonb) ->> 'x-client-info', '');
    EXCEPTION WHEN OTHERS THEN
      v_client_info := '';
    END;
    IF v_client_info = '' OR (NOT starts_with(LOWER(v_client_info), 'supabase-js')) THEN
      RETURN jsonb_build_object('ok', false, 'msg', 'Client tidak terotorisasi.');
    END IF;
  END IF;

  SELECT * INTO v_akun
  FROM public.akun_pengguna
  WHERE id = p_akun_id
    AND status = 'aktif'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Sesi tidak ditemukan atau akun telah dinonaktifkan.');
  END IF;

  IF p_role = 'staff' AND v_akun.role NOT IN ('guru', 'admin', 'staff', 'staf', 'piket') THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Role sesi tidak sesuai.');
  ELSIF p_role IN ('murid', 'orang_tua') AND v_akun.role <> p_role THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Role sesi tidak sesuai.');
  END IF;

  IF p_foreign_id IS NOT NULL AND v_akun.foreign_id IS NOT NULL THEN
    IF LOWER(TRIM(v_akun.foreign_id)) <> LOWER(TRIM(p_foreign_id)) THEN
      RETURN jsonb_build_object('ok', false, 'msg', 'Manipulasi data identitas terdeteksi.');
    END IF;
  END IF;

  v_client_token := TRIM(COALESCE(public.fn_get_client_header_part('ebm_token'), ''));
  v_client_proof := TRIM(COALESCE(public.fn_get_client_header_part('ebm_proof'), ''));

  IF v_client_token <> '' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.app_sessions
      WHERE session_token = v_client_token
        AND akun_id = v_akun.id
        AND expires_at > now()
    ) INTO v_has_valid_tok;
  END IF;

  -- Jika belum memiliki session_token aktif & bukan Admin JWT: WAJIB kirim ebm_proof yang cocok!
  IF NOT v_has_valid_tok AND COALESCE(auth.role(), '') <> 'authenticated' THEN
    IF v_client_proof = '' THEN
      RETURN jsonb_build_object('ok', false, 'msg', 'Bukti sesi tidak lengkap. Silakan login ulang.');
    END IF;

    IF p_role = 'staff' THEN
      SELECT * INTO v_guru FROM public.guru WHERE id = v_akun.foreign_id::uuid LIMIT 1;
      IF LOWER(v_client_proof) <> LOWER(TRIM(COALESCE(v_akun.username, '')))
         AND (v_guru.id IS NULL OR (
           LOWER(v_client_proof) <> LOWER(TRIM(COALESCE(v_guru.user_name, '')))
           AND LOWER(v_client_proof) <> LOWER(TRIM(COALESCE(v_guru.kode, '')))
         )) THEN
        RETURN jsonb_build_object('ok', false, 'msg', 'Verifikasi bukti sesi pegawai tidak cocok.');
      END IF;
    ELSE
      IF LOWER(v_client_proof) <> LOWER(TRIM(COALESCE(v_akun.username, '')))
         AND LOWER(v_client_proof) <> LOWER(TRIM(COALESCE(v_akun.foreign_id, ''))) THEN
        RETURN jsonb_build_object('ok', false, 'msg', 'Verifikasi bukti sesi tidak cocok.');
      END IF;
    END IF;
  END IF;

  IF v_akun.role = 'admin' THEN
    v_is_admin := true;
  ELSIF v_akun.role = 'guru' AND v_akun.foreign_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.guru_role gr
      JOIN public.roles r ON gr.role_id = r.id
      WHERE gr.guru_id::text = v_akun.foreign_id
        AND LOWER(r.nama) = 'admin'
    ) INTO v_is_admin;
  END IF;

  v_session_token := public.fn_issue_session_token(v_akun.id, v_akun.role, v_akun.foreign_id);

  RETURN jsonb_build_object(
    'ok',            true,
    'role',          v_akun.role,
    'is_admin',      v_is_admin,
    'foreign_id',    v_akun.foreign_id,
    'session_token', v_session_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_verify_session(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_verify_session(UUID, TEXT, TEXT) TO anon, authenticated, service_role;


-- ------------------------------------------------------------------------------
-- BAGIAN 4: KUNCI KOLOM SENSITIF TABEL `public.guru` (BLOKIR `kode_akses` & `user_name` DARI `anon`)
-- ------------------------------------------------------------------------------
REVOKE ALL ON public.guru FROM anon;
GRANT SELECT (id, nama_guru, kode, foto_url, no_hp, created_at) ON public.guru TO anon;
GRANT ALL ON public.guru TO authenticated, service_role;


-- ------------------------------------------------------------------------------
-- BAGIAN 5: LOCKDOWN `SELECT` RLS PADA `nilai_komponen`, `nilai_akhir_config`, `guru_mapel`, & `cbt_penilaian_jawaban`
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl TEXT;
  v_pol RECORD;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['nilai_komponen', 'nilai_akhir_config', 'guru_mapel', 'cbt_penilaian_jawaban'] LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = v_tbl) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
      FOR v_pol IN
        SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = v_tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', v_pol.policyname, v_tbl);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- 5.1 nilai_komponen: Staf penuh; Siswa/Ortu HANYA komponen yang is_nilai_visible = true; anon = 0 baris
CREATE POLICY "rls_select_nilai_komponen" ON public.nilai_komponen
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR (
      (SELECT public.fn_get_verified_student_nisn()) IS NOT NULL
      AND COALESCE(is_nilai_visible, false) = true
    )
  );

CREATE POLICY "rls_staff_write_nilai_komponen" ON public.nilai_komponen
  FOR ALL TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

-- 5.2 nilai_akhir_config: Staf penuh; Siswa/Ortu HANYA jika Admin membuka kunci show_nilai_akhir_siswa_ortu = 'true'
CREATE POLICY "rls_select_nilai_akhir_config" ON public.nilai_akhir_config
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR (
      (SELECT public.fn_get_verified_student_nisn()) IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.pengaturan_sekolah ps
        WHERE ps.setting_key = 'show_nilai_akhir_siswa_ortu'
          AND LOWER(TRIM(COALESCE(ps.setting_value, ''))) = 'true'
      )
    )
  );

CREATE POLICY "rls_staff_write_nilai_akhir_config" ON public.nilai_akhir_config
  FOR ALL TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

-- 5.3 guru_mapel: Staf atau Siswa/Ortu yang sudah login (tutup scraping anon)
CREATE POLICY "rls_select_guru_mapel" ON public.guru_mapel
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR (SELECT public.fn_get_verified_student_nisn()) IS NOT NULL
  );

CREATE POLICY "rls_staff_write_guru_mapel" ON public.guru_mapel
  FOR ALL TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

-- 5.4 cbt_penilaian_jawaban: Siswa tidak boleh mengintip skor/kebenaran jawaban sebelum CBT dirilis / pembahasan dibuka
CREATE POLICY "rls_select_cbt_penilaian_jawaban" ON public.cbt_penilaian_jawaban
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR EXISTS (
      SELECT 1
      FROM public.cbt_jawaban_siswa j
      JOIN public.cbt_peserta_ujian p ON p.id = j.peserta_id
      JOIN public.cbt_sesi_ujian s ON s.id = p.sesi_id
      WHERE j.id = jawaban_id
        AND TRIM(COALESCE(p.siswa_nisn, '')) = (SELECT public.fn_get_verified_student_nisn())
        AND (
          LOWER(COALESCE(s.tampilkan_nilai, '')) = 'instan'
          OR COALESCE(p.is_nilai_shared, false) = true
          OR COALESCE(s.tampilkan_kunci, false) = true
        )
    )
  );

CREATE POLICY "rls_staff_write_cbt_penilaian_jawaban" ON public.cbt_penilaian_jawaban
  FOR ALL TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Verifikasi cepat
SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('nilai_komponen', 'nilai_akhir_config', 'guru_mapel', 'cbt_penilaian_jawaban', 'nilai_siswa')
ORDER BY tablename, cmd;
