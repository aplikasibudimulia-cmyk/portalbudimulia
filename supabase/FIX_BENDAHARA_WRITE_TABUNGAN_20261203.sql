-- ==============================================================================
-- 🔧 FIX IZIN INPUT / EDIT / HAPUS SETORAN PENDING UNTUK BENDAHARA KELAS
-- ==============================================================================
-- Tanggal : 2026-12-03
-- ZERO APP UPDATE NEEDED — 100% PERBAIKAN DI SERVER SUPABASE!
--
-- Masalah:
--   Trigger universal trg_guard_staff_only_write pada tabungan_transaksi dan
--   tabungan_rekening memblokir Bendahara Kelas saat menginput setoran baru.
--
-- Solusi Aman (Tetap 100% Terkunci):
--   1. tabungan_transaksi:
--      - Staf/Guru/Admin: akses penuh.
--      - Bendahara Kelas (terverifikasi app_sessions & bendahara_kelas):
--        * INSERT hanya boleh tipe 'SETOR' dengan status 'PENDING' untuk kelasnya.
--        * UPDATE hanya boleh saat status masih 'PENDING' (tidak bisa self-verify!).
--        * DELETE hanya boleh saat status masih 'PENDING'.
--      - Siswa biasa / anon / bendahara kelas lain: DITOLAK 100%.
--   2. tabungan_rekening:
--      - Staf/Guru/Admin: akses penuh.
--      - Bendahara Kelas: hanya boleh INSERT inisialisasi rekening baru dengan saldo = 0
--        untuk siswa di kelasnya; DILARANG mengubah saldo atau menghapus rekening!
-- ==============================================================================

-- 1. GUARD TRIGGER KHUSUS tabungan_transaksi
CREATE OR REPLACE FUNCTION public.fn_guard_tabungan_transaksi()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Guru / Admin / Staff / SQL Editor sah → izinkan penuh
  IF public.fn_is_authorized_staff() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  -- Non-staff: WAJIB Bendahara Kelas resmi untuk kelas tersebut!
  IF TG_OP = 'INSERT' THEN
    IF NOT public.fn_is_bendahara_for_kelas(NEW.kelas) THEN
      RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Admin atau Bendahara Kelas resmi yang dapat mencatat setoran tabungan.';
    END IF;
    -- Paksa status PENDING & tipe SETOR (Bendahara tidak boleh memverifikasi sendiri atau menarik saldo!)
    NEW.status_verifikasi := 'PENDING';
    NEW.tipe := 'SETOR';
    NEW.diverifikasi_oleh_user_id := NULL;
    RETURN NEW;

  ELSIF TG_OP = 'UPDATE' THEN
    IF NOT public.fn_is_bendahara_for_kelas(OLD.kelas) THEN
      RAISE EXCEPTION 'Akses ditolak: Anda tidak berwenang mengubah transaksi tabungan kelas ini.';
    END IF;
    IF UPPER(COALESCE(OLD.status_verifikasi, '')) <> 'PENDING' THEN
      RAISE EXCEPTION 'Akses ditolak: Transaksi yang sudah diverifikasi hanya dapat diubah oleh Guru / Admin.';
    END IF;
    -- Pertahankan status PENDING & data kunci (hanya nominal/keterangan yang boleh direvisi bendahara)
    NEW.status_verifikasi := 'PENDING';
    NEW.tipe := OLD.tipe;
    NEW.siswa_nisn := OLD.siswa_nisn;
    NEW.kelas := OLD.kelas;
    NEW.diverifikasi_oleh_user_id := NULL;
    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    IF NOT public.fn_is_bendahara_for_kelas(OLD.kelas) THEN
      RAISE EXCEPTION 'Akses ditolak: Anda tidak berwenang menghapus transaksi tabungan kelas ini.';
    END IF;
    IF UPPER(COALESCE(OLD.status_verifikasi, '')) <> 'PENDING' THEN
      RAISE EXCEPTION 'Akses ditolak: Transaksi yang sudah diverifikasi tidak dapat dihapus oleh Bendahara.';
    END IF;
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_staff_only_write ON public.tabungan_transaksi;
DROP TRIGGER IF EXISTS trg_guard_tabungan_transaksi ON public.tabungan_transaksi;
CREATE TRIGGER trg_guard_tabungan_transaksi
  BEFORE INSERT OR UPDATE OR DELETE ON public.tabungan_transaksi
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_tabungan_transaksi();


-- 2. GUARD TRIGGER KHUSUS tabungan_rekening
CREATE OR REPLACE FUNCTION public.fn_guard_tabungan_rekening()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.fn_is_authorized_staff() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  -- Bendahara hanya boleh inisialisasi baris rekening baru bersaldo 0 untuk siswa di kelasnya
  IF TG_OP = 'INSERT'
     AND public.fn_is_bendahara_for_nisn(NEW.siswa_nisn)
     AND COALESCE(NEW.saldo, 0) = 0 THEN
    NEW.saldo := 0;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Akses ditolak oleh Sistem Keamanan eBudiMulia: Hanya Guru / Administrator resmi yang berwenang mengubah saldo rekening tabungan.';
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_staff_only_write ON public.tabungan_rekening;
DROP TRIGGER IF EXISTS trg_guard_tabungan_rekening ON public.tabungan_rekening;
CREATE TRIGGER trg_guard_tabungan_rekening
  BEFORE INSERT OR UPDATE OR DELETE ON public.tabungan_rekening
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_tabungan_rekening();


-- 3. PASTIKAN RLS UPDATE & DELETE tabungan_transaksi JUGA MENGIZINKAN BENDAHARA UNTUK DATA PENDING
DROP POLICY IF EXISTS "rls_modify_tabungan_transaksi" ON public.tabungan_transaksi;
CREATE POLICY "rls_modify_tabungan_transaksi" ON public.tabungan_transaksi
  FOR UPDATE TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR (public.fn_is_bendahara_for_kelas(kelas) AND UPPER(COALESCE(status_verifikasi, '')) = 'PENDING')
  )
  WITH CHECK (
    public.fn_is_authorized_staff()
    OR (public.fn_is_bendahara_for_kelas(kelas) AND UPPER(COALESCE(status_verifikasi, '')) = 'PENDING')
  );

DROP POLICY IF EXISTS "rls_delete_tabungan_transaksi" ON public.tabungan_transaksi;
CREATE POLICY "rls_delete_tabungan_transaksi" ON public.tabungan_transaksi
  FOR DELETE TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR (public.fn_is_bendahara_for_kelas(kelas) AND UPPER(COALESCE(status_verifikasi, '')) = 'PENDING')
  );

NOTIFY pgrst, 'reload schema';
