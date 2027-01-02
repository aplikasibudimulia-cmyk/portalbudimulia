-- ============================================================================
-- Fitur: Tantangan Harian (Daily Quest) eBudiMulia
-- File : supabase/migrations/20270103_tantangan_harian.sql
-- ----------------------------------------------------------------------------
-- Mencakup:
-- 1. public.quest_settings             : Pengaturan global & per tantangan, batas jam, tabel milestone, batas poin
-- 2. public.quest_hari_tidak_efektif   : Daftar tanggal tidak efektif tambahan (menyatu dgn program_sekolah.hari_efektif = false)
-- 3. public.quest_student_state        : Stok Streak Freeze & pengecualian/bonus pemulihan siswa bermasalah
-- 4. public.quest_student_excused_days : Pemulihan per tanggal bagi siswa yg terkendala teknis presensi
-- 5. public.quest_freeze_logs          : Riwayat otomatis dapat & pakai Streak Freeze
-- 6. public.quest_quiz_questions       : Bank Soal Kuis Kilat 30 Detik (RLS terkunci ketat dari siswa)
-- 7. public.quest_quiz_attempts        : Sesi pengerjaan Kuis Kilat 30 detik per siswa per hari (timer server)
-- 8. public.quest_quiz_reports         : Laporan koreksi soal dari siswa ke Admin
-- 9. public.quest_claims               : Klaim manual poin tantangan + integrasi point_records & cabut klaim
-- 10. public.quest_morning_push_logs   : Log anti-dobel push pengingat pagi pukul 06:00 WIB
-- 11. RPC lengkap (Dashboard Siswa/Ortu, Mulai & Jawab Kuis 30d, Klaim Manual + Cap Mingguan/Bulanan, Cabut Klaim)
-- 12. Seed 120 Soal Kuis Kilat terverifikasi (Pengetahuan Umum, Logika & Hitung Cepat, Bahasa & KBBI, Etika & Budi Mulia)
-- 13. Jadwal pg_cron pukul 06:00 WIB (23:00 UTC) memanggil Edge Function `quest-morning-push`
--
-- Aman dijalankan ulang (100% idempoten) di Supabase SQL Editor.
-- ============================================================================

-- ============================================================================
-- 1. TABEL PENGATURAN TANTANGAN HARIAN (SINGLETON)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.quest_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  is_enabled boolean NOT NULL DEFAULT true,
  streak_enabled boolean NOT NULL DEFAULT true,
  early_bird_enabled boolean NOT NULL DEFAULT true,
  quiz_enabled boolean NOT NULL DEFAULT true,
  class_challenge_enabled boolean NOT NULL DEFAULT true,
  parent_panel_enabled boolean NOT NULL DEFAULT true,
  morning_push_enabled boolean NOT NULL DEFAULT true,
  show_on_student_beranda boolean NOT NULL DEFAULT false,
  early_bird_cutoff time NOT NULL DEFAULT '06:40:00',
  quiz_close_time time NOT NULL DEFAULT '18:00:00',
  quiz_duration_sec integer NOT NULL DEFAULT 30 CHECK (quiz_duration_sec BETWEEN 10 AND 180),
  weekly_point_cap integer NOT NULL DEFAULT 10 CHECK (weekly_point_cap BETWEEN 1 AND 200),
  monthly_point_cap integer NOT NULL DEFAULT 30 CHECK (monthly_point_cap BETWEEN 1 AND 500),
  claim_expiry_days integer NOT NULL DEFAULT 14 CHECK (claim_expiry_days BETWEEN 1 AND 90),
  freeze_every_n_streak integer NOT NULL DEFAULT 15 CHECK (freeze_every_n_streak BETWEEN 3 AND 100),
  freeze_max_stock integer NOT NULL DEFAULT 2 CHECK (freeze_max_stock BETWEEN 0 AND 10),
  allow_manual_sakit_izin_skip boolean NOT NULL DEFAULT true,
  allow_manual_hadir boolean NOT NULL DEFAULT false,
  saturday_is_effective boolean NOT NULL DEFAULT false,
  min_school_presensi_fallback integer NOT NULL DEFAULT 10 CHECK (min_school_presensi_fallback BETWEEN 0 AND 200),
  streak_milestones jsonb NOT NULL DEFAULT '[
    {"target": 5, "poin": 2},
    {"target": 10, "poin": 4},
    {"target": 20, "poin": 8},
    {"target": 30, "poin": 12},
    {"target": 45, "poin": 15},
    {"target": 60, "poin": 20}
  ]'::jsonb,
  early_bird_milestones jsonb NOT NULL DEFAULT '[
    {"target": 3, "poin": 1},
    {"target": 6, "poin": 2},
    {"target": 10, "poin": 4},
    {"target": 15, "poin": 6}
  ]'::jsonb,
  quiz_daily_poin integer NOT NULL DEFAULT 1 CHECK (quiz_daily_poin BETWEEN 1 AND 20),
  quiz_weekly_perfect_poin integer NOT NULL DEFAULT 2 CHECK (quiz_weekly_perfect_poin BETWEEN 1 AND 50),
  updated_by text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.quest_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.quest_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_settings_select_all" ON public.quest_settings;
CREATE POLICY "quest_settings_select_all"
  ON public.quest_settings FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "quest_settings_write_staff" ON public.quest_settings;
CREATE POLICY "quest_settings_write_staff"
  ON public.quest_settings FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE ON public.quest_settings TO anon, authenticated, service_role;

-- ============================================================================
-- 2. TABEL HARI TIDAK EFEKTIF TAMBAHAN (ADMIN TANTANGAN HARIAN)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.quest_hari_tidak_efektif (
  tanggal date PRIMARY KEY,
  keterangan text NOT NULL DEFAULT 'Hari Tidak Efektif',
  created_by text NULL DEFAULT 'Administrator',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.quest_hari_tidak_efektif ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_hari_libur_select_all" ON public.quest_hari_tidak_efektif;
CREATE POLICY "quest_hari_libur_select_all"
  ON public.quest_hari_tidak_efektif FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "quest_hari_libur_write_staff" ON public.quest_hari_tidak_efektif;
CREATE POLICY "quest_hari_libur_write_staff"
  ON public.quest_hari_tidak_efektif FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_hari_tidak_efektif TO anon, authenticated, service_role;

-- ============================================================================
-- 3. TABEL STATE SISWA & PENGECUALIAN / PEMULIHAN SISWA BERMASALAH
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.quest_student_state (
  nisn text PRIMARY KEY,
  freeze_stock integer NOT NULL DEFAULT 0 CHECK (freeze_stock >= 0),
  streak_bonus_days integer NOT NULL DEFAULT 0 CHECK (streak_bonus_days >= 0),
  early_bird_bonus_month text NULL,
  early_bird_bonus_days integer NOT NULL DEFAULT 0 CHECK (early_bird_bonus_days >= 0),
  exempt_early_bird boolean NOT NULL DEFAULT false,
  custom_early_bird_cutoff time NULL,
  admin_note text NULL,
  updated_by text NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.quest_student_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_student_state_select" ON public.quest_student_state;
CREATE POLICY "quest_student_state_select"
  ON public.quest_student_state FOR SELECT
  TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR btrim(nisn) = COALESCE(public.fn_get_verified_family_nisn(), '')
  );

DROP POLICY IF EXISTS "quest_student_state_write_staff" ON public.quest_student_state;
CREATE POLICY "quest_student_state_write_staff"
  ON public.quest_student_state FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_student_state TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.quest_student_excused_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nisn text NOT NULL,
  nama_siswa text NULL,
  kelas text NULL,
  tanggal date NOT NULL,
  mode text NOT NULL DEFAULT 'skip' CHECK (mode IN ('skip', 'count_hadir', 'count_early_bird')),
  alasan text NOT NULL DEFAULT 'Kendala teknis perangkat / presensi',
  created_by text NULL DEFAULT 'Administrator',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (nisn, tanggal)
);

CREATE INDEX IF NOT EXISTS idx_quest_excused_nisn_tgl
  ON public.quest_student_excused_days (nisn, tanggal);

ALTER TABLE public.quest_student_excused_days ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_excused_select" ON public.quest_student_excused_days;
CREATE POLICY "quest_excused_select"
  ON public.quest_student_excused_days FOR SELECT
  TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR btrim(nisn) = COALESCE(public.fn_get_verified_family_nisn(), '')
  );

DROP POLICY IF EXISTS "quest_excused_write_staff" ON public.quest_student_excused_days;
CREATE POLICY "quest_excused_write_staff"
  ON public.quest_student_excused_days FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_student_excused_days TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.quest_freeze_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nisn text NOT NULL,
  tanggal date NOT NULL,
  action text NOT NULL CHECK (action IN ('earned', 'used', 'admin_adjust')),
  milestone integer NOT NULL DEFAULT 0,
  keterangan text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (nisn, tanggal, action, milestone)
);

CREATE INDEX IF NOT EXISTS idx_quest_freeze_logs_nisn
  ON public.quest_freeze_logs (nisn, tanggal DESC);

ALTER TABLE public.quest_freeze_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_freeze_logs_select" ON public.quest_freeze_logs;
CREATE POLICY "quest_freeze_logs_select"
  ON public.quest_freeze_logs FOR SELECT
  TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR btrim(nisn) = COALESCE(public.fn_get_verified_family_nisn(), '')
  );

DROP POLICY IF EXISTS "quest_freeze_logs_write_staff" ON public.quest_freeze_logs;
CREATE POLICY "quest_freeze_logs_write_staff"
  ON public.quest_freeze_logs FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_freeze_logs TO anon, authenticated, service_role;

-- ============================================================================
-- 4. BANK SOAL KUIS KILAT 30 DETIK (TERKUNCI KETAT DARI AKSES LANGSUNG SISWA)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.quest_quiz_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seed_code text UNIQUE NULL,
  tema text NOT NULL CHECK (tema IN ('umum', 'logika', 'bahasa', 'budimulia')),
  tingkat text NOT NULL DEFAULT 'ALL' CHECK (tingkat IN ('ALL', '7', '8', '9')),
  pertanyaan text NOT NULL CHECK (char_length(btrim(pertanyaan)) >= 5),
  opsi jsonb NOT NULL,
  jawaban_benar text NOT NULL CHECK (jawaban_benar IN ('A', 'B', 'C', 'D')),
  pembahasan text NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by text NULL DEFAULT 'Sistem',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_quest_quiz_active_tingkat
  ON public.quest_quiz_questions (is_active, tingkat, tema);

ALTER TABLE public.quest_quiz_questions ENABLE ROW LEVEL SECURITY;

-- PENTING: Siswa TIDAK boleh SELECT langsung ke quest_quiz_questions agar kunci jawaban 100% aman!
DROP POLICY IF EXISTS "quest_quiz_questions_staff_only" ON public.quest_quiz_questions;
CREATE POLICY "quest_quiz_questions_staff_only"
  ON public.quest_quiz_questions FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_quiz_questions TO anon, authenticated, service_role;

-- ============================================================================
-- 5. SESI PENGERJAAN KUIS KILAT & LAPORAN SOAL
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.quest_quiz_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nisn text NOT NULL,
  tanggal date NOT NULL,
  question_id uuid NOT NULL REFERENCES public.quest_quiz_questions(id) ON DELETE CASCADE,
  tema text NOT NULL,
  pertanyaan_snapshot text NOT NULL,
  opsi_snapshot jsonb NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  submitted_at timestamptz NULL,
  jawaban text NULL,
  is_correct boolean NULL,
  status text NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing', 'correct', 'wrong', 'timeout')),
  UNIQUE (nisn, tanggal)
);

CREATE INDEX IF NOT EXISTS idx_quest_quiz_attempts_nisn_tgl
  ON public.quest_quiz_attempts (nisn, tanggal DESC);

CREATE INDEX IF NOT EXISTS idx_quest_quiz_attempts_question
  ON public.quest_quiz_attempts (question_id);

ALTER TABLE public.quest_quiz_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_quiz_attempts_select" ON public.quest_quiz_attempts;
CREATE POLICY "quest_quiz_attempts_select"
  ON public.quest_quiz_attempts FOR SELECT
  TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR btrim(nisn) = COALESCE(public.fn_get_verified_family_nisn(), '')
  );

DROP POLICY IF EXISTS "quest_quiz_attempts_write_staff" ON public.quest_quiz_attempts;
CREATE POLICY "quest_quiz_attempts_write_staff"
  ON public.quest_quiz_attempts FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_quiz_attempts TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.quest_quiz_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES public.quest_quiz_questions(id) ON DELETE CASCADE,
  nisn text NOT NULL,
  nama_siswa text NULL,
  kelas text NULL,
  tanggal date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Jakarta')::date),
  alasan text NOT NULL CHECK (char_length(btrim(alasan)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  catatan_admin text NULL,
  resolved_by text NULL,
  resolved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, nisn)
);

CREATE INDEX IF NOT EXISTS idx_quest_quiz_reports_status
  ON public.quest_quiz_reports (status, created_at DESC);

ALTER TABLE public.quest_quiz_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_quiz_reports_select" ON public.quest_quiz_reports;
CREATE POLICY "quest_quiz_reports_select"
  ON public.quest_quiz_reports FOR SELECT
  TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR btrim(nisn) = COALESCE(public.fn_get_verified_student_nisn(), '')
  );

DROP POLICY IF EXISTS "quest_quiz_reports_write_staff" ON public.quest_quiz_reports;
CREATE POLICY "quest_quiz_reports_write_staff"
  ON public.quest_quiz_reports FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_quiz_reports TO anon, authenticated, service_role;

-- ============================================================================
-- 6. KLAIM MANUAL POIN TANTANGAN & LOG PENGINGAT PAGI
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.quest_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nisn text NOT NULL,
  nama_siswa text NULL,
  kelas text NULL,
  tahun_ajaran_id uuid NULL,
  semester integer NULL,
  quest_type text NOT NULL CHECK (quest_type IN ('streak', 'early_bird', 'quiz_daily', 'quiz_weekly')),
  quest_key text NOT NULL,
  period_key text NOT NULL,
  earned_date date NOT NULL,
  title text NOT NULL,
  poin integer NOT NULL CHECK (poin > 0),
  point_record_id uuid NULL,
  status text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'revoked')),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL,
  revoked_by text NULL,
  revoke_reason text NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_quest_claims_active
  ON public.quest_claims (nisn, quest_key, period_key)
  WHERE status = 'claimed';

CREATE INDEX IF NOT EXISTS idx_quest_claims_nisn_claimed
  ON public.quest_claims (nisn, claimed_at DESC);

CREATE INDEX IF NOT EXISTS idx_quest_claims_status_date
  ON public.quest_claims (status, claimed_at DESC);

ALTER TABLE public.quest_claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_claims_select" ON public.quest_claims;
CREATE POLICY "quest_claims_select"
  ON public.quest_claims FOR SELECT
  TO anon, authenticated
  USING (
    public.fn_is_authorized_staff()
    OR btrim(nisn) = COALESCE(public.fn_get_verified_family_nisn(), '')
  );

DROP POLICY IF EXISTS "quest_claims_write_staff" ON public.quest_claims;
CREATE POLICY "quest_claims_write_staff"
  ON public.quest_claims FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_claims TO anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.quest_morning_push_logs (
  tanggal date PRIMARY KEY,
  total_targets integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  triggered_by text NOT NULL DEFAULT 'cron',
  sent_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.quest_morning_push_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quest_push_logs_staff" ON public.quest_morning_push_logs;
CREATE POLICY "quest_push_logs_staff"
  ON public.quest_morning_push_logs FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quest_morning_push_logs TO anon, authenticated, service_role;

-- ============================================================================
-- 7. HELPER HARI EFEKTIF SEKOLAH (DINAMIS MENGIKUTI LIBUR & KALENDER AKADEMIK)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_quest_is_effective_day(p_date date)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cfg public.quest_settings%ROWTYPE;
  v_dow integer;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_ta_id uuid;
  v_ta_has_bulk boolean := false;
  v_day_hadir integer := 0;
BEGIN
  IF p_date IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO v_cfg FROM public.quest_settings WHERE id = 1;

  -- 1. Akhir pekan (Minggu selalu non-efektif; Sabtu sesuai pengaturan, default non-efektif)
  v_dow := EXTRACT(ISODOW FROM p_date)::integer;
  IF v_dow = 7 THEN
    RETURN false;
  END IF;
  IF v_dow = 6 AND NOT COALESCE(v_cfg.saturday_is_effective, false) THEN
    RETURN false;
  END IF;

  -- 2. Tabel Hari Tidak Efektif khusus di Admin Tantangan Harian
  IF EXISTS (
    SELECT 1 FROM public.quest_hari_tidak_efektif h WHERE h.tanggal = p_date
  ) THEN
    RETURN false;
  END IF;

  -- 3. Program Sekolah / Kalender Akademik dengan hari_efektif = false
  IF EXISTS (
    SELECT 1
    FROM public.program_sekolah ps
    WHERE ps.hari_efektif = false
      AND p_date >= ps.tanggal_mulai
      AND p_date <= COALESCE(ps.tanggal_selesai, ps.tanggal_mulai)
  ) THEN
    RETURN false;
  END IF;

  -- 4. Jaring pengaman hari masa lalu: jika tanggal sudah lewat (p_date < hari ini WIB)
  --    dan di seluruh sekolah presensi masuk < min_school_presensi_fallback (mis. libur mendadak belum sempat diinput),
  --    otomatis dianggap non-efektif agar streak seluruh siswa tidak putus massal.
  IF p_date < v_today AND COALESCE(v_cfg.min_school_presensi_fallback, 10) > 0 THEN
    SELECT id INTO v_ta_id
    FROM public.tahun_ajaran
    WHERE is_aktif = true
    ORDER BY created_at DESC
    LIMIT 1;

    SELECT EXISTS (
      SELECT 1
      FROM public.presensi_harian ph
      WHERE (v_ta_id IS NULL OR ph.tahun_ajaran_id = v_ta_id)
        AND ph.status IN ('H', 'T')
      LIMIT 1 OFFSET 20
    ) INTO v_ta_has_bulk;

    IF v_ta_has_bulk THEN
      SELECT COUNT(DISTINCT ph.siswa_nisn)::integer INTO v_day_hadir
      FROM public.presensi_harian ph
      WHERE ph.tanggal = p_date
        AND ph.status IN ('H', 'T');

      IF v_day_hadir < v_cfg.min_school_presensi_fallback THEN
        RETURN false;
      END IF;
    END IF;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_quest_is_effective_day(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_quest_is_effective_day(date) TO anon, authenticated, service_role;

-- ============================================================================
-- 8. ENGINE INTI: KALKULASI PROGRES, STREAK FREEZE, REWARD SIAP KLAIM & DASHBOARD
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_quest_compute_student_snapshot(
  p_nisn text,
  p_persist_freeze boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_nisn text := btrim(COALESCE(p_nisn, ''));
  v_cfg public.quest_settings%ROWTYPE;
  v_state public.quest_student_state%ROWTYPE;
  v_has_state boolean := false;
  v_now_wib timestamp := (now() AT TIME ZONE 'Asia/Jakarta');
  v_today date := v_now_wib::date;
  v_now_time time := v_now_wib::time;
  v_month_key text := to_char(v_today, 'YYYY-MM');
  v_week_monday date := date_trunc('week', v_today)::date;
  v_ta_id uuid;
  v_ta_nama text;
  v_sem_nomor integer := 2;
  v_sem_start date;
  v_scan_start date;
  v_nama_siswa text := 'Siswa';
  v_kelas text := '-';
  v_tingkat text := 'ALL';

  v_cutoff time;
  v_freeze_stock integer := 0;
  v_streak integer := 0;
  v_longest_streak integer := 0;
  v_cycle_start date := NULL;
  v_milestone_dates jsonb := '{}'::jsonb;
  v_eb_count integer := 0;
  v_eb_dates jsonb := '{}'::jsonb;
  v_today_effective boolean := false;
  v_today_presensi_status text := NULL;
  v_today_presensi_waktu time := NULL;
  v_today_presensi_valid boolean := false;
  v_today_early_bird boolean := false;

  v_d date;
  v_exc_mode text;
  v_ph_status text;
  v_ph_waktu time;
  v_ph_metode text;
  v_is_valid_hadir boolean;
  v_is_valid_skip boolean;
  v_freeze_milestone integer;

  v_claimable jsonb := '[]'::jsonb;
  v_m jsonb;
  v_target integer;
  v_poin integer;
  v_qkey text;
  v_pkey text;
  v_edate date;
  v_is_claimed boolean;

  v_attempt record;
  v_today_quiz jsonb;
  v_quiz_open boolean := false;

  v_w_idx integer;
  v_w_mon date;
  v_w_sun date;
  v_w_eff_days date[];
  v_w_total_eff integer;
  v_w_correct integer;
  v_w_last_eff date;
  v_cur_week_days jsonb := '[]'::jsonb;
  v_cur_week_eff_count integer := 0;
  v_cur_week_correct_count integer := 0;
  v_wd date;
  v_wd_status text;

  v_weekly_claimed integer := 0;
  v_monthly_claimed integer := 0;
  v_total_claimed_ta integer := 0;
  v_recent_claims jsonb := '[]'::jsonb;

  v_class_challenge jsonb := NULL;
  v_top_kelas record;
  v_my_kelas_total integer := 0;
  v_my_kelas_hadir integer := 0;
BEGIN
  IF v_nisn = '' THEN
    RAISE EXCEPTION 'NISN tidak valid.';
  END IF;

  SELECT * INTO v_cfg FROM public.quest_settings WHERE id = 1;

  -- Ambil TA Aktif & Semester Aktif
  SELECT id, nama INTO v_ta_id, v_ta_nama
  FROM public.tahun_ajaran
  WHERE is_aktif = true
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_ta_id IS NOT NULL THEN
    SELECT s.nomor, s.tanggal_mulai
    INTO v_sem_nomor, v_sem_start
    FROM public.semester s
    WHERE s.tahun_ajaran_id = v_ta_id
      AND v_today BETWEEN s.tanggal_mulai AND s.tanggal_selesai
    ORDER BY s.nomor DESC
    LIMIT 1;
  END IF;

  IF v_sem_nomor IS NULL THEN
    SELECT NULLIF(regexp_replace(setting_value, '[^0-9]', '', 'g'), '')::integer
    INTO v_sem_nomor
    FROM public.pengaturan_sekolah
    WHERE setting_key = 'jadwal_semester_aktif'
    LIMIT 1;
  END IF;

  IF v_sem_nomor IS NULL OR v_sem_nomor NOT IN (1, 2) THEN
    v_sem_nomor := CASE WHEN EXTRACT(MONTH FROM v_today) >= 7 THEN 1 ELSE 2 END;
  END IF;

  -- Profil & Kelas Siswa pada TA Aktif
  SELECT COALESCE(sp.nama_lengkap, 'Siswa')
  INTO v_nama_siswa
  FROM public.siswa_permanent sp
  WHERE btrim(sp.nisn) = v_nisn
  LIMIT 1;

  SELECT COALESCE(e.kelas, '-')
  INTO v_kelas
  FROM public.enrollment e
  WHERE btrim(e.nisn) = v_nisn
    AND (v_ta_id IS NULL OR e.tahun_ajaran_id = v_ta_id)
  ORDER BY e.created_at DESC NULLS LAST
  LIMIT 1;

  IF substring(btrim(COALESCE(v_kelas, '')) FROM '^[789]') IS NOT NULL THEN
    v_tingkat := substring(btrim(v_kelas) FROM '^[789]');
  ELSE
    v_tingkat := 'ALL';
  END IF;

  -- State Siswa (Freeze Stock & Pengecualian Admin)
  SELECT * INTO v_state
  FROM public.quest_student_state
  WHERE btrim(nisn) = v_nisn;
  v_has_state := FOUND;

  IF v_has_state THEN
    v_freeze_stock := GREATEST(0, COALESCE(v_state.freeze_stock, 0));
  ELSE
    v_freeze_stock := 0;
  END IF;

  v_cutoff := COALESCE(v_state.custom_early_bird_cutoff, v_cfg.early_bird_cutoff, '06:40:00'::time);
  v_today_effective := public.fn_quest_is_effective_day(v_today);

  -- Batas rentang scan streak: awal semester aktif (atau maks 180 hari ke belakang)
  v_scan_start := COALESCE(v_sem_start, (v_today - INTERVAL '120 days')::date);
  IF v_scan_start < (v_today - INTERVAL '200 days')::date THEN
    v_scan_start := (v_today - INTERVAL '200 days')::date;
  END IF;
  IF v_scan_start > date_trunc('month', v_today)::date THEN
    v_scan_start := date_trunc('month', v_today)::date;
  END IF;

  -- Iterasi hari efektif dari v_scan_start s/d v_today
  FOR v_d IN
    SELECT gs::date
    FROM generate_series(v_scan_start, v_today, INTERVAL '1 day') AS gs
    ORDER BY gs::date ASC
  LOOP
    IF NOT public.fn_quest_is_effective_day(v_d) THEN
      CONTINUE;
    END IF;

    v_exc_mode := NULL;
    SELECT ed.mode INTO v_exc_mode
    FROM public.quest_student_excused_days ed
    WHERE btrim(ed.nisn) = v_nisn
      AND ed.tanggal = v_d
    LIMIT 1;

    v_ph_status := NULL;
    v_ph_waktu := NULL;
    v_ph_metode := NULL;

    SELECT ph.status, ph.waktu::time, LOWER(COALESCE(btrim(ph.metode), ''))
    INTO v_ph_status, v_ph_waktu, v_ph_metode
    FROM public.presensi_harian ph
    WHERE btrim(ph.siswa_nisn) = v_nisn
      AND ph.tanggal = v_d
      AND (ph.tipe IS NULL OR ph.tipe = 'masuk')
    ORDER BY
      CASE WHEN ph.status IN ('H', 'T') THEN 0 WHEN ph.status IN ('S', 'I') THEN 1 ELSE 2 END,
      ph.waktu ASC NULLS LAST
    LIMIT 1;

    v_is_valid_hadir := false;
    v_is_valid_skip := false;

    IF v_exc_mode IN ('count_hadir', 'count_early_bird') THEN
      v_is_valid_hadir := true;
    ELSIF v_exc_mode = 'skip' THEN
      v_is_valid_skip := true;
    ELSIF v_ph_status IN ('H', 'T') THEN
      IF COALESCE(v_cfg.allow_manual_hadir, false)
         OR v_ph_metode IN ('geofence', 'qr_scan', 'manual_piket', 'susulan_piket') THEN
        v_is_valid_hadir := true;
      END IF;
    ELSIF v_ph_status IN ('S', 'I') THEN
      IF COALESCE(v_cfg.allow_manual_sakit_izin_skip, true)
         OR v_ph_metode IN ('geofence', 'qr_scan', 'manual_piket', 'susulan_piket') THEN
        v_is_valid_skip := true;
      END IF;
    END IF;

    IF v_d = v_today THEN
      v_today_presensi_status := v_ph_status;
      v_today_presensi_waktu := v_ph_waktu;
      v_today_presensi_valid := v_is_valid_hadir;
    END IF;

    IF v_is_valid_hadir THEN
      IF v_streak = 0 THEN
        v_cycle_start := v_d;
        v_milestone_dates := '{}'::jsonb;
      END IF;
      v_streak := v_streak + 1;
      IF v_streak > v_longest_streak THEN
        v_longest_streak := v_streak;
      END IF;
      v_milestone_dates := v_milestone_dates || jsonb_build_object(v_streak::text, v_d::text);

      -- Cek perolehan Streak Freeze setiap kelipatan freeze_every_n_streak (default 15)
      IF COALESCE(v_cfg.freeze_every_n_streak, 15) > 0
         AND (v_streak % v_cfg.freeze_every_n_streak) = 0 THEN
        v_freeze_milestone := v_streak;
        IF NOT EXISTS (
          SELECT 1 FROM public.quest_freeze_logs fl
          WHERE btrim(fl.nisn) = v_nisn
            AND fl.tanggal = v_d
            AND fl.action = 'earned'
            AND fl.milestone = v_freeze_milestone
        ) THEN
          IF v_freeze_stock < COALESCE(v_cfg.freeze_max_stock, 2) THEN
            v_freeze_stock := v_freeze_stock + 1;
          END IF;
          IF p_persist_freeze THEN
            INSERT INTO public.quest_freeze_logs (nisn, tanggal, action, milestone, keterangan)
            VALUES (v_nisn, v_d, 'earned', v_freeze_milestone, 'Bonus otomatis kelipatan streak ' || v_freeze_milestone || ' hari')
            ON CONFLICT (nisn, tanggal, action, milestone) DO NOTHING;

            INSERT INTO public.quest_student_state (nisn, freeze_stock, updated_at)
            VALUES (v_nisn, v_freeze_stock, now())
            ON CONFLICT (nisn) DO UPDATE
              SET freeze_stock = EXCLUDED.freeze_stock,
                  updated_at = now();
          END IF;
        END IF;
      END IF;

      -- Hitung Pejuang Pagi Kumulatif Bulan Berjalan (<= 06:40 WIB atau pengecualian)
      IF to_char(v_d, 'YYYY-MM') = v_month_key THEN
        IF v_exc_mode = 'count_early_bird'
           OR COALESCE(v_state.exempt_early_bird, false)
           OR (v_ph_waktu IS NOT NULL AND v_ph_waktu <= v_cutoff) THEN
          v_eb_count := v_eb_count + 1;
          v_eb_dates := v_eb_dates || jsonb_build_object(v_eb_count::text, v_d::text);
          IF v_d = v_today THEN
            v_today_early_bird := true;
          END IF;
        END IF;
      END IF;

    ELSIF v_is_valid_skip THEN
      -- Sakit / Izin resmi atau pengecualian Admin: tidak menambah & tidak memutus streak
      NULL;
    ELSE
      -- Tidak ada presensi sah di hari efektif ini
      IF v_d < v_today THEN
        -- Cek apakah Streak Freeze sudah terpakai untuk tanggal ini
        IF EXISTS (
          SELECT 1 FROM public.quest_freeze_logs fl
          WHERE btrim(fl.nisn) = v_nisn
            AND fl.tanggal = v_d
            AND fl.action = 'used'
        ) THEN
          -- Sudah dilindungi Streak Freeze sebelumnya
          NULL;
        ELSIF v_streak > 0 AND v_freeze_stock > 0 THEN
          -- Otomatis konsumsi 1 Streak Freeze agar streak tidak kembali ke 0
          v_freeze_stock := v_freeze_stock - 1;
          IF p_persist_freeze THEN
            INSERT INTO public.quest_freeze_logs (nisn, tanggal, action, milestone, keterangan)
            VALUES (v_nisn, v_d, 'used', 0, 'Otomatis melindungi streak saat tidak presensi pada ' || v_d::text)
            ON CONFLICT (nisn, tanggal, action, milestone) DO NOTHING;

            INSERT INTO public.quest_student_state (nisn, freeze_stock, updated_at)
            VALUES (v_nisn, v_freeze_stock, now())
            ON CONFLICT (nisn) DO UPDATE
              SET freeze_stock = EXCLUDED.freeze_stock,
                  updated_at = now();
          END IF;
        ELSE
          v_streak := 0;
          v_cycle_start := NULL;
          v_milestone_dates := '{}'::jsonb;
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Tambahkan bonus pemulihan Admin (bila disetel)
  IF v_has_state AND COALESCE(v_state.streak_bonus_days, 0) > 0 THEN
    IF v_streak = 0 THEN
      v_cycle_start := v_today;
    END IF;
    v_streak := v_streak + v_state.streak_bonus_days;
    IF v_streak > v_longest_streak THEN
      v_longest_streak := v_streak;
    END IF;
  END IF;

  IF v_has_state
     AND COALESCE(v_state.early_bird_bonus_days, 0) > 0
     AND COALESCE(v_state.early_bird_bonus_month, '') = v_month_key THEN
    v_eb_count := v_eb_count + v_state.early_bird_bonus_days;
  END IF;

  -- ==========================================================================
  -- SUSUN DAFTAR REWARD SIAP DIKLAIM & STATUS MILESTONE
  -- ==========================================================================
  -- A. Milestone Streak Presensi
  IF COALESCE(v_cfg.streak_enabled, true) AND v_streak > 0 THEN
    v_pkey := 'cycle_' || COALESCE(v_cycle_start::text, COALESCE(v_ta_id::text, 'default'));
    FOR v_m IN SELECT * FROM jsonb_array_elements(COALESCE(v_cfg.streak_milestones, '[]'::jsonb))
    LOOP
      v_target := COALESCE((v_m->>'target')::integer, 0);
      v_poin := COALESCE((v_m->>'poin')::integer, 0);
      IF v_target > 0 AND v_poin > 0 AND v_streak >= v_target THEN
        v_qkey := 'streak_' || v_target::text;
        v_edate := COALESCE(NULLIF(v_milestone_dates->>(v_target::text), '')::date, v_today);

        SELECT EXISTS (
          SELECT 1 FROM public.quest_claims qc
          WHERE btrim(qc.nisn) = v_nisn
            AND qc.quest_key = v_qkey
            AND qc.period_key = v_pkey
            AND qc.status = 'claimed'
        ) INTO v_is_claimed;

        IF NOT v_is_claimed AND (v_today - v_edate) <= COALESCE(v_cfg.claim_expiry_days, 14) THEN
          v_claimable := v_claimable || jsonb_build_array(jsonb_build_object(
            'quest_type', 'streak',
            'quest_key', v_qkey,
            'period_key', v_pkey,
            'title', 'Streak Presensi ' || v_target || ' Hari Berturut-turut',
            'subtitle', 'Konsisten presensi di hari efektif sekolah',
            'poin', v_poin,
            'earned_date', v_edate,
            'expires_date', (v_edate + COALESCE(v_cfg.claim_expiry_days, 14))
          ));
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- B. Milestone Pejuang Pagi (Kumulatif Bulan Berjalan)
  IF COALESCE(v_cfg.early_bird_enabled, true) AND v_eb_count > 0 THEN
    v_pkey := 'month_' || v_month_key;
    FOR v_m IN SELECT * FROM jsonb_array_elements(COALESCE(v_cfg.early_bird_milestones, '[]'::jsonb))
    LOOP
      v_target := COALESCE((v_m->>'target')::integer, 0);
      v_poin := COALESCE((v_m->>'poin')::integer, 0);
      IF v_target > 0 AND v_poin > 0 AND v_eb_count >= v_target THEN
        v_qkey := 'early_bird_' || v_target::text;
        v_edate := COALESCE(NULLIF(v_eb_dates->>(v_target::text), '')::date, v_today);

        SELECT EXISTS (
          SELECT 1 FROM public.quest_claims qc
          WHERE btrim(qc.nisn) = v_nisn
            AND qc.quest_key = v_qkey
            AND qc.period_key = v_pkey
            AND qc.status = 'claimed'
        ) INTO v_is_claimed;

        IF NOT v_is_claimed AND (v_today - v_edate) <= COALESCE(v_cfg.claim_expiry_days, 14) THEN
          v_claimable := v_claimable || jsonb_build_array(jsonb_build_object(
            'quest_type', 'early_bird',
            'quest_key', v_qkey,
            'period_key', v_pkey,
            'title', 'Pejuang Pagi ' || v_target || 'x Bulan Ini (≤ ' || to_char(v_cutoff, 'HH24:MI') || ')',
            'subtitle', 'Presensi tepat waktu sebelum pukul ' || to_char(v_cutoff, 'HH24:MI') || ' WIB',
            'poin', v_poin,
            'earned_date', v_edate,
            'expires_date', (v_edate + COALESCE(v_cfg.claim_expiry_days, 14))
          ));
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- C. Kuis Kilat Harian (+1 Poin per jawaban benar dalam masa klaim)
  IF COALESCE(v_cfg.quiz_enabled, true) THEN
    -- Rapikan status attempt lama yg masih 'ongoing' tapi sudah lewat expires_at
    UPDATE public.quest_quiz_attempts qa
    SET status = 'timeout',
        is_correct = false
    WHERE btrim(qa.nisn) = v_nisn
      AND qa.status = 'ongoing'
      AND now() > qa.expires_at;

    FOR v_attempt IN
      SELECT qa.tanggal, qa.tema
      FROM public.quest_quiz_attempts qa
      WHERE btrim(qa.nisn) = v_nisn
        AND qa.status = 'correct'
        AND qa.is_correct = true
        AND qa.tanggal >= (v_today - COALESCE(v_cfg.claim_expiry_days, 14))
      ORDER BY qa.tanggal DESC
    LOOP
      v_qkey := 'quiz_daily_' || v_attempt.tanggal::text;
      v_pkey := 'day_' || v_attempt.tanggal::text;

      SELECT EXISTS (
        SELECT 1 FROM public.quest_claims qc
        WHERE btrim(qc.nisn) = v_nisn
          AND qc.quest_key = v_qkey
          AND qc.period_key = v_pkey
          AND qc.status = 'claimed'
      ) INTO v_is_claimed;

      IF NOT v_is_claimed THEN
        v_claimable := v_claimable || jsonb_build_array(jsonb_build_object(
          'quest_type', 'quiz_daily',
          'quest_key', v_qkey,
          'period_key', v_pkey,
          'title', 'Kuis Kilat Harian Benar (' || to_char(v_attempt.tanggal, 'DD Mon') || ')',
          'subtitle', 'Menjawab benar dalam batas waktu 30 detik',
          'poin', COALESCE(v_cfg.quiz_daily_poin, 1),
          'earned_date', v_attempt.tanggal,
          'expires_date', (v_attempt.tanggal + COALESCE(v_cfg.claim_expiry_days, 14))
        ));
      END IF;
    END LOOP;

    -- D. Bonus Sempurna Mingguan (+2 Poin jika semua hari efektif pada minggu tsb dijawab BENAR)
    FOR v_w_idx IN 0..2 LOOP
      v_w_mon := (v_week_monday - (v_w_idx * 7))::date;
      v_w_sun := (v_w_mon + 6)::date;

      SELECT COALESCE(array_agg(gs::date ORDER BY gs::date ASC), ARRAY[]::date[])
      INTO v_w_eff_days
      FROM generate_series(v_w_mon, v_w_sun, INTERVAL '1 day') AS gs
      WHERE public.fn_quest_is_effective_day(gs::date);

      v_w_total_eff := COALESCE(array_length(v_w_eff_days, 1), 0);

      IF v_w_idx = 0 THEN
        v_cur_week_eff_count := v_w_total_eff;
        v_cur_week_correct_count := 0;
        v_cur_week_days := '[]'::jsonb;
        IF v_w_total_eff > 0 THEN
          FOREACH v_wd IN ARRAY v_w_eff_days LOOP
            SELECT qa.status INTO v_wd_status
            FROM public.quest_quiz_attempts qa
            WHERE btrim(qa.nisn) = v_nisn AND qa.tanggal = v_wd
            LIMIT 1;

            IF v_wd_status = 'correct' THEN
              v_cur_week_correct_count := v_cur_week_correct_count + 1;
            ELSIF v_wd_status IS NULL THEN
              IF v_wd < v_today OR (v_wd = v_today AND v_now_time >= v_cfg.quiz_close_time) THEN
                v_wd_status := 'missed';
              ELSE
                v_wd_status := 'pending';
              END IF;
            END IF;

            v_cur_week_days := v_cur_week_days || jsonb_build_array(jsonb_build_object(
              'tanggal', v_wd,
              'label', CASE EXTRACT(ISODOW FROM v_wd)::integer
                WHEN 1 THEN 'Sen' WHEN 2 THEN 'Sel' WHEN 3 THEN 'Rab'
                WHEN 4 THEN 'Kam' WHEN 5 THEN 'Jum' WHEN 6 THEN 'Sab' ELSE 'Min' END,
              'status', v_wd_status
            ));
          END LOOP;
        END IF;
      END IF;

      IF v_w_total_eff > 0 THEN
        v_w_last_eff := v_w_eff_days[v_w_total_eff];
        -- Minggu dianggap tuntas jika seluruh hari efektif di minggu itu sudah <= hari ini
        -- dan jumlah jawaban 'correct' = jumlah hari efektif di minggu itu
        IF v_w_last_eff <= v_today AND (v_today - v_w_last_eff) <= COALESCE(v_cfg.claim_expiry_days, 14) THEN
          SELECT COUNT(*)::integer INTO v_w_correct
          FROM public.quest_quiz_attempts qa
          WHERE btrim(qa.nisn) = v_nisn
            AND qa.tanggal = ANY(v_w_eff_days)
            AND qa.status = 'correct'
            AND qa.is_correct = true;

          IF v_w_correct = v_w_total_eff THEN
            v_qkey := 'quiz_weekly_' || v_w_mon::text;
            v_pkey := 'week_' || v_w_mon::text;

            SELECT EXISTS (
              SELECT 1 FROM public.quest_claims qc
              WHERE btrim(qc.nisn) = v_nisn
                AND qc.quest_key = v_qkey
                AND qc.period_key = v_pkey
                AND qc.status = 'claimed'
            ) INTO v_is_claimed;

            IF NOT v_is_claimed THEN
              v_claimable := v_claimable || jsonb_build_array(jsonb_build_object(
                'quest_type', 'quiz_weekly',
                'quest_key', v_qkey,
                'period_key', v_pkey,
                'title', 'Sapu Bersih Kuis Kilat Sepekan (' || v_w_total_eff || '/' || v_w_total_eff || ' Hari Efektif)',
                'subtitle', 'Menjawab benar di seluruh hari efektif minggu ' || to_char(v_w_mon, 'DD Mon'),
                'poin', COALESCE(v_cfg.quiz_weekly_perfect_poin, 2),
                'earned_date', v_w_last_eff,
                'expires_date', (v_w_last_eff + COALESCE(v_cfg.claim_expiry_days, 14))
              ));
            END IF;
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Status Kuis Kilat Hari Ini (TANPA membocorkan kunci jawaban jika masih ongoing/belum mulai!)
  v_quiz_open := COALESCE(v_cfg.quiz_enabled, true)
                 AND v_today_effective
                 AND (v_now_time < v_cfg.quiz_close_time);

  SELECT
    qa.id,
    qa.question_id,
    qa.tema,
    qa.pertanyaan_snapshot,
    qa.opsi_snapshot,
    qa.started_at,
    qa.expires_at,
    qa.submitted_at,
    qa.jawaban,
    qa.is_correct,
    qa.status,
    qq.jawaban_benar,
    qq.pembahasan
  INTO v_attempt
  FROM public.quest_quiz_attempts qa
  LEFT JOIN public.quest_quiz_questions qq ON qq.id = qa.question_id
  WHERE btrim(qa.nisn) = v_nisn
    AND qa.tanggal = v_today
  LIMIT 1;

  IF FOUND THEN
    IF v_attempt.status = 'ongoing' THEN
      v_today_quiz := jsonb_build_object(
        'state', 'ongoing',
        'attempt_id', v_attempt.id,
        'question_id', v_attempt.question_id,
        'tema', v_attempt.tema,
        'pertanyaan', v_attempt.pertanyaan_snapshot,
        'opsi', v_attempt.opsi_snapshot,
        'started_at', v_attempt.started_at,
        'expires_at', v_attempt.expires_at,
        'remaining_sec', GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (v_attempt.expires_at - now()))))::integer
      );
    ELSE
      v_today_quiz := jsonb_build_object(
        'state', v_attempt.status,
        'attempt_id', v_attempt.id,
        'question_id', v_attempt.question_id,
        'tema', v_attempt.tema,
        'pertanyaan', v_attempt.pertanyaan_snapshot,
        'opsi', v_attempt.opsi_snapshot,
        'jawaban', v_attempt.jawaban,
        'is_correct', v_attempt.is_correct,
        'jawaban_benar', v_attempt.jawaban_benar,
        'pembahasan', v_attempt.pembahasan,
        'reported', EXISTS (
          SELECT 1 FROM public.quest_quiz_reports qr
          WHERE qr.question_id = v_attempt.question_id AND btrim(qr.nisn) = v_nisn
        )
      );
    END IF;
  ELSE
    v_today_quiz := jsonb_build_object(
      'state', CASE
        WHEN NOT COALESCE(v_cfg.quiz_enabled, true) THEN 'disabled'
        WHEN NOT v_today_effective THEN 'holiday'
        WHEN v_now_time >= v_cfg.quiz_close_time THEN 'closed_18'
        ELSE 'ready'
      END,
      'close_time', to_char(v_cfg.quiz_close_time, 'HH24:MI'),
      'duration_sec', v_cfg.quiz_duration_sec
    );
  END IF;

  -- Akumulasi Poin Diklaim Minggu Ini, Bulan Ini & Tahun Ajaran Ini
  SELECT COALESCE(SUM(qc.poin), 0)::integer
  INTO v_weekly_claimed
  FROM public.quest_claims qc
  WHERE btrim(qc.nisn) = v_nisn
    AND qc.status = 'claimed'
    AND (qc.claimed_at AT TIME ZONE 'Asia/Jakarta')::date >= v_week_monday;

  SELECT COALESCE(SUM(qc.poin), 0)::integer
  INTO v_monthly_claimed
  FROM public.quest_claims qc
  WHERE btrim(qc.nisn) = v_nisn
    AND qc.status = 'claimed'
    AND to_char((qc.claimed_at AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM') = v_month_key;

  SELECT COALESCE(SUM(qc.poin), 0)::integer
  INTO v_total_claimed_ta
  FROM public.quest_claims qc
  WHERE btrim(qc.nisn) = v_nisn
    AND qc.status = 'claimed'
    AND (v_ta_id IS NULL OR qc.tahun_ajaran_id = v_ta_id);

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb), '[]'::jsonb)
  INTO v_recent_claims
  FROM (
    SELECT
      qc.id,
      qc.quest_type,
      qc.quest_key,
      qc.period_key,
      qc.title,
      qc.poin,
      qc.status,
      qc.claimed_at
    FROM public.quest_claims qc
    WHERE btrim(qc.nisn) = v_nisn
      AND qc.status = 'claimed'
    ORDER BY qc.claimed_at DESC
    LIMIT 12
  ) t;

  -- Tantangan Kelas Hari Ini (0 Poin Tambahan — Tampilkan Kelas Presensi Paling Lengkap Hari Ini)
  IF COALESCE(v_cfg.class_challenge_enabled, true) AND v_ta_id IS NOT NULL THEN
    WITH class_totals AS (
      SELECT btrim(e.kelas) AS kelas, COUNT(DISTINCT btrim(e.nisn))::integer AS total_siswa
      FROM public.enrollment e
      WHERE e.tahun_ajaran_id = v_ta_id
        AND e.kelas IS NOT NULL
        AND btrim(e.kelas) <> ''
        AND btrim(e.kelas) <> '-'
      GROUP BY btrim(e.kelas)
      HAVING COUNT(DISTINCT btrim(e.nisn)) > 0
    ),
    class_hadir AS (
      SELECT btrim(e.kelas) AS kelas, COUNT(DISTINCT btrim(ph.siswa_nisn))::integer AS hadir_siswa
      FROM public.enrollment e
      JOIN public.presensi_harian ph
        ON btrim(ph.siswa_nisn) = btrim(e.nisn)
       AND ph.tanggal = v_today
       AND ph.status IN ('H', 'T')
      WHERE e.tahun_ajaran_id = v_ta_id
      GROUP BY btrim(e.kelas)
    )
    SELECT
      ct.kelas,
      ct.total_siswa,
      COALESCE(ch.hadir_siswa, 0) AS hadir_siswa,
      ROUND((COALESCE(ch.hadir_siswa, 0)::numeric * 100.0) / ct.total_siswa, 1) AS pct
    INTO v_top_kelas
    FROM class_totals ct
    LEFT JOIN class_hadir ch ON ch.kelas = ct.kelas
    WHERE COALESCE(ch.hadir_siswa, 0) > 0
    ORDER BY
      (COALESCE(ch.hadir_siswa, 0)::numeric / ct.total_siswa) DESC,
      COALESCE(ch.hadir_siswa, 0) DESC,
      ct.kelas ASC
    LIMIT 1;

    IF v_kelas IS NOT NULL AND v_kelas <> '-' THEN
      SELECT COUNT(DISTINCT btrim(e.nisn))::integer INTO v_my_kelas_total
      FROM public.enrollment e
      WHERE e.tahun_ajaran_id = v_ta_id AND btrim(e.kelas) = btrim(v_kelas);

      SELECT COUNT(DISTINCT btrim(ph.siswa_nisn))::integer INTO v_my_kelas_hadir
      FROM public.enrollment e
      JOIN public.presensi_harian ph
        ON btrim(ph.siswa_nisn) = btrim(e.nisn)
       AND ph.tanggal = v_today
       AND ph.status IN ('H', 'T')
      WHERE e.tahun_ajaran_id = v_ta_id AND btrim(e.kelas) = btrim(v_kelas);
    END IF;

    v_class_challenge := jsonb_build_object(
      'tanggal', v_today,
      'top_kelas', COALESCE(v_top_kelas.kelas, NULL),
      'top_hadir', COALESCE(v_top_kelas.hadir_siswa, 0),
      'top_total', COALESCE(v_top_kelas.total_siswa, 0),
      'top_pct', COALESCE(v_top_kelas.pct, 0),
      'my_kelas', v_kelas,
      'my_hadir', v_my_kelas_hadir,
      'my_total', v_my_kelas_total,
      'my_pct', CASE WHEN v_my_kelas_total > 0 THEN ROUND((v_my_kelas_hadir::numeric * 100.0) / v_my_kelas_total, 1) ELSE 0 END
    );
  END IF;

  RETURN jsonb_build_object(
    'enabled', COALESCE(v_cfg.is_enabled, true),
    'today_wib', v_today,
    'now_time_wib', to_char(v_now_time, 'HH24:MI:SS'),
    'today_is_effective', v_today_effective,
    'student', jsonb_build_object(
      'nisn', v_nisn,
      'nama', v_nama_siswa,
      'kelas', v_kelas,
      'tingkat', v_tingkat,
      'tahun_ajaran_id', v_ta_id,
      'tahun_ajaran_nama', v_ta_nama,
      'semester', v_sem_nomor,
      'exempt_early_bird', COALESCE(v_state.exempt_early_bird, false),
      'early_bird_cutoff', to_char(v_cutoff, 'HH24:MI')
    ),
    'settings', jsonb_build_object(
      'is_enabled', v_cfg.is_enabled,
      'streak_enabled', v_cfg.streak_enabled,
      'early_bird_enabled', v_cfg.early_bird_enabled,
      'quiz_enabled', v_cfg.quiz_enabled,
      'class_challenge_enabled', v_cfg.class_challenge_enabled,
      'parent_panel_enabled', v_cfg.parent_panel_enabled,
      'show_on_student_beranda', v_cfg.show_on_student_beranda,
      'early_bird_cutoff', to_char(v_cfg.early_bird_cutoff, 'HH24:MI'),
      'quiz_close_time', to_char(v_cfg.quiz_close_time, 'HH24:MI'),
      'quiz_duration_sec', v_cfg.quiz_duration_sec,
      'weekly_point_cap', v_cfg.weekly_point_cap,
      'monthly_point_cap', v_cfg.monthly_point_cap,
      'claim_expiry_days', v_cfg.claim_expiry_days,
      'freeze_every_n_streak', v_cfg.freeze_every_n_streak,
      'freeze_max_stock', v_cfg.freeze_max_stock,
      'streak_milestones', v_cfg.streak_milestones,
      'early_bird_milestones', v_cfg.early_bird_milestones,
      'quiz_daily_poin', v_cfg.quiz_daily_poin,
      'quiz_weekly_perfect_poin', v_cfg.quiz_weekly_perfect_poin
    ),
    'presensi', jsonb_build_object(
      'current_streak', v_streak,
      'longest_streak', v_longest_streak,
      'cycle_start', v_cycle_start,
      'freeze_stock', v_freeze_stock,
      'freeze_max_stock', v_cfg.freeze_max_stock,
      'freeze_every_n_streak', v_cfg.freeze_every_n_streak,
      'next_freeze_at', ((FLOOR(v_streak::numeric / GREATEST(1, v_cfg.freeze_every_n_streak))::integer + 1) * GREATEST(1, v_cfg.freeze_every_n_streak)),
      'early_bird_month', v_month_key,
      'early_bird_count', v_eb_count,
      'today_status', v_today_presensi_status,
      'today_waktu', CASE WHEN v_today_presensi_waktu IS NOT NULL THEN to_char(v_today_presensi_waktu, 'HH24:MI') ELSE NULL END,
      'today_valid_presensi', v_today_presensi_valid,
      'today_early_bird', v_today_early_bird
    ),
    'quiz', jsonb_build_object(
      'is_open_now', v_quiz_open,
      'today', v_today_quiz,
      'week_effective_count', v_cur_week_eff_count,
      'week_correct_count', v_cur_week_correct_count,
      'week_days', v_cur_week_days
    ),
    'points', jsonb_build_object(
      'weekly_claimed', v_weekly_claimed,
      'weekly_cap', v_cfg.weekly_point_cap,
      'monthly_claimed', v_monthly_claimed,
      'monthly_cap', v_cfg.monthly_point_cap,
      'total_claimed_ta', v_total_claimed_ta
    ),
    'claimable', v_claimable,
    'recent_claims', v_recent_claims,
    'class_challenge', v_class_challenge
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_quest_compute_student_snapshot(text, boolean) FROM PUBLIC;

-- Wrapper publik terotorisasi untuk Siswa, Orang Tua, dan Staff/Admin
CREATE OR REPLACE FUNCTION public.fn_quest_get_student_dashboard(p_nisn text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_caller_student text;
  v_caller_family text;
  v_is_staff boolean := false;
  v_target_nisn text;
BEGIN
  v_is_staff := public.fn_is_authorized_staff();
  v_caller_student := public.fn_get_verified_student_nisn();
  v_caller_family := public.fn_get_verified_family_nisn();

  IF v_is_staff THEN
    v_target_nisn := COALESCE(NULLIF(btrim(p_nisn), ''), v_caller_family);
    IF v_target_nisn IS NULL OR v_target_nisn = '' THEN
      RAISE EXCEPTION 'Parameter NISN diperlukan untuk pratinjau Staff/Admin.';
    END IF;
    RETURN public.fn_quest_compute_student_snapshot(v_target_nisn, true);
  END IF;

  IF v_caller_family IS NULL OR v_caller_family = '' THEN
    RAISE EXCEPTION 'Sesi tidak valid. Silakan masuk kembali.';
  END IF;

  IF p_nisn IS NOT NULL AND btrim(p_nisn) <> '' AND btrim(p_nisn) <> v_caller_family THEN
    RAISE EXCEPTION 'Akses ditolak untuk NISN lain.';
  END IF;

  -- Jika dipanggil oleh Siswa sendiri, persist freeze otomatis; jika Orang Tua, mode baca
  RETURN public.fn_quest_compute_student_snapshot(
    v_caller_family,
    (v_caller_student IS NOT NULL AND v_caller_student = v_caller_family)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_quest_get_student_dashboard(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_quest_get_student_dashboard(text) TO anon, authenticated, service_role;

-- ============================================================================
-- 9. RPC KUIS KILAT 30 DETIK: MULAI, JAWAB & LAPORKAN SOAL
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_quest_start_daily_quiz()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_nisn text;
  v_cfg public.quest_settings%ROWTYPE;
  v_now_wib timestamp := (now() AT TIME ZONE 'Asia/Jakarta');
  v_today date := v_now_wib::date;
  v_now_time time := v_now_wib::time;
  v_ta_id uuid;
  v_kelas text := '';
  v_tingkat text := 'ALL';
  v_existing public.quest_quiz_attempts%ROWTYPE;
  v_q public.quest_quiz_questions%ROWTYPE;
  v_expires timestamptz;
  v_new_id uuid;
BEGIN
  v_nisn := public.fn_get_verified_student_nisn();
  IF v_nisn IS NULL OR v_nisn = '' THEN
    RAISE EXCEPTION 'Hanya akun Siswa yang dapat mengerjakan Kuis Kilat.';
  END IF;

  SELECT * INTO v_cfg FROM public.quest_settings WHERE id = 1;
  IF NOT COALESCE(v_cfg.is_enabled, true) OR NOT COALESCE(v_cfg.quiz_enabled, true) THEN
    RAISE EXCEPTION 'Kuis Kilat sedang dinonaktifkan oleh sekolah.';
  END IF;

  -- Cek apakah hari ini sudah punya attempt
  SELECT * INTO v_existing
  FROM public.quest_quiz_attempts qa
  WHERE btrim(qa.nisn) = v_nisn AND qa.tanggal = v_today
  LIMIT 1;

  IF FOUND THEN
    IF v_existing.status = 'ongoing' AND now() <= v_existing.expires_at THEN
      RETURN jsonb_build_object(
        'attempt_id', v_existing.id,
        'question_id', v_existing.question_id,
        'tema', v_existing.tema,
        'pertanyaan', v_existing.pertanyaan_snapshot,
        'opsi', v_existing.opsi_snapshot,
        'started_at', v_existing.started_at,
        'expires_at', v_existing.expires_at,
        'duration_sec', v_cfg.quiz_duration_sec,
        'remaining_sec', GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (v_existing.expires_at - now()))))::integer
      );
    ELSE
      RAISE EXCEPTION 'Kuis Kilat hari ini sudah dikerjakan atau waktu telah habis.';
    END IF;
  END IF;

  IF NOT public.fn_quest_is_effective_day(v_today) THEN
    RAISE EXCEPTION 'Hari ini bukan hari efektif sekolah, tidak ada Kuis Kilat.';
  END IF;

  IF v_now_time >= v_cfg.quiz_close_time THEN
    RAISE EXCEPTION 'Batas waktu Kuis Kilat hari ini (pukul % WIB) telah berakhir.', to_char(v_cfg.quiz_close_time, 'HH24:MI');
  END IF;

  -- Tentukan tingkat kelas siswa (7 / 8 / 9) agar soal sesuai jenjang
  SELECT id INTO v_ta_id FROM public.tahun_ajaran WHERE is_aktif = true ORDER BY created_at DESC LIMIT 1;
  SELECT COALESCE(e.kelas, '') INTO v_kelas
  FROM public.enrollment e
  WHERE btrim(e.nisn) = v_nisn AND (v_ta_id IS NULL OR e.tahun_ajaran_id = v_ta_id)
  LIMIT 1;

  IF substring(btrim(v_kelas) FROM '^[789]') IS NOT NULL THEN
    v_tingkat := substring(btrim(v_kelas) FROM '^[789]');
  END IF;

  -- Pilih 1 soal acak per siswa yang belum pernah muncul ke siswa ini dalam 60 hari terakhir
  SELECT * INTO v_q
  FROM public.quest_quiz_questions qq
  WHERE qq.is_active = true
    AND (qq.tingkat = 'ALL' OR qq.tingkat = v_tingkat)
    AND NOT EXISTS (
      SELECT 1 FROM public.quest_quiz_attempts prev
      WHERE btrim(prev.nisn) = v_nisn
        AND prev.question_id = qq.id
        AND prev.tanggal >= (v_today - 60)
    )
  ORDER BY random()
  LIMIT 1;

  -- Fallback jika bank soal sudah pernah dilalui semua dalam 60 hari
  IF NOT FOUND THEN
    SELECT * INTO v_q
    FROM public.quest_quiz_questions qq
    WHERE qq.is_active = true
      AND (qq.tingkat = 'ALL' OR qq.tingkat = v_tingkat)
    ORDER BY random()
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bank soal Kuis Kilat belum tersedia untuk tingkat Anda.';
  END IF;

  -- +3 detik toleransi latensi jaringan di sisi server (UI tetap menampilkan hitungan mundur tepat 30 detik)
  v_expires := now() + make_interval(secs => (COALESCE(v_cfg.quiz_duration_sec, 30) + 3));

  INSERT INTO public.quest_quiz_attempts (
    nisn,
    tanggal,
    question_id,
    tema,
    pertanyaan_snapshot,
    opsi_snapshot,
    started_at,
    expires_at,
    status
  ) VALUES (
    v_nisn,
    v_today,
    v_q.id,
    v_q.tema,
    v_q.pertanyaan,
    v_q.opsi,
    now(),
    v_expires,
    'ongoing'
  )
  RETURNING id INTO v_new_id;

  RETURN jsonb_build_object(
    'attempt_id', v_new_id,
    'question_id', v_q.id,
    'tema', v_q.tema,
    'pertanyaan', v_q.pertanyaan,
    'opsi', v_q.opsi,
    'started_at', now(),
    'expires_at', v_expires,
    'duration_sec', v_cfg.quiz_duration_sec,
    'remaining_sec', v_cfg.quiz_duration_sec
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_quest_start_daily_quiz() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_quest_start_daily_quiz() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_quest_submit_daily_quiz(p_jawaban text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_nisn text;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_ans text := UPPER(btrim(COALESCE(p_jawaban, '')));
  v_att public.quest_quiz_attempts%ROWTYPE;
  v_q public.quest_quiz_questions%ROWTYPE;
  v_is_timeout boolean := false;
  v_is_correct boolean := false;
  v_final_status text;
BEGIN
  v_nisn := public.fn_get_verified_student_nisn();
  IF v_nisn IS NULL OR v_nisn = '' THEN
    RAISE EXCEPTION 'Hanya akun Siswa yang dapat mengirim jawaban Kuis Kilat.';
  END IF;

  SELECT * INTO v_att
  FROM public.quest_quiz_attempts qa
  WHERE btrim(qa.nisn) = v_nisn AND qa.tanggal = v_today
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi Kuis Kilat hari ini tidak ditemukan.';
  END IF;

  SELECT * INTO v_q
  FROM public.quest_quiz_questions qq
  WHERE qq.id = v_att.question_id;

  IF v_att.status <> 'ongoing' THEN
    RETURN jsonb_build_object(
      'status', v_att.status,
      'is_correct', COALESCE(v_att.is_correct, false),
      'jawaban', v_att.jawaban,
      'jawaban_benar', v_q.jawaban_benar,
      'pembahasan', v_q.pembahasan
    );
  END IF;

  v_is_timeout := (now() > v_att.expires_at) OR (v_ans = '' OR v_ans = 'TIMEOUT');

  IF v_is_timeout THEN
    v_is_correct := false;
    v_final_status := 'timeout';
  ELSE
    IF v_ans NOT IN ('A', 'B', 'C', 'D') THEN
      RAISE EXCEPTION 'Pilihan jawaban tidak valid.';
    END IF;
    v_is_correct := (v_ans = UPPER(btrim(v_q.jawaban_benar)));
    v_final_status := CASE WHEN v_is_correct THEN 'correct' ELSE 'wrong' END;
  END IF;

  UPDATE public.quest_quiz_attempts
  SET jawaban = CASE WHEN v_is_timeout THEN NULL ELSE v_ans END,
      is_correct = v_is_correct,
      status = v_final_status,
      submitted_at = now()
  WHERE id = v_att.id;

  RETURN jsonb_build_object(
    'status', v_final_status,
    'is_correct', v_is_correct,
    'jawaban', CASE WHEN v_is_timeout THEN NULL ELSE v_ans END,
    'jawaban_benar', v_q.jawaban_benar,
    'pembahasan', v_q.pembahasan
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_quest_submit_daily_quiz(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_quest_submit_daily_quiz(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_quest_report_question(
  p_question_id uuid,
  p_alasan text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_nisn text;
  v_nama text := 'Siswa';
  v_kelas text := '-';
  v_ta_id uuid;
  v_clean text := btrim(COALESCE(p_alasan, ''));
BEGIN
  v_nisn := public.fn_get_verified_student_nisn();
  IF v_nisn IS NULL OR v_nisn = '' THEN
    RAISE EXCEPTION 'Hanya siswa yang dapat melaporkan soal.';
  END IF;

  IF p_question_id IS NULL OR char_length(v_clean) < 4 THEN
    RAISE EXCEPTION 'Mohon tulis alasan laporan minimal 4 karakter.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.quest_quiz_attempts qa
    WHERE btrim(qa.nisn) = v_nisn AND qa.question_id = p_question_id
  ) THEN
    RAISE EXCEPTION 'Anda hanya dapat melaporkan soal yang pernah Anda kerjakan.';
  END IF;

  SELECT id INTO v_ta_id FROM public.tahun_ajaran WHERE is_aktif = true ORDER BY created_at DESC LIMIT 1;
  SELECT COALESCE(nama_lengkap, 'Siswa') INTO v_nama FROM public.siswa_permanent WHERE btrim(nisn) = v_nisn LIMIT 1;
  SELECT COALESCE(kelas, '-') INTO v_kelas FROM public.enrollment WHERE btrim(nisn) = v_nisn AND (v_ta_id IS NULL OR tahun_ajaran_id = v_ta_id) LIMIT 1;

  INSERT INTO public.quest_quiz_reports (question_id, nisn, nama_siswa, kelas, alasan)
  VALUES (p_question_id, v_nisn, v_nama, v_kelas, left(v_clean, 450))
  ON CONFLICT (question_id, nisn) DO UPDATE
    SET alasan = EXCLUDED.alasan,
        status = 'open',
        created_at = now();

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_quest_report_question(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_quest_report_question(uuid, text) TO anon, authenticated, service_role;

-- ============================================================================
-- 10. RPC KLAIM MANUAL POIN (DENGAN VERIFIKASI ULANG SERVER & BATAS POIN ANTI-INFLASI)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_quest_claim_reward(
  p_quest_type text,
  p_quest_key text,
  p_period_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_nisn text;
  v_snap jsonb;
  v_cfg public.quest_settings%ROWTYPE;
  v_item jsonb := NULL;
  v_elem jsonb;
  v_poin integer;
  v_title text;
  v_earned_date date;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_week_monday date := date_trunc('week', v_today)::date;
  v_month_key text := to_char(v_today, 'YYYY-MM');
  v_weekly_used integer := 0;
  v_monthly_used integer := 0;
  v_ta_id uuid;
  v_sem integer;
  v_nama text;
  v_kelas text;
  v_pr_id uuid;
  v_claim_id uuid;
BEGIN
  v_nisn := public.fn_get_verified_student_nisn();
  IF v_nisn IS NULL OR v_nisn = '' THEN
    RAISE EXCEPTION 'Hanya akun Siswa pemilik tantangan yang dapat melakukan klaim poin.';
  END IF;

  -- Kunci advisory transaksi per NISN agar klik ganda paralel mustahil tembus
  PERFORM pg_advisory_xact_lock(hashtext('quest_claim_' || v_nisn));

  SELECT * INTO v_cfg FROM public.quest_settings WHERE id = 1;
  IF NOT COALESCE(v_cfg.is_enabled, true) THEN
    RAISE EXCEPTION 'Fitur Tantangan Harian sedang tidak aktif.';
  END IF;

  -- Cek apakah sudah pernah diklaim
  IF EXISTS (
    SELECT 1 FROM public.quest_claims qc
    WHERE btrim(qc.nisn) = v_nisn
      AND qc.quest_key = btrim(COALESCE(p_quest_key, ''))
      AND qc.period_key = btrim(COALESCE(p_period_key, ''))
      AND qc.status = 'claimed'
  ) THEN
    RAISE EXCEPTION 'Reward tantangan ini sudah pernah Anda klaim.';
  END IF;

  -- Hitung ulang snapshot kelayakan secara server-side (TIDAK PERNAH percaya angka poin dari klien!)
  v_snap := public.fn_quest_compute_student_snapshot(v_nisn, true);

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(v_snap->'claimable', '[]'::jsonb))
  LOOP
    IF (v_elem->>'quest_type') = btrim(COALESCE(p_quest_type, ''))
       AND (v_elem->>'quest_key') = btrim(COALESCE(p_quest_key, ''))
       AND (v_elem->>'period_key') = btrim(COALESCE(p_period_key, '')) THEN
      v_item := v_elem;
      EXIT;
    END IF;
  END LOOP;

  IF v_item IS NULL THEN
    RAISE EXCEPTION 'Tantangan belum memenuhi syarat, sudah diklaim, atau masa klaim telah kedaluwarsa.';
  END IF;

  v_poin := COALESCE((v_item->>'poin')::integer, 0);
  v_title := COALESCE(v_item->>'title', 'Tantangan Harian');
  v_earned_date := COALESCE((v_item->>'earned_date')::date, v_today);

  IF v_poin <= 0 THEN
    RAISE EXCEPTION 'Jumlah poin tantangan tidak valid.';
  END IF;

  -- Cek Batas Poin Mingguan & Bulanan (Anti-Inflasi Poin)
  SELECT COALESCE(SUM(qc.poin), 0)::integer INTO v_weekly_used
  FROM public.quest_claims qc
  WHERE btrim(qc.nisn) = v_nisn
    AND qc.status = 'claimed'
    AND (qc.claimed_at AT TIME ZONE 'Asia/Jakarta')::date >= v_week_monday;

  IF (v_weekly_used + v_poin) > COALESCE(v_cfg.weekly_point_cap, 10) THEN
    RAISE EXCEPTION 'Batas klaim poin tantangan minggu ini (% poin/minggu) telah tercapai. Silakan klaim pada minggu berikutnya selagi belum kedaluwarsa.', v_cfg.weekly_point_cap;
  END IF;

  SELECT COALESCE(SUM(qc.poin), 0)::integer INTO v_monthly_used
  FROM public.quest_claims qc
  WHERE btrim(qc.nisn) = v_nisn
    AND qc.status = 'claimed'
    AND to_char((qc.claimed_at AT TIME ZONE 'Asia/Jakarta')::date, 'YYYY-MM') = v_month_key;

  IF (v_monthly_used + v_poin) > COALESCE(v_cfg.monthly_point_cap, 30) THEN
    RAISE EXCEPTION 'Batas klaim poin tantangan bulan ini (% poin/bulan) telah tercapai.', v_cfg.monthly_point_cap;
  END IF;

  v_ta_id := NULLIF(v_snap->'student'->>'tahun_ajaran_id', '')::uuid;
  v_sem := COALESCE((v_snap->'student'->>'semester')::integer, 2);
  v_nama := COALESCE(v_snap->'student'->>'nama', 'Siswa');
  v_kelas := COALESCE(v_snap->'student'->>'kelas', '-');

  -- Pastikan baris student_points sudah tersedia SEBELUM insert point_records
  -- agar trigger trg_after_point_records_change langsung merekalkulasi total_poin tanpa selisih.
  IF v_ta_id IS NOT NULL THEN
    INSERT INTO public.student_points (nisn, tahun_ajaran_id, semester, poin_default, total_poin, updated_at)
    VALUES (v_nisn, v_ta_id, v_sem, 100, 100, now())
    ON CONFLICT (nisn, tahun_ajaran_id, semester) DO NOTHING;
  END IF;

  -- Catat poin positif resmi ke point_records
  INSERT INTO public.point_records (
    nisn,
    nama_siswa,
    kelas,
    tahun_ajaran_id,
    semester,
    catalog_id,
    kode_katalog,
    jenis,
    poin_diberikan,
    keterangan,
    dicatat_oleh,
    tanggal,
    created_at
  ) VALUES (
    v_nisn,
    v_nama,
    v_kelas,
    v_ta_id,
    v_sem,
    NULL,
    'QUEST',
    'Tantangan Harian: ' || v_title,
    v_poin,
    '[Tantangan Harian] Klaim mandiri siswa — ' || v_title,
    'Sistem Tantangan Harian',
    v_today,
    now()
  )
  RETURNING id INTO v_pr_id;

  INSERT INTO public.quest_claims (
    nisn,
    nama_siswa,
    kelas,
    tahun_ajaran_id,
    semester,
    quest_type,
    quest_key,
    period_key,
    earned_date,
    title,
    poin,
    point_record_id,
    status,
    claimed_at
  ) VALUES (
    v_nisn,
    v_nama,
    v_kelas,
    v_ta_id,
    v_sem,
    btrim(p_quest_type),
    btrim(p_quest_key),
    btrim(p_period_key),
    v_earned_date,
    v_title,
    v_poin,
    v_pr_id,
    'claimed',
    now()
  )
  RETURNING id INTO v_claim_id;

  RETURN jsonb_build_object(
    'success', true,
    'claim_id', v_claim_id,
    'point_record_id', v_pr_id,
    'poin_added', v_poin,
    'title', v_title
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_quest_claim_reward(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_quest_claim_reward(text, text, text) TO anon, authenticated, service_role;

-- ============================================================================
-- 11. RPC ADMIN: CABUT KLAIM POIN & SESUAIKAN STOK FREEZE SISWA
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_quest_admin_revoke_claim(
  p_claim_id uuid,
  p_reason text DEFAULT 'Dicabut oleh Administrator'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_claim public.quest_claims%ROWTYPE;
BEGIN
  IF NOT public.fn_is_authorized_staff() THEN
    RAISE EXCEPTION 'Akses ditolak: hanya Administrator/Staff yang berwenang mencabut klaim.';
  END IF;

  SELECT * INTO v_claim
  FROM public.quest_claims
  WHERE id = p_claim_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Data klaim tidak ditemukan.';
  END IF;

  IF v_claim.status = 'revoked' THEN
    RETURN jsonb_build_object('success', true, 'already_revoked', true);
  END IF;

  -- Hapus point_record terkait (trigger trg_after_point_records_change otomatis mengurangi student_points.total_poin!)
  IF v_claim.point_record_id IS NOT NULL THEN
    DELETE FROM public.point_records WHERE id = v_claim.point_record_id;
  END IF;

  UPDATE public.quest_claims
  SET status = 'revoked',
      revoked_at = now(),
      revoked_by = 'Administrator',
      revoke_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'Dicabut oleh Administrator')
  WHERE id = p_claim_id;

  RETURN jsonb_build_object('success', true, 'poin_revoked', v_claim.poin);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_quest_admin_revoke_claim(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_quest_admin_revoke_claim(uuid, text) TO anon, authenticated, service_role;

-- ============================================================================
-- 12. SEED BANK SOAL KUIS KILAT TERVERIFIKASI (120 SOAL: 4 TEMA x BERBAGAI JENJANG)
-- ============================================================================
INSERT INTO public.quest_quiz_questions (seed_code, tema, tingkat, pertanyaan, opsi, jawaban_benar, pembahasan)
VALUES
  -- ========================= TEMA 1: PENGETAHUAN UMUM (30 SOAL) =========================
  ('Q-UM-001', 'umum', 'ALL', 'Kota di Indonesia yang dijuluki sebagai Kota Pelajar adalah...', '[{"id":"A","text":"Bandung"},{"id":"B","text":"Yogyakarta"},{"id":"C","text":"Malang"},{"id":"D","text":"Surabaya"}]'::jsonb, 'B', 'Yogyakarta dikenal sebagai Kota Pelajar karena banyaknya pusat pendidikan dan perguruan tinggi bersejarah.'),
  ('Q-UM-002', 'umum', 'ALL', 'Planet terbesar dalam tata surya kita adalah...', '[{"id":"A","text":"Saturnus"},{"id":"B","text":"Neptunus"},{"id":"C","text":"Jupiter"},{"id":"D","text":"Bumi"}]'::jsonb, 'C', 'Jupiter merupakan planet terbesar di Tata Surya dengan diameter sekitar 11 kali diameter Bumi.'),
  ('Q-UM-003', 'umum', 'ALL', 'Lagu kebangsaan Indonesia Raya diciptakan oleh...', '[{"id":"A","text":"Ismail Marzuki"},{"id":"B","text":"C. Simanjuntak"},{"id":"C","text":"Ibu Sud"},{"id":"D","text":"W.R. Supratman"}]'::jsonb, 'D', 'Wage Rudolf Supratman menciptakan dan memperdengarkan Indonesia Raya pada Kongres Pemuda II tahun 1928.'),
  ('Q-UM-004', 'umum', 'ALL', 'Gas yang paling banyak terkandung di atmosfer Bumi adalah...', '[{"id":"A","text":"Oksigen"},{"id":"B","text":"Nitrogen"},{"id":"C","text":"Karbon dioksida"},{"id":"D","text":"Argon"}]'::jsonb, 'B', 'Atmosfer Bumi tersusun atas sekitar 78% gas Nitrogen dan 21% gas Oksigen.'),
  ('Q-UM-005', 'umum', 'ALL', 'Selat yang memisahkan Pulau Jawa dan Pulau Sumatera adalah...', '[{"id":"A","text":"Selat Bali"},{"id":"B","text":"Selat Sunda"},{"id":"C","text":"Selat Malaka"},{"id":"D","text":"Selat Makassar"}]'::jsonb, 'B', 'Selat Sunda menghubungkan Laut Jawa dengan Samudra Hindia serta memisahkan Pulau Jawa dan Sumatera.'),
  ('Q-UM-006', 'umum', 'ALL', 'Alat untuk mengukur tekanan udara disebut...', '[{"id":"A","text":"Termometer"},{"id":"B","text":"Higrometer"},{"id":"C","text":"Barometer"},{"id":"D","text":"Anemometer"}]'::jsonb, 'C', 'Barometer mengukur tekanan udara, sedangkan anemometer mengukur kecepatan angin dan higrometer kelembapan.'),
  ('Q-UM-007', 'umum', 'ALL', 'Tanggal diperingatinya Hari Pendidikan Nasional di Indonesia adalah...', '[{"id":"A","text":"2 Mei"},{"id":"B","text":"20 Mei"},{"id":"C","text":"1 Juni"},{"id":"D","text":"28 Oktober"}]'::jsonb, 'A', '2 Mei diperingati sebagai Hari Pendidikan Nasional bertepatan dengan hari lahir Ki Hadjar Dewantara.'),
  ('Q-UM-008', 'umum', 'ALL', 'Danau vulkanik terbesar di Indonesia dan Asia Tenggara adalah...', '[{"id":"A","text":"Danau Singkarak"},{"id":"B","text":"Danau Poso"},{"id":"C","text":"Danau Toba"},{"id":"D","text":"Danau Sentani"}]'::jsonb, 'C', 'Danau Toba di Sumatera Utara merupakan danau kawah vulkanik terbesar di dunia.'),
  ('Q-UM-009', 'umum', 'ALL', 'Bagian sel tumbuhan yang berfungsi sebagai tempat berlangsungnya fotosintesis adalah...', '[{"id":"A","text":"Mitokondria"},{"id":"B","text":"Kloroplas"},{"id":"C","text":"Ribosom"},{"id":"D","text":"Lisosom"}]'::jsonb, 'B', 'Kloroplas mengandung klorofil yang menangkap energi cahaya matahari untuk proses fotosintesis.'),
  ('Q-UM-010', 'umum', 'ALL', 'Benua terkecil di dunia berdasarkan luas daratannya adalah...', '[{"id":"A","text":"Eropa"},{"id":"B","text":"Antartika"},{"id":"C","text":"Australia"},{"id":"D","text":"Amerika Selatan"}]'::jsonb, 'C', 'Benua Australia memiliki luas daratan paling kecil dibandingkan benua lainnya.'),
  ('Q-UM-011', 'umum', '7', 'Garis khayal yang membelah Bumi menjadi belahan Bumi Utara dan Selatan disebut...', '[{"id":"A","text":"Garis Bujur"},{"id":"B","text":"Khatulistiwa (Ekuator)"},{"id":"C","text":"Garis Internasional"},{"id":"D","text":"Garis Balik"}]'::jsonb, 'B', 'Garis Khatulistiwa atau Ekuator berada pada lintang 0 derajat.'),
  ('Q-UM-012', 'umum', '7', 'Perubahan wujud benda padat menjadi gas secara langsung disebut...', '[{"id":"A","text":"Mencair"},{"id":"B","text":"Mengembun"},{"id":"C","text":"Menyublim"},{"id":"D","text":"Mengkristal"}]'::jsonb, 'C', 'Menyublim adalah perubahan wujud padat langsung menjadi gas, contohnya kapur barus.'),
  ('Q-UM-013', 'umum', '7', 'Candi Borobudur yang bercorak Buddha terletak di Provinsi...', '[{"id":"A","text":"DI Yogyakarta"},{"id":"B","text":"Jawa Tengah"},{"id":"C","text":"Jawa Timur"},{"id":"D","text":"Jawa Barat"}]'::jsonb, 'B', 'Candi Borobudur berada di Kabupaten Magelang, Provinsi Jawa Tengah.'),
  ('Q-UM-014', 'umum', '8', 'Organisasi kerja sama negara-negara kawasan Asia Tenggara (ASEAN) didirikan pada tahun...', '[{"id":"A","text":"1955"},{"id":"B","text":"1967"},{"id":"C","text":"1971"},{"id":"D","text":"1945"}]'::jsonb, 'B', 'ASEAN didirikan melalui Deklarasi Bangkok pada 8 Agustus 1967.'),
  ('Q-UM-015', 'umum', '8', 'Pembuluh darah yang membawa darah kaya oksigen keluar dari jantung ke seluruh tubuh adalah...', '[{"id":"A","text":"Vena"},{"id":"B","text":"Arteri (Nadi)"},{"id":"C","text":"Vena pulmonalis"},{"id":"D","text":"Kapiler limfa"}]'::jsonb, 'B', 'Pembuluh arteri (khususnya aorta) memompa darah bersih kaya oksigen dari bilik kiri jantung ke seluruh tubuh.'),
  ('Q-UM-016', 'umum', '8', 'Bunyi tidak dapat merambat pada ruang...', '[{"id":"A","text":"Udara dingin"},{"id":"B","text":"Air laut"},{"id":"C","text":"Hampa udara (vakum)"},{"id":"D","text":"Besi padat"}]'::jsonb, 'C', 'Gelombang bunyi adalah gelombang mekanik yang membutuhkan medium untuk merambat.'),
  ('Q-UM-017', 'umum', '9', 'BPUPKI dibentuk untuk mempersiapkan kemerdekaan Indonesia, diketuai oleh...', '[{"id":"A","text":"Ir. Soekarno"},{"id":"B","text":"Drs. Moh. Hatta"},{"id":"C","text":"Dr. K.R.T. Radjiman Wedyodiningrat"},{"id":"D","text":"Mr. Soepomo"}]'::jsonb, 'C', 'Dr. K.R.T. Radjiman Wedyodiningrat menjabat sebagai Ketua BPUPKI, sedangkan Ir. Soekarno menjabat Ketua PPKI.'),
  ('Q-UM-018', 'umum', '9', 'Satuan kuat arus listrik dalam Sistem Internasional (SI) adalah...', '[{"id":"A","text":"Volt"},{"id":"B","text":"Ohm"},{"id":"C","text":"Watt"},{"id":"D","text":"Ampere"}]'::jsonb, 'D', 'Ampere mengukur kuat arus listrik, Volt tegangan, Ohm hambatan, dan Watt daya listrik.'),
  ('Q-UM-019', 'umum', '9', 'Pembelahan sel yang menghasilkan sel anakan dengan jumlah kromosom separuh dari induknya disebut...', '[{"id":"A","text":"Mitosis"},{"id":"B","text":"Meiosis"},{"id":"C","text":"Amitosis"},{"id":"D","text":"Fragmentasi"}]'::jsonb, 'B', 'Meiosis terjadi pada pembentukan sel kelamin (gamet) dan mereduksi jumlah kromosom menjadi separuh (haploid).'),
  ('Q-UM-020', 'umum', 'ALL', 'Mata uang resmi negara Jepang adalah...', '[{"id":"A","text":"Won"},{"id":"B","text":"Yuan"},{"id":"C","text":"Yen"},{"id":"D","text":"Baht"}]'::jsonb, 'C', 'Mata uang Jepang adalah Yen, Korea Selatan Won, Tiongkok Yuan, dan Thailand Baht.'),
  ('Q-UM-021', 'umum', 'ALL', 'Rumah adat Tongkonan berasal dari daerah...', '[{"id":"A","text":"Sumatera Barat"},{"id":"B","text":"Sulawesi Selatan (Toraja)"},{"id":"C","text":"Kalimantan Timur"},{"id":"D","text":"Papua"}]'::jsonb, 'B', 'Tongkonan adalah rumah adat masyarakat Toraja di Provinsi Sulawesi Selatan.'),
  ('Q-UM-022', 'umum', 'ALL', 'Vitamin yang berperan penting dalam proses pembekuan darah ketika luka adalah...', '[{"id":"A","text":"Vitamin A"},{"id":"B","text":"Vitamin C"},{"id":"C","text":"Vitamin D"},{"id":"D","text":"Vitamin K"}]'::jsonb, 'D', 'Vitamin K membantu pembentukan protrombin yang penting bagi pembekuan darah.'),
  ('Q-UM-023', 'umum', 'ALL', 'Samudra terluas di permukaan Bumi adalah...', '[{"id":"A","text":"Samudra Hindia"},{"id":"B","text":"Samudra Atlantik"},{"id":"C","text":"Samudra Pasifik"},{"id":"D","text":"Samudra Arktik"}]'::jsonb, 'C', 'Samudra Pasifik mencakup sekitar sepertiga dari total luas permukaan Bumi.'),
  ('Q-UM-024', 'umum', 'ALL', 'Alat musik tradisional Sasando yang dipetik berasal dari Provinsi...', '[{"id":"A","text":"Maluku"},{"id":"B","text":"Nusa Tenggara Timur"},{"id":"C","text":"Bali"},{"id":"D","text":"Sulawesi Utara"}]'::jsonb, 'B', 'Sasando berasal dari Pulau Rote, Provinsi Nusa Tenggara Timur (NTT).'),
  ('Q-UM-025', 'umum', 'ALL', 'Lambang unsur kimia untuk Emas adalah...', '[{"id":"A","text":"Ag"},{"id":"B","text":"Fe"},{"id":"C","text":"Au"},{"id":"D","text":"Cu"}]'::jsonb, 'C', 'Au berasal dari kata Latin Aurum (emas), sedangkan Ag adalah perak (Argentum).'),
  ('Q-UM-026', 'umum', 'ALL', ' Zona waktu di Indonesia terbagi menjadi tiga, yaitu...', '[{"id":"A","text":"WIB, WITA, WIT"},{"id":"B","text":"WIB, WIM, WIT"},{"id":"C","text":"WIB, WITU, WITA"},{"id":"D","text":"WITA, WIT, WIS"}]'::jsonb, 'A', 'Indonesia memiliki Waktu Indonesia Barat (UTC+7), Tengah (UTC+8), dan Timur (UTC+9).'),
  ('Q-UM-027', 'umum', 'ALL', 'Sumpah Pemuda diikrarkan pada tanggal...', '[{"id":"A","text":"17 Agustus 1945"},{"id":"B","text":"20 Mei 1908"},{"id":"C","text":"28 Oktober 1928"},{"id":"D","text":"10 November 1945"}]'::jsonb, 'C', 'Sumpah Pemuda dibacakan pada tanggal 28 Oktober 1928 di Batavia (Jakarta).'),
  ('Q-UM-028', 'umum', 'ALL', 'Lapisan atmosfer yang melindungi Bumi dari radiasi sinar ultraviolet berlebih adalah lapisan...', '[{"id":"A","text":"Ozon"},{"id":"B","text":"Hidrogen"},{"id":"C","text":"Metana"},{"id":"D","text":"Helium"}]'::jsonb, 'A', 'Lapisan ozon (O3) di stratosfer menyerap sebagian besar radiasi ultraviolet berbahaya dari Matahari.'),
  ('Q-UM-029', 'umum', 'ALL', 'Hewan mamalia berikut yang berkembang biak dengan cara bertelur (ovipar) adalah...', '[{"id":"A","text":"Lumba-lumba"},{"id":"B","text":"Kelelawar"},{"id":"C","text":"Platipus"},{"id":"D","text":"Paus biru"}]'::jsonb, 'C', 'Platipus dan ekidna adalah mamalia monotremata yang bertelur namun tetap menyusui anaknya.'),
  ('Q-UM-030', 'umum', 'ALL', 'Semboyan Bhinneka Tunggal Ika diambil dari kitab Sutasoma karangan...', '[{"id":"A","text":"Mpu Prapanca"},{"id":"B","text":"Mpu Tantular"},{"id":"C","text":"Mpu Gandring"},{"id":"D","text":"Mpu Kanwa"}]'::jsonb, 'B', 'Kitab Sutasoma ditulis oleh Mpu Tantular pada masa Kerajaan Majapahit.'),

  -- ========================= TEMA 2: LOGIKA & HITUNG CEPAT (30 SOAL) =========================
  ('Q-LG-001', 'logika', 'ALL', 'Hasil dari 15 × 6 − 25 adalah...', '[{"id":"A","text":"55"},{"id":"B","text":"65"},{"id":"C","text":"75"},{"id":"D","text":"60"}]'::jsonb, 'B', '15 × 6 = 90, kemudian 90 − 25 = 65.'),
  ('Q-LG-002', 'logika', 'ALL', 'Lanjutkan pola bilangan berikut: 3, 6, 12, 24, ...', '[{"id":"A","text":"36"},{"id":"B","text":"42"},{"id":"C","text":"48"},{"id":"D","text":"54"}]'::jsonb, 'C', 'Setiap suku dikalikan 2: 24 × 2 = 48.'),
  ('Q-LG-003', 'logika', 'ALL', '25% dari 240 adalah...', '[{"id":"A","text":"50"},{"id":"B","text":"60"},{"id":"C","text":"70"},{"id":"D","text":"80"}]'::jsonb, 'B', '25% sama dengan seperempat (1/4). 240 ÷ 4 = 60.'),
  ('Q-LG-004', 'logika', 'ALL', 'Sebuah buku seharga Rp40.000 mendapat diskon 15%. Harga setelah diskon adalah...', '[{"id":"A","text":"Rp32.000"},{"id":"B","text":"Rp34.000"},{"id":"C","text":"Rp35.000"},{"id":"D","text":"Rp36.000"}]'::jsonb, 'B', 'Diskon 15% × 40.000 = Rp6.000. Harga bayar = 40.000 − 6.000 = Rp34.000.'),
  ('Q-LG-005', 'logika', 'ALL', 'Jika 3x + 7 = 22, maka nilai x adalah...', '[{"id":"A","text":"4"},{"id":"B","text":"5"},{"id":"C","text":"6"},{"id":"D","text":"7"}]'::jsonb, 'B', '3x = 22 − 7 = 15, sehingga x = 15 ÷ 3 = 5.'),
  ('Q-LG-006', 'logika', 'ALL', 'Lanjutkan pola bilangan berikut: 2, 5, 10, 17, 26, ...', '[{"id":"A","text":"35"},{"id":"B","text":"37"},{"id":"C","text":"39"},{"id":"D","text":"41"}]'::jsonb, 'B', 'Selisih antar suku bertambah bilangan ganjil (+3, +5, +7, +9, +11): 26 + 11 = 37.'),
  ('Q-LG-007', 'logika', 'ALL', 'Sebuah persegi memiliki keliling 36 cm. Luas persegi tersebut adalah...', '[{"id":"A","text":"64 cm²"},{"id":"B","text":"72 cm²"},{"id":"C","text":"81 cm²"},{"id":"D","text":"144 cm²"}]'::jsonb, 'C', 'Panjang sisi = 36 ÷ 4 = 9 cm. Luas = 9 × 9 = 81 cm².'),
  ('Q-LG-008', 'logika', 'ALL', 'Jika hari ini adalah hari Rabu, maka 10 hari lagi adalah hari...', '[{"id":"A","text":"Jumat"},{"id":"B","text":"Sabtu"},{"id":"C","text":"Minggu"},{"id":"D","text":"Senin"}]'::jsonb, 'B', '10 dibagi 7 bersisa 3 hari. 3 hari setelah Rabu adalah Sabtu.'),
  ('Q-LG-009', 'logika', 'ALL', 'Rata-rata dari lima bilangan: 70, 80, 85, 90, dan 75 adalah...', '[{"id":"A","text":"78"},{"id":"B","text":"80"},{"id":"C","text":"82"},{"id":"D","text":"85"}]'::jsonb, 'B', 'Jumlah kelima bilangan = 400. Rata-rata = 400 ÷ 5 = 80.'),
  ('Q-LG-010', 'logika', 'ALL', 'Hasil dari 144 ÷ 12 + 8 × 3 adalah...', '[{"id":"A","text":"36"},{"id":"B","text":"60"},{"id":"C","text":"32"},{"id":"D","text":"40"}]'::jsonb, 'A', 'Kerjakan pembagian dan perkalian lebih dulu: (144 ÷ 12) + (8 × 3) = 12 + 24 = 36.'),
  ('Q-LG-011', 'logika', '7', 'Hasil dari (−18) + 30 − (−5) adalah...', '[{"id":"A","text":"7"},{"id":"B","text":"12"},{"id":"C","text":"17"},{"id":"D","text":"23"}]'::jsonb, 'C', '(−18) + 30 = 12, kemudian 12 − (−5) = 12 + 5 = 17.'),
  ('Q-LG-012', 'logika', '7', 'FPB (Faktor Persekutuan Terbesar) dari 24 dan 36 adalah...', '[{"id":"A","text":"6"},{"id":"B","text":"8"},{"id":"C","text":"12"},{"id":"D","text":"18"}]'::jsonb, 'C', '24 = 12 × 2 dan 36 = 12 × 3, sehingga FPB-nya adalah 12.'),
  ('Q-LG-013', 'logika', '7', 'Perbandingan kelereng Andi dan Budi adalah 2 : 3. Jika jumlah kelereng mereka 45 butir, kelereng Budi adalah...', '[{"id":"A","text":"18 butir"},{"id":"B","text":"24 butir"},{"id":"C","text":"27 butir"},{"id":"D","text":"30 butir"}]'::jsonb, 'C', 'Bagian Budi = (3 / 5) × 45 = 27 butir.'),
  ('Q-LG-014', 'logika', '8', 'Panjang sisi siku-siku sebuah segitiga adalah 6 cm dan 8 cm. Panjang sisi miringnya adalah...', '[{"id":"A","text":"9 cm"},{"id":"B","text":"10 cm"},{"id":"C","text":"12 cm"},{"id":"D","text":"14 cm"}]'::jsonb, 'B', 'Teorema Pythagoras: √(6² + 8²) = √(36 + 64) = √100 = 10 cm.'),
  ('Q-LG-015', 'logika', '8', 'Gradien garis dengan persamaan y = 4x − 9 adalah...', '[{"id":"A","text":"−9"},{"id":"B","text":"−4"},{"id":"C","text":"4"},{"id":"D","text":"9"}]'::jsonb, 'C', 'Pada bentuk y = mx + c, gradien garis adalah koefisien x yaitu m = 4.'),
  ('Q-LG-016', 'logika', '8', 'Sebuah dadu bersisi enam dilempar satu kali. Peluang muncul mata dadu bilangan genap adalah...', '[{"id":"A","text":"1/6"},{"id":"B","text":"1/3"},{"id":"C","text":"1/2"},{"id":"D","text":"2/3"}]'::jsonb, 'C', 'Mata dadu genap ada 3 (2, 4, 6) dari total 6 kemungkinan: 3/6 = 1/2.'),
  ('Q-LG-017', 'logika', '9', 'Nilai dari 2³ × 2² adalah...', '[{"id":"A","text":"16"},{"id":"B","text":"32"},{"id":"C","text":"64"},{"id":"D","text":"24"}]'::jsonb, 'B', '2³ × 2² = 2^(3+2) = 2⁵ = 32.'),
  ('Q-LG-018', 'logika', '9', 'Hasil dari √81 + √64 adalah...', '[{"id":"A","text":"15"},{"id":"B","text":"16"},{"id":"C","text":"17"},{"id":"D","text":"18"}]'::jsonb, 'C', '√81 = 9 dan √64 = 8, sehingga 9 + 8 = 17.'),
  ('Q-LG-019', 'logika', '9', 'Salah satu akar persamaan kuadrat x² − 5x + 6 = 0 adalah...', '[{"id":"A","text":"−2"},{"id":"B","text":"1"},{"id":"C","text":"3"},{"id":"D","text":"6"}]'::jsonb, 'C', '(x − 2)(x − 3) = 0, sehingga akar-akarnya adalah x = 2 atau x = 3.'),
  ('Q-LG-020', 'logika', 'ALL', 'Semua siswa kelas 8 memakai dasi. Raka adalah siswa kelas 8. Kesimpulan yang tepat adalah...', '[{"id":"A","text":"Raka tidak memakai topi"},{"id":"B","text":"Raka memakai dasi"},{"id":"C","text":"Semua yang berdasi adalah Raka"},{"id":"D","text":"Raka ketua kelas 8"}]'::jsonb, 'B', 'Berdasarkan silogisme deduktif, karena semua siswa kelas 8 memakai dasi, Raka pasti memakai dasi.'),
  ('Q-LG-021', 'logika', 'ALL', 'Sebuah kereta berangkat pukul 06:15 dan tiba pukul 08:05. Lama perjalanan kereta tersebut adalah...', '[{"id":"A","text":"1 jam 40 menit"},{"id":"B","text":"1 jam 50 menit"},{"id":"C","text":"2 jam 5 menit"},{"id":"D","text":"2 jam 10 menit"}]'::jsonb, 'B', 'Dari 06:15 ke 08:00 adalah 1 jam 45 menit, ditambah 5 menit menjadi 1 jam 50 menit.'),
  ('Q-LG-022', 'logika', 'ALL', '3/4 + 1/2 sama dengan...', '[{"id":"A","text":"4/6"},{"id":"B","text":"1 1/4"},{"id":"C","text":"1 1/2"},{"id":"D","text":"5/8"}]'::jsonb, 'B', '3/4 + 2/4 = 5/4 = 1 1/4.'),
  ('Q-LG-023', 'logika', 'ALL', 'Mobil menempuh jarak 150 km dalam waktu 2,5 jam. Kecepatan rata-rata mobil tersebut adalah...', '[{"id":"A","text":"50 km/jam"},{"id":"B","text":"60 km/jam"},{"id":"C","text":"65 km/jam"},{"id":"D","text":"75 km/jam"}]'::jsonb, 'B', 'Kecepatan = Jarak ÷ Waktu = 150 ÷ 2,5 = 60 km/jam.'),
  ('Q-LG-024', 'logika', 'ALL', 'Dalam sebuah lomba lari, kamu berhasil menyalip peserta di posisi ke-2. Sekarang kamu berada di posisi...', '[{"id":"A","text":"Ke-1"},{"id":"B","text":"Ke-2"},{"id":"C","text":"Ke-3"},{"id":"D","text":"Ke-4"}]'::jsonb, 'B', 'Menyalip orang di posisi ke-2 membuatmu menempati posisi ke-2 (posisi ke-1 masih di depanmu).'),
  ('Q-LG-025', 'logika', 'ALL', 'Bilangan prima terkecil yang lebih besar dari 20 adalah...', '[{"id":"A","text":"21"},{"id":"B","text":"22"},{"id":"C","text":"23"},{"id":"D","text":"27"}]'::jsonb, 'C', '21 habis dibagi 3 dan 7, 22 genap, sedangkan 23 hanya habis dibagi 1 dan 23.'),
  ('Q-LG-026', 'logika', 'ALL', 'Besar jumlah ketiga sudut di dalam segitiga apa pun selalu...', '[{"id":"A","text":"90°"},{"id":"B","text":"180°"},{"id":"C","text":"270°"},{"id":"D","text":"360°"}]'::jsonb, 'B', 'Jumlah sudut dalam segitiga pada bidang datar selalu 180°.'),
  ('Q-LG-027', 'logika', 'ALL', 'Jika 5 buku tulis berharga Rp27.500, maka harga 2 buku tulis yang sama adalah...', '[{"id":"A","text":"Rp10.000"},{"id":"B","text":"Rp11.000"},{"id":"C","text":"Rp11.500"},{"id":"D","text":"Rp12.000"}]'::jsonb, 'B', 'Harga 1 buku = 27.500 ÷ 5 = Rp5.500. Harga 2 buku = 2 × 5.500 = Rp11.000.'),
  ('Q-LG-028', 'logika', 'ALL', '0,375 jika diubah menjadi pecahan paling sederhana adalah...', '[{"id":"A","text":"3/8"},{"id":"B","text":"3/4"},{"id":"C","text":"5/8"},{"id":"D","text":"2/5"}]'::jsonb, 'A', '375/1000 disederhanakan dengan membagi pembilang dan penyebut oleh 125 menjadi 3/8.'),
  ('Q-LG-029', 'logika', 'ALL', 'Lanjutkan pola huruf berikut: B, D, G, K, ...', '[{"id":"A","text":"N"},{"id":"B","text":"O"},{"id":"C","text":"P"},{"id":"D","text":"Q"}]'::jsonb, 'C', 'Urutan huruf ke-2, 4, 7, 11 (+2, +3, +4, lalu +5): 11 + 5 = 16 yaitu huruf P.'),
  ('Q-LG-030', 'logika', 'ALL', 'Volume sebuah kubus yang panjang rusuknya 5 cm adalah...', '[{"id":"A","text":"25 cm³"},{"id":"B","text":"75 cm³"},{"id":"C","text":"125 cm³"},{"id":"D","text":"150 cm³"}]'::jsonb, 'C', 'Volume kubus = s³ = 5 × 5 × 5 = 125 cm³.'),

  -- ========================= TEMA 3: BAHASA INGGRIS & KBBI (30 SOAL) =========================
  ('Q-BH-001', 'bahasa', 'ALL', 'Penulisan kata baku yang benar menurut KBBI adalah...', '[{"id":"A","text":"Apotik"},{"id":"B","text":"Apotek"},{"id":"C","text":"Apotiek"},{"id":"D","text":"Apoteik"}]'::jsonb, 'B', 'Menurut KBBI, bentuk baku adalah "apotek" (sejalan dengan kata "apoteker").'),
  ('Q-BH-002', 'bahasa', 'ALL', 'Manakah penulisan kata baku yang tepat di bawah ini?', '[{"id":"A","text":"Ijin"},{"id":"B","text":"Izin"},{"id":"C","text":"Idzin"},{"id":"D","text":"Ishin"}]'::jsonb, 'B', 'Bentuk baku dalam KBBI adalah "izin", bukan "ijin".'),
  ('Q-BH-003', 'bahasa', 'ALL', 'Penulisan kata baku yang benar untuk kegiatan berlatih adalah...', '[{"id":"A","text":"Praktek"},{"id":"B","text":"Praktik"},{"id":"C","text":"Peraktek"},{"id":"D","text":"Praktikkanlah-nya"}]'::jsonb, 'B', 'Bentuk baku dalam KBBI adalah "praktik", bukan "praktek".'),
  ('Q-BH-004', 'bahasa', 'ALL', 'Antonim (lawan kata) dari kata "Optimis" adalah...', '[{"id":"A","text":"Realistis"},{"id":"B","text":"Pesimis"},{"id":"C","text":"Dinamis"},{"id":"D","text":"Aktif"}]'::jsonb, 'B', 'Optimis berlawanan makna dengan pesimis.'),
  ('Q-BH-005', 'bahasa', 'ALL', 'Choose the correct verb: "She ___ to school before 06:40 every morning."', '[{"id":"A","text":"go"},{"id":"B","text":"going"},{"id":"C","text":"goes"},{"id":"D","text":"gone"}]'::jsonb, 'C', 'Simple Present Tense dengan subjek tunggal "She" menggunakan kata kerja berakhiran -es: "goes".'),
  ('Q-BH-006', 'bahasa', 'ALL', 'What is the opposite (antonym) of "Generous"?', '[{"id":"A","text":"Kind"},{"id":"B","text":"Stingy"},{"id":"C","text":"Brave"},{"id":"D","text":"Polite"}]'::jsonb, 'B', 'Generous berarti dermawan, lawan katanya adalah stingy (pelit/kikir).'),
  ('Q-BH-007', 'bahasa', 'ALL', 'Penulisan kata depan "di" yang BENAR terdapat pada kalimat...', '[{"id":"A","text":"Buku itu disimpan didalam tas."},{"id":"B","text":"Siswa berkumpul di lapangan sekolah."},{"id":"C","text":"Surat itu di tulis tangan."},{"id":"D","text":"PR sudah di kerjakan kemarin."}]'::jsonb, 'B', 'Kata depan penunjuk tempat ("di lapangan", "di dalam") ditulis terpisah, sedangkan awalan kata kerja pasif ("ditulis", "dikerjakan") ditulis serangkai.'),
  ('Q-BH-008', 'bahasa', 'ALL', 'Manakah kata baku yang tepat menurut KBBI?', '[{"id":"A","text":"Resiko"},{"id":"B","text":"Risiko"},{"id":"C","text":"Riziko"},{"id":"D","text":"Resikho"}]'::jsonb, 'B', 'Bentuk baku dalam KBBI adalah "risiko" (serapan dari risk).'),
  ('Q-BH-009', 'bahasa', 'ALL', 'Choose the correct past form: "Yesterday, the students ___ a science experiment."', '[{"id":"A","text":"do"},{"id":"B","text":"does"},{"id":"C","text":"did"},{"id":"D","text":"doing"}]'::jsonb, 'C', 'Keterangan waktu "Yesterday" menunjukkan Simple Past Tense sehingga menggunakan Verb 2 "did".'),
  ('Q-BH-010', 'bahasa', 'ALL', 'Peribahasa "Besar pasak daripada tiang" bermakna...', '[{"id":"A","text":"Rajin menabung sejak kecil"},{"id":"B","text":"Lebih besar pengeluaran daripada pendapatan"},{"id":"C","text":"Pekerjaan berat terasa ringan bila bersama"},{"id":"D","text":"Ilmu yang bermanfaat bagi sesama"}]'::jsonb, 'B', '"Besar pasak daripada tiang" berarti pengeluaran lebih besar daripada penghasilan.'),
  ('Q-BH-011', 'bahasa', '7', 'Choose the correct pronoun: "Rina has a new dictionary. ___ brings it to English class."', '[{"id":"A","text":"He"},{"id":"B","text":"She"},{"id":"C","text":"Her"},{"id":"D","text":"They"}]'::jsonb, 'B', 'Sebagai subjek kalimat untuk Rina (perempuan tunggal), kata ganti yang tepat adalah "She".'),
  ('Q-BH-012', 'bahasa', '7', 'Teks yang menggambarkan suatu objek, tempat, atau peristiwa secara rinci seolah pembaca melihat sendiri disebut teks...', '[{"id":"A","text":"Prosedur"},{"id":"B","text":"Deskripsi"},{"id":"C","text":"Eksposisi"},{"id":"D","text":"Argumentasi"}]'::jsonb, 'B', 'Teks deskripsi bertujuan menggambarkan objek secara konkret dan terperinci.'),
  ('Q-BH-013', 'bahasa', '7', '"There ___ twenty-eight students in our classroom."', '[{"id":"A","text":"is"},{"id":"B","text":"am"},{"id":"C","text":"are"},{"id":"D","text":"was"}]'::jsonb, 'C', 'Karena "twenty-eight students" berbentuk jamak (plural), gunakan "are".'),
  ('Q-BH-014', 'bahasa', '8', '"Look! It ___ heavily outside. Don''t forget your umbrella."', '[{"id":"A","text":"rain"},{"id":"B","text":"rains"},{"id":"C","text":"is raining"},{"id":"D","text":"rained"}]'::jsonb, 'C', 'Kata "Look!" menandakan kejadian sedang berlangsung sekarang (Present Continuous: is raining).'),
  ('Q-BH-015', 'bahasa', '8', 'Majas dalam kalimat "Angin pagi membelai lembut wajah para siswa di halaman sekolah" adalah...', '[{"id":"A","text":"Hiperbola"},{"id":"B","text":"Personifikasi"},{"id":"C","text":"Litotes"},{"id":"D","text":"Ironi"}]'::jsonb, 'B', 'Majas personifikasi memberikan sifat/perilaku manusia ("membelai") kepada benda tak bernyawa ("angin").'),
  ('Q-BH-016', 'bahasa', '8', 'Comparative form yang tepat: "A cheetah runs ___ than a horse."', '[{"id":"A","text":"fast"},{"id":"B","text":"faster"},{"id":"C","text":"fastest"},{"id":"D","text":"more fast"}]'::jsonb, 'B', 'Bentuk perbandingan (comparative) dari kata sifat pendek "fast" + "than" adalah "faster".'),
  ('Q-BH-017', 'bahasa', '9', '"The library books ___ returned by the students every Friday."', '[{"id":"A","text":"is"},{"id":"B","text":"are"},{"id":"C","text":"have"},{"id":"D","text":"was"}]'::jsonb, 'B', 'Kalimat pasif (Passive Voice) Present Tense dengan subjek jamak "books" memakai "are" + V3 ("returned").'),
  ('Q-BH-018', 'bahasa', '9', 'Unsur intrinsik cerita yang berkaitan dengan pesan moral yang ingin disampaikan pengarang disebut...', '[{"id":"A","text":"Alur"},{"id":"B","text":"Latar"},{"id":"C","text":"Amanat"},{"id":"D","text":"Sudut pandang"}]'::jsonb, 'C', 'Amanat adalah pesan atau pelajaran moral yang terkandung dalam karya sastra.'),
  ('Q-BH-019', 'bahasa', '9', '"I have studied at SMP Budi Mulia ___ two years."', '[{"id":"A","text":"since"},{"id":"B","text":"for"},{"id":"C","text":"from"},{"id":"D","text":"during"}]'::jsonb, 'B', 'Dalam Present Perfect Tense, durasi waktu ("two years") menggunakan "for", sedangkan titik awal waktu menggunakan "since".'),
  ('Q-BH-020', 'bahasa', 'ALL', 'Manakah penulisan kata baku yang benar menurut KBBI?', '[{"id":"A","text":"Aktifitas"},{"id":"B","text":"Aktivitas"},{"id":"C","text":"Aktipitas"},{"id":"D","text":"Aktifitaz"}]'::jsonb, 'B', 'Kata dasar "aktif" jika mendapat akhiran serapan "-itas" berubah menjadi "aktivitas".'),
  ('Q-BH-021', 'bahasa', 'ALL', 'Sinonim (persamaan makna) dari kata "Akurat" adalah...', '[{"id":"A","text":"Cepat"},{"id":"B","text":"Teliti / Tepat"},{"id":"C","text":"Kira-kira"},{"id":"D","text":"Rumit"}]'::jsonb, 'B', 'Akurat berarti teliti, saksama, cermat, dan tepat benar.'),
  ('Q-BH-022', 'bahasa', 'ALL', 'What does the English word "Diligent" mean in Indonesian?', '[{"id":"A","text":"Cerdas"},{"id":"B","text":"Rajin / Tekun"},{"id":"C","text":"Sabar"},{"id":"D","text":"Ramah"}]'::jsonb, 'B', '"Diligent" berarti rajin, tekun, dan bersungguh-sungguh.'),
  ('Q-BH-023', 'bahasa', 'ALL', 'Manakah penulisan kata baku untuk jadwal kegiatan berikut yang benar?', '[{"id":"A","text":"Jadual"},{"id":"B","text":"Jadwal"},{"id":"C","text":"Jaduwal"},{"id":"D","text":"Jatwal"}]'::jsonb, 'B', 'Bentuk baku dalam KBBI adalah "jadwal".'),
  ('Q-BH-024', 'bahasa', 'ALL', 'Choose the correct question word: "___ dictionary is this on the desk?" — "It is Kevin''s."', '[{"id":"A","text":"Who"},{"id":"B","text":"Whom"},{"id":"C","text":"Whose"},{"id":"D","text":"Which"}]'::jsonb, 'C', '"Whose" digunakan untuk menanyakan kepemilikan ("Milik siapa kamus ini?").'),
  ('Q-BH-025', 'bahasa', 'ALL', 'Kalimat yang menggunakan kata baku dengan tepat adalah...', '[{"id":"A","text":"Kami sedang menganalisa data."},{"id":"B","text":"Kami sedang menganalisis data."},{"id":"C","text":"Kami sedang menganalisir data."},{"id":"D","text":"Kami sedang analisa-kan data."}]'::jsonb, 'B', 'Kata baku menurut KBBI adalah "analisis" (menganalisis), bukan "analisa".'),
  ('Q-BH-026', 'bahasa', 'ALL', '"Please turn ___ the lights before leaving the classroom to save energy."', '[{"id":"A","text":"on"},{"id":"B","text":"up"},{"id":"C","text":"off"},{"id":"D","text":"in"}]'::jsonb, 'C', '"Turn off" berarti mematikan (lampu/perangkat listrik) untuk menghemat energi.'),
  ('Q-BH-027', 'bahasa', 'ALL', 'Ungkapan "Rendah hati" memiliki arti...', '[{"id":"A","text":"Penakut"},{"id":"B","text":"Tidak sombong"},{"id":"C","text":"Mudah menyerah"},{"id":"D","text":"Kurang percaya diri"}]'::jsonb, 'B', 'Rendah hati berarti tidak sombong atau angkuh (berbeda dengan rendah diri yang berarti minder).'),
  ('Q-BH-028', 'bahasa', 'ALL', 'Manakah penulisan kata baku untuk bukti pembayaran yang benar menurut KBBI?', '[{"id":"A","text":"Kwitansi"},{"id":"B","text":"Kuitansi"},{"id":"C","text":"Kuwitansi"},{"id":"D","text":"Kwietansi"}]'::jsonb, 'B', 'Penulisan baku di KBBI adalah "kuitansi".'),
  ('Q-BH-029', 'bahasa', 'ALL', 'Plural (bentuk jamak) yang benar dari kata bahasa Inggris "Child" adalah...', '[{"id":"A","text":"Childs"},{"id":"B","text":"Childrens"},{"id":"C","text":"Children"},{"id":"D","text":"Childes"}]'::jsonb, 'C', '"Child" memiliki bentuk jamak tidak beraturan (irregular plural) yaitu "Children".'),
  ('Q-BH-030', 'bahasa', 'ALL', 'Penulisan kata baku yang benar untuk napas manusia menurut KBBI adalah...', '[{"id":"A","text":"Nafas"},{"id":"B","text":"Napas"},{"id":"C","text":"Nafaz"},{"id":"D","text":"Napash"}]'::jsonb, 'B', 'Menurut KBBI, bentuk bakunya adalah "napas" (bernapas, pernapasan).'),

  -- ========================= TEMA 4: ETIKA, KARAKTER & BUDI MULIA (30 SOAL) =========================
  ('Q-BM-001', 'budimulia', 'ALL', 'Saat menemukan dompet atau barang berharga milik orang lain terjatuh di koridor sekolah, tindakan paling tepat adalah...', '[{"id":"A","text":"Menyimpannya di tas sampai ada yang bertanya"},{"id":"B","text":"Menyerahkannya segera kepada guru piket atau ruang TU/BK"},{"id":"C","text":"Membiarkannya saja agar tidak dituduh"},{"id":"D","text":"Mengunggah isinya ke media sosial pribadi"}]'::jsonb, 'B', 'Menyerahkan barang temuan ke guru piket/TU/BK menjaga keamanan barang dan membantu pemiliknya menemukannya kembali.'),
  ('Q-BM-002', 'budimulia', 'ALL', 'Mengapa membiasakan presensi dan tiba di sekolah sebelum pukul 06:40 WIB bermanfaat bagi diri sendiri?', '[{"id":"A","text":"Agar bisa menyalin PR teman di kelas"},{"id":"B","text":"Melatih manajemen waktu, ketenangan belajar, dan kedisiplinan"},{"id":"C","text":"Hanya supaya tidak ditegur petugas"},{"id":"D","text":"Agar boleh pulang lebih awal"}]'::jsonb, 'B', 'Datang lebih awal membuat pikiran tenang, siap mengikuti pelajaran pertama, dan membangun kebiasaan disiplin.'),
  ('Q-BM-003', 'budimulia', 'ALL', 'Ketika teman sedang menyampaikan pendapat di depan kelas namun pendapatnya berbeda denganmu, sikap terbaik adalah...', '[{"id":"A","text":"Memotong pembicaraannya langsung"},{"id":"B","text":"Menertawakannya bersama teman sebangku"},{"id":"C","text":"Mendengarkan hingga selesai lalu menanggapi dengan sopan"},{"id":"D","text":"Keluar kelas karena tidak setuju"}]'::jsonb, 'C', 'Menghargai lawan bicara hingga tuntas dan menyampaikan tanggapan secara santun adalah ciri pelajar berkarakter.'),
  ('Q-BM-004', 'budimulia', 'ALL', 'Apa tindakan yang bijak saat menerima informasi atau kabar mengejutkan di grup percakapan kelas?', '[{"id":"A","text":"Langsung meneruskannya ke semua grup lain"},{"id":"B","text":"Memeriksa kebenaran sumbernya terlebih dahulu sebelum membagikan"},{"id":"C","text":"Menambahkan komentar provokatif"},{"id":"D","text":"Membuat akun samaran untuk ikut menyebarkan"}]'::jsonb, 'B', 'Literasi digital menuntut kita melakukan verifikasi (saring sebelum sharing) agar tidak menyebarkan hoaks.'),
  ('Q-BM-005', 'budimulia', 'ALL', 'Saat bekerja dalam kelompok dan ada satu anggota yang belum memahami materi tugas, sikap yang baik adalah...', '[{"id":"A","text":"Menghapus namanya dari kelompok seketika"},{"id":"B","text":"Membantu menjelaskan bagian tugasnya dan bekerja sama"},{"id":"C","text":"Membiarkannya tidak bekerja sama sekali"},{"id":"D","text":"Memarahinya di depan kelas"}]'::jsonb, 'B', 'Kerja kelompok bertujuan saling menguatkan dan berkolaborasi agar seluruh anggota memahami materi.'),
  ('Q-BM-006', 'budimulia', 'ALL', 'Etika yang benar ketika hendak masuk ke ruang guru atau ruang kelas yang sedang ada guru di dalamnya adalah...', '[{"id":"A","text":"Langsung masuk tanpa berbicara"},{"id":"B","text":"Mengetuk pintu, memberi salam, dan menyampaikan keperluan dengan sopan"},{"id":"C","text":"Berteriak memanggil dari luar jendela"},{"id":"D","text":"Menyuruh teman lain mendorong pintu keras-keras"}]'::jsonb, 'B', 'Mengetuk pintu dan memberi salam menunjukkan rasa hormat dan sopan santun di lingkungan sekolah.'),
  ('Q-BM-007', 'budimulia', 'ALL', 'Jika kamu tidak sengaja merusak alat kebersihan kelas atau meminjam barang teman hingga rusak, sikap bertanggung jawab adalah...', '[{"id":"A","text":"Menyembunyikannya di pojok belakang kelas"},{"id":"B","text":"Mengakui dengan jujur, meminta maaf, dan berusaha memperbaiki/mengganti"},{"id":"C","text":"Menyalahkan kelas lain"},{"id":"D","text":"Pura-pura tidak tahu saat ditanya"}]'::jsonb, 'B', 'Kejujuran dan keberanian bertanggung jawab atas kesalahan jauh lebih mulia daripada menyembunyikannya.'),
  ('Q-BM-008', 'budimulia', 'ALL', 'Apa yang sebaiknya kamu lakukan jika melihat teman sekelas diolok-olok atau dirundung (bullying) baik langsung maupun di chat?', '[{"id":"A","text":"Ikut menertawakan agar dianggap kompak"},{"id":"B","text":"Merekam untuk dijadikan bahan candaan"},{"id":"C","text":"Tidak ikut merundung, mendampingi korban, dan melapor ke Wali Kelas/Guru BK"},{"id":"D","text":"Membalas pelaku dengan kekerasan fisik"}]'::jsonb, 'C', 'Menghentikan rantai perundungan, menguatkan teman, dan melapor ke guru/BK menciptakan sekolah yang aman bagi semua.'),
  ('Q-BM-009', 'budimulia', 'ALL', 'Menjaga kebersihan laci meja dan membuang sampah pada tempatnya merupakan tanggung jawab...', '[{"id":"A","text":"Petugas kebersihan sekolah saja"},{"id":"B","text":"Regu piket hari itu saja"},{"id":"C","text":"Seluruh warga kelas tanpa terkecuali"},{"id":"D","text":"Ketua kelas dan sekretaris saja"}]'::jsonb, 'C', 'Kebersihan ruang belajar adalah tanggung jawab bersama setiap siswa yang menggunakannya.'),
  ('Q-BM-010', 'budimulia', 'ALL', 'Ketika sedang mengerjakan ujian CBT atau ulangan harian dan soal terasa sulit, sikap berintegritas adalah...', '[{"id":"A","text":"Mencari celah membuka catatan tersembunyi"},{"id":"B","text":"Bertanya kode jawaban ke teman sebelah"},{"id":"C","text":"Mengerjakan semaksimal kemampuan sendiri dengan jujur"},{"id":"D","text":"Menyalin jawaban teman yang pintar"}]'::jsonb, 'C', 'Nilai dapat diperbaiki dengan belajar lebih giat, tetapi kejujuran dan integritas diri tidak ternilai harganya.'),
  ('Q-BM-011', 'budimulia', 'ALL', 'Manakah contoh penggunaan ponsel/gawai yang sehat dan produktif bagi pelajar SMP?', '[{"id":"A","text":"Bermain gim hingga larut malam di hari sekolah"},{"id":"B","text":"Mengecek jadwal tugas, belajar mandiri, dan membatasi waktu layar"},{"id":"C","text":"Memotret teman diam-diam untuk dijadikan stiker ejekan"},{"id":"D","text":"Membuka media sosial saat guru sedang menjelaskan"}]'::jsonb, 'B', 'Teknologi menjadi alat bantu hebat bila digunakan secara terukur untuk belajar dan mengatur jadwal.'),
  ('Q-BM-012', 'budimulia', 'ALL', 'Saat berpapasan dengan bapak/ibu guru, karyawan, atau petugas keamanan sekolah di pagi hari, kebiasaan baik yang patut dijaga adalah...', '[{"id":"A","text":"Menunduk sambil terus menatap layar HP"},{"id":"B","text":"Menyapa dengan senyum dan salam yang santun"},{"id":"C","text":"Berlari melewati tanpa menoleh"},{"id":"D","text":"Pura-pura tidak melihat"}]'::jsonb, 'B', 'Budaya Senyum, Salam, Sapa, Sopan, dan Santun (5S) mempererat suasana kekeluargaan di sekolah.'),
  ('Q-BM-013', 'budimulia', 'ALL', 'Apabila kamu berhalangan masuk sekolah karena sakit, langkah komunikasi yang tertib adalah...', '[{"id":"A","text":"Tidak memberi kabar sama sekali"},{"id":"B","text":"Meminta teman mengabsenkan hadir"},{"id":"C","text":"Orang tua/wali menginformasikan izin sakit secara resmi kepada Wali Kelas/sekolah"},{"id":"D","text":"Baru memberitahu sebulan kemudian"}]'::jsonb, 'C', 'Pemberitahuan resmi dari orang tua/wali kepada Wali Kelas memastikan data presensi tercatat akurat dan tertib.'),
  ('Q-BM-014', 'budimulia', 'ALL', 'Bagaimana cara terbaik mengelola uang saku atau tabungan siswa?', '[{"id":"A","text":"Menghabiskan seluruhnya di hari pertama"},{"id":"B","text":"Menyisihkan sebagian untuk ditabung sebelum membeli keinginan"},{"id":"C","text":"Meminjam uang teman setiap hari"},{"id":"D","text":"Membeli barang hanya karena ikut-ikutan tren"}]'::jsonb, 'B', 'Membiasakan menyisihkan tabungan sejak SMP melatih kemandirian finansial dan pengendalian diri.'),
  ('Q-BM-015', 'budimulia', 'ALL', 'Saat meminjam buku perpustakaan sekolah, kewajiban peminjam adalah...', '[{"id":"A","text":"Melipat dan mencoret halaman penting dengan spidol"},{"id":"B","text":"Menjaga keutuhan buku dan mengembalikannya tepat waktu"},{"id":"C","text":"Meminjamkannya lagi ke orang luar sekolah"},{"id":"D","text":"Menyimpannya sampai akhir tahun ajaran"}]'::jsonb, 'B', 'Fasilitas bersama harus dijaga dan dikembalikan tepat waktu agar siswa lain juga dapat memanfaatkannya.'),
  ('Q-BM-016', 'budimulia', 'ALL', 'Apa arti penting mengucapkan kata "Tolong", "Maaf", dan "Terima kasih" dalam keseharian?', '[{"id":"A","text":"Hanya formalitas untuk orang dewasa"},{"id":"B","text":"Wujud empati, penghargaan, dan kerendahan hati kepada sesama"},{"id":"C","text":"Tanda bahwa seseorang lemah"},{"id":"D","text":"Hanya perlu diucapkan kepada orang yang belum dikenal"}]'::jsonb, 'B', 'Tiga kata ajaib tersebut mencerminkan kematangan emosi dan rasa hormat kepada siapa pun.'),
  ('Q-BM-017', 'budimulia', 'ALL', 'Jika melihat keran air di toilet sekolah masih mengucur padahal tidak ada yang memakai, tindakan peduli lingkungan adalah...', '[{"id":"A","text":"Membiarkannya karena bukan kita yang menyalakan"},{"id":"B","text":"Segera menutup keran tersebut dengan rapat"},{"id":"C","text":"Menunggu petugas kebersihan lewat"},{"id":"D","text":"Membuat kerannya makin deras"}]'::jsonb, 'B', 'Kepedulian kecil seperti menutup keran air menghemat sumber daya dan menjaga fasilitas sekolah.'),
  ('Q-BM-018', 'budimulia', 'ALL', 'Ketika ada deadline tugas 2 hari lagi (H-2), strategi belajar yang paling efektif adalah...', '[{"id":"A","text":"Menunda hingga pukul 11 malam sebelum dikumpulkan"},{"id":"B","text":"Menyicil dan menyelesaikannya lebih awal agar sempat memeriksa ulang"},{"id":"C","text":"Menunggu foto jawaban teman besok pagi"},{"id":"D","text":"Mengabaikan pengingat tugas"}]'::jsonb, 'B', 'Menyelesaikan tugas sejak H-2 menghindarkan kepanikan, menjaga waktu tidur, dan menghasilkan karya terbaik.'),
  ('Q-BM-019', 'budimulia', 'ALL', 'Dalam keberagaman latar belakang teman di sekolah, sikap toleransi ditunjukkan dengan...', '[{"id":"A","text":"Hanya mau berteman dengan yang hobinya persis sama"},{"id":"B","text":"Saling menghormati perbedaan dan bekerja sama tanpa membeda-bedakan"},{"id":"C","text":"Memaksakan kebiasaan pribadi kepada semua teman"},{"id":"D","text":"Membuat kelompok eksklusif yang menolak teman lain"}]'::jsonb, 'B', 'Persatuan dan rasa saling menghargai di tengah keberagaman membuat lingkungan sekolah harmonis.'),
  ('Q-BM-020', 'budimulia', 'ALL', 'Mengapa tidur cukup (7–9 jam) di malam hari penting bagi siswa SMP?', '[{"id":"A","text":"Supaya tidak perlu belajar sama sekali"},{"id":"B","text":"Membantu daya ingat, konsentrasi belajar di pagi hari, dan kesehatan tubuh"},{"id":"C","text":"Agar bisa begadang di malam berikutnya"},{"id":"D","text":"Tidak berpengaruh apa-apa pada otak"}]'::jsonb, 'B', 'Tidur cukup membantu konsolidasi memori di otak dan menjaga fokus serta kebugaran saat sekolah pagi.'),
  ('Q-BM-021', 'budimulia', 'ALL', 'Saat mengikuti upacara bendera atau apel pagi di lapangan sekolah, sikap yang mencerminkan disiplin adalah...', '[{"id":"A","text":"Mengobrol pelan di barisan belakang"},{"id":"B","text":"Berdiri tegap, mengenakan atribut lengkap, dan mengikuti dengan khidmat"},{"id":"C","text":"Duduk di kantin sampai upacara selesai"},{"id":"D","text":"Memainkan ponsel di saku"}]'::jsonb, 'B', 'Sikap khidmat dan atribut lengkap saat upacara merupakan bentuk penghormatan dan kedisiplinan diri.'),
  ('Q-BM-022', 'budimulia', 'ALL', 'Apa yang sebaiknya dilakukan sebelum mengunggah foto yang menampilkan wajah teman ke media sosial?', '[{"id":"A","text":"Langsung unggah saja selama foto kita sendiri bagus"},{"id":"B","text":"Meminta izin teman yang ada di foto tersebut terlebih dahulu"},{"id":"C","text":"Memberi filter lucu tanpa sepengetahuannya"},{"id":"D","text":"Menandai semua orang agar ramai komentar"}]'::jsonb, 'B', 'Menghormati privasi dan meminta izin orang lain sebelum mengunggah fotonya adalah etika digital yang penting.'),
  ('Q-BM-023', 'budimulia', 'ALL', 'Jika nilaimu pada satu ulangan belum mencapai target yang diharapkan, respons bermental bertumbuh (growth mindset) adalah...', '[{"id":"A","text":"Menyalahkan soal yang dibuat guru"},{"id":"B","text":"Mengevaluasi bagian yang belum paham, bertanya, dan berlatih lebih baik"},{"id":"C","text":"Berhenti belajar mata pelajaran tersebut"},{"id":"D","text":"Menyembunyikan hasil ulangan selamanya"}]'::jsonb, 'B', 'Growth mindset melihat hasil yang belum maksimal sebagai umpan balik untuk memperbaiki cara belajar.'),
  ('Q-BM-024', 'budimulia', 'ALL', 'Ketika antre membeli makanan di kantin saat jam istirahat, budaya yang harus dijaga adalah...', '[{"id":"A","text":"Menyerobot dari samping karena lapar"},{"id":"B","text":"Antre sesuai urutan dengan tertib dan menyiapkan uang pembayaran"},{"id":"C","text":"Menitip ke sepuluh orang di barisan paling depan"},{"id":"D","text":"Mendorong barisan depan"}]'::jsonb, 'B', 'Tertib mengantre menunjukkan rasa adil dan menghargai hak orang lain yang datang lebih dahulu.'),
  ('Q-BM-025', 'budimulia', 'ALL', 'Manakah tindakan yang paling tepat saat kamu merasa kewalahan atau mengalami masalah di sekolah?', '[{"id":"A","text":"Memendamnya sendiri sambil membolos"},{"id":"B","text":"Melampiaskan kemarahan ke teman sekelas"},{"id":"C","text":"Berkomunikasi secara terbuka dengan orang tua, Wali Kelas, atau Konsultasi BK"},{"id":"D","text":"Menulis sindiran kasar di status media sosial"}]'::jsonb, 'C', 'Berdiskusi dengan orang tua, Wali Kelas, atau Guru BK membantu menemukan solusi yang sehat dan tepat.'),
  ('Q-BM-026', 'budimulia', 'ALL', 'Menjaga nama baik sekolah di luar lingkungan sekolah maupun di dunia maya adalah tanggung jawab...', '[{"id":"A","text":"Kepala sekolah dan guru saja"},{"id":"B","text":"Pengurus OSIS saja"},{"id":"C","text":"Seluruh warga sekolah termasuk setiap siswa"},{"id":"D","text":"Alumni saja"}]'::jsonb, 'C', 'Sikap santun setiap siswa di tempat umum maupun di ruang digital mencerminkan karakter almamaternya.'),
  ('Q-BM-027', 'budimulia', 'ALL', 'Saat guru sedang menjelaskan materi di depan kelas, cara belajar aktif yang baik adalah...', '[{"id":"A","text":"Menyimak dengan fokus, mencatat poin penting, dan bertanya bila belum jelas"},{"id":"B","text":"Mengerjakan PR pelajaran lain diam-diam"},{"id":"C","text":"Mengobrol tentang rencana sepulang sekolah"},{"id":"D","text":"Tidur dengan alasan semalam menonton film"}]'::jsonb, 'A', 'Menyimak aktif dan mencatat poin kunci membuat waktu belajar di rumah menjadi jauh lebih ringan.'),
  ('Q-BM-028', 'budimulia', 'ALL', 'Ketika kelasmu berhasil menjadi kelas dengan presensi paling lengkap hari ini, sikap terbaik adalah...', '[{"id":"A","text":"Mengejek kelas lain yang belum lengkap"},{"id":"B","text":"Bersyukur, saling menyemangati teman sekelas, dan mempertahankan konsistensi"},{"id":"C","text":"Besok sengaja datang terlambat karena hari ini sudah lengkap"},{"id":"D","text":"Menyalahkan teman yang sedang sakit"}]'::jsonb, 'B', 'Kekompakan positif dibangun dengan saling menyemangati secara sehat tanpa merendahkan kelas lain.'),
  ('Q-BM-029', 'budimulia', 'ALL', 'Kata sandi (password) akun eBudiMulia pribadi sebaiknya...', '[{"id":"A","text":"Dibagikan ke seluruh teman dekat"},{"id":"B","text":"Ditulis besar-besar di meja kelas"},{"id":"C","text":"Dijaga kerahasiaannya dan tidak dipinjamkan kepada orang lain"},{"id":"D","text":"Disamakan dengan nomor urut absen"}]'::jsonb, 'C', 'Menjaga kerahasiaan akun melindungi data pribadi, kejujuran presensi, dan keamanan ujianmu.'),
  ('Q-BM-030', 'budimulia', 'ALL', 'Tujuan utama dari poin positif pada Tantangan Harian eBudiMulia adalah...', '[{"id":"A","text":"Sekadar berburu angka tanpa peduli kebiasaan"},{"id":"B","text":"Membangun kebiasaan disiplin pagi, konsistensi belajar, dan wawasan setiap hari"},{"id":"C","text":"Membanding-bandingkan diri untuk merendahkan teman"},{"id":"D","text":"Menggantikan kewajiban mengerjakan tugas sekolah"}]'::jsonb, 'B', 'Tantangan Harian dirancang untuk menumbuhkan kebiasaan positif yang konsisten dan menyenangkan setiap hari.')
ON CONFLICT (seed_code) DO UPDATE
  SET tema = EXCLUDED.tema,
      tingkat = EXCLUDED.tingkat,
      pertanyaan = EXCLUDED.pertanyaan,
      opsi = EXCLUDED.opsi,
      jawaban_benar = EXCLUDED.jawaban_benar,
      pembahasan = EXCLUDED.pembahasan;

-- ============================================================================
-- 13. JADWAL OTOMATIS PENGINGAT PAGI PUKUL 06:00 WIB (23:00 UTC) VIA PG_CRON
--     Otomatis mewarisi Authorization Bearer dari job cron eBudiMulia yang sudah aktif
--     (mis. ebm-agenda-reminder-18wib) tanpa perlu menyimpan kunci rahasia di repositori.
-- ============================================================================
DO $cron$
DECLARE
  v_job_id bigint;
  v_existing_bearer text := NULL;
  v_sql_cmd text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN

    -- Ambil Bearer token dari cron job eBudiMulia yg sudah aktif bila tersedia
    BEGIN
      SELECT (regexp_match(command, 'Bearer\s+([A-Za-z0-9._\-]+)'))[1]
      INTO v_existing_bearer
      FROM cron.job
      WHERE command LIKE '%supabase.co/functions/v1/%'
        AND command LIKE '%Bearer %'
        AND command NOT LIKE '%<ISI_SERVICE_ROLE_KEY%'
      ORDER BY jobid DESC
      LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_existing_bearer := NULL;
    END;

    IF v_existing_bearer IS NULL OR v_existing_bearer = '' THEN
      v_existing_bearer := COALESCE(
        NULLIF(current_setting('app.settings.service_role_key', true), ''),
        '<ISI_SERVICE_ROLE_KEY_SUPABASE_ANDA>'
      );
    END IF;

    SELECT jobid INTO v_job_id
    FROM cron.job
    WHERE jobname = 'ebm_quest_morning_push_0600_wib'
    LIMIT 1;

    IF v_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_job_id);
    END IF;

    v_sql_cmd := format(
      $f$
      SELECT net.http_post(
        url := 'https://ftnmlsuwevctifxdqtkb.supabase.co/functions/v1/quest-morning-push',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', %L
        ),
        body := '{"source":"pg_cron"}'::jsonb
      );
      $f$,
      'Bearer ' || v_existing_bearer
    );

    -- 23:00 UTC = 06:00 WIB setiap pagi
    PERFORM cron.schedule(
      'ebm_quest_morning_push_0600_wib',
      '0 23 * * *',
      v_sql_cmd
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Lewati pendaftaran pg_cron otomatis: %', SQLERRM;
END;
$cron$;
