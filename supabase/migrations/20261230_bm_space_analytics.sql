-- ============================================================================
-- Fitur: Pelacakan Progres Pengguna Budi Mulia Space & eBudiMulia Wrapped
-- ----------------------------------------------------------------------------
-- Desain Super Hemat Egress & Storage:
-- - HANYA 1 baris per siswa per tahun ajaran (UPSERT atomik, bukan log ribuan baris)
-- - ~250 byte per pembaruan aktivitas (< 1,5 MB total per tahun untuk 450 siswa)
-- - RLS ketat: siswa hanya bisa mencatat miliknya via RPC terverifikasi,
--   Admin/Staff dapat membaca seluruh rekap progres siswa.
-- Aman dijalankan ulang (idempoten) di Supabase SQL Editor.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.bm_space_user_progress (
  nisn text NOT NULL,
  ta_key text NOT NULL DEFAULT 'default',
  opened_space_at timestamptz NULL,
  space_open_count integer NOT NULL DEFAULT 0 CHECK (space_open_count >= 0),
  opened_wrapped_at timestamptz NULL,
  wrapped_open_count integer NOT NULL DEFAULT 0 CHECK (wrapped_open_count >= 0),
  max_slide_reached smallint NOT NULL DEFAULT 0 CHECK (max_slide_reached BETWEEN 0 AND 10),
  completed_wrapped_at timestamptz NULL,
  poster_download_count integer NOT NULL DEFAULT 0 CHECK (poster_download_count >= 0),
  last_poster_download_at timestamptz NULL,
  video_render_count integer NOT NULL DEFAULT 0 CHECK (video_render_count >= 0),
  video_download_count integer NOT NULL DEFAULT 0 CHECK (video_download_count >= 0),
  last_video_download_at timestamptz NULL,
  last_platform text NULL,
  last_active_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (nisn, ta_key)
);

CREATE INDEX IF NOT EXISTS idx_bm_space_progress_ta_active
  ON public.bm_space_user_progress (ta_key, last_active_at DESC);

ALTER TABLE public.bm_space_user_progress ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.bm_space_user_progress TO anon, authenticated;

DROP POLICY IF EXISTS rls_select_bm_space_user_progress ON public.bm_space_user_progress;
CREATE POLICY rls_select_bm_space_user_progress
  ON public.bm_space_user_progress
  FOR SELECT
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR nisn = public.fn_get_verified_student_nisn()
  );

DROP POLICY IF EXISTS rls_staff_manage_bm_space_user_progress ON public.bm_space_user_progress;
CREATE POLICY rls_staff_manage_bm_space_user_progress
  ON public.bm_space_user_progress
  FOR ALL
  TO authenticated, anon
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- RPC terverifikasi untuk mencatat progres siswa secara atomik (1 baris per siswa per TA)
CREATE OR REPLACE FUNCTION public.fn_track_bm_space_event(
  p_ta_key text DEFAULT 'default',
  p_event text DEFAULT 'open_space',
  p_slide integer DEFAULT NULL,
  p_platform text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_nisn text := public.fn_get_verified_student_nisn();
  v_ta text := COALESCE(NULLIF(btrim(COALESCE(p_ta_key, '')), ''), 'default');
  v_ev text := lower(btrim(COALESCE(p_event, '')));
  v_plat text := CASE
    WHEN lower(btrim(COALESCE(p_platform, ''))) IN ('android', 'ios', 'web')
      THEN lower(btrim(p_platform))
    ELSE NULL
  END;
  v_slide smallint := LEAST(GREATEST(COALESCE(p_slide, 0), 0), 10)::smallint;
  v_now timestamptz := now();
BEGIN
  IF v_nisn IS NULL OR btrim(v_nisn) = '' THEN
    RETURN false;
  END IF;

  IF v_ev NOT IN ('open_space', 'open_wrapped', 'view_slide', 'download_poster', 'render_video', 'download_video') THEN
    RETURN false;
  END IF;

  INSERT INTO public.bm_space_user_progress (
    nisn,
    ta_key,
    opened_space_at,
    space_open_count,
    opened_wrapped_at,
    wrapped_open_count,
    max_slide_reached,
    completed_wrapped_at,
    poster_download_count,
    last_poster_download_at,
    video_render_count,
    video_download_count,
    last_video_download_at,
    last_platform,
    last_active_at
  )
  VALUES (
    v_nisn,
    v_ta,
    v_now,
    CASE WHEN v_ev = 'open_space' THEN 1 ELSE 0 END,
    CASE WHEN v_ev IN ('open_wrapped', 'view_slide', 'download_poster', 'render_video', 'download_video') THEN v_now ELSE NULL END,
    CASE WHEN v_ev = 'open_wrapped' THEN 1 ELSE 0 END,
    CASE
      WHEN v_ev = 'view_slide' THEN GREATEST(v_slide, 1)::smallint
      WHEN v_ev IN ('download_poster', 'render_video', 'download_video') THEN 6::smallint
      WHEN v_ev = 'open_wrapped' THEN 1::smallint
      ELSE 0::smallint
    END,
    CASE
      WHEN (v_ev = 'view_slide' AND v_slide >= 6) OR v_ev IN ('download_poster', 'render_video', 'download_video') THEN v_now
      ELSE NULL
    END,
    CASE WHEN v_ev = 'download_poster' THEN 1 ELSE 0 END,
    CASE WHEN v_ev = 'download_poster' THEN v_now ELSE NULL END,
    CASE WHEN v_ev = 'render_video' THEN 1 ELSE 0 END,
    CASE WHEN v_ev = 'download_video' THEN 1 ELSE 0 END,
    CASE WHEN v_ev = 'download_video' THEN v_now ELSE NULL END,
    v_plat,
    v_now
  )
  ON CONFLICT (nisn, ta_key) DO UPDATE SET
    opened_space_at = COALESCE(public.bm_space_user_progress.opened_space_at, v_now),
    space_open_count = public.bm_space_user_progress.space_open_count + CASE WHEN v_ev = 'open_space' THEN 1 ELSE 0 END,
    opened_wrapped_at = CASE
      WHEN v_ev IN ('open_wrapped', 'view_slide', 'download_poster', 'render_video', 'download_video')
        THEN COALESCE(public.bm_space_user_progress.opened_wrapped_at, v_now)
      ELSE public.bm_space_user_progress.opened_wrapped_at
    END,
    wrapped_open_count = public.bm_space_user_progress.wrapped_open_count + CASE WHEN v_ev = 'open_wrapped' THEN 1 ELSE 0 END,
    max_slide_reached = GREATEST(
      public.bm_space_user_progress.max_slide_reached,
      CASE
        WHEN v_ev = 'view_slide' THEN v_slide
        WHEN v_ev IN ('download_poster', 'render_video', 'download_video') THEN 6::smallint
        WHEN v_ev = 'open_wrapped' THEN 1::smallint
        ELSE 0::smallint
      END
    ),
    completed_wrapped_at = CASE
      WHEN (v_ev = 'view_slide' AND v_slide >= 6) OR v_ev IN ('download_poster', 'render_video', 'download_video')
        THEN COALESCE(public.bm_space_user_progress.completed_wrapped_at, v_now)
      ELSE public.bm_space_user_progress.completed_wrapped_at
    END,
    poster_download_count = public.bm_space_user_progress.poster_download_count + CASE WHEN v_ev = 'download_poster' THEN 1 ELSE 0 END,
    last_poster_download_at = CASE WHEN v_ev = 'download_poster' THEN v_now ELSE public.bm_space_user_progress.last_poster_download_at END,
    video_render_count = public.bm_space_user_progress.video_render_count + CASE WHEN v_ev = 'render_video' THEN 1 ELSE 0 END,
    video_download_count = public.bm_space_user_progress.video_download_count + CASE WHEN v_ev = 'download_video' THEN 1 ELSE 0 END,
    last_video_download_at = CASE WHEN v_ev = 'download_video' THEN v_now ELSE public.bm_space_user_progress.last_video_download_at END,
    last_platform = COALESCE(v_plat, public.bm_space_user_progress.last_platform),
    last_active_at = v_now;

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_track_bm_space_event(text, text, integer, text) TO anon, authenticated;
