-- ==============================================================================
-- 🧪 FITUR KELAS DEMO / PERCOBAAN (master_kelas.is_demo)
-- Tanggal : 2026-12-08
-- Kelas yang ditandai is_demo = true tetap bisa dipakai untuk uji coba
-- (Input Nilai, Presensi, CBT, Akun Siswa), tetapi OTOMATIS disembunyikan dari
-- data resmi sekolah (Master Leger, Leger Nilai Kurikulum, Rapor, Export Excel).
-- Jalankan 1 kali di Supabase SQL Editor. Aman diulang (idempotent).
-- ==============================================================================

ALTER TABLE public.master_kelas
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

-- Tandai kelas 10X yang sudah ada (jika ada) sebagai kelas demo pada TA aktif
INSERT INTO public.master_kelas (tahun_ajaran_id, nama_kelas, is_demo)
SELECT id, '10X', true
FROM public.tahun_ajaran
WHERE is_aktif = true
ON CONFLICT (tahun_ajaran_id, nama_kelas)
DO UPDATE SET is_demo = true;

SELECT nama_kelas, is_demo FROM public.master_kelas ORDER BY nama_kelas;
