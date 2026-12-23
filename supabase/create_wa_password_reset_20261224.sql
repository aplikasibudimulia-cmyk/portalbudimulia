-- ============================================================================
-- FITUR LUPA PASSWORD VIA OTP WHATSAPP (META CLOUD API — GRATIS SERVICE REPLY)
-- Jalankan di project Singapore (idempotent).
-- ============================================================================

-- 1. Tambah kolom tanggal_lahir opsional pada tabel guru (untuk verifikasi lupa password guru)
ALTER TABLE public.guru
    ADD COLUMN IF NOT EXISTS tanggal_lahir DATE;

-- 2. Tabel permintaan reset password via OTP WhatsApp (100% dikunci dari anon/authenticated)
CREATE TABLE IF NOT EXISTS public.password_reset_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    req_code VARCHAR(16) NOT NULL UNIQUE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('murid', 'orang_tua', 'guru')),
    akun_id UUID,
    foreign_id TEXT NOT NULL,
    username TEXT,
    display_name TEXT,
    phone_normalized VARCHAR(24) NOT NULL,
    otp_hash TEXT,
    otp_sent_at TIMESTAMPTZ,
    status VARCHAR(20) NOT NULL DEFAULT 'AWAITING_WA'
        CHECK (status IN ('AWAITING_WA', 'OTP_SENT', 'COMPLETED', 'EXPIRED', 'LOCKED')),
    attempts INT NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pwd_reset_req_code ON public.password_reset_requests (req_code);
CREATE INDEX IF NOT EXISTS idx_pwd_reset_phone_created ON public.password_reset_requests (phone_normalized, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pwd_reset_expires ON public.password_reset_requests (expires_at);

-- RLS ketat: HANYA service_role (Edge Functions) yang boleh membaca/menulis tabel ini!
ALTER TABLE public.password_reset_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.password_reset_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.password_reset_requests TO service_role;

-- 3. RPC khusus service_role untuk update password atomik (akun_pengguna + auth.users + sinkron tabel profil)
CREATE OR REPLACE FUNCTION public.fn_wa_complete_password_reset(
    p_akun_id UUID,
    p_role TEXT,
    p_foreign_id TEXT,
    p_new_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $$
DECLARE
    v_hash TEXT;
    v_updated_akun BOOLEAN := FALSE;
BEGIN
    IF COALESCE(auth.role(), '') <> 'service_role' THEN
        RETURN jsonb_build_object('ok', false, 'msg', 'Akses ditolak: hanya service_role.');
    END IF;

    IF p_new_password IS NULL OR LENGTH(TRIM(p_new_password)) < 6 THEN
        RETURN jsonb_build_object('ok', false, 'msg', 'Password baru minimal 6 karakter.');
    END IF;

    v_hash := extensions.crypt(p_new_password, extensions.gen_salt('bf', 10));

    IF p_akun_id IS NOT NULL THEN
        UPDATE auth.users
        SET encrypted_password = v_hash,
            updated_at = NOW()
        WHERE id = p_akun_id;

        UPDATE public.akun_pengguna
        SET password = v_hash,
            updated_at = NOW()
        WHERE id = p_akun_id;

        v_updated_akun := FOUND;
    END IF;

    -- Sinkronkan plain-text kode_akses / ortu_password agar konsisten dengan mekanisme login eBudiMulia
    IF LOWER(COALESCE(p_role, '')) = 'murid' AND p_foreign_id IS NOT NULL THEN
        UPDATE public.siswa_permanent
        SET kode_akses = p_new_password
        WHERE nisn = p_foreign_id;
    ELSIF LOWER(COALESCE(p_role, '')) = 'orang_tua' AND p_foreign_id IS NOT NULL THEN
        UPDATE public.siswa_permanent
        SET ortu_password = p_new_password
        WHERE nisn = p_foreign_id;
    ELSIF LOWER(COALESCE(p_role, '')) = 'guru' AND p_foreign_id IS NOT NULL THEN
        UPDATE public.guru
        SET kode_akses = p_new_password
        WHERE id::text = p_foreign_id;
    END IF;

    -- Revoke sesi app_sessions lama agar perangkat lain wajib login ulang dengan password baru
    IF p_akun_id IS NOT NULL THEN
        DELETE FROM public.app_sessions WHERE akun_id = p_akun_id;
    END IF;

    RETURN jsonb_build_object('ok', true, 'updated_akun', v_updated_akun);
EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'msg', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_wa_complete_password_reset(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_wa_complete_password_reset(UUID, TEXT, TEXT, TEXT) TO service_role;
