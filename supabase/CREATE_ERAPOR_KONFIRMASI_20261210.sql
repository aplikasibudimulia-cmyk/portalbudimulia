-- ============================================================================
-- KONFIRMASI TP & CEKLIST E-RAPOR SMP 2025.2 (Guru -> Admin -> Bot Sinkron)
-- Alur status per (semester, guru, mapel, tingkat):
--   draft -> dikonfirmasi_guru -> disetujui_admin -> tersinkron
--                    \-> ditolak (admin beri catatan) -> kembali draft oleh guru
-- Bot Admin Portal HANYA boleh memproses baris berstatus 'disetujui_admin'.
-- Tanggal: 2026-12-10
-- Aman dijalankan ulang (IF NOT EXISTS / DROP POLICY IF EXISTS). Tidak mengubah tabel lain.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.erapor_konfirmasi (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  semester_id UUID NOT NULL REFERENCES public.semester(id) ON DELETE CASCADE,
  guru_id TEXT NOT NULL,                 -- session.id guru (sama dengan nilai_komponen.guru_id)
  guru_nama TEXT NOT NULL DEFAULT '',
  mapel_id TEXT NOT NULL,                -- = nilai_komponen.mata_pelajaran_id (selaras erapor_tp_bank.mapel_id)
  mapel_nama TEXT NOT NULL DEFAULT '',
  tingkat SMALLINT NOT NULL CHECK (tingkat IN (7, 8, 9)),

  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'dikonfirmasi_guru', 'disetujui_admin', 'ditolak', 'tersinkron')),

  -- TP yang dipilih guru (urutan = urutan masuk e-Rapor).
  -- tp_selected: [{ "komponen_id": "...", "urutan": 1, "deskripsi": "teks asli", "deskripsi_erapor": "teks hasil normalisasi" }]
  tp_selected JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- Ringkasan untuk review admin (dibuat saat guru menekan Konfirmasi):
  -- nilai_summary:    { "kelas": { "7A": { "siswa": 32, "terisi": 30, "kosong": 2 } } }
  -- ceklist_snapshot: [{ "kelas":"7A", "nisn":"...", "nama":"...", "nilai":85, "tercapai":[komponen_id...], "perlu":[komponen_id...] }]
  nilai_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  ceklist_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,

  catatan_guru TEXT,
  catatan_admin TEXT,

  confirmed_at TIMESTAMPTZ,              -- guru menekan Konfirmasi
  reviewed_at TIMESTAMPTZ,               -- admin setujui / tolak
  reviewed_by TEXT,
  synced_at TIMESTAMPTZ,                 -- bot selesai sinkron
  sync_log TEXT,                         -- ringkasan hasil/galat dari bot

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT uq_erapor_konfirmasi_ctx UNIQUE (semester_id, guru_id, mapel_id, tingkat)
);

CREATE INDEX IF NOT EXISTS idx_erapor_konfirmasi_status
  ON public.erapor_konfirmasi (semester_id, status);
CREATE INDEX IF NOT EXISTS idx_erapor_konfirmasi_guru
  ON public.erapor_konfirmasi (guru_id, semester_id);

-- updated_at otomatis + pengaman alur status
CREATE OR REPLACE FUNCTION public.fn_erapor_konfirmasi_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();

  IF TG_OP = 'UPDATE' THEN
    -- Setelah disetujui / tersinkron, pilihan TP & snapshot tidak boleh berubah
    -- kecuali status dikembalikan ke draft (admin menolak / guru membuka ulang).
    IF OLD.status IN ('disetujui_admin', 'tersinkron')
       AND NEW.status IN ('disetujui_admin', 'tersinkron')
       AND (NEW.tp_selected IS DISTINCT FROM OLD.tp_selected
            OR NEW.ceklist_snapshot IS DISTINCT FROM OLD.ceklist_snapshot
            OR NEW.nilai_summary IS DISTINCT FROM OLD.nilai_summary) THEN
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

DROP TRIGGER IF EXISTS trg_erapor_konfirmasi_guard ON public.erapor_konfirmasi;
CREATE TRIGGER trg_erapor_konfirmasi_guard
  BEFORE INSERT OR UPDATE ON public.erapor_konfirmasi
  FOR EACH ROW EXECUTE FUNCTION public.fn_erapor_konfirmasi_guard();

-- RLS: sama dengan erapor_tp_bank (hanya staf resmi; siswa/ortu/anon = 0 baris).
-- Catatan: pembedaan "guru" vs "admin" (siapa boleh Setujui) ditegakkan di aplikasi
-- eBudiMulia (tombol Setujui hanya untuk admin/kurikulum), karena fn_is_authorized_staff()
-- tidak membedakan peran guru dan admin.
ALTER TABLE public.erapor_konfirmasi ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rls_erapor_konfirmasi_staff_all" ON public.erapor_konfirmasi;
CREATE POLICY "rls_erapor_konfirmasi_staff_all" ON public.erapor_konfirmasi
  FOR ALL TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.erapor_konfirmasi TO anon, authenticated;

-- Verifikasi
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'erapor_konfirmasi'
ORDER BY ordinal_position;
