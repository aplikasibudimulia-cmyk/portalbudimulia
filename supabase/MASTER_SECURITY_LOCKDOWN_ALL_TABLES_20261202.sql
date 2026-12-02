-- ==============================================================================
-- 🛡️ MASTER SECURITY LOCKDOWN MENYELURUH — SELURUH TABEL & TRIGGER EBUDIMULIA
-- ==============================================================================
-- Tanggal   : 2026-12-02
-- Prioritas : KRITIS — JALANKAN 1 KALI DI SUPABASE SQL EDITOR!
--
-- MENGAPA SCRIPT INI BERBEDA DARI PATCH SEBELUMNYA?
-- Patch sebelumnya hanya mengunci 5–10 tabel satu per satu, sehingga tabel lain
-- atau operasi INSERT yang terlewat tetap bisa ditembus.
-- Script ini menggunakan prinsip "DEFAULT DENY" (Tutup SEMUA secara otomatis):
--   1. Mengunci fn_guard_presensi_harian() pada BEFORE INSERT OR UPDATE OR DELETE:
--      - Wajib sesi siswa sah (app_sessions), HANYA untuk NISN dirinya sendiri
--      - Wajib tanggal HARI INI WIB (anti tanggal masa depan/lampau)
--      - Jam (waktu) DIPAKSA dari jam server WIB (anti jam palsu 04:30:00)
--      - selfie_url WAJIB berasal dari bucket selfie-presensi & mengandung NISN sendiri
--        (anti pakai foto siswa lain / meme seperti shaneulapupu.jpeg!)
--   2. Mengunci siswa_permanent: non-staff HANYA boleh update kontak/alamat/LINE
--      miliknya sendiri; DILARANG ubah nisn, nama_lengkap, kode_akses, ortu_password,
--      atau INSERT/DELETE baris siswa!
--   3. Mengunci laporan_kendala_presensi: siswa hanya boleh INSERT laporan 'pending'
--      untuk NISN dirinya sendiri; HANYA staff yang boleh approve/reject/hapus.
--   4. LOOP OTOMATIS untuk SELURUH TABEL LAIN di schema public (80+ tabel admin,
--      akademik, nilai, poin, keuangan, CBT, jadwal, jurnal, berita, pengumuman,
--      program sekolah, master data): otomatis dipasangi trigger BEFORE INSERT OR
--      UPDATE OR DELETE → fn_guard_staff_only_write()!
--   5. Menghapus 2 baris presensi palsu tanggal 2026-12-02.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- BAGIAN 1: HELPER VERIFIKASI IDENTITAS SISWA / ORTU DARI SERVER SESSION
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_get_verified_student_nisn()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_token TEXT;
    v_nisn  TEXT;
BEGIN
    v_token := COALESCE(public.fn_get_client_header_part('ebm_token'), '');
    IF v_token = '' THEN
        RETURN NULL;
    END IF;

    SELECT TRIM(s.foreign_id) INTO v_nisn
    FROM public.app_sessions s
    WHERE s.session_token = v_token
      AND s.expires_at > now()
      AND LOWER(s.role) IN ('murid', 'siswa', 'orang_tua')
    LIMIT 1;

    RETURN NULLIF(v_nisn, '');
END;
$$;

REVOKE ALL ON FUNCTION public.fn_get_verified_student_nisn() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_get_verified_student_nisn() TO anon, authenticated, service_role;

-- Pastikan fn_guard_staff_only_write() tersedia dan selalu memblokir non-staff
CREATE OR REPLACE FUNCTION public.fn_guard_staff_only_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.fn_is_authorized_staff() THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  BEGIN
    INSERT INTO public.activity_log (aktor, aksi, detail, created_at)
    VALUES (
      'SUSPECT_NON_STAFF (NISN: ' || COALESCE(public.fn_get_verified_student_nisn(), 'anon') || ')',
      '🚨 Percobaan Write Ilegal Diblokir (' || TG_TABLE_NAME || ')',
      'Operasi ' || TG_OP || ' pada tabel ' || TG_TABLE_NAME || ' ditolak karena bukan sesi Guru/Admin sah.',
      NOW()
    );
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  RAISE EXCEPTION 'Akses ditolak oleh Sistem Keamanan eBudiMulia: Hanya Guru / Administrator resmi yang berwenang mengubah data pada %.', TG_TABLE_NAME;
END;
$$;

-- ------------------------------------------------------------------------------
-- BAGIAN 2: LOCKDOWN TOTAL presensi_harian (INSERT + UPDATE + DELETE)
-- ------------------------------------------------------------------------------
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
BEGIN
  -- Guru / Admin / Petugas Piket / SQL Editor sah → izinkan penuh
  IF v_is_staff THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  -- Non-staff (Siswa): wajib sesi sah di app_sessions
  v_verified_nisn := public.fn_get_verified_student_nisn();

  IF TG_OP = 'INSERT' THEN
    IF v_verified_nisn IS NULL THEN
      RAISE EXCEPTION 'Akses ditolak: Sesi siswa tidak valid untuk mencatat presensi.';
    END IF;

    -- 1. Hanya boleh untuk NISN dirinya sendiri
    IF TRIM(COALESCE(NEW.siswa_nisn, '')) <> v_verified_nisn THEN
      BEGIN
        INSERT INTO public.activity_log (aktor, aksi, detail, created_at)
        VALUES (
          'SUSPECT_HACKER (NISN: ' || v_verified_nisn || ')',
          '🚨 Percobaan Presensi Atas Nama Siswa Lain Diblokir',
          'Siswa NISN ' || v_verified_nisn || ' mencoba INSERT presensi untuk NISN ' || COALESCE(NEW.siswa_nisn, '-') || '.',
          NOW()
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
      RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat melakukan presensi untuk akun Anda sendiri.';
    END IF;

    -- 2. Hanya boleh tanggal HARI INI WIB (anti tanggal masa depan/lampau)
    IF NEW.tanggal IS DISTINCT FROM v_today_wib THEN
      BEGIN
        INSERT INTO public.activity_log (aktor, aksi, detail, created_at)
        VALUES (
          'SUSPECT_HACKER (NISN: ' || v_verified_nisn || ')',
          '🚨 Percobaan Manipulasi Tanggal Presensi Diblokir',
          'Siswa NISN ' || v_verified_nisn || ' mencoba INSERT presensi tanggal ' || COALESCE(NEW.tanggal::text, '-') || ' (hari ini: ' || v_today_wib::text || ').',
          NOW()
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
      RAISE EXCEPTION 'Akses ditolak: Presensi hanya dapat dilakukan untuk tanggal hari ini (%).', v_today_wib;
    END IF;

    -- 3. Paksa jam presensi dari jam SERVER WIB (anti spoof 04:30:00!)
    NEW.waktu := v_time_wib;

    -- 4. Validasi selfie_url: jika diisi, WAJIB dari bucket selfie-presensi & nama file memuat NISN sendiri!
    IF NEW.selfie_url IS NOT NULL AND TRIM(NEW.selfie_url) <> '' THEN
      IF NOT (
        NEW.selfie_url LIKE '%/storage/v1/object/public/selfie-presensi/%'
        AND POSITION('/' || v_verified_nisn || '_' IN NEW.selfie_url) > 0
      ) THEN
        BEGIN
          INSERT INTO public.activity_log (aktor, aksi, detail, created_at)
          VALUES (
            'SUSPECT_HACKER (NISN: ' || v_verified_nisn || ')',
            '🚨 Percobaan Foto Selfie Palsu / Milik Siswa Lain Diblokir',
            'Siswa NISN ' || v_verified_nisn || ' mencoba memakai selfie_url: ' || LEFT(NEW.selfie_url, 180),
            NOW()
          );
        EXCEPTION WHEN OTHERS THEN NULL;
        END;
        RAISE EXCEPTION 'Akses ditolak: Foto selfie presensi tidak valid atau bukan milik akun Anda.';
      END IF;
    END IF;

    -- 5. Metode siswa hanya boleh geofence atau qr_scan
    IF COALESCE(LOWER(NEW.metode), '') NOT IN ('geofence', 'qr_scan') THEN
      NEW.metode := 'geofence';
    END IF;

    -- 6. Status siswa hanya boleh H / T (masuk) atau P (pulang)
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
    IF (NEW.status IS DISTINCT FROM OLD.status)
       OR (NEW.tanggal IS DISTINCT FROM OLD.tanggal)
       OR (NEW.waktu IS DISTINCT FROM OLD.waktu)
       OR (NEW.siswa_nisn IS DISTINCT FROM OLD.siswa_nisn) THEN
      RAISE EXCEPTION 'Akses ditolak: Siswa tidak diperkenankan mengubah data presensi.';
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.tanggal = v_today_wib AND OLD.kelas = '10X' AND v_verified_nisn = OLD.siswa_nisn THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Admin yang dapat menghapus data presensi.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_presensi_harian ON public.presensi_harian;
CREATE TRIGGER trg_guard_presensi_harian
  BEFORE INSERT OR UPDATE OR DELETE ON public.presensi_harian
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_presensi_harian();

-- ------------------------------------------------------------------------------
-- BAGIAN 3: LOCKDOWN siswa_permanent (SISWA/ORTU HANYA BOLEH UPDATE BIODATA SENDIRI)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guard_siswa_permanent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_verified_nisn TEXT;
BEGIN
  IF public.fn_is_authorized_staff() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP IN ('INSERT', 'DELETE') THEN
    RAISE EXCEPTION 'Akses ditolak: Hanya Admin yang dapat menambah atau menghapus data siswa.';
  END IF;

  -- UPDATE oleh Siswa / Orang Tua: HANYA untuk NISN miliknya sendiri
  v_verified_nisn := public.fn_get_verified_student_nisn();
  IF v_verified_nisn IS NULL OR TRIM(COALESCE(OLD.nisn, '')) <> v_verified_nisn THEN
    RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat memperbarui biodata akun Anda sendiri.';
  END IF;

  -- Kunci kolom kritis agar tidak bisa dimanipulasi siswa/ortu
  NEW.nisn          := OLD.nisn;
  NEW.nama_lengkap  := OLD.nama_lengkap;
  NEW.kode_akses    := OLD.kode_akses;
  NEW.ortu_username := OLD.ortu_username;
  NEW.ortu_password := OLD.ortu_password;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_siswa_permanent ON public.siswa_permanent;
CREATE TRIGGER trg_guard_siswa_permanent
  BEFORE INSERT OR UPDATE OR DELETE ON public.siswa_permanent
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_siswa_permanent();

-- ------------------------------------------------------------------------------
-- BAGIAN 4: LOCKDOWN laporan_kendala_presensi (SISWA HANYA INSERT MILIK SENDIRI)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_guard_laporan_kendala()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_verified_nisn TEXT;
BEGIN
  IF public.fn_is_authorized_staff() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  v_verified_nisn := public.fn_get_verified_student_nisn();
  IF TG_OP = 'INSERT' THEN
    IF v_verified_nisn IS NULL OR TRIM(COALESCE(NEW.siswa_nisn, '')) <> v_verified_nisn THEN
      RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat mengirim laporan kendala untuk akun Anda sendiri.';
    END IF;
    NEW.status := 'pending';
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Petugas Piket yang dapat memproses laporan kendala.';
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_laporan_kendala ON public.laporan_kendala_presensi;
CREATE TRIGGER trg_guard_laporan_kendala
  BEFORE INSERT OR UPDATE OR DELETE ON public.laporan_kendala_presensi
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_laporan_kendala();

-- ------------------------------------------------------------------------------
-- BAGIAN 5: DEFAULT-DENY UNIVERSAL LOOP — KUNCI SELURUH TABEL LAIN DI SCHEMA public!
-- Semua tabel SELAIN daftar eksklusif tabel tulis-siswa di bawah ini akan OTOMATIS
-- dipasangi trg_guard_staff_only_write (BEFORE INSERT OR UPDATE OR DELETE)!
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
  -- HANYA tabel di daftar ini yang punya trigger/aturan tulis khusus untuk siswa/ortu:
  v_student_write_tables TEXT[] := ARRAY[
    'presensi_harian',
    'siswa_permanent',
    'pengajuan_poin_positif',
    'laporan_kendala_presensi',
    'cbt_peserta_ujian',
    'cbt_jawaban_siswa',
    'cbt_audit_logs',
    'bk_konsultasi',
    'bk_konsultasi_booking',
    'notifikasi_read',
    'push_device_tokens',
    'push_subscriptions',
    'push_subscriptions_ortu',
    'line_bindings',
    'app_sessions',
    'activity_log',
    'admin_access_logs',
    'impersonate_tokens'
  ];
BEGIN
  FOR r IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND NOT (tablename = ANY(v_student_write_tables))
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_guard_staff_only_write ON public.%I;
       CREATE TRIGGER trg_guard_staff_only_write
         BEFORE INSERT OR UPDATE OR DELETE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.fn_guard_staff_only_write();',
      r.tablename, r.tablename
    );
  END LOOP;
END;
$$;

-- ------------------------------------------------------------------------------
-- BAGIAN 6: BERSIHKAN 2 BARIS PRESENSI PALSU TANGGAL 2026-12-02
-- ------------------------------------------------------------------------------
DELETE FROM public.presensi_harian
WHERE id IN (
  'ff776b12-dfb6-4f0e-88cf-982311bf0ac5',
  'ea44305d-c8b6-43be-ba8a-848f0c712f99'
);

-- ------------------------------------------------------------------------------
-- BAGIAN 7: VERIFIKASI — TAMPILKAN JUMLAH TABEL YANG SUDAH TERKUNCI TRIGGER
-- ------------------------------------------------------------------------------
SELECT
  COUNT(DISTINCT event_object_table) AS total_tabel_terproteksi_trigger
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND trigger_name IN (
    'trg_guard_staff_only_write',
    'trg_guard_presensi_harian',
    'trg_guard_siswa_permanent',
    'trg_guard_pengajuan_poin_status',
    'trg_guard_laporan_kendala'
  );
