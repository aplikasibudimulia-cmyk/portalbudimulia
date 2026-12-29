-- ============================================================================
-- Security Hardening Patch — Budi Mulia Space & Motivasi Harian (2026-12-30)
-- ============================================================================
-- Menutup 3 celah keamanan RPC:
-- 1. fn_get_today_birthdays: paksa tanggal server WIB untuk non-staff agar tidak
--    bisa melakukan scraping tanggal lahir seluruh siswa (365 hari).
-- 2. fn_send_birthday_wish: paksa tanggal server WIB, ambil nama & kelas pengirim
--    langsung dari database (anti spoofing pesan notifikasi), dan pastikan target
--    memang berulang tahun hari ini serta tidak menyembunyikan ulang tahunnya.
-- 3. fn_get_daily_motivasi: paksa tanggal server WIB untuk non-staff agar tidak
--    bisa memanipulasi rotasi harian / spam notifikasi tanggal masa depan.
-- Aman dijalankan ulang (idempoten) di Supabase SQL Editor.
-- ============================================================================

-- 1. Hardening fn_get_today_birthdays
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
  v_caller_nisn text := public.fn_get_verified_student_nisn();
  v_is_staff boolean := public.fn_is_authorized_staff();
  -- Non-staff WAJIB selalu memakai tanggal hari ini di server (WIB) agar tidak bisa menambang tanggal lahir hari lain
  v_today date := CASE
    WHEN v_is_staff AND p_today IS NOT NULL THEN p_today
    ELSE (now() AT TIME ZONE 'Asia/Jakarta')::date
  END;
  v_month integer := EXTRACT(MONTH FROM v_today)::integer;
  v_day integer := EXTRACT(DAY FROM v_today)::integer;
  v_year integer := EXTRACT(YEAR FROM v_today)::integer;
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

-- 2. Hardening fn_send_birthday_wish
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
  -- Selalu gunakan tanggal hari ini di server (WIB) agar batas 1x/tahun tidak bisa diakali
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_month integer := EXTRACT(MONTH FROM v_today)::integer;
  v_day integer := EXTRACT(DAY FROM v_today)::integer;
  v_year integer := EXTRACT(YEAR FROM v_today)::integer;
  v_sender_nisn text := public.fn_get_verified_student_nisn();
  v_target_clean text := btrim(COALESCE(p_target_nisn, ''));
  v_active_ta_id uuid;
  v_real_sender_nama text;
  v_real_sender_kelas text;
  v_target_valid boolean := false;
  v_inserted boolean := false;
  v_total integer := 0;
BEGIN
  IF v_sender_nisn IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Sesi siswa tidak valid.');
  END IF;

  IF v_target_clean = '' OR v_target_clean = v_sender_nisn THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Target ucapan tidak valid.');
  END IF;

  SELECT ta.id INTO v_active_ta_id
  FROM public.tahun_ajaran ta
  WHERE ta.is_aktif = true
  ORDER BY ta.created_at DESC NULLS LAST
  LIMIT 1;

  -- Pastikan target memang berulang tahun HARI INI dan tidak mengaktifkan hide_birthday
  SELECT EXISTS (
    SELECT 1
    FROM public.siswa_permanent sp
    LEFT JOIN public.siswa_zona_preferensi pref ON pref.nisn = sp.nisn
    WHERE sp.nisn = v_target_clean
      AND sp.tanggal_lahir IS NOT NULL
      AND EXTRACT(MONTH FROM sp.tanggal_lahir)::integer = v_month
      AND EXTRACT(DAY FROM sp.tanggal_lahir)::integer = v_day
      AND COALESCE(pref.hide_birthday, false) = false
  ) INTO v_target_valid;

  IF NOT v_target_valid THEN
    RETURN jsonb_build_object('ok', false, 'msg', 'Target tidak sedang merayakan ulang tahun hari ini.');
  END IF;

  -- Ambil nama & kelas asli pengirim dari database (mencegah pemalsuan teks di notifikasi)
  SELECT sp.nama_lengkap, enr.kelas
  INTO v_real_sender_nama, v_real_sender_kelas
  FROM public.siswa_permanent sp
  LEFT JOIN public.enrollment enr
    ON enr.nisn = sp.nisn
    AND (v_active_ta_id IS NULL OR enr.tahun_ajaran_id = v_active_ta_id)
  WHERE sp.nisn = v_sender_nisn
  LIMIT 1;

  v_real_sender_nama := COALESCE(NULLIF(btrim(v_real_sender_nama), ''), 'Teman Sekolah');
  v_real_sender_kelas := NULLIF(btrim(COALESCE(v_real_sender_kelas, '')), '');

  INSERT INTO public.siswa_ucapan_ultah (target_nisn, sender_nisn, sender_nama, sender_kelas, tahun)
  VALUES (
    v_target_clean,
    v_sender_nisn,
    v_real_sender_nama,
    v_real_sender_kelas,
    v_year
  )
  ON CONFLICT (target_nisn, sender_nisn, tahun) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT count(*)::integer INTO v_total
  FROM public.siswa_ucapan_ultah
  WHERE target_nisn = v_target_clean AND tahun = v_year;

  -- Kirim notifikasi in-app lembut pada ucapan ke-1 atau kelipatan 5 agar tidak spam
  IF v_inserted AND (v_total = 1 OR v_total % 5 = 0) THEN
    BEGIN
      INSERT INTO public.notifikasi (target_nisn, judul, pesan, tipe, dibuat_oleh)
      VALUES (
        v_target_clean,
        'Selamat Ulang Tahun!',
        CASE
          WHEN v_total = 1 THEN v_real_sender_nama || ' mengucapkan selamat ulang tahun untukmu! Cek Budi Mulia Space di sebelah kanan.'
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

-- 3. Hardening fn_get_daily_motivasi
CREATE OR REPLACE FUNCTION public.fn_get_daily_motivasi(p_today date DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  nisn text,
  nama_penulis text,
  kelas text,
  isi_motivasi text,
  likes_count integer,
  pinned_date date,
  last_shown_date date,
  shown_count integer,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_is_staff boolean := public.fn_is_authorized_staff();
  -- Non-staff WAJIB memakai tanggal server (WIB) agar rotasi harian & notifikasi tidak bisa dipalsukan ke tanggal lain
  v_today date := CASE
    WHEN v_is_staff AND p_today IS NOT NULL THEN p_today
    ELSE (now() AT TIME ZONE 'Asia/Jakarta')::date
  END;
  v_row public.motivasi_harian%ROWTYPE;
  v_newly_featured boolean := false;
BEGIN
  SELECT m.* INTO v_row
  FROM public.motivasi_harian m
  WHERE m.status = 'approved'
    AND m.pinned_date = v_today
  ORDER BY m.updated_at DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_row.last_shown_date IS DISTINCT FROM v_today THEN
      PERFORM pg_advisory_xact_lock(hashtext('ebm_daily_motivasi_' || v_today::text));
      UPDATE public.motivasi_harian
      SET last_shown_date = v_today,
          shown_count = shown_count + 1,
          updated_at = now()
      WHERE public.motivasi_harian.id = v_row.id
        AND last_shown_date IS DISTINCT FROM v_today
      RETURNING * INTO v_row;

      IF FOUND THEN
        v_newly_featured := true;
      ELSE
        SELECT * INTO v_row FROM public.motivasi_harian WHERE public.motivasi_harian.id = v_row.id;
      END IF;
    END IF;
  ELSE
    SELECT m.* INTO v_row
    FROM public.motivasi_harian m
    WHERE m.status = 'approved'
      AND m.last_shown_date = v_today
    ORDER BY m.updated_at DESC
    LIMIT 1;

    IF NOT FOUND THEN
      PERFORM pg_advisory_xact_lock(hashtext('ebm_daily_motivasi_' || v_today::text));

      SELECT m.* INTO v_row
      FROM public.motivasi_harian m
      WHERE m.status = 'approved'
        AND m.last_shown_date = v_today
      ORDER BY m.updated_at DESC
      LIMIT 1;

      IF NOT FOUND THEN
        SELECT m.* INTO v_row
        FROM public.motivasi_harian m
        WHERE m.status = 'approved'
        ORDER BY
          m.shown_count ASC,
          m.last_shown_date ASC NULLS FIRST,
          random()
        LIMIT 1;

        IF FOUND THEN
          UPDATE public.motivasi_harian
          SET last_shown_date = v_today,
              shown_count = shown_count + 1,
              updated_at = now()
          WHERE public.motivasi_harian.id = v_row.id
          RETURNING * INTO v_row;
          v_newly_featured := true;
        END IF;
      END IF;
    END IF;
  END IF;

  IF v_newly_featured AND v_row.nisn IS NOT NULL AND btrim(v_row.nisn) <> '' THEN
    BEGIN
      INSERT INTO public.notifikasi (target_nisn, judul, pesan, tipe, dibuat_oleh)
      VALUES (
        v_row.nisn,
        'Motivasi Karyamu Tayang Hari Ini!',
        'Keren! Kata motivasi karyamu sedang tampil di Beranda seluruh warga SMP Budi Mulia hari ini.',
        'motivasi',
        'Sistem'
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  IF v_row.id IS NOT NULL THEN
    RETURN QUERY
    SELECT
      v_row.id,
      v_row.nisn,
      v_row.nama_penulis,
      v_row.kelas,
      v_row.isi_motivasi,
      v_row.likes_count,
      v_row.pinned_date,
      v_row.last_shown_date,
      v_row.shown_count,
      v_row.created_at;
  END IF;
END;
$$;
