-- ============================================================================
-- TABEL BACKUP KATROL NILAI (Persistent Undo per Kolom Nilai & Kelas)
-- Menyimpan snapshot nilai asli siswa sebelum dikatrol agar guru dapat
-- mengembalikan nilai asli (Undo) kapan saja, bahkan setelah logout / ganti HP.
-- Tanggal: 2026-12-09
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.nilai_katrol_backup (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tahun_ajaran_id UUID REFERENCES public.tahun_ajaran(id) ON DELETE CASCADE,
  semester_id UUID NOT NULL REFERENCES public.semester(id) ON DELETE CASCADE,
  komponen_id UUID NOT NULL REFERENCES public.nilai_komponen(id) ON DELETE CASCADE,
  kelas TEXT NOT NULL,
  metode TEXT NOT NULL CHECK (metode IN ('linear', 'sqrt', 'plus')),
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  original_scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_nilai_katrol_backup_ctx UNIQUE (komponen_id, kelas)
);

CREATE INDEX IF NOT EXISTS idx_nilai_katrol_backup_sem_kelas
  ON public.nilai_katrol_backup (semester_id, kelas);

CREATE INDEX IF NOT EXISTS idx_nilai_katrol_backup_komp
  ON public.nilai_katrol_backup (komponen_id, kelas);

-- Trigger auto-update updated_at
CREATE OR REPLACE FUNCTION public.fn_touch_nilai_katrol_backup_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nilai_katrol_backup_updated_at ON public.nilai_katrol_backup;
CREATE TRIGGER trg_nilai_katrol_backup_updated_at
  BEFORE UPDATE ON public.nilai_katrol_backup
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_touch_nilai_katrol_backup_updated_at();

-- RLS ketat: HANYA Guru / Kurikulum / Admin resmi (siswa/ortu/anon = 0 rows)
ALTER TABLE public.nilai_katrol_backup ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rls_nilai_katrol_backup_staff_all" ON public.nilai_katrol_backup;
CREATE POLICY "rls_nilai_katrol_backup_staff_all" ON public.nilai_katrol_backup
  FOR ALL TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.nilai_katrol_backup TO anon, authenticated;

-- Verifikasi
SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'nilai_katrol_backup';
