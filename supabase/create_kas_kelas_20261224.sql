-- ============================================================================
-- FITUR KAS KELAS (eBudiMulia)
-- Tabel, Index, Helper Keamanan, RLS Ketat, Guard Trigger, RPC, Storage & Realtime
-- Aman dijalankan ulang (idempotent). Jalankan di project Singapore.
-- ============================================================================

-- 1. TABEL PENGATURAN KAS PER KELAS & TAHUN AJARAN
CREATE TABLE IF NOT EXISTS public.kas_kelas_config (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kelas VARCHAR(50) NOT NULL,
    tahun_ajaran_id VARCHAR(100) NOT NULL,
    nominal_bulanan NUMERIC(14,2) NOT NULL DEFAULT 10000.00 CHECK (nominal_bulanan >= 0),
    saldo_awal NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (saldo_awal >= 0),
    catatan_saldo_awal TEXT,
    updated_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_kas_kelas_config UNIQUE (kelas, tahun_ajaran_id)
);

CREATE INDEX IF NOT EXISTS idx_kas_kelas_config_kelas_ta
    ON public.kas_kelas_config (kelas, tahun_ajaran_id);

-- 2. TABEL PETUGAS BENDAHARA KAS KELAS (Bisa 1 atau lebih siswa, bebas sama/beda dari Bendahara Tabungan)
CREATE TABLE IF NOT EXISTS public.kas_kelas_bendahara (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kelas VARCHAR(50) NOT NULL,
    siswa_nisn VARCHAR(50) NOT NULL,
    tahun_ajaran_id VARCHAR(100) NOT NULL,
    ditunjuk_oleh TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_kas_kelas_bendahara UNIQUE (kelas, siswa_nisn, tahun_ajaran_id)
);

CREATE INDEX IF NOT EXISTS idx_kas_kelas_bendahara_nisn
    ON public.kas_kelas_bendahara (siswa_nisn);
CREATE INDEX IF NOT EXISTS idx_kas_kelas_bendahara_kelas_ta
    ON public.kas_kelas_bendahara (kelas, tahun_ajaran_id);

-- 3. TABEL PEMBAYARAN IURAN KAS BULANAN (Mendukung ceklis lunas & cicilan custom berkali-kali)
CREATE TABLE IF NOT EXISTS public.kas_kelas_iuran (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kelas VARCHAR(50) NOT NULL,
    tahun_ajaran_id VARCHAR(100) NOT NULL,
    siswa_nisn VARCHAR(50) NOT NULL,
    bulan INT NOT NULL CHECK (bulan BETWEEN 1 AND 12),
    tahun INT NOT NULL CHECK (tahun BETWEEN 2020 AND 2100),
    jumlah NUMERIC(14,2) NOT NULL CHECK (jumlah > 0),
    tipe_bayar VARCHAR(20) NOT NULL DEFAULT 'LUNAS' CHECK (tipe_bayar IN ('LUNAS', 'CICIL')),
    keterangan TEXT,
    diinput_oleh_role VARCHAR(30) NOT NULL DEFAULT 'guru' CHECK (diinput_oleh_role IN ('admin', 'guru', 'bendahara')),
    diinput_oleh_id TEXT,
    diinput_oleh_nama TEXT,
    tanggal_bayar DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Jakarta')::date),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kas_kelas_iuran_kelas_ta
    ON public.kas_kelas_iuran (kelas, tahun_ajaran_id);
CREATE INDEX IF NOT EXISTS idx_kas_kelas_iuran_nisn_ta
    ON public.kas_kelas_iuran (siswa_nisn, tahun_ajaran_id);
CREATE INDEX IF NOT EXISTS idx_kas_kelas_iuran_periode
    ON public.kas_kelas_iuran (kelas, tahun_ajaran_id, tahun, bulan);
CREATE INDEX IF NOT EXISTS idx_kas_kelas_iuran_created
    ON public.kas_kelas_iuran (created_at DESC);

-- 4. TABEL CATATAN PENGELUARAN KAS KELAS
CREATE TABLE IF NOT EXISTS public.kas_kelas_pengeluaran (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kelas VARCHAR(50) NOT NULL,
    tahun_ajaran_id VARCHAR(100) NOT NULL,
    tanggal DATE NOT NULL DEFAULT ((NOW() AT TIME ZONE 'Asia/Jakarta')::date),
    kategori VARCHAR(60) NOT NULL DEFAULT 'Perlengkapan Kelas',
    jumlah NUMERIC(14,2) NOT NULL CHECK (jumlah > 0),
    keterangan TEXT NOT NULL,
    bukti_url TEXT,
    diinput_oleh_role VARCHAR(30) NOT NULL DEFAULT 'guru' CHECK (diinput_oleh_role IN ('admin', 'guru', 'bendahara')),
    diinput_oleh_id TEXT,
    diinput_oleh_nama TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kas_kelas_pengeluaran_kelas_ta
    ON public.kas_kelas_pengeluaran (kelas, tahun_ajaran_id);
CREATE INDEX IF NOT EXISTS idx_kas_kelas_pengeluaran_tanggal
    ON public.kas_kelas_pengeluaran (tanggal DESC, created_at DESC);

-- ============================================================================
-- 5. FUNGSI HELPER KEAMANAN (SECURITY DEFINER)
-- ============================================================================

-- Cek apakah siswa terverifikasi terdaftar di kelas tertentu (pada TA aktif)
CREATE OR REPLACE FUNCTION public.fn_is_student_in_kelas(p_kelas TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
    v_nisn TEXT;
BEGIN
    v_nisn := TRIM(COALESCE(public.fn_get_verified_student_nisn(), ''));
    IF v_nisn = '' OR p_kelas IS NULL OR TRIM(p_kelas) = '' THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.enrollment e
        LEFT JOIN public.tahun_ajaran ta ON ta.id = e.tahun_ajaran_id
        WHERE public.fn_nisn_match(e.nisn, v_nisn)
          AND UPPER(REPLACE(COALESCE(e.kelas, ''), ' ', '')) = UPPER(REPLACE(COALESCE(p_kelas, ''), ' ', ''))
          AND (ta.is_aktif = TRUE OR ta.id IS NULL)
    );
END;
$$;

-- Cek apakah siswa terverifikasi ditunjuk sebagai Bendahara Kas untuk kelas tertentu
CREATE OR REPLACE FUNCTION public.fn_is_bendahara_kas_for_kelas(p_kelas TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
    v_nisn TEXT;
BEGIN
    v_nisn := TRIM(COALESCE(public.fn_get_verified_student_nisn(), ''));
    IF v_nisn = '' OR p_kelas IS NULL OR TRIM(p_kelas) = '' THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.kas_kelas_bendahara kb
        LEFT JOIN public.tahun_ajaran ta ON ta.id::text = kb.tahun_ajaran_id::text
        WHERE public.fn_nisn_match(kb.siswa_nisn, v_nisn)
          AND UPPER(REPLACE(COALESCE(kb.kelas, ''), ' ', '')) = UPPER(REPLACE(COALESCE(p_kelas, ''), ' ', ''))
          AND (ta.is_aktif = TRUE OR ta.id IS NULL)
    );
END;
$$;

-- Cek apakah siswa terverifikasi adalah Bendahara Kas di kelas mana pun (untuk upload nota)
CREATE OR REPLACE FUNCTION public.fn_is_any_bendahara_kas()
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
    v_nisn TEXT;
BEGIN
    v_nisn := TRIM(COALESCE(public.fn_get_verified_student_nisn(), ''));
    IF v_nisn = '' THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.kas_kelas_bendahara kb
        LEFT JOIN public.tahun_ajaran ta ON ta.id::text = kb.tahun_ajaran_id::text
        WHERE public.fn_nisn_match(kb.siswa_nisn, v_nisn)
          AND (ta.is_aktif = TRUE OR ta.id IS NULL)
    );
END;
$$;

-- RPC aman untuk mengambil daftar siswa sekelas (HANYA nisn, nama_lengkap, kelas) bagi Staff atau Bendahara Kas
CREATE OR REPLACE FUNCTION public.fn_kas_kelas_get_siswa(
    p_kelas TEXT,
    p_tahun_ajaran_id TEXT DEFAULT NULL
)
RETURNS TABLE (
    nisn TEXT,
    nama_lengkap TEXT,
    kelas TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
    v_ta_id TEXT;
BEGIN
    IF NOT (public.fn_is_authorized_staff() OR public.fn_is_bendahara_kas_for_kelas(p_kelas)) THEN
        RAISE EXCEPTION 'Akses ditolak: Hanya Guru/Admin atau Bendahara Kas kelas ini yang dapat mengakses daftar siswa.';
    END IF;

    v_ta_id := NULLIF(TRIM(COALESCE(p_tahun_ajaran_id, '')), '');
    IF v_ta_id IS NULL THEN
        SELECT ta.id::text INTO v_ta_id FROM public.tahun_ajaran ta WHERE ta.is_aktif = TRUE LIMIT 1;
    END IF;

    RETURN QUERY
    SELECT DISTINCT
        sp.nisn::text,
        sp.nama_lengkap::text,
        e.kelas::text
    FROM public.enrollment e
    JOIN public.siswa_permanent sp ON sp.nisn = e.nisn
    WHERE UPPER(REPLACE(COALESCE(e.kelas, ''), ' ', '')) = UPPER(REPLACE(COALESCE(p_kelas, ''), ' ', ''))
      AND (v_ta_id IS NULL OR e.tahun_ajaran_id::text = v_ta_id)
    ORDER BY sp.nama_lengkap::text ASC;
END;
$$;

-- RPC aman untuk ringkasan transparansi Kas Kelas (saldo & pemasukan per bulan) bagi Siswa sekelas (read-only)
-- Tidak membocorkan status bayar individu teman sekelasnya!
CREATE OR REPLACE FUNCTION public.fn_kas_kelas_ringkasan_siswa(
    p_kelas TEXT,
    p_tahun_ajaran_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
    v_ta_id TEXT;
    v_saldo_awal NUMERIC(14,2) := 0;
    v_nominal_bulanan NUMERIC(14,2) := 10000;
    v_catatan_saldo_awal TEXT := NULL;
    v_total_iuran NUMERIC(14,2) := 0;
    v_total_pengeluaran NUMERIC(14,2) := 0;
    v_jumlah_siswa INT := 0;
    v_pemasukan_per_bulan JSONB := '[]'::jsonb;
BEGIN
    IF NOT (public.fn_is_authorized_staff() OR public.fn_is_student_in_kelas(p_kelas)) THEN
        RAISE EXCEPTION 'Akses ditolak: Anda tidak terdaftar di kelas ini.';
    END IF;

    v_ta_id := NULLIF(TRIM(COALESCE(p_tahun_ajaran_id, '')), '');
    IF v_ta_id IS NULL THEN
        SELECT ta.id::text INTO v_ta_id FROM public.tahun_ajaran ta WHERE ta.is_aktif = TRUE LIMIT 1;
    END IF;

    SELECT
        COALESCE(c.saldo_awal, 0),
        COALESCE(c.nominal_bulanan, 10000),
        c.catatan_saldo_awal
    INTO v_saldo_awal, v_nominal_bulanan, v_catatan_saldo_awal
    FROM public.kas_kelas_config c
    WHERE UPPER(REPLACE(c.kelas, ' ', '')) = UPPER(REPLACE(p_kelas, ' ', ''))
      AND (v_ta_id IS NULL OR c.tahun_ajaran_id = v_ta_id)
    LIMIT 1;

    v_saldo_awal := COALESCE(v_saldo_awal, 0);
    v_nominal_bulanan := COALESCE(v_nominal_bulanan, 10000);

    SELECT COALESCE(SUM(i.jumlah), 0) INTO v_total_iuran
    FROM public.kas_kelas_iuran i
    WHERE UPPER(REPLACE(i.kelas, ' ', '')) = UPPER(REPLACE(p_kelas, ' ', ''))
      AND (v_ta_id IS NULL OR i.tahun_ajaran_id = v_ta_id);

    SELECT COALESCE(SUM(p.jumlah), 0) INTO v_total_pengeluaran
    FROM public.kas_kelas_pengeluaran p
    WHERE UPPER(REPLACE(p.kelas, ' ', '')) = UPPER(REPLACE(p_kelas, ' ', ''))
      AND (v_ta_id IS NULL OR p.tahun_ajaran_id = v_ta_id);

    SELECT COUNT(DISTINCT e.nisn) INTO v_jumlah_siswa
    FROM public.enrollment e
    WHERE UPPER(REPLACE(COALESCE(e.kelas, ''), ' ', '')) = UPPER(REPLACE(p_kelas, ' ', ''))
      AND (v_ta_id IS NULL OR e.tahun_ajaran_id::text = v_ta_id);

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'tahun', x.tahun,
                'bulan', x.bulan,
                'total', x.total,
                'jumlah_transaksi', x.jml_tx,
                'jumlah_siswa_bayar', x.jml_siswa
            )
            ORDER BY x.tahun ASC, x.bulan ASC
        ),
        '[]'::jsonb
    ) INTO v_pemasukan_per_bulan
    FROM (
        SELECT
            i.tahun,
            i.bulan,
            SUM(i.jumlah) AS total,
            COUNT(*) AS jml_tx,
            COUNT(DISTINCT i.siswa_nisn) AS jml_siswa
        FROM public.kas_kelas_iuran i
        WHERE UPPER(REPLACE(i.kelas, ' ', '')) = UPPER(REPLACE(p_kelas, ' ', ''))
          AND (v_ta_id IS NULL OR i.tahun_ajaran_id = v_ta_id)
        GROUP BY i.tahun, i.bulan
    ) x;

    RETURN jsonb_build_object(
        'kelas', p_kelas,
        'tahun_ajaran_id', v_ta_id,
        'nominal_bulanan', v_nominal_bulanan,
        'saldo_awal', v_saldo_awal,
        'catatan_saldo_awal', v_catatan_saldo_awal,
        'total_iuran', v_total_iuran,
        'total_pemasukan', v_saldo_awal + v_total_iuran,
        'total_pengeluaran', v_total_pengeluaran,
        'saldo_akhir', (v_saldo_awal + v_total_iuran) - v_total_pengeluaran,
        'jumlah_siswa', v_jumlah_siswa,
        'pemasukan_per_bulan', v_pemasukan_per_bulan
    );
END;
$$;

-- ============================================================================
-- 6. GUARD TRIGGERS (ANTI-MANIPULASI)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_guard_kas_kelas_iuran()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
    v_nisn TEXT;
BEGIN
    IF public.fn_is_authorized_staff() THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        NEW.updated_at := NOW();
        RETURN NEW;
    END IF;

    v_nisn := TRIM(COALESCE(public.fn_get_verified_student_nisn(), ''));

    IF TG_OP = 'INSERT' THEN
        IF NOT public.fn_is_bendahara_kas_for_kelas(NEW.kelas) THEN
            RAISE EXCEPTION 'Akses ditolak: Hanya Guru/Admin atau Bendahara Kas resmi yang dapat mencatat iuran kas.';
        END IF;
        -- Pastikan target siswa memang anggota kelas tersebut
        IF NOT EXISTS (
            SELECT 1 FROM public.enrollment e
            WHERE public.fn_nisn_match(e.nisn, NEW.siswa_nisn)
              AND UPPER(REPLACE(COALESCE(e.kelas, ''), ' ', '')) = UPPER(REPLACE(COALESCE(NEW.kelas, ''), ' ', ''))
              AND e.tahun_ajaran_id::text = NEW.tahun_ajaran_id::text
        ) THEN
            RAISE EXCEPTION 'Akses ditolak: Siswa tujuan tidak terdaftar di kelas ini.';
        END IF;
        NEW.diinput_oleh_role := 'bendahara';
        NEW.diinput_oleh_id := v_nisn;
        NEW.updated_at := NOW();
        RETURN NEW;

    ELSIF TG_OP = 'UPDATE' THEN
        IF NOT public.fn_is_bendahara_kas_for_kelas(OLD.kelas) THEN
            RAISE EXCEPTION 'Akses ditolak: Anda tidak berwenang mengubah catatan iuran kas kelas ini.';
        END IF;
        IF OLD.diinput_oleh_role <> 'bendahara' THEN
            RAISE EXCEPTION 'Akses ditolak: Catatan yang diinput Guru/Admin hanya dapat diubah oleh Guru/Admin.';
        END IF;
        NEW.kelas := OLD.kelas;
        NEW.tahun_ajaran_id := OLD.tahun_ajaran_id;
        NEW.siswa_nisn := OLD.siswa_nisn;
        NEW.diinput_oleh_role := 'bendahara';
        NEW.updated_at := NOW();
        RETURN NEW;

    ELSIF TG_OP = 'DELETE' THEN
        IF NOT public.fn_is_bendahara_kas_for_kelas(OLD.kelas) THEN
            RAISE EXCEPTION 'Akses ditolak: Anda tidak berwenang menghapus catatan iuran kas kelas ini.';
        END IF;
        IF OLD.diinput_oleh_role <> 'bendahara' THEN
            RAISE EXCEPTION 'Akses ditolak: Catatan yang diinput Guru/Admin hanya dapat dihapus oleh Guru/Admin.';
        END IF;
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_kas_kelas_iuran ON public.kas_kelas_iuran;
CREATE TRIGGER trg_guard_kas_kelas_iuran
    BEFORE INSERT OR UPDATE OR DELETE ON public.kas_kelas_iuran
    FOR EACH ROW EXECUTE FUNCTION public.fn_guard_kas_kelas_iuran();

CREATE OR REPLACE FUNCTION public.fn_guard_kas_kelas_pengeluaran()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
    v_nisn TEXT;
BEGIN
    IF public.fn_is_authorized_staff() THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        NEW.updated_at := NOW();
        RETURN NEW;
    END IF;

    v_nisn := TRIM(COALESCE(public.fn_get_verified_student_nisn(), ''));

    IF TG_OP = 'INSERT' THEN
        IF NOT public.fn_is_bendahara_kas_for_kelas(NEW.kelas) THEN
            RAISE EXCEPTION 'Akses ditolak: Hanya Guru/Admin atau Bendahara Kas resmi yang dapat mencatat pengeluaran kas.';
        END IF;
        NEW.diinput_oleh_role := 'bendahara';
        NEW.diinput_oleh_id := v_nisn;
        NEW.updated_at := NOW();
        RETURN NEW;

    ELSIF TG_OP = 'UPDATE' THEN
        IF NOT public.fn_is_bendahara_kas_for_kelas(OLD.kelas) THEN
            RAISE EXCEPTION 'Akses ditolak: Anda tidak berwenang mengubah pengeluaran kas kelas ini.';
        END IF;
        IF OLD.diinput_oleh_role <> 'bendahara' THEN
            RAISE EXCEPTION 'Akses ditolak: Pengeluaran yang diinput Guru/Admin hanya dapat diubah oleh Guru/Admin.';
        END IF;
        NEW.kelas := OLD.kelas;
        NEW.tahun_ajaran_id := OLD.tahun_ajaran_id;
        NEW.diinput_oleh_role := 'bendahara';
        NEW.updated_at := NOW();
        RETURN NEW;

    ELSIF TG_OP = 'DELETE' THEN
        IF NOT public.fn_is_bendahara_kas_for_kelas(OLD.kelas) THEN
            RAISE EXCEPTION 'Akses ditolak: Anda tidak berwenang menghapus pengeluaran kas kelas ini.';
        END IF;
        IF OLD.diinput_oleh_role <> 'bendahara' THEN
            RAISE EXCEPTION 'Akses ditolak: Pengeluaran yang diinput Guru/Admin hanya dapat dihapus oleh Guru/Admin.';
        END IF;
        RETURN OLD;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_kas_kelas_pengeluaran ON public.kas_kelas_pengeluaran;
CREATE TRIGGER trg_guard_kas_kelas_pengeluaran
    BEFORE INSERT OR UPDATE OR DELETE ON public.kas_kelas_pengeluaran
    FOR EACH ROW EXECUTE FUNCTION public.fn_guard_kas_kelas_pengeluaran();

-- ============================================================================
-- 7. ROW LEVEL SECURITY (RLS) KETAT PADA 4 TABEL
-- ============================================================================

ALTER TABLE public.kas_kelas_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kas_kelas_bendahara ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kas_kelas_iuran ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kas_kelas_pengeluaran ENABLE ROW LEVEL SECURITY;

-- Cabut hak berbahaya dari anon & authenticated (hanya SELECT/INSERT/UPDATE/DELETE sesuai RLS)
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.kas_kelas_config FROM anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.kas_kelas_bendahara FROM anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.kas_kelas_iuran FROM anon, authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.kas_kelas_pengeluaran FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.kas_kelas_config TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kas_kelas_bendahara TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kas_kelas_iuran TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kas_kelas_pengeluaran TO anon, authenticated, service_role;

-- kas_kelas_config
DROP POLICY IF EXISTS "rls_select_kas_kelas_config" ON public.kas_kelas_config;
CREATE POLICY "rls_select_kas_kelas_config" ON public.kas_kelas_config
    FOR SELECT TO anon, authenticated
    USING (public.fn_is_authorized_staff() OR public.fn_is_student_in_kelas(kelas));

DROP POLICY IF EXISTS "rls_write_kas_kelas_config" ON public.kas_kelas_config;
CREATE POLICY "rls_write_kas_kelas_config" ON public.kas_kelas_config
    FOR ALL TO anon, authenticated
    USING (public.fn_is_authorized_staff())
    WITH CHECK (public.fn_is_authorized_staff());

-- kas_kelas_bendahara
DROP POLICY IF EXISTS "rls_select_kas_kelas_bendahara" ON public.kas_kelas_bendahara;
CREATE POLICY "rls_select_kas_kelas_bendahara" ON public.kas_kelas_bendahara
    FOR SELECT TO anon, authenticated
    USING (
        public.fn_is_authorized_staff()
        OR public.fn_is_student_in_kelas(kelas)
        OR public.fn_nisn_match(siswa_nisn, public.fn_get_verified_student_nisn())
    );

DROP POLICY IF EXISTS "rls_write_kas_kelas_bendahara" ON public.kas_kelas_bendahara;
CREATE POLICY "rls_write_kas_kelas_bendahara" ON public.kas_kelas_bendahara
    FOR ALL TO anon, authenticated
    USING (public.fn_is_authorized_staff())
    WITH CHECK (public.fn_is_authorized_staff());

-- kas_kelas_iuran
DROP POLICY IF EXISTS "rls_select_kas_kelas_iuran" ON public.kas_kelas_iuran;
CREATE POLICY "rls_select_kas_kelas_iuran" ON public.kas_kelas_iuran
    FOR SELECT TO anon, authenticated
    USING (
        public.fn_is_authorized_staff()
        OR public.fn_is_bendahara_kas_for_kelas(kelas)
        OR public.fn_nisn_match(siswa_nisn, public.fn_get_verified_student_nisn())
    );

DROP POLICY IF EXISTS "rls_insert_kas_kelas_iuran" ON public.kas_kelas_iuran;
CREATE POLICY "rls_insert_kas_kelas_iuran" ON public.kas_kelas_iuran
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        public.fn_is_authorized_staff()
        OR public.fn_is_bendahara_kas_for_kelas(kelas)
    );

DROP POLICY IF EXISTS "rls_update_kas_kelas_iuran" ON public.kas_kelas_iuran;
CREATE POLICY "rls_update_kas_kelas_iuran" ON public.kas_kelas_iuran
    FOR UPDATE TO anon, authenticated
    USING (
        public.fn_is_authorized_staff()
        OR (public.fn_is_bendahara_kas_for_kelas(kelas) AND diinput_oleh_role = 'bendahara')
    )
    WITH CHECK (
        public.fn_is_authorized_staff()
        OR (public.fn_is_bendahara_kas_for_kelas(kelas) AND diinput_oleh_role = 'bendahara')
    );

DROP POLICY IF EXISTS "rls_delete_kas_kelas_iuran" ON public.kas_kelas_iuran;
CREATE POLICY "rls_delete_kas_kelas_iuran" ON public.kas_kelas_iuran
    FOR DELETE TO anon, authenticated
    USING (
        public.fn_is_authorized_staff()
        OR (public.fn_is_bendahara_kas_for_kelas(kelas) AND diinput_oleh_role = 'bendahara')
    );

-- kas_kelas_pengeluaran
DROP POLICY IF EXISTS "rls_select_kas_kelas_pengeluaran" ON public.kas_kelas_pengeluaran;
CREATE POLICY "rls_select_kas_kelas_pengeluaran" ON public.kas_kelas_pengeluaran
    FOR SELECT TO anon, authenticated
    USING (
        public.fn_is_authorized_staff()
        OR public.fn_is_student_in_kelas(kelas)
    );

DROP POLICY IF EXISTS "rls_insert_kas_kelas_pengeluaran" ON public.kas_kelas_pengeluaran;
CREATE POLICY "rls_insert_kas_kelas_pengeluaran" ON public.kas_kelas_pengeluaran
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        public.fn_is_authorized_staff()
        OR public.fn_is_bendahara_kas_for_kelas(kelas)
    );

DROP POLICY IF EXISTS "rls_update_kas_kelas_pengeluaran" ON public.kas_kelas_pengeluaran;
CREATE POLICY "rls_update_kas_kelas_pengeluaran" ON public.kas_kelas_pengeluaran
    FOR UPDATE TO anon, authenticated
    USING (
        public.fn_is_authorized_staff()
        OR (public.fn_is_bendahara_kas_for_kelas(kelas) AND diinput_oleh_role = 'bendahara')
    )
    WITH CHECK (
        public.fn_is_authorized_staff()
        OR (public.fn_is_bendahara_kas_for_kelas(kelas) AND diinput_oleh_role = 'bendahara')
    );

DROP POLICY IF EXISTS "rls_delete_kas_kelas_pengeluaran" ON public.kas_kelas_pengeluaran;
CREATE POLICY "rls_delete_kas_kelas_pengeluaran" ON public.kas_kelas_pengeluaran
    FOR DELETE TO anon, authenticated
    USING (
        public.fn_is_authorized_staff()
        OR (public.fn_is_bendahara_kas_for_kelas(kelas) AND diinput_oleh_role = 'bendahara')
    );

-- Hak EXECUTE untuk RPC
GRANT EXECUTE ON FUNCTION public.fn_is_student_in_kelas(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_is_bendahara_kas_for_kelas(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_is_any_bendahara_kas() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_kas_kelas_get_siswa(TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_kas_kelas_ringkasan_siswa(TEXT, TEXT) TO anon, authenticated, service_role;

-- ============================================================================
-- 8. STORAGE BUCKET NOTA PENGELUARAN KAS + POLICY
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'kas-kelas-nota',
    'kas-kelas-nota',
    TRUE,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "kas_kelas_nota_public_read" ON storage.objects;
CREATE POLICY "kas_kelas_nota_public_read" ON storage.objects
    FOR SELECT TO public
    USING (bucket_id = 'kas-kelas-nota');

DROP POLICY IF EXISTS "kas_kelas_nota_staff_bendahara_insert" ON storage.objects;
CREATE POLICY "kas_kelas_nota_staff_bendahara_insert" ON storage.objects
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        bucket_id = 'kas-kelas-nota'
        AND (public.fn_is_authorized_staff() OR public.fn_is_any_bendahara_kas())
    );

DROP POLICY IF EXISTS "kas_kelas_nota_staff_bendahara_delete" ON storage.objects;
CREATE POLICY "kas_kelas_nota_staff_bendahara_delete" ON storage.objects
    FOR DELETE TO anon, authenticated
    USING (
        bucket_id = 'kas-kelas-nota'
        AND (public.fn_is_authorized_staff() OR public.fn_is_any_bendahara_kas())
    );

-- ============================================================================
-- 9. AKTIFKAN REALTIME PUBLICATION
-- ============================================================================
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['kas_kelas_config', 'kas_kelas_bendahara', 'kas_kelas_iuran', 'kas_kelas_pengeluaran']
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
        END IF;
    END LOOP;
END $$;
