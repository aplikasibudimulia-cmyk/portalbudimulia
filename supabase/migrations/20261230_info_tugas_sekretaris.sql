-- ============================================================================
-- Fitur: Info Tugas, PR & Ulangan Kelas (Sekretaris Kelas + Pengingat H-2 & H-1)
-- ----------------------------------------------------------------------------
-- Mencakup:
-- 1. public.sekretaris_kelas      : Penunjukan 1-2 Sekretaris Kelas oleh Wali Kelas / Admin
-- 2. public.agenda_kelas          : Daftar Tugas/PR, Ulangan, Praktik, & Info Kelas
-- 3. public.agenda_kelas_selesai  : Ceklist "Sudah Selesai" pribadi siswa (terlihat oleh Ortu & hentikan notif)
-- 4. public.agenda_kelas_push_log : Log anti-dobel push pengingat pukul 18.00 WIB
-- 5. Default toggle `show_feature_info_tugas = 'true'` di pengaturan_sekolah
-- 6. Jadwal pg_cron pukul 18.00 WIB (11:00 UTC) untuk Edge Function `agenda-reminder-push`
-- Aman dijalankan ulang (idempoten) di Supabase SQL Editor.
-- ============================================================================

-- 0. Helper: ambil NISN terverifikasi untuk akun Siswa MAUPUN Orang Tua (hanya untuk akses baca / status anak)
CREATE OR REPLACE FUNCTION public.fn_get_verified_family_nisn()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_token text;
  v_nisn text;
BEGIN
  v_token := COALESCE(public.fn_get_client_header_part('ebm_token'), '');
  IF v_token = '' THEN
    RETURN NULL;
  END IF;

  SELECT TRIM(s.foreign_id) INTO v_nisn
  FROM public.app_sessions s
  WHERE s.session_token = v_token
    AND s.expires_at > now()
    AND LOWER(s.role) IN ('murid', 'siswa', 'orang_tua')
  LIMIT 1;

  RETURN NULLIF(v_nisn, '');
END;
$$;

REVOKE ALL ON FUNCTION public.fn_get_verified_family_nisn() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_get_verified_family_nisn() TO anon, authenticated, service_role;

-- 1. Tabel Penunjukan Sekretaris Kelas (pola sama seperti bendahara_kelas)
CREATE TABLE IF NOT EXISTS public.sekretaris_kelas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kelas text NOT NULL,
  siswa_nisn text NOT NULL,
  tahun_ajaran_id uuid NULL,
  ditunjuk_oleh text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_sekretaris_kelas_siswa_ta
  ON public.sekretaris_kelas (
    lower(btrim(kelas)),
    btrim(siswa_nisn),
    COALESCE(tahun_ajaran_id, '00000000-0000-0000-0000-000000000000'::uuid)
  );

CREATE INDEX IF NOT EXISTS idx_sekretaris_kelas_nisn
  ON public.sekretaris_kelas (siswa_nisn);

CREATE INDEX IF NOT EXISTS idx_sekretaris_kelas_kelas_ta
  ON public.sekretaris_kelas (kelas, tahun_ajaran_id);

-- Helper: apakah pemanggil adalah Staff/Admin ATAU Sekretaris Kelas resmi untuk kelas tersebut?
CREATE OR REPLACE FUNCTION public.fn_is_sekretaris_kelas(
  p_kelas text,
  p_ta_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_nisn text;
BEGIN
  IF public.fn_is_authorized_staff() THEN
    RETURN true;
  END IF;

  v_nisn := public.fn_get_verified_student_nisn();
  IF v_nisn IS NULL OR p_kelas IS NULL OR btrim(p_kelas) = '' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.sekretaris_kelas sk
    WHERE lower(btrim(sk.kelas)) = lower(btrim(p_kelas))
      AND btrim(sk.siswa_nisn) = v_nisn
      AND (p_ta_id IS NULL OR sk.tahun_ajaran_id IS NULL OR sk.tahun_ajaran_id = p_ta_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_is_sekretaris_kelas(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_is_sekretaris_kelas(text, uuid) TO anon, authenticated, service_role;

-- 2. Tabel Agenda / Info Tugas, PR, Ulangan & Info Kelas
CREATE TABLE IF NOT EXISTS public.agenda_kelas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kelas text NOT NULL,
  tahun_ajaran_id uuid NULL,
  jenis text NOT NULL CHECK (jenis IN ('tugas', 'ulangan', 'praktik', 'info')),
  mapel text NOT NULL CHECK (char_length(btrim(mapel)) BETWEEN 1 AND 120),
  tanggal date NOT NULL,
  judul text NULL,
  catatan text NULL CHECK (catatan IS NULL OR char_length(catatan) <= 500),
  created_by_nisn text NULL,
  created_by_nama text NOT NULL DEFAULT 'Sekretaris Kelas',
  created_by_role text NOT NULL DEFAULT 'sekretaris' CHECK (created_by_role IN ('sekretaris', 'wali_kelas', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agenda_kelas_kelas_tanggal
  ON public.agenda_kelas (kelas, tanggal ASC);

CREATE INDEX IF NOT EXISTS idx_agenda_kelas_tanggal
  ON public.agenda_kelas (tanggal ASC);

-- 3. Tabel Ceklist "Sudah Selesai" Pribadi Siswa (terlihat oleh Orang Tua & menghentikan push pengingat)
CREATE TABLE IF NOT EXISTS public.agenda_kelas_selesai (
  agenda_id uuid NOT NULL REFERENCES public.agenda_kelas(id) ON DELETE CASCADE,
  siswa_nisn text NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agenda_id, siswa_nisn)
);

CREATE INDEX IF NOT EXISTS idx_agenda_kelas_selesai_nisn
  ON public.agenda_kelas_selesai (siswa_nisn);

-- 4. Tabel Log Anti-Dobel Push Pengingat Pukul 18.00 WIB
CREATE TABLE IF NOT EXISTS public.agenda_kelas_push_log (
  siswa_nisn text NOT NULL,
  target_role text NOT NULL,
  tanggal_kirim date NOT NULL,
  sent_devices integer NOT NULL DEFAULT 0,
  item_count integer NOT NULL DEFAULT 0,
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (siswa_nisn, target_role, tanggal_kirim)
);

-- 5. Row Level Security (RLS) & Explicit Grants
ALTER TABLE public.sekretaris_kelas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_kelas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_kelas_selesai ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agenda_kelas_push_log ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.sekretaris_kelas TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agenda_kelas TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.agenda_kelas_selesai TO anon, authenticated;
GRANT ALL ON public.agenda_kelas_push_log TO service_role;

-- Policies: public.sekretaris_kelas
DROP POLICY IF EXISTS rls_select_sekretaris_kelas ON public.sekretaris_kelas;
CREATE POLICY rls_select_sekretaris_kelas
  ON public.sekretaris_kelas
  FOR SELECT
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR public.fn_get_verified_family_nisn() IS NOT NULL
  );

DROP POLICY IF EXISTS rls_staff_manage_sekretaris_kelas ON public.sekretaris_kelas;
CREATE POLICY rls_staff_manage_sekretaris_kelas
  ON public.sekretaris_kelas
  FOR ALL
  TO authenticated, anon
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- Policies: public.agenda_kelas
DROP POLICY IF EXISTS rls_select_agenda_kelas ON public.agenda_kelas;
CREATE POLICY rls_select_agenda_kelas
  ON public.agenda_kelas
  FOR SELECT
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR EXISTS (
      SELECT 1
      FROM public.enrollment e
      WHERE btrim(e.nisn) = public.fn_get_verified_family_nisn()
        AND lower(btrim(e.kelas)) = lower(btrim(public.agenda_kelas.kelas))
    )
  );

DROP POLICY IF EXISTS rls_insert_agenda_kelas ON public.agenda_kelas;
CREATE POLICY rls_insert_agenda_kelas
  ON public.agenda_kelas
  FOR INSERT
  TO authenticated, anon
  WITH CHECK (public.fn_is_sekretaris_kelas(kelas, tahun_ajaran_id));

DROP POLICY IF EXISTS rls_update_agenda_kelas ON public.agenda_kelas;
CREATE POLICY rls_update_agenda_kelas
  ON public.agenda_kelas
  FOR UPDATE
  TO authenticated, anon
  USING (public.fn_is_sekretaris_kelas(kelas, tahun_ajaran_id))
  WITH CHECK (public.fn_is_sekretaris_kelas(kelas, tahun_ajaran_id));

DROP POLICY IF EXISTS rls_delete_agenda_kelas ON public.agenda_kelas;
CREATE POLICY rls_delete_agenda_kelas
  ON public.agenda_kelas
  FOR DELETE
  TO authenticated, anon
  USING (public.fn_is_sekretaris_kelas(kelas, tahun_ajaran_id));

-- Policies: public.agenda_kelas_selesai
DROP POLICY IF EXISTS rls_select_agenda_kelas_selesai ON public.agenda_kelas_selesai;
CREATE POLICY rls_select_agenda_kelas_selesai
  ON public.agenda_kelas_selesai
  FOR SELECT
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR btrim(siswa_nisn) = public.fn_get_verified_family_nisn()
  );

DROP POLICY IF EXISTS rls_insert_agenda_kelas_selesai ON public.agenda_kelas_selesai;
CREATE POLICY rls_insert_agenda_kelas_selesai
  ON public.agenda_kelas_selesai
  FOR INSERT
  TO authenticated, anon
  WITH CHECK (btrim(siswa_nisn) = public.fn_get_verified_student_nisn());

DROP POLICY IF EXISTS rls_delete_agenda_kelas_selesai ON public.agenda_kelas_selesai;
CREATE POLICY rls_delete_agenda_kelas_selesai
  ON public.agenda_kelas_selesai
  FOR DELETE
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR btrim(siswa_nisn) = public.fn_get_verified_student_nisn()
  );

-- Policies: public.agenda_kelas_push_log
DROP POLICY IF EXISTS rls_staff_agenda_kelas_push_log ON public.agenda_kelas_push_log;
CREATE POLICY rls_staff_agenda_kelas_push_log
  ON public.agenda_kelas_push_log
  FOR ALL
  TO authenticated, anon
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- 6. Default toggle ON/OFF di pengaturan_sekolah
INSERT INTO public.pengaturan_sekolah (setting_key, setting_value)
SELECT 'show_feature_info_tugas', 'true'
WHERE NOT EXISTS (
  SELECT 1 FROM public.pengaturan_sekolah WHERE setting_key = 'show_feature_info_tugas'
);

-- 7. Jadwal Otomatis Pengingat H-2 & H-1 Pukul 18.00 WIB (11:00 UTC)
-- PENTING: Jika ingin mengaktifkan cron otomatisnya sekalian, ganti <ISI_SERVICE_ROLE_KEY_SUPABASE_ANDA>
-- dengan Service Role Key proyek Anda sebelum menjalankan blok cron di bawah (atau jalankan terpisah).
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$
BEGIN
  PERFORM cron.unschedule('ebm-agenda-reminder-18wib');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

SELECT cron.schedule(
  'ebm-agenda-reminder-18wib',
  '0 11 * * *',
  $$
  SELECT net.http_post(
    url := 'https://ftnmlsuwevctifxdqtkb.supabase.co/functions/v1/agenda-reminder-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <ISI_SERVICE_ROLE_KEY_SUPABASE_ANDA>'
    ),
    body := '{}'::jsonb
  );
  $$
);
