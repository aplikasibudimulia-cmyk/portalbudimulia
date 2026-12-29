-- ============================================================================
-- Fitur: Motivasi Hari Ini (Pengajuan Siswa + Moderasi Admin + Rotasi Harian Adil + Apresiasi Suka)
-- Jalankan file ini di Supabase SQL Editor (idempoten / aman dijalankan ulang).
-- ============================================================================

-- 1. Tabel utama: public.motivasi_harian
CREATE TABLE IF NOT EXISTS public.motivasi_harian (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nisn text NULL,
  nama_penulis text NOT NULL,
  kelas text NULL,
  isi_motivasi text NOT NULL CHECK (char_length(btrim(isi_motivasi)) BETWEEN 10 AND 220),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  catatan_admin text NULL,
  reviewed_by text NULL,
  reviewed_at timestamptz NULL,
  pinned_date date NULL,
  last_shown_date date NULL,
  shown_count integer NOT NULL DEFAULT 0 CHECK (shown_count >= 0),
  likes_count integer NOT NULL DEFAULT 0 CHECK (likes_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Tabel apresiasi (1x suka per siswa per motivasi)
CREATE TABLE IF NOT EXISTS public.motivasi_harian_likes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  motivasi_id uuid NOT NULL REFERENCES public.motivasi_harian(id) ON DELETE CASCADE,
  voter_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_motivasi_harian_like UNIQUE (motivasi_id, voter_key)
);

-- 3. Indexes untuk performa kueri harian & moderasi
CREATE INDEX IF NOT EXISTS idx_motivasi_harian_status_created
  ON public.motivasi_harian (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_motivasi_harian_nisn_status
  ON public.motivasi_harian (nisn, status)
  WHERE nisn IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_motivasi_harian_pinned_date
  ON public.motivasi_harian (pinned_date)
  WHERE status = 'approved' AND pinned_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_motivasi_harian_rotation
  ON public.motivasi_harian (shown_count ASC, last_shown_date ASC NULLS FIRST)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS idx_motivasi_harian_likes_voter
  ON public.motivasi_harian_likes (voter_key, motivasi_id);

-- 4. Trigger sinkronisasi otomatis likes_count
CREATE OR REPLACE FUNCTION public.fn_sync_motivasi_likes_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.motivasi_harian
    SET likes_count = (
      SELECT count(*)::integer FROM public.motivasi_harian_likes WHERE motivasi_id = NEW.motivasi_id
    )
    WHERE id = NEW.motivasi_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.motivasi_harian
    SET likes_count = (
      SELECT count(*)::integer FROM public.motivasi_harian_likes WHERE motivasi_id = OLD.motivasi_id
    )
    WHERE id = OLD.motivasi_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_motivasi_likes_count ON public.motivasi_harian_likes;
CREATE TRIGGER trg_sync_motivasi_likes_count
  AFTER INSERT OR DELETE ON public.motivasi_harian_likes
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_sync_motivasi_likes_count();

-- 5. Trigger anti-spam pengajuan siswa (maks. 2 pengajuan pending per siswa) & updated_at
CREATE OR REPLACE FUNCTION public.fn_guard_motivasi_harian_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_pending_count integer;
BEGIN
  NEW.isi_motivasi := btrim(NEW.isi_motivasi);
  NEW.nama_penulis := btrim(NEW.nama_penulis);
  NEW.updated_at := now();

  IF NOT public.fn_is_authorized_staff() THEN
    SELECT count(*)::integer INTO v_pending_count
    FROM public.motivasi_harian
    WHERE nisn = NEW.nisn AND status = 'pending';

    IF v_pending_count >= 2 THEN
      RAISE EXCEPTION 'Kamu sudah memiliki 2 pengajuan motivasi yang menunggu persetujuan admin.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_motivasi_harian_insert ON public.motivasi_harian;
CREATE TRIGGER trg_guard_motivasi_harian_insert
  BEFORE INSERT ON public.motivasi_harian
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_motivasi_harian_insert();

-- 6. RPC Rotasi Harian Adil (1 kutipan sama untuk seluruh warga sekolah per hari WIB)
-- Prioritas: (1) Pinned hari ini -> (2) Sudah terpilih hari ini -> (3) Acak dari yang paling jarang tayang (belum pernah tayang duluan)
CREATE OR REPLACE FUNCTION public.fn_get_daily_motivasi(p_today date DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  nisn text,
  nama_penulis text,
  kelas text,
  isi_motivasi text,
  likes_count integer,
  pinned_date date,
  last_shown_date date,
  shown_count integer,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_today date := COALESCE(p_today, (now() AT TIME ZONE 'Asia/Jakarta')::date);
  v_row public.motivasi_harian%ROWTYPE;
  v_newly_featured boolean := false;
BEGIN
  -- 1. Cek apakah ada motivasi yang di-Pin Admin khusus untuk hari ini
  SELECT m.* INTO v_row
  FROM public.motivasi_harian m
  WHERE m.status = 'approved'
    AND m.pinned_date = v_today
  ORDER BY m.updated_at DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_row.last_shown_date IS DISTINCT FROM v_today THEN
      PERFORM pg_advisory_xact_lock(hashtext('ebm_daily_motivasi_' || v_today::text));
      UPDATE public.motivasi_harian
      SET last_shown_date = v_today,
          shown_count = shown_count + 1,
          updated_at = now()
      WHERE public.motivasi_harian.id = v_row.id
        AND last_shown_date IS DISTINCT FROM v_today
      RETURNING * INTO v_row;

      IF FOUND THEN
        v_newly_featured := true;
      ELSE
        SELECT * INTO v_row FROM public.motivasi_harian WHERE public.motivasi_harian.id = v_row.id;
      END IF;
    END IF;
  ELSE
    -- 2. Cek apakah sudah ada motivasi yang terpilih untuk hari ini
    SELECT m.* INTO v_row
    FROM public.motivasi_harian m
    WHERE m.status = 'approved'
      AND m.last_shown_date = v_today
    ORDER BY m.updated_at DESC
    LIMIT 1;

    IF NOT FOUND THEN
      -- 3. Kunci transaksi agar pemilihan harian atomik (tidak dobel jika ratusan siswa membuka bersamaan)
      PERFORM pg_advisory_xact_lock(hashtext('ebm_daily_motivasi_' || v_today::text));

      -- Cek ulang setelah lock diperoleh
      SELECT m.* INTO v_row
      FROM public.motivasi_harian m
      WHERE m.status = 'approved'
        AND m.last_shown_date = v_today
      ORDER BY m.updated_at DESC
      LIMIT 1;

      IF NOT FOUND THEN
        -- Pilih acak dengan prioritas yang belum pernah tayang / paling sedikit tayang
        SELECT m.* INTO v_row
        FROM public.motivasi_harian m
        WHERE m.status = 'approved'
        ORDER BY
          m.shown_count ASC,
          m.last_shown_date ASC NULLS FIRST,
          random()
        LIMIT 1;

        IF FOUND THEN
          UPDATE public.motivasi_harian
          SET last_shown_date = v_today,
              shown_count = shown_count + 1,
              updated_at = now()
          WHERE public.motivasi_harian.id = v_row.id
          RETURNING * INTO v_row;
          v_newly_featured := true;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Jika baru pertama kali terpilih tayang hari ini & milik siswa, kirim notifikasi in-app otomatis
  IF v_newly_featured AND v_row.nisn IS NOT NULL AND btrim(v_row.nisn) <> '' THEN
    BEGIN
      INSERT INTO public.notifikasi (target_nisn, judul, pesan, tipe, dibuat_oleh)
      VALUES (
        v_row.nisn,
        'Motivasi Karyamu Tayang Hari Ini!',
        'Keren! Kata motivasi karyamu sedang tampil di Beranda seluruh warga SMP Budi Mulia hari ini.',
        'motivasi',
        'Sistem'
      );
    EXCEPTION WHEN OTHERS THEN
      -- Jangan gagalkan pembacaan motivasi jika insert notifikasi terkendala
      NULL;
    END;
  END IF;

  IF v_row.id IS NOT NULL THEN
    RETURN QUERY
    SELECT
      v_row.id,
      v_row.nisn,
      v_row.nama_penulis,
      v_row.kelas,
      v_row.isi_motivasi,
      v_row.likes_count,
      v_row.pinned_date,
      v_row.last_shown_date,
      v_row.shown_count,
      v_row.created_at;
  END IF;
END;
$$;

-- 7. Row Level Security (RLS) & Explicit Grants
ALTER TABLE public.motivasi_harian ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.motivasi_harian_likes ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.motivasi_harian TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.motivasi_harian_likes TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_get_daily_motivasi(date) TO anon, authenticated;

-- Policies untuk public.motivasi_harian
DROP POLICY IF EXISTS rls_select_motivasi_harian ON public.motivasi_harian;
CREATE POLICY rls_select_motivasi_harian
  ON public.motivasi_harian
  FOR SELECT
  TO authenticated, anon
  USING (
    status = 'approved'
    OR public.fn_is_authorized_staff()
    OR (nisn IS NOT NULL AND nisn = public.fn_get_verified_student_nisn())
  );

DROP POLICY IF EXISTS rls_insert_motivasi_harian ON public.motivasi_harian;
CREATE POLICY rls_insert_motivasi_harian
  ON public.motivasi_harian
  FOR INSERT
  TO authenticated, anon
  WITH CHECK (
    public.fn_is_authorized_staff()
    OR (
      nisn IS NOT NULL
      AND nisn = public.fn_get_verified_student_nisn()
      AND status = 'pending'
      AND pinned_date IS NULL
      AND last_shown_date IS NULL
      AND shown_count = 0
      AND likes_count = 0
    )
  );

DROP POLICY IF EXISTS rls_update_motivasi_harian ON public.motivasi_harian;
CREATE POLICY rls_update_motivasi_harian
  ON public.motivasi_harian
  FOR UPDATE
  TO authenticated, anon
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

DROP POLICY IF EXISTS rls_delete_motivasi_harian ON public.motivasi_harian;
CREATE POLICY rls_delete_motivasi_harian
  ON public.motivasi_harian
  FOR DELETE
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR (
      status = 'pending'
      AND nisn IS NOT NULL
      AND nisn = public.fn_get_verified_student_nisn()
    )
  );

-- Policies untuk public.motivasi_harian_likes
DROP POLICY IF EXISTS rls_select_motivasi_harian_likes ON public.motivasi_harian_likes;
CREATE POLICY rls_select_motivasi_harian_likes
  ON public.motivasi_harian_likes
  FOR SELECT
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR voter_key = public.fn_get_verified_student_nisn()
  );

DROP POLICY IF EXISTS rls_insert_motivasi_harian_likes ON public.motivasi_harian_likes;
CREATE POLICY rls_insert_motivasi_harian_likes
  ON public.motivasi_harian_likes
  FOR INSERT
  TO authenticated, anon
  WITH CHECK (
    voter_key = public.fn_get_verified_student_nisn()
    AND EXISTS (
      SELECT 1 FROM public.motivasi_harian m
      WHERE m.id = motivasi_id AND m.status = 'approved'
    )
  );

DROP POLICY IF EXISTS rls_delete_motivasi_harian_likes ON public.motivasi_harian_likes;
CREATE POLICY rls_delete_motivasi_harian_likes
  ON public.motivasi_harian_likes
  FOR DELETE
  TO authenticated, anon
  USING (
    public.fn_is_authorized_staff()
    OR voter_key = public.fn_get_verified_student_nisn()
  );

-- 8. Aktifkan Realtime agar badge pending di Admin langsung terupdate
ALTER TABLE public.motivasi_harian REPLICA IDENTITY FULL;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.motivasi_harian;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;
