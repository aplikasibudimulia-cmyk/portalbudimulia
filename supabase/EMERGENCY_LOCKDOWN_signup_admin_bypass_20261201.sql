-- ==============================================================================
-- 🚨 EMERGENCY SECURITY PATCH: TUTUP CELAH SIGNUP PUBLIK → BYPASS ADMIN
-- ==============================================================================
-- Tanggal   : 2026-12-01
-- Prioritas : KRITIS (SEGERA JALANKAN DI SUPABASE SQL EDITOR!)
--
-- AKAR MASALAH YANG DITEMUKAN:
-- 1. Di Supabase Auth Settings, "Allow new users to sign up" (disable_signup: false)
--    masih AKTIF sehingga siapa pun bisa memanggil supabase.auth.signUp() dengan
--    email @gmail.com pribadi.
-- 2. Fungsi fn_is_authorized_staff(), is_staff_or_admin(), dan is_admin() memiliki
--    kondisi berbahaya:
--      EXISTS (SELECT 1 FROM auth.users WHERE id = v_uid AND email NOT ILIKE '%@ebudimulia.local')
--    Akibatnya, SETIAP email luar (@gmail.com dll.) yang mendaftar sendiri lewat
--    signUp() otomatis dianggap MASTER ADMIN penuh!
--
-- SOLUSI (WAJIB 2 LANGKAH):
-- 1. Jalankan seluruh script SQL ini di Supabase SQL Editor.
-- 2. Buka Supabase Dashboard → Authentication → Sign In / Providers → User Signups
--    → MATIKAN "Allow new users to sign up" (disable_signup = true).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- LANGKAH 1: AUDIT — LIHAT SEMUA AKUN ASING DI auth.users (BUKAN @ebudimulia.local)
-- Jalankan/periksa hasil query ini di tab Results setelah script selesai!
-- ------------------------------------------------------------------------------
SELECT
  id,
  email,
  created_at,
  last_sign_in_at,
  email_confirmed_at,
  raw_app_meta_data
FROM auth.users
WHERE email NOT ILIKE '%@ebudimulia.local'
ORDER BY created_at DESC;

-- ------------------------------------------------------------------------------
-- LANGKAH 2: PERKETAT fn_is_authorized_staff() — WHITELIST EMAIL ADMIN RESMI SAJA
-- ------------------------------------------------------------------------------
-- PENTING: Jika ada email Master Admin lain selain 'aplikasibudimulia@gmail.com',
-- tambahkan ke dalam array LOWER(email) IN (...) di bawah ini!
CREATE OR REPLACE FUNCTION public.fn_is_authorized_staff()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_headers_raw TEXT;
  v_client_info TEXT;
  v_auth_role   TEXT;
  v_uid         UUID;
  v_token       TEXT;
  v_sess_role   TEXT;
  v_client_role TEXT;
BEGIN
  -- 1. RPC internal terpercaya atau service_role
  IF current_setting('app.trusted_rpc', true) = 'true' THEN
    RETURN TRUE;
  END IF;

  v_auth_role := COALESCE(auth.role(), '');
  IF v_auth_role = 'service_role' THEN
    RETURN TRUE;
  END IF;

  -- 2. Eksekusi langsung dari Supabase SQL Editor / Postgres internal (tanpa HTTP headers)
  v_headers_raw := COALESCE(current_setting('request.headers', true), '');
  IF v_auth_role = '' AND v_headers_raw = '' THEN
    RETURN TRUE;
  END IF;

  -- Ambil x-client-info dari header HTTP
  BEGIN
    v_client_info := COALESCE((v_headers_raw::jsonb) ->> 'x-client-info', '');
  EXCEPTION WHEN OTHERS THEN
    v_client_info := '';
  END;

  -- 3. Blokir curl / script mentah tanpa header supabase-js resmi
  IF v_client_info = '' OR (NOT starts_with(LOWER(v_client_info), 'supabase-js')) THEN
    RETURN FALSE;
  END IF;

  -- 4. Blokir jika header eksplisit menyatakan murid / orang_tua
  v_client_role := LOWER(public.fn_get_client_header_part('ebm_role'));
  IF v_client_role IN ('murid', 'orang_tua', 'siswa') THEN
    RETURN FALSE;
  END IF;

  -- 5. Cek Token Sesi Server (ebm_token) di app_sessions
  v_token := public.fn_get_client_header_part('ebm_token');
  IF v_token <> '' THEN
    SELECT LOWER(role) INTO v_sess_role
    FROM public.app_sessions
    WHERE session_token = v_token
      AND expires_at > now()
    LIMIT 1;

    IF v_sess_role IS NOT NULL THEN
      IF v_sess_role IN ('guru', 'admin', 'staff', 'staf', 'piket') THEN
        RETURN TRUE;
      ELSIF v_sess_role IN ('murid', 'orang_tua', 'siswa') THEN
        RETURN FALSE;
      END IF;
    END IF;
  END IF;

  -- 6. Cek Supabase Auth JWT — HANYA akun terdaftar di akun_pengguna (guru/admin/staff)
  --    ATAU email Master Admin yang secara eksplisit di-whitelist / app_metadata.role = 'admin'!
  IF v_auth_role = 'authenticated' THEN
    v_uid := auth.uid();
    IF v_uid IS NOT NULL THEN
      -- Blokir keras jika akun terdaftar sebagai murid / orang_tua
      IF EXISTS (
        SELECT 1 FROM public.akun_pengguna
        WHERE id = v_uid
          AND LOWER(role) IN ('murid', 'orang_tua')
      ) THEN
        RETURN FALSE;
      END IF;

      -- Izinkan HANYA jika:
      -- (a) Terdaftar aktif sebagai guru/admin/staff/piket di public.akun_pengguna, ATAU
      -- (b) Memiliki app_metadata.role = 'admin' (hanya bisa diset oleh service_role), ATAU
      -- (c) Email Master Admin resmi yang di-whitelist secara eksplisit.
      IF EXISTS (
        SELECT 1 FROM public.akun_pengguna
        WHERE id = v_uid
          AND status = 'aktif'
          AND LOWER(role) IN ('guru', 'admin', 'staff', 'staf', 'piket')
      ) OR (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
        OR EXISTS (
          SELECT 1 FROM auth.users
          WHERE id = v_uid
            AND LOWER(email) IN (
              'aplikasibudimulia@gmail.com'
            )
        )
      THEN
        RETURN TRUE;
      END IF;
    END IF;
  END IF;

  RETURN FALSE;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_is_authorized_staff() TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- LANGKAH 3: PERKETAT is_staff_or_admin() & is_admin()
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_staff_or_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role text;
BEGIN
  IF (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin' THEN
    RETURN true;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    -- Whitelist Master Admin resmi (BUKAN semua non-@ebudimulia.local!)
    IF EXISTS (
      SELECT 1 FROM auth.users
      WHERE id = auth.uid()
        AND LOWER(email) IN ('aplikasibudimulia@gmail.com')
    ) THEN
      RETURN true;
    END IF;

    SELECT role INTO v_role
    FROM public.akun_pengguna
    WHERE id = auth.uid()
      AND status = 'aktif'
    LIMIT 1;

    IF v_role IN ('guru', 'admin', 'staff', 'staf', 'piket') THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_role text;
  v_foreign_id text;
BEGIN
  IF (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin' THEN
    RETURN true;
  END IF;

  IF auth.uid() IS NOT NULL THEN
    -- Whitelist Master Admin resmi (BUKAN semua non-@ebudimulia.local!)
    IF EXISTS (
      SELECT 1 FROM auth.users
      WHERE id = auth.uid()
        AND LOWER(email) IN ('aplikasibudimulia@gmail.com')
    ) THEN
      RETURN true;
    END IF;

    SELECT role, foreign_id INTO v_role, v_foreign_id
    FROM public.akun_pengguna
    WHERE id = auth.uid()
      AND status = 'aktif'
    LIMIT 1;

    IF v_role = 'admin' THEN
      RETURN true;
    END IF;

    IF v_role = 'guru' AND v_foreign_id IS NOT NULL THEN
      IF EXISTS (
        SELECT 1
        FROM public.guru_role gr
        JOIN public.roles r ON r.id = gr.role_id
        WHERE gr.guru_id::text = v_foreign_id
          AND LOWER(r.nama) = 'admin'
      ) THEN
        RETURN true;
      END IF;
    END IF;
  END IF;

  RETURN false;
END;
$$;

-- ------------------------------------------------------------------------------
-- LANGKAH 3.5: LOCKDOWN 8 RPC SECURITY DEFINER YANG BELUM CEK fn_is_authorized_staff()
-- (Menutup potensi celah berikutnya pada CBT Pengawas & Update NISN!)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cbt_proctor_remote_unlock(p_peserta_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang berwenang.';
  END IF;
  UPDATE public.cbt_peserta_ujian
  SET status = 'sedang_mengerjakan', strike_count = 0
  WHERE id = p_peserta_id;
  RETURN jsonb_build_object('success', true, 'message', 'Kunci lembar ujian siswa berhasil dibuka.');
END;
$$;

CREATE OR REPLACE FUNCTION public.cbt_proctor_add_extra_time(p_peserta_id UUID, p_menit INT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang berwenang.';
  END IF;
  UPDATE public.cbt_peserta_ujian
  SET extra_waktu_menit = extra_waktu_menit + p_menit
  WHERE id = p_peserta_id;
  RETURN jsonb_build_object('success', true, 'extra_waktu_menit', p_menit);
END;
$$;

CREATE OR REPLACE FUNCTION public.cbt_proctor_reset_strikes(p_peserta_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang berwenang.';
  END IF;
  UPDATE public.cbt_peserta_ujian
  SET strike_count = 0
  WHERE id = p_peserta_id;
  RETURN jsonb_build_object('success', true, 'message', 'Kuota strike siswa berhasil direset.');
END;
$$;

CREATE OR REPLACE FUNCTION public.cbt_freeze_all_active_sessions()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INT;
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang berwenang.';
  END IF;
  UPDATE public.cbt_sesi_ujian
  SET freeze_started_at = now(), status = 'beku'
  WHERE status = 'aktif';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('success', true, 'frozen_sessions_count', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.cbt_unfreeze_all_sessions()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INT;
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang berwenang.';
  END IF;
  UPDATE public.cbt_sesi_ujian
  SET waktu_tutup = waktu_tutup + (now() - freeze_started_at),
      freeze_started_at = NULL,
      status = 'aktif'
  WHERE status = 'beku';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('success', true, 'unfrozen_sessions_count', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.cbt_proctor_block_student(
  p_peserta_id UUID,
  p_reason VARCHAR DEFAULT 'Diblokir oleh Pengawas/Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang berwenang.';
  END IF;
  UPDATE public.cbt_peserta_ujian
  SET is_blocked = true, block_reason = p_reason
  WHERE id = p_peserta_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Peserta ujian tidak ditemukan.');
  END IF;
  INSERT INTO public.cbt_audit_logs (peserta_id, event_type, payload)
  VALUES (p_peserta_id, 'BLOCKED_BY_PROCTOR', jsonb_build_object('reason', p_reason, 'timestamp', now()));
  RETURN jsonb_build_object('success', true, 'message', 'Siswa berhasil diblokir dari ujian.');
END;
$$;

CREATE OR REPLACE FUNCTION public.cbt_proctor_unblock_student(p_peserta_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang berwenang.';
  END IF;
  UPDATE public.cbt_peserta_ujian
  SET is_blocked = false, block_reason = NULL
  WHERE id = p_peserta_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Peserta ujian tidak ditemukan.');
  END IF;
  INSERT INTO public.cbt_audit_logs (peserta_id, event_type, payload)
  VALUES (p_peserta_id, 'UNBLOCKED_BY_PROCTOR', jsonb_build_object('timestamp', now()));
  RETURN jsonb_build_object('success', true, 'message', 'Blokir siswa berhasil dibuka.');
END;
$$;

CREATE OR REPLACE FUNCTION public.update_siswa_nisn(old_nisn text, new_nisn text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin yang dapat mengubah NISN siswa.';
  END IF;
  UPDATE public.siswa_permanent SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.akun_pengguna SET foreign_id = new_nisn WHERE foreign_id = old_nisn AND role IN ('murid', 'orang_tua');
  UPDATE public.tabungan_transaksi SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.tabungan_transaksi SET diinput_oleh_nisn = new_nisn WHERE diinput_oleh_nisn = old_nisn;
  UPDATE public.tabungan_rekening SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.bendahara_kelas SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.tagihan_spp SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.tarif_spp_siswa SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.transaksi_bca_log SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.enrollment SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.presensi_harian SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.nilai_siswa SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.point_records SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.pengajuan_poin_positif SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.poin_positif_siswa_blokir SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.student_points SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.prestasi_siswa SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.bk_konsultasi SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.bk_konsultasi_booking SET siswa_nisn = new_nisn WHERE siswa_nisn = old_nisn;
  UPDATE public.foto SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.push_device_tokens SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.notifikasi SET target_nisn = new_nisn WHERE target_nisn = old_nisn;
  UPDATE public.notifikasi_read SET nisn = new_nisn WHERE nisn = old_nisn;
  UPDATE public.berkas_pengumuman SET kode_siswa = new_nisn WHERE kode_siswa = old_nisn;
  UPDATE public.impersonate_tokens SET target_user_id = new_nisn WHERE target_user_id = old_nisn;
  UPDATE auth.users
  SET raw_user_meta_data = jsonb_set(raw_user_meta_data, '{foreign_id}', to_jsonb(new_nisn))
  WHERE raw_user_meta_data->>'foreign_id' = old_nisn;
END;
$$;

-- ------------------------------------------------------------------------------
-- LANGKAH 4 (OPSIONAL — UNCOMMENT JIKA INGIN HAPUS DATA UJI COBA / EXPLOIT AXEL)
-- ------------------------------------------------------------------------------
-- Hapus 3 record point_records yang masuk ilegal pada 2026-11-30 18:35:59 WIB:
-- DELETE FROM public.point_records
-- WHERE id IN (
--   '5e1c82f9-e840-49ab-9641-65221a667283',
--   '3d85427e-ef88-4f3a-adf7-127e5d22ddc8',
--   '333e54ae-aec3-4e13-855a-6150de53c7ce'
-- );
--
-- Hapus 2 pengajuan_poin_positif yang statusnya langsung 'disetujui' tanpa verifikasi:
-- DELETE FROM public.pengajuan_poin_positif
-- WHERE id IN (
--   '5a3b2edb-b8d2-467c-ae6c-1f461a17489e',
--   '536046ee-8d10-45e2-8e4f-f9de2bb1a655'
-- );
--
-- Hitung ulang total poin Edward Axel Suminto (NISN 3122649600):
-- UPDATE public.student_points sp
-- SET total_poin = 100 + COALESCE((
--   SELECT SUM(pr.poin_diberikan)
--   FROM public.point_records pr
--   WHERE pr.nisn = sp.nisn
--     AND pr.tahun_ajaran_id = sp.tahun_ajaran_id
--     AND pr.semester = sp.semester
-- ), 0),
-- updated_at = NOW()
-- WHERE sp.nisn = '3122649600';
--
-- Hapus akun auth.users ilegal buatan siswa (ganti <EMAIL_ASING> sesuai hasil audit Langkah 1):
-- DELETE FROM auth.users WHERE LOWER(email) = '<EMAIL_ASING>';
