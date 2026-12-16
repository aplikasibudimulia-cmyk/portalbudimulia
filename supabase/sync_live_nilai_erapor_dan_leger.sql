-- ============================================================================
-- LIVE SYNC NILAI GURU -> ADMIN KONFIRMASI E-RAPOR -> LEGER KURIKULUM & MASTER LEGER
-- 1. Menambahkan tabel nilai ke publikasi supabase_realtime (idempoten).
-- 2. Memperbarui trigger fn_erapor_konfirmasi_guard() agar:
--    - Saat status 'tersinkron': tp_selected, ceklist_snapshot, nilai_summary tetap terkunci.
--    - Saat status 'disetujui_admin': pilihan TP (tp_selected) tetap terkunci, namun
--      ceklist_snapshot & nilai_summary diperbolehkan ikut tersinkron otomatis jika
--      ada pembaruan nilai siswa dari guru.
-- Aman dijalankan ulang berkali-kali.
-- ============================================================================

DO $$
DECLARE
  tbl TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY ARRAY[
      'nilai_siswa',
      'nilai_komponen',
      'nilai_akhir_config',
      'erapor_konfirmasi',
      'nilai_ekskul_siswa'
    ]
    LOOP
      IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = tbl
      ) AND NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
      END IF;
    END LOOP;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.fn_erapor_konfirmasi_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();

  IF TG_OP = 'UPDATE' THEN
    -- Data yang sudah disinkronkan ke e-Rapor bersifat historis & terkunci penuh
    IF OLD.status = 'tersinkron'
       AND NEW.status = 'tersinkron'
       AND (NEW.tp_selected IS DISTINCT FROM OLD.tp_selected
            OR NEW.ceklist_snapshot IS DISTINCT FROM OLD.ceklist_snapshot
            OR NEW.nilai_summary IS DISTINCT FROM OLD.nilai_summary) THEN
      RAISE EXCEPTION 'Data sudah disetujui admin dan terkunci. Kembalikan ke draft terlebih dahulu.';
    END IF;

    -- Data berstatus disetujui_admin tetap mengunci pilihan TP (tp_selected),
    -- tetapi memperbolehkan pembaruan ceklist_snapshot & nilai_summary agar nilai guru tetap live.
    IF OLD.status = 'disetujui_admin'
       AND NEW.status IN ('disetujui_admin', 'tersinkron')
       AND NEW.tp_selected IS DISTINCT FROM OLD.tp_selected THEN
      RAISE EXCEPTION 'Data sudah disetujui admin dan terkunci. Kembalikan ke draft terlebih dahulu.';
    END IF;

    -- Konfirmasi guru wajib memuat minimal 1 TP
    IF NEW.status = 'dikonfirmasi_guru'
       AND OLD.status IS DISTINCT FROM 'dikonfirmasi_guru'
       AND jsonb_array_length(NEW.tp_selected) = 0 THEN
      RAISE EXCEPTION 'Pilih minimal 1 TP sebelum konfirmasi.';
    END IF;

    -- Catat waktu otomatis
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
