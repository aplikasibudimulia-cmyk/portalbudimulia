import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}

function jsonRes(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  })
}

function normalizePhoneID(raw: string): string {
  const digits = String(raw || "").replace(/[^\d]/g, "")
  if (!digits) return ""
  if (digits.startsWith("0")) return "62" + digits.slice(1)
  if (digits.startsWith("8")) return "62" + digits
  return digits
}

function phonesMatch(a: string, b: string): boolean {
  const na = normalizePhoneID(a)
  const nb = normalizePhoneID(b)
  if (!na || !nb || na.length < 9 || nb.length < 9) return false
  return na === nb
}

function normalizeDateYYYYMMDD(raw: string): string {
  const s = String(raw || "").trim()
  if (!s) return ""
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/)
  if (m) {
    return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`
  }
  return s
}

function maskName(name: string): string {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean)
  return parts
    .map((p) => (p.length <= 2 ? p[0] + "*" : p.slice(0, 2) + "*".repeat(Math.min(4, p.length - 2))))
    .join(" ")
}

function maskPhone(phone: string): string {
  const p = normalizePhoneID(phone)
  if (p.length < 8) return p
  return p.slice(0, 5) + "****" + p.slice(-3)
}

function generateReqCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const arr = new Uint8Array(6)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => chars[b % chars.length]).join("")
}

function generateOtp6(): string {
  const arr = new Uint32Array(1)
  crypto.getRandomValues(arr)
  return String(arr[0] % 1000000).padStart(6, "0")
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const buf = await crypto.subtle.digest("SHA-256", data)
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

function extractPhonesFromKontakOrtu(kontakOrtu: unknown): string[] {
  const out: string[] = []
  if (!kontakOrtu) return out
  try {
    const parsed = typeof kontakOrtu === "string" ? JSON.parse(kontakOrtu) : kontakOrtu
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item?.no_hp) out.push(String(item.no_hp))
        if (item?.hp) out.push(String(item.hp))
        if (item?.phone) out.push(String(item.phone))
        if (item?.wa) out.push(String(item.wa))
      }
    } else if (typeof parsed === "object" && parsed !== null) {
      for (const val of Object.values(parsed as Record<string, unknown>)) {
        if (typeof val === "string") out.push(val)
        else if (typeof val === "object" && val !== null) {
          const obj = val as Record<string, unknown>
          if (obj.no_hp) out.push(String(obj.no_hp))
          if (obj.hp) out.push(String(obj.hp))
          if (obj.telepon) out.push(String(obj.telepon))
        }
      }
    }
  } catch {
    // ignore malformed json
  }
  return out
}

function resolveSafePortalBase(rawUrl: string): string {
  const fallback = "https://edu.smpbudimuliajakarta.sch.id"
  const s = String(rawUrl || "").trim().replace(/\/+$/, "")
  if (!s) return fallback
  try {
    const u = new URL(s)
    if (u.protocol !== "https:" && u.protocol !== "http:") return fallback
    const h = u.hostname.toLowerCase()
    const allowedHosts = [
      "edu.smpbudimuliajakarta.sch.id",
      "budimuliaskl.info",
      "www.budimuliaskl.info",
      "ebudimulia.web.app",
      "ebudimulia.firebaseapp.com",
      "localhost",
      "127.0.0.1",
    ]
    const isPrivateLan =
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(h)
    if (allowedHosts.includes(h) || isPrivateLan) {
      return `${u.protocol}//${u.host}`
    }
  } catch {
    // invalid URL -> fallback
  }
  return fallback
}

async function sendViaFonnte(targetPhone: string, message: string): Promise<{ ok: boolean; reason?: string }> {
  const token = Deno.env.get("FONNTE_TOKEN") || ""
  if (!token) return { ok: false, reason: "FONNTE_TOKEN belum dikonfigurasi di server." }

  const form = new URLSearchParams()
  form.set("target", targetPhone)
  form.set("message", message)
  form.set("countryCode", "62")

  const res = await fetch("https://api.fonnte.com/send", {
    method: "POST",
    headers: {
      Authorization: token,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  })

  const data = await res.json().catch(() => null)
  if (!res.ok || data?.status === false) {
    return { ok: false, reason: data?.reason || data?.detail || `HTTP ${res.status}` }
  }
  return { ok: true }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders })
  }
  if (req.method !== "POST") {
    return jsonRes({ success: false, message: "Method not allowed" }, 405)
  }

  try {
    const body = await req.json()
    const action = String(body?.action || "").trim()

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || ""
    const srk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SRK") || ""
    const otpSalt = Deno.env.get("OTP_SIGNING_SALT") || "ebudimulia-otp-salt-2026"
    const supabase = createClient(supabaseUrl, srk)

    // =========================================================================
    // ACTION 1: REQUEST — Verifikasi No. HP + Tanggal Lahir -> Langsung Kirim OTP ke WA via Fonnte
    // =========================================================================
    if (action === "request") {
      const role = String(body?.role || "").toLowerCase().trim() // 'murid' | 'orang_tua'
      const phoneInput = normalizePhoneID(String(body?.phone || ""))
      const dobInput = normalizeDateYYYYMMDD(String(body?.tanggal_lahir || ""))
      const usernameHint = String(body?.username_hint || "").trim().toLowerCase()

      if (!["murid", "orang_tua"].includes(role)) {
        return jsonRes({ success: false, message: "Reset password mandiri via WhatsApp hanya tersedia untuk Siswa dan Orang Tua. Guru/Staff silakan hubungi Admin." }, 400)
      }
      if (!phoneInput || phoneInput.length < 10) {
        return jsonRes({ success: false, message: "Masukkan nomor WhatsApp yang valid (contoh: 0812xxxx)." }, 400)
      }
      if ((role === "murid" || role === "orang_tua") && !dobInput) {
        return jsonRes({ success: false, message: "Tanggal lahir wajib diisi untuk verifikasi identitas." }, 400)
      }

      // Rate limit: max 5 requests per 15 minutes per phone
      const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString()
      const { count: recentCount } = await supabase
        .from("password_reset_requests")
        .select("id", { count: "exact", head: true })
        .eq("phone_normalized", phoneInput)
        .gte("created_at", fifteenMinAgo)

      if ((recentCount || 0) >= 5) {
        return jsonRes(
          { success: false, message: "Terlalu banyak permintaan OTP dari nomor ini. Silakan coba lagi dalam 15 menit." },
          429
        )
      }

      let matchedAccount: {
        akun_id: string | null
        foreign_id: string
        username: string
        display_name: string
      } | null = null

      if (role === "murid" || role === "orang_tua") {
        const { data: candidates } = await supabase
          .from("siswa_permanent")
          .select("nisn, nama_lengkap, no_hp, no_whatsapp, no_hp_ortu, kontak_ortu, ortu_username, tanggal_lahir")
          .eq("tanggal_lahir", dobInput)

        for (const s of candidates || []) {
          if (role === "murid") {
            const ok = phonesMatch(s.no_whatsapp || "", phoneInput) || phonesMatch(s.no_hp || "", phoneInput)
            if (ok) {
              const { data: akun } = await supabase
                .from("akun_pengguna")
                .select("id, username")
                .eq("foreign_id", String(s.nisn))
                .in("role", ["murid", "siswa"])
                .maybeSingle()

              matchedAccount = {
                akun_id: akun?.id || null,
                foreign_id: String(s.nisn),
                username: akun?.username || String(s.nisn),
                display_name: s.nama_lengkap || String(s.nisn),
              }
              break
            }
          } else {
            const ortuPhones = [
              String(s.no_hp_ortu || ""),
              ...extractPhonesFromKontakOrtu(s.kontak_ortu),
            ]
            const ok = ortuPhones.some((p) => phonesMatch(p, phoneInput))
            if (ok) {
              const { data: akun } = await supabase
                .from("akun_pengguna")
                .select("id, username")
                .eq("foreign_id", String(s.nisn))
                .eq("role", "orang_tua")
                .maybeSingle()

              matchedAccount = {
                akun_id: akun?.id || null,
                foreign_id: String(s.nisn),
                username: akun?.username || s.ortu_username || `ortu_${s.nisn}`,
                display_name: `Orang Tua dari ${s.nama_lengkap || s.nisn}`,
              }
              break
            }
          }
        }
      } else if (role === "guru") {
        const { data: gurus } = await supabase
          .from("guru")
          .select("id, nama_guru, kode, user_name, no_hp, tanggal_lahir")

        for (const g of gurus || []) {
          if (!phonesMatch(g.no_hp || "", phoneInput)) continue
          const dbDob = normalizeDateYYYYMMDD(g.tanggal_lahir || "")
          if (dbDob) {
            if (!dobInput || dbDob !== dobInput) continue
          } else if (usernameHint) {
            const u1 = String(g.user_name || "").trim().toLowerCase()
            const u2 = String(g.kode || "").trim().toLowerCase()
            if (usernameHint !== u1 && usernameHint !== u2) continue
          } else {
            return jsonRes(
              {
                success: false,
                need_username_hint: true,
                message: "Tanggal lahir guru belum tersimpan di sistem. Silakan masukkan Username atau Kode Guru Anda untuk verifikasi.",
              },
              400
            )
          }

          const { data: akun } = await supabase
            .from("akun_pengguna")
            .select("id, username")
            .eq("foreign_id", String(g.id))
            .in("role", ["guru", "staff", "staf", "piket", "admin"])
            .maybeSingle()

          matchedAccount = {
            akun_id: akun?.id || null,
            foreign_id: String(g.id),
            username: akun?.username || g.user_name || g.kode || "",
            display_name: g.nama_guru || "Guru",
          }
          break
        }
      }

      if (!matchedAccount) {
        return jsonRes(
          {
            success: false,
            message:
              role === "orang_tua"
                ? "Nomor HP Orang Tua dan Tanggal Lahir Anak tidak cocok dengan data sekolah. Pastikan nomor HP sudah terdaftar di profil atau hubungi Wali Kelas / Admin."
                : "Nomor HP dan data verifikasi tidak cocok dengan catatan sekolah. Pastikan nomor HP sudah terdaftar atau hubungi Admin.",
          },
          404
        )
      }

      const reqId = crypto.randomUUID()
      const reqCode = generateReqCode()
      const otp = generateOtp6()
      const otpHash = await sha256Hex(`${reqId}:${otp}:${otpSalt}`)
      const nowIso = new Date().toISOString()
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString()

      const roleLabel =
        role === "orang_tua" ? "Orang Tua" : role === "guru" ? "Guru / Staff" : "Siswa"

      const safePortalBase = resolveSafePortalBase(String(body?.portal_url || ""))
      const magicLink = `${safePortalBase}/login?reset_id=${encodeURIComponent(reqId)}&otp=${encodeURIComponent(otp)}`

      const waMsg = [
        `🔐 *Reset Password e-BudiMulia*`,
        ``,
        `Akun: ${matchedAccount.display_name} (${roleLabel})`,
        ``,
        `Klik tautan berikut untuk langsung membuat password baru (berlaku *5 menit*):`,
        magicLink,
        ``,
        `Atau masukkan kode OTP manual di aplikasi:`,
        `*${otp}*`,
        ``,
        `_Jangan bagikan tautan atau kode ini kepada siapa pun._`,
      ].join("\n")

      const sent = await sendViaFonnte(phoneInput, waMsg)
      if (!sent.ok) {
        console.error("[wa-otp-reset] Fonnte send failed:", sent.reason)
        return jsonRes(
          {
            success: false,
            message: `Gagal mengirim OTP ke WhatsApp (${sent.reason || "gangguan gateway"}). Coba lagi beberapa saat atau hubungi Admin.`,
          },
          502
        )
      }

      const { error: insErr } = await supabase
        .from("password_reset_requests")
        .insert({
          id: reqId,
          req_code: reqCode,
          role,
          akun_id: matchedAccount.akun_id,
          foreign_id: matchedAccount.foreign_id,
          username: matchedAccount.username,
          display_name: matchedAccount.display_name,
          phone_normalized: phoneInput,
          otp_hash: otpHash,
          otp_sent_at: nowIso,
          status: "OTP_SENT",
          attempts: 0,
          expires_at: expiresAt,
        })

      if (insErr) {
        console.error("[wa-otp-reset] Insert error:", insErr)
        return jsonRes({ success: false, message: "Gagal menyimpan sesi OTP. Coba lagi." }, 500)
      }

      return jsonRes({
        success: true,
        request_id: reqId,
        masked_name: maskName(matchedAccount.display_name),
        masked_phone: maskPhone(phoneInput),
        expires_at: expiresAt,
      })
    }

    // =========================================================================
    // ACTION 1B: PEEK — Cek status & nama samaran untuk Magic Link
    // =========================================================================
    if (action === "peek") {
      const requestId = String(body?.request_id || "").trim()
      if (!requestId) return jsonRes({ success: false, message: "Tautan reset tidak valid." }, 400)

      const { data: row } = await supabase
        .from("password_reset_requests")
        .select("id, display_name, phone_normalized, status, expires_at")
        .eq("id", requestId)
        .maybeSingle()

      if (!row) return jsonRes({ success: false, message: "Tautan reset password tidak ditemukan." }, 404)
      if (row.status === "COMPLETED") return jsonRes({ success: false, message: "Tautan reset ini sudah pernah digunakan." }, 400)
      if (row.status === "LOCKED") return jsonRes({ success: false, message: "Sesi reset dikunci. Silakan minta ulang." }, 429)
      if (new Date(row.expires_at).getTime() < Date.now()) {
        return jsonRes({ success: false, message: "Tautan reset password sudah kedaluwarsa (lebih dari 5 menit). Silakan minta ulang." }, 400)
      }
      return jsonRes({
        success: true,
        request_id: row.id,
        masked_name: maskName(row.display_name || ""),
        masked_phone: maskPhone(row.phone_normalized || ""),
        expires_at: row.expires_at,
      })
    }

    // =========================================================================
    // ACTION 2: VERIFY_AND_RESET — Verifikasi 6-digit OTP & ganti password baru
    // =========================================================================
    if (action === "verify_and_reset") {
      const requestId = String(body?.request_id || "").trim()
      const otpInput = String(body?.otp || "").replace(/[^\d]/g, "").trim()
      const newPassword = String(body?.new_password || "").trim()

      if (!requestId || otpInput.length !== 6) {
        return jsonRes({ success: false, message: "Masukkan 6 digit kode OTP yang diterima di WhatsApp." }, 400)
      }
      if (newPassword.length < 6) {
        return jsonRes({ success: false, message: "Password baru minimal 6 karakter." }, 400)
      }

      const { data: row } = await supabase
        .from("password_reset_requests")
        .select("*")
        .eq("id", requestId)
        .maybeSingle()

      if (!row) {
        return jsonRes({ success: false, message: "Sesi reset password tidak ditemukan." }, 404)
      }
      if (row.status === "COMPLETED") {
        return jsonRes({ success: false, message: "Kode OTP ini sudah digunakan." }, 400)
      }
      if (row.status === "LOCKED" || (row.attempts || 0) >= 5) {
        return jsonRes({ success: false, message: "Terlalu banyak percobaan OTP salah. Silakan minta kode OTP baru." }, 429)
      }
      if (row.status !== "OTP_SENT" || !row.otp_hash) {
        return jsonRes({ success: false, message: "Kode OTP tidak valid. Silakan minta ulang." }, 400)
      }
      if (new Date(row.expires_at).getTime() < Date.now()) {
        await supabase.from("password_reset_requests").update({ status: "EXPIRED" }).eq("id", row.id)
        return jsonRes({ success: false, message: "Kode OTP sudah kedaluwarsa (lebih dari 5 menit). Silakan minta kode baru." }, 400)
      }

      const expectedHash = await sha256Hex(`${row.id}:${otpInput}:${otpSalt}`)
      if (expectedHash !== row.otp_hash) {
        const nextAttempts = (row.attempts || 0) + 1
        await supabase
          .from("password_reset_requests")
          .update({
            attempts: nextAttempts,
            status: nextAttempts >= 5 ? "LOCKED" : row.status,
          })
          .eq("id", row.id)

        const sisa = Math.max(0, 5 - nextAttempts)
        return jsonRes(
          {
            success: false,
            message: sisa > 0 ? `Kode OTP salah. Sisa percobaan: ${sisa}x.` : "Kode OTP salah 5x. Sesi dikunci, silakan minta OTP baru.",
          },
          400
        )
      }

      const { data: rpcRes, error: rpcErr } = await supabase.rpc("fn_wa_complete_password_reset", {
        p_akun_id: row.akun_id,
        p_role: row.role,
        p_foreign_id: row.foreign_id,
        p_new_password: newPassword,
      })

      if (rpcErr || !rpcRes?.ok) {
        console.error("[wa-otp-reset] RPC reset error:", rpcErr, rpcRes)
        return jsonRes({ success: false, message: rpcRes?.msg || rpcErr?.message || "Gagal memperbarui password." }, 500)
      }

      await supabase
        .from("password_reset_requests")
        .update({
          status: "COMPLETED",
          completed_at: new Date().toISOString(),
          otp_hash: null,
        })
        .eq("id", row.id)

      return jsonRes({
        success: true,
        message: "Password berhasil diperbarui! Silakan login dengan password baru Anda.",
        username: row.username,
        role: row.role,
      })
    }

    return jsonRes({ success: false, message: "Action tidak dikenali." }, 400)
  } catch (err) {
    console.error("[wa-otp-reset] Exception:", err)
    return jsonRes({ success: false, message: "Terjadi kesalahan server." }, 500)
  }
})
