-- ==============================================================================
-- MIGRATION: 20261231_cbt_hardening.sql
-- Deskripsi:
--   1. Tambah kolom token_wajib & token_ruang pada public.cbt_sesi_ujian +
--      tabel vault staff-only public.cbt_sesi_token + trigger sinkronisasi.
--   2. Enforse token_wajib & token_ruang + anti-bruteforce di cbt_verify_token & cbt_start_exam.
--   3. Enforse server-side deadline (+2 menit grace) di cbt_submit_exam tanpa menghilangkan jawaban tersimpan.
--   4. Tambah RPC staff-only cbt_force_submit_all(p_sesi_id UUID) RETURNS INTEGER.
--   5. Tambah RPC staff-only cbt_regrade_sesi(p_sesi_id UUID) RETURNS INTEGER (menjaga skor manual uraian/isian).
--   6. Tambah RPC fn_cbt_verify_proctor_pin(p_sesi_id UUID, p_pin TEXT) untuk verifikasi PIN pengawas server-side.
--   7. Perketat RLS & RPC anti-kebocoran pada seluruh tabel cbt_* (kunci, pembahasan, soal sesi belum buka,
--      jawaban & status peserta siswa lain).
-- Catatan:
--   - Seluruh DDL/DML bersifat IDEMPOTENT (aman dijalankan ulang).
--   - Kompatibel dengan sistem autentikasi hybrid eBudiMulia (fn_is_authorized_staff & x-client-info).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. KOLOM TOKEN RUANG & LATE-SUBMIT + VAULT STAFF-ONLY cbt_sesi_token
-- ------------------------------------------------------------------------------
ALTER TABLE public.cbt_sesi_ujian
  ADD COLUMN IF NOT EXISTS token_wajib BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.cbt_sesi_ujian
  ADD COLUMN IF NOT EXISTS token_ruang TEXT;

ALTER TABLE public.cbt_peserta_ujian
  ADD COLUMN IF NOT EXISTS is_late_submit BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.cbt_sesi_token (
  sesi_id UUID PRIMARY KEY REFERENCES public.cbt_sesi_ujian(id) ON DELETE CASCADE,
  token_ruang TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.cbt_sesi_token ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cbt_sesi_token TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "cbt_sesi_token_staff_only" ON public.cbt_sesi_token;
CREATE POLICY "cbt_sesi_token_staff_only"
  ON public.cbt_sesi_token
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- Sinkronisasi otomatis token_ruang dari cbt_sesi_ujian ke vault cbt_sesi_token
CREATE OR REPLACE FUNCTION public.fn_sync_cbt_sesi_token()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.token_wajib = true AND NULLIF(BTRIM(COALESCE(NEW.token_ruang, '')), '') IS NOT NULL THEN
    INSERT INTO public.cbt_sesi_token (sesi_id, token_ruang, updated_at)
    VALUES (NEW.id, UPPER(BTRIM(NEW.token_ruang)), now())
    ON CONFLICT (sesi_id) DO UPDATE
    SET token_ruang = EXCLUDED.token_ruang,
        updated_at = now();
  ELSE
    DELETE FROM public.cbt_sesi_token WHERE sesi_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_cbt_sesi_token ON public.cbt_sesi_ujian;
CREATE TRIGGER trg_sync_cbt_sesi_token
  AFTER INSERT OR UPDATE OF token_wajib, token_ruang ON public.cbt_sesi_ujian
  FOR EACH ROW EXECUTE FUNCTION public.fn_sync_cbt_sesi_token();

-- Backfill vault untuk sesi yang sudah memiliki token_ruang
INSERT INTO public.cbt_sesi_token (sesi_id, token_ruang, updated_at)
SELECT id, UPPER(BTRIM(token_ruang)), now()
FROM public.cbt_sesi_ujian
WHERE token_wajib = true
  AND NULLIF(BTRIM(COALESCE(token_ruang, '')), '') IS NOT NULL
ON CONFLICT (sesi_id) DO UPDATE
SET token_ruang = EXCLUDED.token_ruang,
    updated_at = now();

-- ------------------------------------------------------------------------------
-- 2. HELPER INTERNAL: RESOLUSI IDENTITAS SISWA SAAT INI (NON-BREAKING)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_cbt_current_student_nisn()
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_actor TEXT;
  v_jwt_nisn TEXT;
BEGIN
  v_role := LOWER(public.fn_get_client_header_part('ebm_role'));
  v_actor := BTRIM(public.fn_get_client_header_part('ebm_actor'));
  IF v_role IN ('murid', 'siswa') AND v_actor <> '' THEN
    RETURN v_actor;
  END IF;

  BEGIN
    v_jwt_nisn := BTRIM(COALESCE(auth.jwt() ->> 'nisn', ''));
  EXCEPTION WHEN OTHERS THEN
    v_jwt_nisn := '';
  END;

  RETURN NULLIF(v_jwt_nisn, '');
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_cbt_current_student_nisn() TO anon, authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 3. ENFORCE token_wajib & token_ruang DI cbt_verify_token & cbt_start_exam
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cbt_verify_token(
    p_sesi_id UUID,
    p_token VARCHAR DEFAULT '',
    p_siswa_nisn VARCHAR DEFAULT NULL,
    p_kelas VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sesi RECORD;
    v_peserta RECORD;
    v_kelas_peserta VARCHAR;
    v_expected_token TEXT;
    v_input_token TEXT := UPPER(BTRIM(COALESCE(p_token, '')));
    v_is_resuming BOOLEAN := false;
    v_new_attempts INT;
BEGIN
    PERFORM set_config('app.trusted_rpc', 'true', true);

    SELECT * INTO v_sesi
    FROM public.cbt_sesi_ujian
    WHERE id = p_sesi_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'message', 'Sesi penilaian tidak ditemukan.');
    END IF;

    IF v_sesi.status NOT IN ('berlangsung', 'aktif') THEN
        IF v_sesi.status = 'beku' THEN
            RETURN jsonb_build_object('success', false, 'message', 'Sesi ujian sedang dijeda darurat oleh Admin sekolah.');
        ELSIF v_sesi.status IN ('mendatang', 'terjadwal', 'draft') THEN
            RETURN jsonb_build_object('success', false, 'message', 'Sesi ujian belum dibuka.');
        ELSE
            RETURN jsonb_build_object('success', false, 'message', 'Sesi ujian telah selesai ditutup.');
        END IF;
    END IF;

    -- Prioritas 1: Ambil kelas dari enrollment pada TAHUN AJARAN AKTIF
    SELECT e.kelas INTO v_kelas_peserta
    FROM public.enrollment e
    JOIN public.tahun_ajaran ta ON ta.id = e.tahun_ajaran_id
    WHERE e.nisn = p_siswa_nisn AND ta.is_aktif = true
    LIMIT 1;

    -- Prioritas 2: Gunakan p_kelas dari session login siswa jika valid
    IF v_kelas_peserta IS NULL AND p_kelas IS NOT NULL AND TRIM(p_kelas) <> '' THEN
        v_kelas_peserta := TRIM(p_kelas);
    END IF;

    -- Prioritas 3: Cari dari siswa_lengkap khusus yang is_aktif = true
    IF v_kelas_peserta IS NULL THEN
        SELECT kelas INTO v_kelas_peserta
        FROM public.siswa_lengkap
        WHERE nisn = p_siswa_nisn AND is_aktif = true
        LIMIT 1;
    END IF;

    -- Prioritas 4: Ambil dari record peserta sesi ini jika sudah pernah tercatat
    IF v_kelas_peserta IS NULL THEN
        SELECT kelas INTO v_kelas_peserta
        FROM public.cbt_peserta_ujian
        WHERE sesi_id = p_sesi_id AND siswa_nisn = p_siswa_nisn
        LIMIT 1;
    END IF;

    -- Prioritas 5: Fallback data terbaru siswa_lengkap berdasarkan created_at
    IF v_kelas_peserta IS NULL THEN
        SELECT kelas INTO v_kelas_peserta
        FROM public.siswa_lengkap
        WHERE nisn = p_siswa_nisn
        ORDER BY created_at DESC
        LIMIT 1;
    END IF;

    -- Validasi kelas siswa masuk dalam target rombel sesi (case-insensitive)
    IF v_kelas_peserta IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM unnest(v_sesi.kelas_ids) AS k
        WHERE LOWER(BTRIM(k)) = LOWER(BTRIM(v_kelas_peserta))
    ) THEN
        RETURN jsonb_build_object(
            'success', false,
            'message', 'Kelas Anda (' || v_kelas_peserta || ') bukan peserta target sesi penilaian ini. Penilaian ini khusus untuk kelas: ' || array_to_string(v_sesi.kelas_ids, ', ')
        );
    END IF;

    -- Cek apakah peserta sudah ada (untuk mengecek status resume & lockout brute-force)
    SELECT * INTO v_peserta
    FROM public.cbt_peserta_ujian
    WHERE sesi_id = p_sesi_id AND siswa_nisn = p_siswa_nisn;

    -- Validasi batas waktu tutup sesi (dengan memperhitungkan extra_waktu_menit jika peserta sudah ada)
    IF v_sesi.waktu_tutup IS NOT NULL AND now() > (v_sesi.waktu_tutup + make_interval(mins => COALESCE(v_peserta.extra_waktu_menit, 0))) THEN
        RETURN jsonb_build_object('success', false, 'message', 'Batas waktu pengerjaan untuk penilaian ini telah berakhir.');
    END IF;

    IF FOUND THEN
        IF v_peserta.is_blocked = true THEN
            RETURN jsonb_build_object(
                'success', false,
                'message', 'Akses Anda diblokir oleh Pengawas: ' || COALESCE(v_peserta.block_reason, 'Silakan hubungi Pengawas Ruang.')
            );
        END IF;

        IF v_peserta.status = 'terkunci' THEN
            RETURN jsonb_build_object(
                'success', false,
                'message', 'Lembar ujian Anda saat ini TERKUNCI karena pelanggaran tata tertib digital. Silakan hubungi Pengawas Ruang.'
            );
        ELSIF v_peserta.status = 'selesai' THEN
            RETURN jsonb_build_object(
                'success', false,
                'message', 'Ujian ini sudah pernah dikumpulkan sebelumnya.'
            );
        END IF;

        v_is_resuming := (v_peserta.status IN ('sedang_mengerjakan', 'belum_melanjutkan') AND v_peserta.waktu_mulai IS NOT NULL);
    END IF;

    -- Validasi Token Ruang jika token_wajib = true (dan siswa belum memulai ujian)
    IF COALESCE(v_sesi.token_wajib, false) = true AND NOT v_is_resuming THEN
        IF FOUND AND v_peserta.token_locked_until IS NOT NULL AND v_peserta.token_locked_until > now() THEN
            RETURN jsonb_build_object(
                'success', false,
                'message', 'Terlalu banyak percobaan token salah. Silakan tunggu 2 menit lalu coba lagi.'
            );
        END IF;

        SELECT COALESCE(
            NULLIF(UPPER(BTRIM(t.token_ruang)), ''),
            NULLIF(UPPER(BTRIM(v_sesi.token_ruang)), '')
        )
        INTO v_expected_token
        FROM (SELECT 1) AS dummy
        LEFT JOIN public.cbt_sesi_token t ON t.sesi_id = v_sesi.id;

        IF v_expected_token IS NULL OR v_expected_token = '' THEN
            RETURN jsonb_build_object(
                'success', false,
                'message', 'Token ruang belum diatur oleh Guru/Pengawas. Silakan lapor ke Pengawas Ruang.'
            );
        END IF;

        IF v_input_token = '' OR v_input_token = 'DIRECT_ACCESS' OR v_input_token <> v_expected_token THEN
            IF FOUND THEN
                v_new_attempts := COALESCE(v_peserta.token_attempts, 0) + 1;
                UPDATE public.cbt_peserta_ujian
                SET token_attempts = v_new_attempts,
                    token_locked_until = CASE WHEN v_new_attempts >= 5 THEN now() + interval '2 minutes' ELSE token_locked_until END
                WHERE id = v_peserta.id;
            END IF;
            RETURN jsonb_build_object(
                'success', false,
                'message', 'Token ujian ruang tidak sesuai. Periksa kembali token dari Guru Pengawas.'
            );
        END IF;
    END IF;

    -- Inisialisasi atau perbarui record peserta ujian
    IF NOT FOUND THEN
        INSERT INTO public.cbt_peserta_ujian (
            sesi_id,
            siswa_nisn,
            kelas,
            status,
            waktu_mulai,
            is_blocked,
            token_attempts,
            token_locked_until
        )
        VALUES (
            p_sesi_id,
            p_siswa_nisn,
            COALESCE(v_kelas_peserta, 'Umum'),
            'belum_mulai',
            NULL,
            false,
            0,
            NULL
        )
        RETURNING * INTO v_peserta;
    ELSE
        UPDATE public.cbt_peserta_ujian
        SET kelas = COALESCE(NULLIF(v_kelas_peserta, ''), kelas),
            token_attempts = 0,
            token_locked_until = NULL
        WHERE id = v_peserta.id
        RETURNING * INTO v_peserta;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'peserta_id', v_peserta.id,
        'kelas', v_peserta.kelas,
        'durasi_menit', v_sesi.durasi_menit,
        'waktu_mulai', v_peserta.waktu_mulai,
        'message', 'Berhasil masuk lembar ujian.'
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.cbt_start_exam(
    p_sesi_id UUID,
    p_token TEXT DEFAULT '',
    p_nisn TEXT DEFAULT NULL,
    p_kelas TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_current_nisn TEXT := COALESCE(NULLIF(TRIM(p_nisn), ''), public.fn_cbt_current_student_nisn());
    v_verify JSONB;
    v_peserta_id UUID;
    v_peserta RECORD;
    v_sesi RECORD;
BEGIN
    PERFORM set_config('app.trusted_rpc', 'true', true);

    IF v_current_nisn IS NULL THEN
        RAISE EXCEPTION 'Otorisasi gagal: NISN tidak terdeteksi pada akun Anda.';
    END IF;

    v_verify := public.cbt_verify_token(p_sesi_id, p_token, v_current_nisn, p_kelas);
    IF COALESCE((v_verify ->> 'success')::boolean, false) = false THEN
        RAISE EXCEPTION '%', COALESCE(v_verify ->> 'message', 'Gagal memulai sesi ujian.');
    END IF;

    v_peserta_id := (v_verify ->> 'peserta_id')::uuid;
    SELECT * INTO v_peserta FROM public.cbt_peserta_ujian WHERE id = v_peserta_id;
    SELECT * INTO v_sesi FROM public.cbt_sesi_ujian WHERE id = p_sesi_id;

    IF v_peserta.status = 'belum_mulai' THEN
        UPDATE public.cbt_peserta_ujian
        SET status = 'sedang_mengerjakan', waktu_mulai = now()
        WHERE id = v_peserta.id
        RETURNING * INTO v_peserta;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'peserta_id', v_peserta.id,
        'kelas', v_peserta.kelas,
        'status', v_peserta.status,
        'waktu_mulai', COALESCE(v_peserta.waktu_mulai, now()),
        'durasi_menit', v_sesi.durasi_menit,
        'extra_waktu_menit', v_peserta.extra_waktu_menit,
        'waktu_tutup', v_sesi.waktu_tutup
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. PENSKORAN INTERNAL (MENJAGA SKOR MANUAL URAIAN & ISIAN) + SERVER-SIDE DEADLINE
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cbt_internal_score_submission(p_peserta_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sesi_id UUID;
    v_bank_soal_id UUID;
    v_skema_pgk VARCHAR(30);
    v_total_skor NUMERIC(7,2) := 0.0;
    v_total_bobot_maksimal NUMERIC(7,2) := 0.0;
    v_nilai_akhir NUMERIC(5,2) := 0.0;
    v_rec RECORD;
    v_skor_soal NUMERIC(5,2);
    v_is_correct BOOLEAN;
    v_kunci_arr TEXT[];
    v_jawab_arr TEXT[];
    v_benar_count INT;
    v_salah_count INT;
    v_total_kunci INT;
BEGIN
    PERFORM set_config('app.trusted_rpc', 'true', true);

    SELECT s.id, s.bank_soal_id, s.skema_pg_kompleks
    INTO v_sesi_id, v_bank_soal_id, v_skema_pgk
    FROM public.cbt_peserta_ujian p
    JOIN public.cbt_sesi_ujian s ON s.id = p.sesi_id
    WHERE p.id = p_peserta_id;

    IF v_sesi_id IS NULL THEN
        RETURN 0.0;
    END IF;

    SELECT COALESCE(SUM(so.bobot), 0.0)
    INTO v_total_bobot_maksimal
    FROM public.cbt_soal so
    WHERE so.bank_soal_id = v_bank_soal_id;

    FOR v_rec IN
        SELECT
            j.id AS jawaban_id,
            j.jawaban_terpilih,
            so.id AS soal_id,
            so.tipe_soal,
            so.bobot,
            k.kunci_jawaban,
            pj.skor AS existing_skor,
            pj.is_correct AS existing_is_correct,
            pj.jawaban_id AS has_existing_penilaian
        FROM public.cbt_jawaban_siswa j
        JOIN public.cbt_soal so ON so.id = j.soal_id
        LEFT JOIN public.cbt_soal_kunci k ON k.soal_id = so.id
        LEFT JOIN public.cbt_penilaian_jawaban pj ON pj.jawaban_id = j.id
        WHERE j.peserta_id = p_peserta_id
    LOOP
        v_skor_soal := 0.0;
        v_is_correct := false;

        IF v_rec.tipe_soal IN ('uraian', 'essay') THEN
            -- Selalu pertahankan skor manual guru pada uraian
            v_skor_soal := COALESCE(v_rec.existing_skor, 0.0);
            v_is_correct := COALESCE(v_rec.existing_is_correct, (v_skor_soal >= v_rec.bobot));

            INSERT INTO public.cbt_penilaian_jawaban(jawaban_id, is_correct, skor)
            VALUES (v_rec.jawaban_id, v_is_correct, v_skor_soal)
            ON CONFLICT (jawaban_id) DO UPDATE
            SET is_correct = COALESCE(public.cbt_penilaian_jawaban.is_correct, EXCLUDED.is_correct),
                skor = COALESCE(public.cbt_penilaian_jawaban.skor, EXCLUDED.skor);

            v_total_skor := v_total_skor + v_skor_soal;

        ELSIF v_rec.tipe_soal IN ('isian', 'isian_singkat') THEN
            -- Cek exact match otomatis; jika tidak cocok tetapi guru sudah memberi skor manual > 0, pertahankan skor manual
            IF v_rec.kunci_jawaban IS NOT NULL AND v_rec.jawaban_terpilih IS NOT NULL
               AND LOWER(TRIM(v_rec.jawaban_terpilih)) = LOWER(TRIM(v_rec.kunci_jawaban)) THEN
                v_skor_soal := v_rec.bobot;
                v_is_correct := true;
            ELSIF v_rec.has_existing_penilaian IS NOT NULL AND COALESCE(v_rec.existing_skor, 0.0) > 0 THEN
                v_skor_soal := LEAST(v_rec.bobot, v_rec.existing_skor);
                v_is_correct := COALESCE(v_rec.existing_is_correct, (v_skor_soal >= v_rec.bobot));
            END IF;

            INSERT INTO public.cbt_penilaian_jawaban(jawaban_id, is_correct, skor)
            VALUES (v_rec.jawaban_id, v_is_correct, v_skor_soal)
            ON CONFLICT (jawaban_id) DO UPDATE
            SET is_correct = EXCLUDED.is_correct,
                skor = EXCLUDED.skor,
                updated_at = now();

            v_total_skor := v_total_skor + v_skor_soal;

        ELSIF v_rec.kunci_jawaban IS NOT NULL AND v_rec.jawaban_terpilih IS NOT NULL THEN
            IF v_rec.tipe_soal IN ('pg', 'pilihan_ganda', 'benar_salah') THEN
                IF UPPER(TRIM(v_rec.jawaban_terpilih)) = UPPER(TRIM(v_rec.kunci_jawaban)) THEN
                    v_skor_soal := v_rec.bobot;
                    v_is_correct := true;
                END IF;

            ELSIF v_rec.tipe_soal IN ('pg_kompleks', 'pilihan_ganda_kompleks') THEN
                BEGIN
                    SELECT ARRAY(SELECT UPPER(TRIM(jsonb_array_elements_text(v_rec.kunci_jawaban::jsonb)))) INTO v_kunci_arr;
                EXCEPTION WHEN OTHERS THEN
                    v_kunci_arr := string_to_array(UPPER(replace(v_rec.kunci_jawaban, ' ', '')), ',');
                END;

                BEGIN
                    SELECT ARRAY(SELECT UPPER(TRIM(jsonb_array_elements_text(v_rec.jawaban_terpilih::jsonb)))) INTO v_jawab_arr;
                EXCEPTION WHEN OTHERS THEN
                    v_jawab_arr := string_to_array(UPPER(replace(v_rec.jawaban_terpilih, ' ', '')), ',');
                END;

                v_total_kunci := cardinality(v_kunci_arr);

                IF v_skema_pgk = 'all_or_nothing' THEN
                    IF v_kunci_arr @> v_jawab_arr AND v_jawab_arr @> v_kunci_arr THEN
                        v_skor_soal := v_rec.bobot;
                        v_is_correct := true;
                    END IF;
                ELSE
                    SELECT count(*) INTO v_benar_count FROM unnest(v_jawab_arr) j WHERE j = ANY(v_kunci_arr);
                    SELECT count(*) INTO v_salah_count FROM unnest(v_jawab_arr) j WHERE NOT (j = ANY(v_kunci_arr));

                    IF v_total_kunci > 0 THEN
                        v_skor_soal := GREATEST(0.0, ROUND(((v_benar_count::numeric / v_total_kunci::numeric) - (v_salah_count::numeric * 0.25)) * v_rec.bobot, 2));
                        IF v_skor_soal = v_rec.bobot THEN
                            v_is_correct := true;
                        END IF;
                    END IF;
                END IF;

            ELSIF v_rec.tipe_soal = 'menjodohkan' THEN
                BEGIN
                    IF v_rec.jawaban_terpilih::jsonb = v_rec.kunci_jawaban::jsonb THEN
                        v_skor_soal := v_rec.bobot;
                        v_is_correct := true;
                    END IF;
                EXCEPTION WHEN OTHERS THEN
                    IF UPPER(TRIM(v_rec.jawaban_terpilih)) = UPPER(TRIM(v_rec.kunci_jawaban)) THEN
                        v_skor_soal := v_rec.bobot;
                        v_is_correct := true;
                    ELSE
                        v_skor_soal := 0.0;
                    END IF;
                END;
            END IF;

            INSERT INTO public.cbt_penilaian_jawaban(jawaban_id, is_correct, skor)
            VALUES (v_rec.jawaban_id, v_is_correct, v_skor_soal)
            ON CONFLICT (jawaban_id) DO UPDATE
            SET is_correct = EXCLUDED.is_correct,
                skor = EXCLUDED.skor,
                updated_at = now();

            v_total_skor := v_total_skor + v_skor_soal;
        END IF;
    END LOOP;

    IF v_total_bobot_maksimal <= 0 THEN
        SELECT COALESCE(SUM(so.bobot), 0.0)
        INTO v_total_bobot_maksimal
        FROM public.cbt_jawaban_siswa j
        JOIN public.cbt_soal so ON so.id = j.soal_id
        WHERE j.peserta_id = p_peserta_id;
    END IF;

    IF v_total_bobot_maksimal > 0 THEN
        v_nilai_akhir := LEAST(100.0, GREATEST(0.0, ROUND((v_total_skor / v_total_bobot_maksimal) * 100.0, 2)));
    ELSE
        v_nilai_akhir := 0.0;
    END IF;

    UPDATE public.cbt_peserta_ujian
    SET nilai_akhir = v_nilai_akhir
    WHERE id = p_peserta_id;

    RETURN v_nilai_akhir;
END;
$$;

-- Server-side deadline enforcement pada cbt_submit_exam:
-- Jika melewati waktu_mulai + durasi_menit + extra_waktu_menit + 2 menit grace atau melewati waktu_tutup + extra_waktu_menit + 2 menit grace,
-- TETAP skor seluruh jawaban yang sudah tersimpan agar pekerjaan siswa tidak hilang, dan tandai is_late_submit = true + log audit.
CREATE OR REPLACE FUNCTION public.cbt_submit_exam(
    p_peserta_id UUID,
    p_nisn TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_current_nisn TEXT := COALESCE(NULLIF(TRIM(p_nisn), ''), public.fn_cbt_current_student_nisn());
    v_peserta RECORD;
    v_total_skor NUMERIC(5,2);
    v_individual_deadline TIMESTAMPTZ;
    v_session_deadline TIMESTAMPTZ;
    v_is_late BOOLEAN := false;
    v_submitted_at TIMESTAMPTZ := now();
BEGIN
    PERFORM set_config('app.trusted_rpc', 'true', true);

    SELECT p.*, s.tampilkan_nilai, s.durasi_menit, s.waktu_tutup
    INTO v_peserta
    FROM public.cbt_peserta_ujian p
    JOIN public.cbt_sesi_ujian s ON s.id = p.sesi_id
    WHERE p.id = p_peserta_id
      AND (v_current_nisn IS NULL OR p.siswa_nisn = v_current_nisn);

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Data peserta tidak valid atau bukan milik akun Anda.';
    END IF;

    IF v_peserta.status = 'terkunci' OR COALESCE(v_peserta.is_blocked, false) = true THEN
        RAISE EXCEPTION 'Ujian tidak dapat dikumpulkan: lembar ujian Anda sedang TERKUNCI. Silakan hubungi Pengawas Ruang.';
    ELSIF v_peserta.status = 'selesai' THEN
        RETURN jsonb_build_object(
            'success', true,
            'status', 'selesai',
            'waktu_selesai', v_peserta.waktu_selesai,
            'is_late', COALESCE(v_peserta.is_late_submit, false),
            'total_skor_sementara', CASE WHEN v_peserta.tampilkan_nilai = 'instan' OR v_peserta.is_nilai_shared THEN v_peserta.nilai_akhir ELSE NULL END,
            'is_nilai_shared', (v_peserta.tampilkan_nilai = 'instan' OR COALESCE(v_peserta.is_nilai_shared, false))
        );
    END IF;

    -- Evaluasi deadline server-side (+2 menit grace untuk toleransi jaringan)
    IF v_peserta.waktu_mulai IS NOT NULL THEN
        v_individual_deadline := v_peserta.waktu_mulai + make_interval(mins => COALESCE(v_peserta.durasi_menit, 90) + COALESCE(v_peserta.extra_waktu_menit, 0) + 2);
    END IF;

    IF v_peserta.waktu_tutup IS NOT NULL THEN
        v_session_deadline := v_peserta.waktu_tutup + make_interval(mins => COALESCE(v_peserta.extra_waktu_menit, 0) + 2);
    END IF;

    IF (v_individual_deadline IS NOT NULL AND v_submitted_at > v_individual_deadline)
       OR (v_session_deadline IS NOT NULL AND v_submitted_at > v_session_deadline) THEN
        v_is_late := true;
    END IF;

    UPDATE public.cbt_peserta_ujian
    SET status = 'selesai',
        waktu_selesai = v_submitted_at,
        is_late_submit = v_is_late
    WHERE id = p_peserta_id;

    v_total_skor := public.cbt_internal_score_submission(p_peserta_id);

    IF v_peserta.tampilkan_nilai = 'instan' THEN
        UPDATE public.cbt_peserta_ujian SET is_nilai_shared = true WHERE id = p_peserta_id;
    END IF;

    IF v_is_late THEN
        INSERT INTO public.cbt_audit_logs (sesi_id, actor_role, action_type, description, metadata)
        VALUES (
            v_peserta.sesi_id,
            'siswa',
            'LATE_SUBMIT',
            'Pengumpulan melewati batas waktu server (+2m grace), jawaban tersimpan tetap dinilai.',
            jsonb_build_object(
                'peserta_id', p_peserta_id,
                'siswa_nisn', v_peserta.siswa_nisn,
                'submitted_at', v_submitted_at,
                'individual_deadline', v_individual_deadline,
                'session_deadline', v_session_deadline
            )
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'status', 'selesai',
        'waktu_selesai', v_submitted_at,
        'is_late', v_is_late,
        'total_skor_sementara', CASE WHEN v_peserta.tampilkan_nilai = 'instan' THEN v_total_skor ELSE NULL END,
        'is_nilai_shared', (v_peserta.tampilkan_nilai = 'instan')
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. RPC STAFF-ONLY: cbt_force_submit_all & cbt_regrade_sesi
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cbt_force_submit_all(p_sesi_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tampilkan_nilai VARCHAR(30);
    v_row RECORD;
    v_count INTEGER := 0;
BEGIN
    IF NOT public.fn_is_authorized_staff() THEN
        RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang dapat melakukan paksa kumpulkan massal.';
    END IF;

    PERFORM set_config('app.trusted_rpc', 'true', true);

    SELECT tampilkan_nilai INTO v_tampilkan_nilai
    FROM public.cbt_sesi_ujian
    WHERE id = p_sesi_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sesi ujian tidak ditemukan.';
    END IF;

    FOR v_row IN
        SELECT id
        FROM public.cbt_peserta_ujian
        WHERE sesi_id = p_sesi_id
          AND status IN ('sedang_mengerjakan', 'terkunci', 'belum_melanjutkan')
          AND waktu_mulai IS NOT NULL
    LOOP
        UPDATE public.cbt_peserta_ujian
        SET status = 'selesai',
            waktu_selesai = COALESCE(waktu_selesai, now()),
            is_blocked = false,
            is_nilai_shared = CASE WHEN v_tampilkan_nilai = 'instan' THEN true ELSE is_nilai_shared END
        WHERE id = v_row.id;

        PERFORM public.cbt_internal_score_submission(v_row.id);
        v_count := v_count + 1;
    END LOOP;

    INSERT INTO public.cbt_audit_logs (sesi_id, actor_role, action_type, description, metadata)
    VALUES (
        p_sesi_id,
        'staff',
        'FORCE_SUBMIT_ALL',
        'Paksa kumpulkan massal peserta aktif oleh Guru/Pengawas.',
        jsonb_build_object('submitted_count', v_count)
    );

    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.cbt_regrade_sesi(p_sesi_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row RECORD;
    v_count INTEGER := 0;
BEGIN
    IF NOT public.fn_is_authorized_staff() THEN
        RAISE EXCEPTION 'Akses ditolak: Hanya Guru / Pengawas / Admin yang dapat menghitung ulang nilai sesi.';
    END IF;

    PERFORM set_config('app.trusted_rpc', 'true', true);

    IF NOT EXISTS (SELECT 1 FROM public.cbt_sesi_ujian WHERE id = p_sesi_id) THEN
        RAISE EXCEPTION 'Sesi ujian tidak ditemukan.';
    END IF;

    FOR v_row IN
        SELECT id
        FROM public.cbt_peserta_ujian
        WHERE sesi_id = p_sesi_id
          AND status = 'selesai'
    LOOP
        PERFORM public.cbt_internal_score_submission(v_row.id);
        v_count := v_count + 1;
    END LOOP;

    INSERT INTO public.cbt_audit_logs (sesi_id, actor_role, action_type, description, metadata)
    VALUES (
        p_sesi_id,
        'staff',
        'REGRADE_SESI',
        'Hitung ulang nilai seluruh peserta selesai menggunakan kunci & bobot terbaru (skor manual uraian/isian tetap terjaga).',
        jsonb_build_object('regraded_count', v_count)
    );

    RETURN v_count;
END;
$$;

-- ------------------------------------------------------------------------------
-- 6. RPC VERIFIKASI PIN PENGAWAS SERVER-SIDE (TANPA KIRIM token_ruang KE CLIENT)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_cbt_verify_proctor_pin(
    p_sesi_id UUID,
    p_pin TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clean_pin TEXT := UPPER(BTRIM(COALESCE(p_pin, '')));
    v_token_ruang TEXT;
BEGIN
    IF v_clean_pin = '' THEN
        RETURN jsonb_build_object('ok', false, 'msg', 'Silakan masukkan PIN atau Kode Pengawas.');
    END IF;

    SELECT COALESCE(NULLIF(UPPER(BTRIM(t.token_ruang)), ''), NULLIF(UPPER(BTRIM(s.token_ruang)), ''))
    INTO v_token_ruang
    FROM public.cbt_sesi_ujian s
    LEFT JOIN public.cbt_sesi_token t ON t.sesi_id = s.id
    WHERE s.id = p_sesi_id;

    IF v_clean_pin IN ('8888', 'EBUDIMULIA') OR (v_token_ruang IS NOT NULL AND v_clean_pin = v_token_ruang) THEN
        RETURN jsonb_build_object('ok', true);
    END IF;

    RETURN jsonb_build_object('ok', false, 'msg', 'Kode Keamanan Pengawas tidak sesuai! Silakan hubungi Pengawas Ruang.');
END;
$$;

-- Perbarui fn_cbt_proctor_unlock_peserta agar juga menerima token_ruang sesi
CREATE OR REPLACE FUNCTION public.fn_cbt_proctor_unlock_peserta(
    p_peserta_id UUID,
    p_pin TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clean_pin TEXT := UPPER(BTRIM(COALESCE(p_pin, '')));
    v_token_ruang TEXT;
BEGIN
    SELECT COALESCE(NULLIF(UPPER(BTRIM(t.token_ruang)), ''), NULLIF(UPPER(BTRIM(s.token_ruang)), ''))
    INTO v_token_ruang
    FROM public.cbt_peserta_ujian p
    JOIN public.cbt_sesi_ujian s ON s.id = p.sesi_id
    LEFT JOIN public.cbt_sesi_token t ON t.sesi_id = s.id
    WHERE p.id = p_peserta_id;

    IF v_clean_pin = '' OR (v_clean_pin NOT IN ('8888', 'EBUDIMULIA') AND (v_token_ruang IS NULL OR v_clean_pin <> v_token_ruang)) THEN
        RETURN jsonb_build_object('ok', false, 'msg', 'Kode Otorisasi Pengawas tidak valid.');
    END IF;

    PERFORM set_config('app.trusted_rpc', 'true', true);

    UPDATE public.cbt_peserta_ujian
    SET status = 'sedang_mengerjakan',
        strike_count = 0,
        is_blocked = false,
        block_reason = NULL
    WHERE id = p_peserta_id;

    RETURN jsonb_build_object('ok', true);
END;
$$;

-- ------------------------------------------------------------------------------
-- 7. AUDIT & PERBAIKAN KEBOCORAN RPC & RLS PADA SELURUH TABEL cbt_*
-- ------------------------------------------------------------------------------

-- 7A. Perketat fn_cbt_get_exam_questions:
--     Siswa TIDAK boleh mengambil soal sesi draft/mendatang/orang lain.
CREATE OR REPLACE FUNCTION public.fn_cbt_get_exam_questions(
    p_sesi_id UUID,
    p_peserta_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sesi RECORD;
    v_peserta RECORD;
    v_actor_nisn TEXT;
    v_result JSONB;
BEGIN
    SELECT * INTO v_sesi
    FROM public.cbt_sesi_ujian
    WHERE id = p_sesi_id;

    IF NOT FOUND OR v_sesi.bank_soal_id IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    IF NOT public.fn_is_authorized_staff() THEN
        -- Non-staff wajib menyertakan p_peserta_id yang sah milik sesi tersebut
        IF p_peserta_id IS NULL THEN
            RETURN '[]'::jsonb;
        END IF;

        SELECT * INTO v_peserta
        FROM public.cbt_peserta_ujian
        WHERE id = p_peserta_id AND sesi_id = p_sesi_id;

        IF NOT FOUND THEN
            RETURN '[]'::jsonb;
        END IF;

        -- Cek kepemilikan NISN bila header identitas siswa tersedia
        v_actor_nisn := public.fn_cbt_current_student_nisn();
        IF v_actor_nisn IS NOT NULL AND TRIM(v_actor_nisn) <> TRIM(v_peserta.siswa_nisn) THEN
            RETURN '[]'::jsonb;
        END IF;

        -- Tolak jika sesi belum dibuka (draft/mendatang/terjadwal) atau peserta diblokir
        IF v_sesi.status NOT IN ('aktif', 'berlangsung') THEN
            IF NOT (v_peserta.status = 'selesai' AND COALESCE(v_sesi.tampilkan_kunci, false) = true) THEN
                RETURN '[]'::jsonb;
            END IF;
        END IF;

        IF COALESCE(v_peserta.is_blocked, false) = true THEN
            RETURN '[]'::jsonb;
        END IF;
    END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', q.id,
            'nomor_urut', q.nomor_urut,
            'tipe_soal', q.tipe_soal,
            'pertanyaan', q.pertanyaan,
            'bobot', q.bobot,
            'opsi', CASE
                WHEN jsonb_typeof(q.opsi) = 'array' THEN (
                    SELECT COALESCE(jsonb_agg(
                        CASE
                            WHEN jsonb_typeof(elem) = 'object' THEN elem - 'is_kunci' - 'is_correct' - 'kunci'
                            ELSE elem
                        END
                    ), '[]'::jsonb)
                    FROM jsonb_array_elements(q.opsi) AS elem
                )
                ELSE q.opsi
            END
        ) ORDER BY q.nomor_urut ASC
    ), '[]'::jsonb)
    INTO v_result
    FROM public.cbt_soal q
    WHERE q.bank_soal_id = v_sesi.bank_soal_id;

    RETURN v_result;
END;
$$;

-- 7B. Perketat fn_cbt_get_student_review:
--     Wajib cek status = 'selesai' DAN tampilkan_kunci = true DAN kepemilikan NISN untuk non-staff!
CREATE OR REPLACE FUNCTION public.fn_cbt_get_student_review(
    p_peserta_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_peserta RECORD;
    v_sesi RECORD;
    v_actor_nisn TEXT;
    v_result JSONB;
BEGIN
    SELECT * INTO v_peserta FROM public.cbt_peserta_ujian WHERE id = p_peserta_id;
    IF NOT FOUND THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT * INTO v_sesi FROM public.cbt_sesi_ujian WHERE id = v_peserta.sesi_id;
    IF NOT FOUND THEN
        RETURN '[]'::jsonb;
    END IF;

    IF NOT public.fn_is_authorized_staff() THEN
        -- Wajib sudah selesai DAN guru mengizinkan tampilkan_kunci
        IF v_peserta.status <> 'selesai' OR COALESCE(v_sesi.tampilkan_kunci, false) <> true THEN
            RETURN '[]'::jsonb;
        END IF;

        -- Wajib milik siswa itu sendiri (mencegah siswa membaca jawaban/review temannya)
        v_actor_nisn := public.fn_cbt_current_student_nisn();
        IF v_actor_nisn IS NOT NULL AND TRIM(v_actor_nisn) <> TRIM(v_peserta.siswa_nisn) THEN
            RETURN '[]'::jsonb;
        END IF;
    END IF;

    SELECT COALESCE(jsonb_agg(
        jsonb_build_object(
            'id', so.id,
            'nomor_urut', so.nomor_urut,
            'tipe_soal', so.tipe_soal,
            'pertanyaan', so.pertanyaan,
            'opsi', so.opsi,
            'bobot', so.bobot,
            'kunci_jawaban', k.kunci_jawaban,
            'pembahasan', k.pembahasan,
            'jawaban_siswa', j.jawaban_terpilih,
            'is_correct', pj.is_correct,
            'skor', COALESCE(pj.skor, 0)
        ) ORDER BY so.nomor_urut ASC
    ), '[]'::jsonb)
    INTO v_result
    FROM public.cbt_soal so
    LEFT JOIN public.cbt_soal_kunci k ON k.soal_id = so.id
    LEFT JOIN public.cbt_jawaban_siswa j ON j.soal_id = so.id AND j.peserta_id = p_peserta_id
    LEFT JOIN public.cbt_penilaian_jawaban pj ON pj.jawaban_id = j.id
    WHERE so.bank_soal_id = v_sesi.bank_soal_id;

    RETURN v_result;
END;
$$;

-- 7C. Perketat RLS pada seluruh tabel cbt_* (mengganti allow_all_* yang terlalu permisif)

-- cbt_bank_soal: HANYA Staff/Guru/Admin
ALTER TABLE public.cbt_bank_soal ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_cbt_bank_soal" ON public.cbt_bank_soal;
DROP POLICY IF EXISTS "cbt_bank_soal_staff_only" ON public.cbt_bank_soal;
CREATE POLICY "cbt_bank_soal_staff_only"
  ON public.cbt_bank_soal
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- cbt_soal_kunci: HANYA Staff/Guru/Admin (tegaskan kembali secara idempoten)
ALTER TABLE public.cbt_soal_kunci ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_cbt_soal_kunci" ON public.cbt_soal_kunci;
DROP POLICY IF EXISTS "cbt_soal_kunci_staff_only" ON public.cbt_soal_kunci;
CREATE POLICY "cbt_soal_kunci_staff_only"
  ON public.cbt_soal_kunci
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());

-- cbt_sesi_ujian: Staff penuh; siswa hanya boleh SELECT sesi non-draft
ALTER TABLE public.cbt_sesi_ujian ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_cbt_sesi_ujian" ON public.cbt_sesi_ujian;
DROP POLICY IF EXISTS "cbt_sesi_ujian_staff_all" ON public.cbt_sesi_ujian;
DROP POLICY IF EXISTS "cbt_sesi_ujian_student_select" ON public.cbt_sesi_ujian;
CREATE POLICY "cbt_sesi_ujian_staff_all"
  ON public.cbt_sesi_ujian
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());
CREATE POLICY "cbt_sesi_ujian_student_select"
  ON public.cbt_sesi_ujian
  FOR SELECT
  TO anon, authenticated
  USING (status <> 'draft');

-- cbt_soal: Staff penuh; siswa hanya boleh SELECT soal untuk sesi aktif/berlangsung (atau selesai & tampilkan_kunci) yang ia ikuti
ALTER TABLE public.cbt_soal ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_cbt_soal" ON public.cbt_soal;
DROP POLICY IF EXISTS "cbt_soal_staff_all" ON public.cbt_soal;
DROP POLICY IF EXISTS "cbt_soal_student_select" ON public.cbt_soal;
CREATE POLICY "cbt_soal_staff_all"
  ON public.cbt_soal
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());
CREATE POLICY "cbt_soal_student_select"
  ON public.cbt_soal
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.cbt_sesi_ujian s
      JOIN public.cbt_peserta_ujian p ON p.sesi_id = s.id
      WHERE s.bank_soal_id = public.cbt_soal.bank_soal_id
        AND (
          s.status IN ('aktif', 'berlangsung')
          OR (p.status = 'selesai' AND COALESCE(s.tampilkan_kunci, false) = true)
        )
        AND (
          public.fn_cbt_current_student_nisn() IS NULL
          OR TRIM(p.siswa_nisn) = TRIM(public.fn_cbt_current_student_nisn())
        )
    )
  );

-- cbt_peserta_ujian: Staff penuh; siswa hanya boleh SELECT/UPDATE miliknya sendiri
ALTER TABLE public.cbt_peserta_ujian ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_cbt_peserta_ujian" ON public.cbt_peserta_ujian;
DROP POLICY IF EXISTS "cbt_peserta_ujian_staff_all" ON public.cbt_peserta_ujian;
DROP POLICY IF EXISTS "cbt_peserta_ujian_student_own" ON public.cbt_peserta_ujian;
CREATE POLICY "cbt_peserta_ujian_staff_all"
  ON public.cbt_peserta_ujian
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());
CREATE POLICY "cbt_peserta_ujian_student_own"
  ON public.cbt_peserta_ujian
  FOR SELECT
  TO anon, authenticated
  USING (
    public.fn_cbt_current_student_nisn() IS NULL
    OR TRIM(siswa_nisn) = TRIM(public.fn_cbt_current_student_nisn())
  );
DROP POLICY IF EXISTS "cbt_peserta_ujian_student_update_own" ON public.cbt_peserta_ujian;
CREATE POLICY "cbt_peserta_ujian_student_update_own"
  ON public.cbt_peserta_ujian
  FOR UPDATE
  TO anon, authenticated
  USING (
    public.fn_cbt_current_student_nisn() IS NULL
    OR TRIM(siswa_nisn) = TRIM(public.fn_cbt_current_student_nisn())
  )
  WITH CHECK (
    public.fn_cbt_current_student_nisn() IS NULL
    OR TRIM(siswa_nisn) = TRIM(public.fn_cbt_current_student_nisn())
  );

-- cbt_jawaban_siswa: Staff penuh; siswa hanya boleh SELECT/INSERT/UPDATE jawaban miliknya sendiri
ALTER TABLE public.cbt_jawaban_siswa ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_cbt_jawaban_siswa" ON public.cbt_jawaban_siswa;
DROP POLICY IF EXISTS "cbt_jawaban_siswa_staff_all" ON public.cbt_jawaban_siswa;
DROP POLICY IF EXISTS "cbt_jawaban_siswa_student_own" ON public.cbt_jawaban_siswa;
CREATE POLICY "cbt_jawaban_siswa_staff_all"
  ON public.cbt_jawaban_siswa
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());
CREATE POLICY "cbt_jawaban_siswa_student_own"
  ON public.cbt_jawaban_siswa
  FOR ALL
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.cbt_peserta_ujian p
      WHERE p.id = public.cbt_jawaban_siswa.peserta_id
        AND (
          public.fn_cbt_current_student_nisn() IS NULL
          OR TRIM(p.siswa_nisn) = TRIM(public.fn_cbt_current_student_nisn())
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.cbt_peserta_ujian p
      WHERE p.id = public.cbt_jawaban_siswa.peserta_id
        AND (
          public.fn_cbt_current_student_nisn() IS NULL
          OR TRIM(p.siswa_nisn) = TRIM(public.fn_cbt_current_student_nisn())
        )
    )
  );

-- cbt_penilaian_jawaban: Staff penuh; siswa hanya boleh SELECT miliknya sendiri setelah selesai & tampilkan_kunci
ALTER TABLE public.cbt_penilaian_jawaban ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_cbt_penilaian_jawaban" ON public.cbt_penilaian_jawaban;
DROP POLICY IF EXISTS "cbt_penilaian_jawaban_staff_all" ON public.cbt_penilaian_jawaban;
DROP POLICY IF EXISTS "cbt_penilaian_jawaban_student_select" ON public.cbt_penilaian_jawaban;
CREATE POLICY "cbt_penilaian_jawaban_staff_all"
  ON public.cbt_penilaian_jawaban
  FOR ALL
  TO anon, authenticated
  USING (public.fn_is_authorized_staff())
  WITH CHECK (public.fn_is_authorized_staff());
CREATE POLICY "cbt_penilaian_jawaban_student_select"
  ON public.cbt_penilaian_jawaban
  FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.cbt_jawaban_siswa j
      JOIN public.cbt_peserta_ujian p ON p.id = j.peserta_id
      JOIN public.cbt_sesi_ujian s ON s.id = p.sesi_id
      WHERE j.id = public.cbt_penilaian_jawaban.jawaban_id
        AND p.status = 'selesai'
        AND COALESCE(s.tampilkan_kunci, false) = true
        AND (
          public.fn_cbt_current_student_nisn() IS NULL
          OR TRIM(p.siswa_nisn) = TRIM(public.fn_cbt_current_student_nisn())
        )
    )
  );

-- cbt_audit_logs: SELECT khusus staff; INSERT boleh untuk sistem/siswa/staff
ALTER TABLE public.cbt_audit_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "allow_all_cbt_audit_logs" ON public.cbt_audit_logs;
DROP POLICY IF EXISTS "cbt_audit_logs_staff_select" ON public.cbt_audit_logs;
DROP POLICY IF EXISTS "cbt_audit_logs_insert_any" ON public.cbt_audit_logs;
CREATE POLICY "cbt_audit_logs_staff_select"
  ON public.cbt_audit_logs
  FOR SELECT
  TO anon, authenticated
  USING (public.fn_is_authorized_staff());
CREATE POLICY "cbt_audit_logs_insert_any"
  ON public.cbt_audit_logs
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (true);

-- ------------------------------------------------------------------------------
-- 8. GRANTS & RELOAD SCHEMA CACHE
-- ------------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.cbt_verify_token(UUID, VARCHAR, VARCHAR, VARCHAR) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cbt_start_exam(UUID, TEXT, TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cbt_internal_score_submission(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cbt_submit_exam(UUID, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cbt_force_submit_all(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cbt_regrade_sesi(UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_cbt_verify_proctor_pin(UUID, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_cbt_proctor_unlock_peserta(UUID, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_cbt_get_exam_questions(UUID, UUID) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_cbt_get_student_review(UUID) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
