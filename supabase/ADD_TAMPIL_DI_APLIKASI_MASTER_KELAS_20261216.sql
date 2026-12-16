-- ==============================================================================
-- 👁️ FITUR TAMPILKAN / SEMBUNYIKAN KELAS DI APLIKASI (master_kelas.tampil_di_aplikasi)
-- Tanggal : 2026-12-16
-- Kelas dengan tampil_di_aplikasi = false akan disembunyikan dari seluruh menu
-- aplikasi (Presensi, Piket, Dashboard, Kesiswaan/BK, Nilai, CBT, Rapor, Leger,
-- Keuangan, dll.) tetapi tetap bisa diatur ulang di Manajemen Akun -> Daftar Kelas.
-- Jalankan 1 kali di Supabase SQL Editor. Aman diulang (idempotent).
-- ==============================================================================

ALTER TABLE public.master_kelas
  ADD COLUMN IF NOT EXISTS tampil_di_aplikasi BOOLEAN NOT NULL DEFAULT true;

-- Otomatis sembunyikan kelas yang sudah berstatus Demo / Percobaan (seperti 10X)
UPDATE public.master_kelas
SET tampil_di_aplikasi = false
WHERE is_demo = true;

-- Pastikan kelas 10X pada TA aktif tercatat sebagai demo & disembunyikan
INSERT INTO public.master_kelas (tahun_ajaran_id, nama_kelas, is_demo, tampil_di_aplikasi)
SELECT id, '10X', true, false
FROM public.tahun_ajaran
WHERE is_aktif = true
ON CONFLICT (tahun_ajaran_id, nama_kelas)
DO UPDATE SET is_demo = true, tampil_di_aplikasi = false;

SELECT nama_kelas, is_demo, tampil_di_aplikasi
FROM public.master_kelas
ORDER BY nama_kelas;
