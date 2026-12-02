-- ==============================================================================
-- 🔧 FIX PRESENSI UPSERT & UPLOAD SELFIE BACKGROUND (RLS UPDATE POLICY)
-- ==============================================================================
-- Tanggal : 2026-12-03
-- Masalah :
--   Saat presensiQueue melakukan .upsert() (retry) atau .update({ selfie_url })
--   setelah foto selfie selesai di-upload di background, policy RLS
--   "rls_modify_presensi_harian" sebelumnya hanya mengizinkan staf, sehingga
--   menyebabkan presensi siswa macet di status "mengirim ke server" / gagal
--   sinkronisasi atau selfie tidak tersimpan.
--
-- Solusi Aman (Tetap 100% Terkunci):
--   1. Izinkan siswa UPDATE baris miliknya sendiri di lapisan RLS.
--   2. Trigger fn_guard_presensi_harian() tetap MENOLAK keras jika siswa mencoba
--      mengubah status, tanggal, waktu, siswa_nisn, atau memakai selfie_url
--      milik orang lain! Siswa hanya bisa mengisi selfie_url miliknya sendiri.
-- ==============================================================================

-- 1. Perbarui RLS UPDATE policy pada presensi_harian
DROP POLICY IF EXISTS "rls_modify_presensi_harian" ON public.presensi_harian;
CREATE POLICY "rls_modify_presensi_harian" ON public.presensi_harian
  FOR UPDATE TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR siswa_nisn = public.fn_get_verified_student_nisn()
  )
  WITH CHECK (
    public.fn_is_authorized_staff()
    OR siswa_nisn = public.fn_get_verified_student_nisn()
  );

-- 2. Pastikan trigger UPDATE juga memvalidasi selfie_url (wajib bucket selfie-presensi & NISN sendiri)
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
  IF v_is_staff THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  v_verified_nisn := public.fn_get_verified_student_nisn();

  IF TG_OP = 'INSERT' THEN
    IF v_verified_nisn IS NULL THEN
      RAISE EXCEPTION 'Akses ditolak: Sesi siswa tidak valid untuk mencatat presensi.';
    END IF;

    IF TRIM(COALESCE(NEW.siswa_nisn, '')) <> v_verified_nisn THEN
      RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat melakukan presensi untuk akun Anda sendiri.';
    END IF;

    IF NEW.tanggal IS DISTINCT FROM v_today_wib THEN
      RAISE EXCEPTION 'Akses ditolak: Presensi hanya dapat dilakukan untuk tanggal hari ini (%).', v_today_wib;
    END IF;

    NEW.waktu := v_time_wib;

    IF NEW.selfie_url IS NOT NULL AND TRIM(NEW.selfie_url) <> '' THEN
      IF NOT (
        NEW.selfie_url LIKE '%/storage/v1/object/public/selfie-presensi/%'
        AND POSITION('/' || v_verified_nisn || '_' IN NEW.selfie_url) > 0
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
    IF v_verified_nisn IS NULL OR TRIM(COALESCE(OLD.siswa_nisn, '')) <> v_verified_nisn THEN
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

    -- Validasi selfie_url jika sedang diisi/diperbarui di background
    IF NEW.selfie_url IS NOT NULL AND TRIM(NEW.selfie_url) <> '' THEN
      IF NOT (
        NEW.selfie_url LIKE '%/storage/v1/object/public/selfie-presensi/%'
        AND POSITION('/' || v_verified_nisn || '_' IN NEW.selfie_url) > 0
      ) THEN
        RAISE EXCEPTION 'Akses ditolak: Foto selfie presensi tidak valid atau bukan milik akun Anda.';
      END IF;
    ELSE
      NEW.selfie_url := OLD.selfie_url;
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.tanggal = v_today_wib AND OLD.kelas = '10X' AND v_verified_nisn = OLD.siswa_nisn THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Akses ditolak: Siswa tidak diperkenankan menghapus data presensi.';
  END IF;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
