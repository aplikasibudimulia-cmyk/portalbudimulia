-- ============================================================================
-- PATCH: Ganti NISN siswa => snapshot e-Rapor ikut ter-update otomatis
-- Masalah: erapor_konfirmasi.ceklist_snapshot (JSONB) menyimpan NISN & nama lama,
-- sehingga setelah update_siswa_nisn() nilai siswa tampil kosong / tidak cocok.
-- Solusi: trigger pada siswa_permanent yang menulis ulang NISN + nama di snapshot,
-- termasuk baris berstatus 'tersinkron' (lewat flag sesi khusus, hanya dalam trigger ini).
-- Aman dijalankan berulang kali.
-- ============================================================================

-- 1. Guard: izinkan perubahan snapshot HANYA saat flag migrasi NISN aktif
CREATE OR REPLACE FUNCTION public.fn_erapor_konfirmasi_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'tersinkron'
       AND NEW.status = 'tersinkron'
       AND coalesce(current_setting('app.nisn_migration', true), '') <> 'on'
       AND (NEW.tp_selected IS DISTINCT FROM OLD.tp_selected
            OR NEW.ceklist_snapshot IS DISTINCT FROM OLD.ceklist_snapshot
            OR NEW.nilai_summary IS DISTINCT FROM OLD.nilai_summary) THEN
      RAISE EXCEPTION 'Data sudah disetujui admin dan terkunci. Kembalikan ke draft terlebih dahulu.';
    END IF;

    IF OLD.status = 'disetujui_admin'
       AND NEW.status IN ('disetujui_admin', 'tersinkron')
       AND NEW.tp_selected IS DISTINCT FROM OLD.tp_selected THEN
      RAISE EXCEPTION 'Data sudah disetujui admin dan terkunci. Kembalikan ke draft terlebih dahulu.';
    END IF;

    IF NEW.status = 'dikonfirmasi_guru'
       AND OLD.status IS DISTINCT FROM 'dikonfirmasi_guru'
       AND jsonb_array_length(NEW.tp_selected) = 0 THEN
      RAISE EXCEPTION 'Pilih minimal 1 TP sebelum konfirmasi.';
    END IF;

    IF NEW.status = 'dikonfirmasi_guru' AND OLD.status IS DISTINCT FROM 'dikonfirmasi_guru' THEN
      NEW.confirmed_at := now();
    END IF;
    IF NEW.status IN ('disetujui_admin', 'ditolak') AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.reviewed_at := now();
    END IF;
    IF NEW.status = 'tersinkron' AND OLD.status IS DISTINCT FROM 'tersinkron' THEN
      NEW.synced_at := now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 2. Trigger: NISN siswa berubah => tulis ulang snapshot e-Rapor
CREATE OR REPLACE FUNCTION public.fn_sync_erapor_snapshot_on_nisn_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.nisn IS NOT DISTINCT FROM OLD.nisn THEN
    RETURN NEW;
  END IF;

  IF to_regclass('public.erapor_konfirmasi') IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM set_config('app.nisn_migration', 'on', true);

  UPDATE public.erapor_konfirmasi ek
  SET ceklist_snapshot = (
    SELECT jsonb_agg(
      CASE
        WHEN t.e->>'nisn' = OLD.nisn
          THEN jsonb_set(jsonb_set(t.e, '{nisn}', to_jsonb(NEW.nisn::text)),
                         '{nama}', to_jsonb(coalesce(NEW.nama_lengkap, t.e->>'nama')))
        ELSE t.e
      END
      ORDER BY t.ord
    )
    FROM jsonb_array_elements(ek.ceklist_snapshot) WITH ORDINALITY AS t(e, ord)
  )
  WHERE jsonb_typeof(ek.ceklist_snapshot) = 'array'
    AND ek.ceklist_snapshot @> jsonb_build_array(jsonb_build_object('nisn', OLD.nisn));

  PERFORM set_config('app.nisn_migration', 'off', true);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_erapor_snapshot_on_nisn_change ON public.siswa_permanent;
CREATE TRIGGER trg_sync_erapor_snapshot_on_nisn_change
AFTER UPDATE OF nisn ON public.siswa_permanent
FOR EACH ROW
EXECUTE FUNCTION public.fn_sync_erapor_snapshot_on_nisn_change();
