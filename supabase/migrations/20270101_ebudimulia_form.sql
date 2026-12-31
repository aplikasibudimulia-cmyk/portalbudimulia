-- ============================================================================
-- Fitur: eBudiMulia Form (Pembuat Formulir & Survei Terintegrasi Sekolah)
-- ----------------------------------------------------------------------------
-- Mencakup:
-- 1. public.ebm_forms                : Definisi formulir (multi-section, 10 tipe pertanyaan,
--                                      branching, target role/kelas, deadline, kuota, anonim)
-- 2. public.ebm_form_responses       : Jawaban responden (unik 1 akun = 1 respons per form)
-- 3. public.fn_ebm_submit_form_response : RPC aman validasi status/deadline/kuota/anonim
-- 4. RLS ketat berbasis fn_is_authorized_staff() & app_sessions
-- Aman dijalankan ulang (idempoten) di Supabase SQL Editor.
-- ============================================================================

-- 1. Tabel Definisi Formulir
CREATE TABLE IF NOT EXISTS public.ebm_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  judul text NOT NULL,
  deskripsi text NOT NULL DEFAULT '',
  header_color text NOT NULL DEFAULT '#1A1A2E',
  creator_role text NOT NULL DEFAULT 'Guru',
  creator_id text NOT NULL,
  creator_nama text NOT NULL,
  target_roles text[] NOT NULL DEFAULT ARRAY['Siswa']::text[],
  target_kelas text[] NOT NULL DEFAULT ARRAY['SEMUA']::text[],
  sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  is_anonymous boolean NOT NULL DEFAULT false,
  allow_edit_response boolean NOT NULL DEFAULT false,
  show_on_dashboard boolean NOT NULL DEFAULT true,
  max_responses integer NULL,
  deadline_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ebm_forms_slug
  ON public.ebm_forms (slug);

CREATE INDEX IF NOT EXISTS idx_ebm_forms_creator
  ON public.ebm_forms (creator_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ebm_forms_active
  ON public.ebm_forms (is_active, created_at DESC);

-- 2. Tabel Respons Formulir (1 akun = 1 respons per form)
CREATE TABLE IF NOT EXISTS public.ebm_form_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id uuid NOT NULL REFERENCES public.ebm_forms(id) ON DELETE CASCADE,
  respondent_role text NOT NULL,
  respondent_key text NOT NULL,
  respondent_nama text NOT NULL DEFAULT '',
  respondent_kelas text NOT NULL DEFAULT '',
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_ebm_form_response_per_user UNIQUE (form_id, respondent_role, respondent_key)
);

CREATE INDEX IF NOT EXISTS idx_ebm_form_responses_form
  ON public.ebm_form_responses (form_id, respondent_role, respondent_kelas);

CREATE INDEX IF NOT EXISTS idx_ebm_form_responses_user
  ON public.ebm_form_responses (respondent_role, respondent_key);

-- 3. Trigger auto-update updated_at
CREATE OR REPLACE FUNCTION public.fn_ebm_forms_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ebm_forms_updated_at ON public.ebm_forms;
CREATE TRIGGER trg_ebm_forms_updated_at
  BEFORE UPDATE ON public.ebm_forms
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_ebm_forms_touch_updated_at();

DROP TRIGGER IF EXISTS trg_ebm_form_responses_updated_at ON public.ebm_form_responses;
CREATE TRIGGER trg_ebm_form_responses_updated_at
  BEFORE UPDATE ON public.ebm_form_responses
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_ebm_forms_touch_updated_at();

-- 4. Helper: Cek apakah pemanggil punya sesi login aktif di app_sessions
CREATE OR REPLACE FUNCTION public.fn_ebm_get_verified_caller_key()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_token text;
  v_fid text;
BEGIN
  v_token := COALESCE(public.fn_get_client_header_part('ebm_token'), '');
  IF v_token = '' THEN
    RETURN NULL;
  END IF;

  SELECT TRIM(s.foreign_id) INTO v_fid
  FROM public.app_sessions s
  WHERE s.session_token = v_token
    AND s.expires_at > now()
  LIMIT 1;

  RETURN NULLIF(v_fid, '');
END;
$$;

REVOKE ALL ON FUNCTION public.fn_ebm_get_verified_caller_key() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ebm_get_verified_caller_key() TO anon, authenticated, service_role;

-- 5. RPC Submit / Update Respons Formulir (Validasi deadline, kuota, status, & mode anonim di server)
CREATE OR REPLACE FUNCTION public.fn_ebm_submit_form_response(
  p_form_id uuid,
  p_respondent_role text,
  p_respondent_key text,
  p_respondent_nama text,
  p_respondent_kelas text,
  p_answers jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_form public.ebm_forms%ROWTYPE;
  v_existing public.ebm_form_responses%ROWTYPE;
  v_count integer;
  v_clean_role text;
  v_clean_key text;
  v_final_nama text;
  v_saved_id uuid;
BEGIN
  SELECT * INTO v_form
  FROM public.ebm_forms
  WHERE id = p_form_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Formulir tidak ditemukan.';
  END IF;

  IF NOT v_form.is_active THEN
    RAISE EXCEPTION 'Formulir ini sudah ditutup oleh pembuatnya.';
  END IF;

  IF v_form.deadline_at IS NOT NULL AND now() > v_form.deadline_at THEN
    RAISE EXCEPTION 'Batas waktu pengisian formulir telah berakhir.';
  END IF;

  v_clean_role := btrim(COALESCE(p_respondent_role, ''));
  v_clean_key := btrim(COALESCE(p_respondent_key, ''));
  IF v_clean_role = '' OR v_clean_key = '' THEN
    RAISE EXCEPTION 'Identitas akun tidak valid. Silakan login ulang.';
  END IF;

  -- Cek apakah role termasuk target (Admin selalu diizinkan untuk uji coba/isi)
  IF v_clean_role <> 'Admin' AND NOT (v_clean_role = ANY(v_form.target_roles)) THEN
    RAISE EXCEPTION 'Formulir ini tidak ditujukan untuk akun %.', v_clean_role;
  END IF;

  -- Cek apakah sudah pernah mengisi
  SELECT * INTO v_existing
  FROM public.ebm_form_responses
  WHERE form_id = p_form_id
    AND respondent_role = v_clean_role
    AND respondent_key = v_clean_key;

  IF FOUND THEN
    IF NOT v_form.allow_edit_response THEN
      RAISE EXCEPTION 'Anda sudah mengisi formulir ini dan pengubahan jawaban tidak diaktifkan.';
    END IF;
  ELSE
    -- Cek batas kuota hanya untuk respons baru
    IF v_form.max_responses IS NOT NULL AND v_form.max_responses > 0 THEN
      SELECT COUNT(*) INTO v_count
      FROM public.ebm_form_responses
      WHERE form_id = p_form_id;

      IF v_count >= v_form.max_responses THEN
        RAISE EXCEPTION 'Kuota pengisian formulir (% responden) sudah penuh.', v_form.max_responses;
      END IF;
    END IF;
  END IF;

  -- Mode Anonim Terverifikasi: identitas nama disembunyikan server-side, kelas tetap tersimpan untuk progres per kelas
  v_final_nama := CASE
    WHEN v_form.is_anonymous THEN 'Anonim'
    ELSE COALESCE(NULLIF(btrim(p_respondent_nama), ''), v_clean_key)
  END;

  INSERT INTO public.ebm_form_responses (
    form_id,
    respondent_role,
    respondent_key,
    respondent_nama,
    respondent_kelas,
    answers,
    submitted_at,
    updated_at
  )
  VALUES (
    p_form_id,
    v_clean_role,
    v_clean_key,
    v_final_nama,
    COALESCE(btrim(p_respondent_kelas), ''),
    COALESCE(p_answers, '{}'::jsonb),
    now(),
    now()
  )
  ON CONFLICT (form_id, respondent_role, respondent_key)
  DO UPDATE SET
    answers = EXCLUDED.answers,
    respondent_nama = EXCLUDED.respondent_nama,
    respondent_kelas = EXCLUDED.respondent_kelas,
    updated_at = now()
  RETURNING id INTO v_saved_id;

  RETURN jsonb_build_object(
    'id', v_saved_id,
    'updated', FOUND,
    'is_anonymous', v_form.is_anonymous
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_ebm_submit_form_response(uuid, text, text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ebm_submit_form_response(uuid, text, text, text, text, jsonb) TO anon, authenticated, service_role;

-- 6. RPC Ringkasan Jumlah Respons (aman untuk cek kuota di halaman pengisian tanpa membuka data respons orang lain)
CREATE OR REPLACE FUNCTION public.fn_ebm_get_form_response_count(p_form_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COUNT(*)::integer FROM public.ebm_form_responses WHERE form_id = p_form_id;
$$;

REVOKE ALL ON FUNCTION public.fn_ebm_get_form_response_count(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ebm_get_form_response_count(uuid) TO anon, authenticated, service_role;

-- 7. Row Level Security (RLS)
ALTER TABLE public.ebm_forms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ebm_form_responses ENABLE ROW LEVEL SECURITY;

-- Policies ebm_forms
DROP POLICY IF EXISTS ebm_forms_staff_all ON public.ebm_forms;
CREATE POLICY ebm_forms_staff_all ON public.ebm_forms
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

DROP POLICY IF EXISTS ebm_forms_user_select_active ON public.ebm_forms;
CREATE POLICY ebm_forms_user_select_active ON public.ebm_forms
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

-- Policies ebm_form_responses
DROP POLICY IF EXISTS ebm_form_responses_staff_all ON public.ebm_form_responses;
CREATE POLICY ebm_form_responses_staff_all ON public.ebm_form_responses
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

DROP POLICY IF EXISTS ebm_form_responses_owner_select ON public.ebm_form_responses;
CREATE POLICY ebm_form_responses_owner_select ON public.ebm_form_responses
  FOR SELECT
  TO anon, authenticated
  USING (
    respondent_key = public.fn_ebm_get_verified_caller_key()
    OR respondent_key = public.fn_get_verified_family_nisn()
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ebm_forms TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ebm_form_responses TO anon, authenticated, service_role;
