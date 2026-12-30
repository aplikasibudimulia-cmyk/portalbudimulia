-- ============================================================================
-- Backfill Riwayat "Buka Budi Mulia Space" ke public.bm_space_user_progress
-- ----------------------------------------------------------------------------
-- Mengisi kolom `opened_space_at`, `space_open_count`, dan `last_active_at`
-- bagi siswa yang sebelumnya sudah pernah memakai Budi Mulia Space lewat:
--   1. Check-in Mood Pagi       (public.siswa_mood_harian)
--   2. Kirim Ucapan Ulang Tahun (public.siswa_ucapan_ultah)
--   3. Atur Privasi Ultah       (public.siswa_zona_preferensi)
-- Aman dijalankan ulang (idempoten) & tidak akan menimpa data Wrapped terbaru.
-- ============================================================================

DO $$
DECLARE
  v_ta_key text;
BEGIN
  SELECT COALESCE(id::text, 'default')
  INTO v_ta_key
  FROM public.tahun_ajaran
  WHERE is_aktif = true
  ORDER BY created_at DESC NULLS LAST
  LIMIT 1;

  v_ta_key := COALESCE(NULLIF(btrim(v_ta_key), ''), 'default');

  WITH mood_agg AS (
    SELECT
      btrim(nisn) AS nisn,
      MIN(created_at) AS first_at,
      MAX(COALESCE(updated_at, created_at)) AS last_at,
      COUNT(*)::integer AS hits
    FROM public.siswa_mood_harian
    WHERE nisn IS NOT NULL AND btrim(nisn) <> ''
    GROUP BY btrim(nisn)
  ),
  wish_agg AS (
    SELECT
      btrim(sender_nisn) AS nisn,
      MIN(created_at) AS first_at,
      MAX(created_at) AS last_at,
      COUNT(*)::integer AS hits
    FROM public.siswa_ucapan_ultah
    WHERE sender_nisn IS NOT NULL AND btrim(sender_nisn) <> ''
    GROUP BY btrim(sender_nisn)
  ),
  pref_agg AS (
    SELECT
      btrim(nisn) AS nisn,
      MIN(updated_at) AS first_at,
      MAX(updated_at) AS last_at,
      1::integer AS hits
    FROM public.siswa_zona_preferensi
    WHERE nisn IS NOT NULL AND btrim(nisn) <> ''
    GROUP BY btrim(nisn)
  ),
  combined AS (
    SELECT nisn, first_at, last_at, hits FROM mood_agg
    UNION ALL
    SELECT nisn, first_at, last_at, hits FROM wish_agg
    UNION ALL
    SELECT nisn, first_at, last_at, hits FROM pref_agg
  ),
  per_student AS (
    SELECT
      nisn,
      MIN(first_at) AS first_opened,
      MAX(last_at) AS latest_active,
      GREATEST(1, SUM(hits)::integer) AS total_hits
    FROM combined
    GROUP BY nisn
  )
  INSERT INTO public.bm_space_user_progress (
    nisn,
    ta_key,
    opened_space_at,
    space_open_count,
    last_active_at
  )
  SELECT
    nisn,
    v_ta_key,
    COALESCE(first_opened, now()),
    total_hits,
    COALESCE(latest_active, now())
  FROM per_student
  ON CONFLICT (nisn, ta_key) DO UPDATE SET
    opened_space_at = LEAST(
      COALESCE(public.bm_space_user_progress.opened_space_at, EXCLUDED.opened_space_at),
      EXCLUDED.opened_space_at
    ),
    space_open_count = GREATEST(
      public.bm_space_user_progress.space_open_count,
      EXCLUDED.space_open_count
    ),
    last_active_at = GREATEST(
      public.bm_space_user_progress.last_active_at,
      EXCLUDED.last_active_at
    );
END $$;
