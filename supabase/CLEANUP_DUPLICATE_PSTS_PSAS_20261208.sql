-- ==============================================================================
-- 🧹 BERSIHKAN KOMPONEN KEMBAR PSTS / PSAS / PSAT YANG KOSONG (AMAN)
-- Tanggal : 2026-12-08
-- Hanya menghapus baris nilai_komponen bab PSTS*/PSAS*/PSAT* yang:
--   (a) TIDAK punya satupun nilai di nilai_siswa, DAN
--   (b) punya "kembaran" (guru + mapel + semester + bab_nama + nama sama) yang
--       MASIH BERISI nilai ATAU lebih lama (created_at).
-- Komponen yang berisi nilai TIDAK PERNAH dihapus.
-- Langkah: jalankan BAGIAN 1 (preview) dulu, cek hasilnya, baru BAGIAN 2 (hapus).
-- ==============================================================================

-- BAGIAN 1: PREVIEW baris yang akan dihapus
WITH komp AS (
  SELECT k.*,
         (SELECT COUNT(*) FROM public.nilai_siswa ns
           WHERE ns.komponen_id = k.id AND ns.nilai IS NOT NULL) AS jml_nilai
  FROM public.nilai_komponen k
  WHERE UPPER(COALESCE(k.bab_nama, '')) ~ '(PSTS|PSAS|PSAT)'
),
ranked AS (
  SELECT *,
         ROW_NUMBER() OVER (
           PARTITION BY guru_id, mata_pelajaran_id, semester_id,
                        UPPER(TRIM(COALESCE(bab_nama, ''))), UPPER(TRIM(COALESCE(nama, ''))),
                        target_kelas::text
           ORDER BY jml_nilai DESC, created_at ASC
         ) AS rn
  FROM komp
)
SELECT id, guru_id, mata_pelajaran_id, bab_nama, nama, target_kelas, created_at, jml_nilai
FROM ranked
WHERE rn > 1 AND jml_nilai = 0
ORDER BY created_at;

-- BAGIAN 2: HAPUS (jalankan setelah preview terlihat benar)
-- WITH komp AS (
--   SELECT k.id, k.guru_id, k.mata_pelajaran_id, k.semester_id, k.bab_nama, k.nama, k.target_kelas, k.created_at,
--          (SELECT COUNT(*) FROM public.nilai_siswa ns
--            WHERE ns.komponen_id = k.id AND ns.nilai IS NOT NULL) AS jml_nilai
--   FROM public.nilai_komponen k
--   WHERE UPPER(COALESCE(k.bab_nama, '')) ~ '(PSTS|PSAS|PSAT)'
-- ),
-- ranked AS (
--   SELECT *,
--          ROW_NUMBER() OVER (
--            PARTITION BY guru_id, mata_pelajaran_id, semester_id,
--                         UPPER(TRIM(COALESCE(bab_nama, ''))), UPPER(TRIM(COALESCE(nama, ''))),
--                         target_kelas::text
--            ORDER BY jml_nilai DESC, created_at ASC
--          ) AS rn
--   FROM komp
-- )
-- DELETE FROM public.nilai_komponen
-- WHERE id IN (SELECT id FROM ranked WHERE rn > 1 AND jml_nilai = 0);
