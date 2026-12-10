-- ============================================================================
-- UPGRADE MODUL EKSTRAKURIKULER:
-- 1. Pisahkan Periode Penilaian: 'pts' (PSTS) vs 'sas' (Akhir Semester)
--    Semua data yang sudah ada otomatis berstatus 'pts' (PSTS 1 aman 100%).
-- 2. Tambah kolom guru_id pada tabel public.ekskul + auto-sinkron dari nama pembina
--    agar guru sekolah pembina ekskul langsung mendapat akses di akunnya.
-- 3. Dukung kriteria predikat khusus per ekskul (kategori = 'ekskul:<id>').
-- 4. Perketat RLS kriteria_nilai_ekskul & ekskul (InitPlan).
-- Tanggal: 2026-12-10
-- ============================================================================

-- 1. Tambah kolom guru_id pada public.ekskul
ALTER TABLE public.ekskul
  ADD COLUMN IF NOT EXISTS guru_id UUID REFERENCES public.guru(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ekskul_guru_id ON public.ekskul (guru_id);

-- Backfill guru_id otomatis berdasarkan kesamaan nama pembina dengan public.guru.nama_guru
UPDATE public.ekskul e
SET guru_id = g.id
FROM public.guru g
WHERE e.guru_id IS NULL
  AND e.pembina IS NOT NULL
  AND TRIM(e.pembina) <> ''
  AND LOWER(TRIM(e.pembina)) = LOWER(TRIM(g.nama_guru));

-- 2. Tambah kolom periode ('pts' | 'sas') pada public.nilai_ekskul_siswa
ALTER TABLE public.nilai_ekskul_siswa
  ADD COLUMN IF NOT EXISTS periode VARCHAR(20) NOT NULL DEFAULT 'pts';

-- Pastikan baris lama yang mungkin NULL terisi 'pts'
UPDATE public.nilai_ekskul_siswa
SET periode = 'pts'
WHERE periode IS NULL OR TRIM(periode) = '';

-- Perbarui constraint unique agar 1 siswa bisa punya nilai PSTS ('pts') DAN Akhir Semester ('sas')
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'unique_nilai_ekskul_siswa'
      AND conrelid = 'public.nilai_ekskul_siswa'::regclass
  ) THEN
    ALTER TABLE public.nilai_ekskul_siswa DROP CONSTRAINT unique_nilai_ekskul_siswa;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'unique_nilai_ekskul_siswa_periode'
      AND conrelid = 'public.nilai_ekskul_siswa'::regclass
  ) THEN
    ALTER TABLE public.nilai_ekskul_siswa
      ADD CONSTRAINT unique_nilai_ekskul_siswa_periode
      UNIQUE (siswa_nisn, tahun_ajaran_id, semester_id, periode);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_nilai_ekskul_siswa_sem_periode
  ON public.nilai_ekskul_siswa (tahun_ajaran_id, semester_id, periode);

-- 3. Perlebar kolom kategori pada public.kriteria_nilai_ekskul agar muat 'ekskul:<uuid>'
ALTER TABLE public.kriteria_nilai_ekskul
  ALTER COLUMN kategori TYPE VARCHAR(120);

-- Pastikan constraint unique (predikat, kategori) aktif
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'unique_kriteria_predikat_kategori'
      AND conrelid = 'public.kriteria_nilai_ekskul'::regclass
  ) THEN
    ALTER TABLE public.kriteria_nilai_ekskul
      ADD CONSTRAINT unique_kriteria_predikat_kategori UNIQUE (predikat, kategori);
  END IF;
END $$;

-- 4. RLS aman untuk kriteria_nilai_ekskul & ekskul (baca untuk login/staff, tulis hanya staff)
ALTER TABLE public.kriteria_nilai_ekskul ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Enable all access for kriteria authenticated" ON public.kriteria_nilai_ekskul;
DROP POLICY IF EXISTS "Enable all access for kriteria anon" ON public.kriteria_nilai_ekskul;
DROP POLICY IF EXISTS "rls_kriteria_ekskul_select" ON public.kriteria_nilai_ekskul;
DROP POLICY IF EXISTS "rls_kriteria_ekskul_write_staff" ON public.kriteria_nilai_ekskul;

CREATE POLICY "rls_kriteria_ekskul_select" ON public.kriteria_nilai_ekskul
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.fn_is_authorized_staff())
    OR (SELECT public.fn_get_verified_student_nisn()) IS NOT NULL
  );

CREATE POLICY "rls_kriteria_ekskul_write_staff" ON public.kriteria_nilai_ekskul
  FOR ALL TO anon, authenticated
  USING ((SELECT public.fn_is_authorized_staff()))
  WITH CHECK ((SELECT public.fn_is_authorized_staff()));

-- Verifikasi
SELECT
  (SELECT count(*) FROM public.ekskul WHERE guru_id IS NOT NULL) AS ekskul_bertaut_guru,
  (SELECT count(*) FROM public.nilai_ekskul_siswa WHERE periode = 'pts') AS nilai_psts_tersimpan,
  (SELECT count(*) FROM public.nilai_ekskul_siswa WHERE periode = 'sas') AS nilai_akhir_semester;
