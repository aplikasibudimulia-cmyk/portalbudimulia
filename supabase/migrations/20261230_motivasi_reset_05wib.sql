-- ============================================================================
-- Patch Rotasi "Motivasi Hari Ini": Reset Tepat Pukul 05.00 WIB + Antrean Aman
-- ----------------------------------------------------------------------------
-- Aturan baru:
-- 1. Pergantian hari motivasi terjadi tepat pukul 05.00 WIB setiap pagi
--    (pukul 00.00–04.59 WIB masih memakai kutipan hari sebelumnya).
-- 2. Motivasi yang baru disetujui Admin setelah pukul 05.00 WIB hari ini
--    TIDAK otomatis langsung tayang hari ini — masuk antrean adil untuk
--    tayang mulai pukul 05.00 WIB esok pagi.
-- 3. KECUALI jika Admin memang menekan "Setujui & Tayangkan" / "Pin Hari Ini"
--    (pinned_date = tanggal siklus hari ini), maka langsung tampil hari ini.
-- Aman dijalankan ulang (idempoten) di Supabase SQL Editor.
-- ============================================================================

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
  v_is_staff boolean := public.fn_is_authorized_staff();
  -- Siklus harian reset tepat pukul 05.00 WIB:
  -- 05:00..23:59 WIB -> tanggal hari ini; 00:00..04:59 WIB -> tanggal kemarin
  v_cycle_date date := CASE
    WHEN v_is_staff AND p_today IS NOT NULL THEN p_today
    ELSE ((now() AT TIME ZONE 'Asia/Jakarta') - interval '5 hours')::date
  END;
  -- Awal siklus hari ini: tepat pukul 05:00:00 WIB pada v_cycle_date
  v_cycle_start timestamptz := (v_cycle_date::timestamp + interval '5 hours') AT TIME ZONE 'Asia/Jakarta';
  v_row public.motivasi_harian%ROWTYPE;
  v_newly_featured boolean := false;
BEGIN
  -- 1. Prioritas tertinggi: Motivasi yang secara eksplisit di-Pin / "Langsung Tayangkan" oleh Admin untuk siklus hari ini
  SELECT m.* INTO v_row
  FROM public.motivasi_harian m
  WHERE m.status = 'approved'
    AND m.pinned_date = v_cycle_date
  ORDER BY m.updated_at DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_row.last_shown_date IS DISTINCT FROM v_cycle_date THEN
      PERFORM pg_advisory_xact_lock(hashtext('ebm_daily_motivasi_' || v_cycle_date::text));
      UPDATE public.motivasi_harian
      SET last_shown_date = v_cycle_date,
          shown_count = shown_count + 1,
          updated_at = now()
      WHERE public.motivasi_harian.id = v_row.id
        AND last_shown_date IS DISTINCT FROM v_cycle_date
      RETURNING * INTO v_row;

      IF FOUND THEN
        v_newly_featured := true;
      ELSE
        SELECT * INTO v_row FROM public.motivasi_harian WHERE public.motivasi_harian.id = v_row.id;
      END IF;
    END IF;
  ELSE
    -- 2. Cek apakah sudah ada motivasi yang terpilih untuk siklus hari ini (terkunci sampai pukul 05.00 WIB besok)
    SELECT m.* INTO v_row
    FROM public.motivasi_harian m
    WHERE m.status = 'approved'
      AND m.last_shown_date = v_cycle_date
    ORDER BY m.updated_at DESC
    LIMIT 1;

    IF NOT FOUND THEN
      -- 3. Kunci transaksi agar pemilihan pukul 05.00 WIB atomik (tidak dobel)
      PERFORM pg_advisory_xact_lock(hashtext('ebm_daily_motivasi_' || v_cycle_date::text));

      SELECT m.* INTO v_row
      FROM public.motivasi_harian m
      WHERE m.status = 'approved'
        AND m.last_shown_date = v_cycle_date
      ORDER BY m.updated_at DESC
      LIMIT 1;

      IF NOT FOUND THEN
        -- HANYA pilih dari motivasi yang sudah disetujui SEBELUM pukul 05.00 WIB siklus hari ini
        -- (yang baru disetujui setelah 05.00 WIB menunggu rapi di antrean untuk pukul 05.00 WIB besok)
        SELECT m.* INTO v_row
        FROM public.motivasi_harian m
        WHERE m.status = 'approved'
          AND COALESCE(m.reviewed_at, m.created_at) < v_cycle_start
        ORDER BY
          m.shown_count ASC,
          m.last_shown_date ASC NULLS FIRST,
          random()
        LIMIT 1;

        IF FOUND THEN
          UPDATE public.motivasi_harian
          SET last_shown_date = v_cycle_date,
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

-- Kembalikan ke antrean motivasi yang tadi terlanjur otomatis tayang hari ini
-- padahal baru disetujui setelah pukul 05.00 WIB dan tidak di-Pin oleh Admin
DO $$
DECLARE
  v_cycle_date date := ((now() AT TIME ZONE 'Asia/Jakarta') - interval '5 hours')::date;
  v_cycle_start timestamptz := (v_cycle_date::timestamp + interval '5 hours') AT TIME ZONE 'Asia/Jakarta';
BEGIN
  UPDATE public.motivasi_harian
  SET last_shown_date = NULL,
      shown_count = GREATEST(0, shown_count - 1),
      updated_at = now()
  WHERE status = 'approved'
    AND pinned_date IS NULL
    AND last_shown_date = v_cycle_date
    AND COALESCE(reviewed_at, created_at) >= v_cycle_start;
END $$;
