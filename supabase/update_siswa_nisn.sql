-- Script ini akan memperbaiki database Anda agar secara otomatis mengizinkan perubahan NISN (ON UPDATE CASCADE)
-- Anda cukup menjalankan script ini 1 KALI saja di SQL Editor Supabase.

DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN (
        SELECT 
            tc.table_schema, 
            tc.table_name, 
            tc.constraint_name,
            kcu.column_name
        FROM 
            information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu 
            ON tc.constraint_name = kcu.constraint_name
        JOIN information_schema.constraint_column_usage ccu 
            ON ccu.constraint_name = tc.constraint_name
        WHERE tc.constraint_type = 'FOREIGN KEY' 
            AND ccu.table_name = 'siswa_permanent'
            AND ccu.column_name = 'nisn'
    ) LOOP
        -- Hapus aturan lama yang mencegah perubahan (NO ACTION)
        EXECUTE 'ALTER TABLE ' || quote_ident(r.table_schema) || '.' || quote_ident(r.table_name) || 
                ' DROP CONSTRAINT ' || quote_ident(r.constraint_name);
                
        -- Tambahkan aturan baru yang mengizinkan perubahan otomatis (CASCADE)
        EXECUTE 'ALTER TABLE ' || quote_ident(r.table_schema) || '.' || quote_ident(r.table_name) || 
                ' ADD CONSTRAINT ' || quote_ident(r.constraint_name) || 
                ' FOREIGN KEY (' || quote_ident(r.column_name) || ') ' ||
                ' REFERENCES siswa_permanent(nisn) ON UPDATE CASCADE ON DELETE CASCADE';
    END LOOP;
END;
$$;

-- Setelah menjalankan script di atas, kita perbarui juga fungsi update_siswa_nisn
-- agar aman terhadap tabel opsional yang mungkin belum ada di skema database (tanpa error relation does not exist).

CREATE OR REPLACE FUNCTION public.update_siswa_nisn(old_nisn text, new_nisn text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_old text := btrim(coalesce(old_nisn, ''));
  v_new text := btrim(coalesce(new_nisn, ''));
  t RECORD;
BEGIN
  IF to_regprocedure('public.fn_is_authorized_staff()') IS NOT NULL THEN
    IF NOT public.fn_is_authorized_staff() THEN
      RAISE EXCEPTION 'Akses ditolak: Hanya Admin yang dapat mengubah NISN siswa.';
    END IF;
  END IF;

  IF v_old = '' OR v_new = '' THEN
    RAISE EXCEPTION 'NISN lama dan NISN baru wajib diisi.';
  END IF;

  IF v_old = v_new THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM public.siswa_permanent WHERE nisn = v_new) THEN
    RAISE EXCEPTION 'NISN baru (%) sudah terdaftar pada siswa lain.', v_new;
  END IF;

  -- 1. Tabel Utama Siswa
  UPDATE public.siswa_permanent SET nisn = v_new WHERE nisn = v_old;

  -- 2. Akun Pengguna (Murid & Orang Tua)
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'akun_pengguna' AND column_name = 'foreign_id'
  ) THEN
    UPDATE public.akun_pengguna
    SET foreign_id = v_new
    WHERE foreign_id = v_old AND role IN ('murid', 'orang_tua');
  END IF;

  -- 3. Seluruh tabel relasi siswa (dicek terlebih dahulu agar tabel yang belum ada tidak menimbulkan error)
  FOR t IN
    SELECT * FROM (VALUES
      ('tabungan_transaksi', 'siswa_nisn'),
      ('tabungan_transaksi', 'diinput_oleh_nisn'),
      ('tabungan_rekening', 'siswa_nisn'),
      ('bendahara_kelas', 'siswa_nisn'),
      ('tagihan_spp', 'siswa_nisn'),
      ('tarif_spp_siswa', 'siswa_nisn'),
      ('transaksi_bca_log', 'siswa_nisn'),
      ('enrollment', 'nisn'),
      ('presensi_harian', 'siswa_nisn'),
      ('laporan_kendala_presensi', 'siswa_nisn'),
      ('nilai_siswa', 'siswa_nisn'),
      ('nilai_ekskul_siswa', 'siswa_nisn'),
      ('cbt_peserta_ujian', 'siswa_nisn'),
      ('point_records', 'nisn'),
      ('pengajuan_poin_positif', 'nisn'),
      ('pengajuan_poin_ban', 'nisn'),
      ('poin_positif_siswa_blokir', 'nisn'),
      ('student_points', 'nisn'),
      ('prestasi_siswa', 'siswa_nisn'),
      ('bk_konsultasi', 'siswa_nisn'),
      ('bk_konsultasi_booking', 'siswa_nisn'),
      ('foto', 'nisn'),
      ('push_device_tokens', 'nisn'),
      ('push_subscriptions', 'nisn'),
      ('push_subscriptions_ortu', 'nisn_anak'),
      ('notifikasi', 'target_nisn'),
      ('notifikasi_read', 'nisn'),
      ('berkas_pengumuman', 'kode_siswa'),
      ('impersonate_tokens', 'target_user_id')
    ) AS x(tbl, col)
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t.tbl AND column_name = t.col
    ) THEN
      EXECUTE format('UPDATE public.%I SET %I = $1 WHERE %I = $2', t.tbl, t.col, t.col)
      USING v_new, v_old;
    END IF;
  END LOOP;

  -- 4. Auth Metadata
  UPDATE auth.users
  SET raw_user_meta_data = jsonb_set(raw_user_meta_data, '{foreign_id}', to_jsonb(v_new))
  WHERE raw_user_meta_data->>'foreign_id' = v_old;
END;
$$;

REVOKE ALL ON FUNCTION public.update_siswa_nisn(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_siswa_nisn(text, text) TO authenticated, service_role;
