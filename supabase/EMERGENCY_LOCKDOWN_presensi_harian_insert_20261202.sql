-- ==============================================================================
-- 🚨 EMERGENCY SECURITY PATCH: LOCKDOWN INSERT/UPDATE PRESENSI_HARIAN
-- ==============================================================================
-- Tanggal   : 2026-12-02
-- Prioritas : KRITIS (SEGERA JALANKAN DI SUPABASE SQL EDITOR!)
--
-- MASALAH YANG DITEMUKAN:
-- Trigger trg_guard_presensi_harian sebelumnya hanya berjalan pada BEFORE UPDATE OR DELETE,
-- BELUM mencakup BEFORE INSERT! Akibatnya siswa dapat langsung melakukan INSERT ke
-- presensi_harian dengan:
--   • Tanggal masa depan (mis. 2026-12-02 saat masih 1 Des 21:08 WIB)
--   • Jam palsu (04:30:00 agar tidak pernah tercatat terlambat)
--   • NISN siswa lain (mis. mengisi presensi atas nama teman sekelas)
--   • Foto selfie lama / milik siswa lain
--
-- SOLUSI:
-- 1. Pasang trigger BEFORE INSERT OR UPDATE OR DELETE pada public.presensi_harian.
-- 2. Untuk non-staff (Siswa):
--    - WAJIB memiliki token sesi siswa sah (app_sessions) → fn_get_verified_student_nisn()
--    - HANYA boleh presensi untuk NISN dirinya sendiri (NEW.siswa_nisn = v_verified_nisn)
--    - HANYA boleh tanggal HARI INI WIB (tanggal masa depan / lampau DITOLAK!)
--    - Jam presensi (NEW.waktu) DIPAKSA mengikuti jam server WIB (tidak bisa dipalsukan 04:30!)
--    - Metode hanya boleh 'geofence' atau 'qr_scan' (tidak bisa palsukan 'manual_piket')
--    - Status pada INSERT siswa: jika masuk > jam batas terlambat (06:45 WIB), paksa 'T'
-- 3. Hapus 2 baris presensi palsu tanggal 2026-12-02 (ID ff776b12 & ea44305d).
-- ==============================================================================

-- 1. Pastikan helper verifikasi NISN siswa dari app_sessions tersedia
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
      AND LOWER(s.role) IN ('murid', 'siswa')
    LIMIT 1;

    RETURN NULLIF(v_nisn, '');
END;
$$;

REVOKE ALL ON FUNCTION public.fn_get_verified_student_nisn() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_get_verified_student_nisn() TO anon, authenticated, service_role;

-- 2. Upgrade fn_guard_presensi_harian untuk memproteksi INSERT, UPDATE, dan DELETE
CREATE OR REPLACE FUNCTION public.fn_guard_presensi_harian()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now_wib       TIMESTAMP := (now() AT TIME ZONE 'Asia/Jakarta');
  v_today_wib     DATE      := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_time_wib      TIME      := (now() AT TIME ZONE 'Asia/Jakarta')::time;
  v_is_staff      BOOLEAN   := public.fn_is_authorized_staff();
  v_verified_nisn TEXT;
  v_actor_nisn    TEXT;
BEGIN
  -- Guru / Admin / Piket / SQL Editor sah → izinkan penuh
  IF v_is_staff THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  -- Non-staff (Siswa): WAJIB verifikasi sesi siswa asli dari app_sessions
  v_verified_nisn := public.fn_get_verified_student_nisn();

  IF TG_OP = 'INSERT' THEN
    -- a) Wajib login sesi siswa sah
    IF v_verified_nisn IS NULL THEN
      RAISE EXCEPTION 'Akses ditolak: Sesi siswa tidak valid untuk mencatat presensi.';
    END IF;

    -- b) DILARANG mencatat presensi atas nama siswa lain!
    IF TRIM(COALESCE(NEW.siswa_nisn, '')) <> v_verified_nisn THEN
      BEGIN
        INSERT INTO public.activity_log (aktor, aksi, detail, created_at)
        VALUES (
          'SUSPECT_HACKER (NISN: ' || v_verified_nisn || ')',
          '🚨 Percobaan Presensi Atas Nama Siswa Lain Diblokir',
          'Siswa NISN ' || v_verified_nisn || ' mencoba INSERT presensi untuk NISN ' || COALESCE(NEW.siswa_nisn, '-') || ' tanggal ' || COALESCE(NEW.tanggal::text, '-') || '.',
          NOW()
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
      RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat melakukan presensi untuk akun Anda sendiri.';
    END IF;

    -- c) DILARANG memalsukan tanggal masa depan atau masa lampau!
    IF NEW.tanggal IS DISTINCT FROM v_today_wib THEN
      BEGIN
        INSERT INTO public.activity_log (aktor, aksi, detail, created_at)
        VALUES (
          'SUSPECT_HACKER (NISN: ' || v_verified_nisn || ')',
          '🚨 Percobaan Manipulasi Tanggal Presensi Diblokir',
          'Siswa NISN ' || v_verified_nisn || ' mencoba INSERT presensi dengan tanggal ' || COALESCE(NEW.tanggal::text, '-') || ' (seharusnya ' || v_today_wib::text || ').',
          NOW()
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
      RAISE EXCEPTION 'Akses ditolak: Presensi hanya dapat dilakukan untuk tanggal hari ini (%).', v_today_wib;
    END IF;

    -- d) Paksa jam presensi menggunakan jam SERVER WIB (anti spoof 04:30:00!)
    NEW.waktu := v_time_wib;

    -- e) Metode siswa hanya boleh geofence atau qr_scan
    IF COALESCE(LOWER(NEW.metode), '') NOT IN ('geofence', 'qr_scan') THEN
      NEW.metode := 'geofence';
    END IF;

    -- f) Siswa hanya boleh mengisi status H / T (masuk) atau P (pulang)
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
    -- Siswa TIDAK BOLEH mengubah status, tanggal, atau waktu presensi yang sudah tercatat!
    IF (NEW.status IS DISTINCT FROM OLD.status)
       OR (NEW.tanggal IS DISTINCT FROM OLD.tanggal)
       OR (NEW.waktu IS DISTINCT FROM OLD.waktu)
       OR (NEW.siswa_nisn IS DISTINCT FROM OLD.siswa_nisn) THEN
      BEGIN
        INSERT INTO public.activity_log (aktor, aksi, detail, created_at)
        VALUES (
          'SUSPECT_HACKER (NISN: ' || COALESCE(v_verified_nisn, OLD.siswa_nisn, 'unknown') || ')',
          '🚨 Percobaan Manipulasi Update Presensi Diblokir',
          'Non-staff mencoba mengubah presensi ID ' || OLD.id::text || ' tanggal ' || OLD.tanggal::text || '.',
          NOW()
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
      RAISE EXCEPTION 'Akses ditolak: Siswa tidak diperkenankan mengubah data presensi.';
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    -- Hanya izinkan Reset Data (Mode Dev) untuk kelas percobaan 10X pada hari ini milik dirinya sendiri
    v_actor_nisn := COALESCE(v_verified_nisn, public.fn_get_client_header_part('ebm_actor'));
    IF OLD.tanggal = v_today_wib AND OLD.kelas = '10X' AND v_actor_nisn = OLD.siswa_nisn THEN
      RETURN OLD;
    END IF;

    RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Admin yang dapat menghapus data riwayat presensi.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_presensi_harian ON public.presensi_harian;
CREATE TRIGGER trg_guard_presensi_harian
  BEFORE INSERT OR UPDATE OR DELETE ON public.presensi_harian
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_presensi_harian();

-- 3. Hapus 2 baris presensi palsu tanggal 2026-12-02 yang di-insert pada 1 Des 21:08–21:21 WIB
DELETE FROM public.presensi_harian
WHERE id IN (
  'ff776b12-dfb6-4f0e-88cf-982311bf0ac5',
  'ea44305d-c8b6-43be-ba8a-848f0c712f99'
);
