// ==============================================================================
// birthday-push — Pengirim Ucapan Ulang Tahun Otomatis Pukul 06.00 WIB (Khusus Siswa)
// ------------------------------------------------------------------------------
// Dipicu otomatis setiap hari pukul 06.00 WIB (23:00 UTC) oleh pg_cron + pg_net.
// Mengirim Push Notification ke layar usap HP siswa lewat `fcm-send` + menyimpan
// ke lonceng notifikasi in-app, dilengkapi log anti-dobel `siswa_ultah_push_log`.
//
// Deploy:
//   npx supabase functions deploy birthday-push --no-verify-jwt --project-ref ftnmlsuwevctifxdqtkb
// ==============================================================================
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

const jsonResponse = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

function getJakartaDateParts() {
  const now = new Date();
  const todayStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }); // YYYY-MM-DD
  const [yearStr, monthStr, dayStr] = todayStr.split("-");
  return {
    todayStr,
    year: Number(yearStr),
    month: Number(monthStr),
    day: Number(dayStr),
  };
}

function getFirstName(fullName: string | null | undefined): string {
  const clean = String(fullName || "").trim();
  if (!clean) return "Siswa";
  return clean.split(/\s+/)[0];
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const cronSecret = Deno.env.get("BIRTHDAY_CRON_SECRET") ?? "";

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ success: false, error: "Konfigurasi Supabase belum lengkap." }, 500);
    }

    // Autentikasi ketat: mendukung Service Role Key (legacy JWT maupun sb_secret_*), Cron Secret, atau Admin JWT
    const authHeader = req.headers.get("authorization") || "";
    const reqCronSecret = req.headers.get("x-cron-secret") || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

    let isAuthorized = false;
    if (bearerToken && bearerToken === serviceRoleKey) {
      isAuthorized = true;
    } else if (cronSecret && reqCronSecret && reqCronSecret === cronSecret) {
      isAuthorized = true;
    } else if (bearerToken) {
      // 1. Cek apakah token adalah privileged key proyek ini (legacy service_role JWT / sb_secret_*)
      //    via PostgREST RPC fn_is_authorized_staff (PostgREST memverifikasi signature JWT/secret -> auth.role() = 'service_role')
      try {
        const probeClient = createClient(supabaseUrl, bearerToken, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data: isStaffRes, error: probeErr } = await probeClient.rpc("fn_is_authorized_staff");
        if (!probeErr && isStaffRes === true) {
          isAuthorized = true;
        }
      } catch (_) {}

      // 2. Fallback: cek apakah JWT milik akun Admin resmi
      if (!isAuthorized) {
        try {
          const authClient = createClient(supabaseUrl, serviceRoleKey);
          const { data: userRes } = await authClient.auth.getUser(bearerToken);
          if (userRes?.user?.email) {
            const { data: isAdmin } = await authClient.rpc("fn_check_is_admin", {
              p_email: userRes.user.email.toLowerCase(),
            });
            if (isAdmin === true) isAuthorized = true;
          }
        } catch (_) {}
      }
    }

    if (!isAuthorized) {
      return jsonResponse({ success: false, error: "Unauthorized" }, 401);
    }

    let body: Record<string, unknown> = {};
    if (req.method === "POST") {
      try {
        body = await req.json();
      } catch {
        body = {};
      }
    }

    const testNisn = typeof body.test_nisn === "string" ? body.test_nisn.trim() : "";
    const forceResend = body.force === true;

    const supabase = createClient(supabaseUrl, serviceRoleKey);
    const { todayStr, year, month, day } = getJakartaDateParts();

    // 1. Cari Tahun Ajaran aktif
    const { data: activeTa } = await supabase
      .from("tahun_ajaran")
      .select("id, nama")
      .eq("is_aktif", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    // 2. Ambil daftar siswa aktif (atau 1 siswa spesifik jika mode test_nisn)
    let targetStudents: Array<{ nisn: string; nama_lengkap: string; tanggal_lahir: string | null }> = [];

    if (testNisn) {
      const { data: sp } = await supabase
        .from("siswa_permanent")
        .select("nisn, nama_lengkap, tanggal_lahir")
        .eq("nisn", testNisn)
        .maybeSingle();
      if (sp) targetStudents = [sp];
    } else {
      let enrQuery = supabase.from("enrollment").select("nisn");
      if (activeTa?.id) enrQuery = enrQuery.eq("tahun_ajaran_id", activeTa.id);
      const { data: enrollments, error: enrErr } = await enrQuery;
      if (enrErr) throw enrErr;

      const activeNisns = Array.from(
        new Set((enrollments || []).map((e) => String(e.nisn || "").trim()).filter(Boolean))
      );

      if (activeNisns.length > 0) {
        // Ambil siswa_permanent dalam batch agar aman untuk ratusan/ribuan siswa
        const allCandidates: Array<{ nisn: string; nama_lengkap: string; tanggal_lahir: string | null }> = [];
        for (let i = 0; i < activeNisns.length; i += 400) {
          const chunk = activeNisns.slice(i, i + 400);
          const { data: spRows } = await supabase
            .from("siswa_permanent")
            .select("nisn, nama_lengkap, tanggal_lahir")
            .in("nisn", chunk)
            .not("tanggal_lahir", "is", null);
          if (spRows) allCandidates.push(...spRows);
        }

        // Filter tanggal lahir cocok dengan bulan & tanggal hari ini (WIB)
        targetStudents = allCandidates.filter((st) => {
          if (!st.tanggal_lahir) return false;
          const parts = String(st.tanggal_lahir).slice(0, 10).split("-");
          if (parts.length !== 3) return false;
          return Number(parts[1]) === month && Number(parts[2]) === day;
        });
      }
    }

    if (targetStudents.length === 0) {
      return jsonResponse({
        success: true,
        date_wib: todayStr,
        birthday_count: 0,
        sent_count: 0,
        message: "Tidak ada siswa yang berulang tahun hari ini.",
      });
    }

    // 3. Cek log anti-dobel untuk tahun ini
    const alreadySentSet = new Set<string>();
    if (!forceResend) {
      const { data: logs } = await supabase
        .from("siswa_ultah_push_log")
        .select("nisn")
        .eq("tahun", year)
        .in("nisn", targetStudents.map((s) => s.nisn));
      (logs || []).forEach((l) => alreadySentSet.add(String(l.nisn)));
    }

    const results: Array<{ nisn: string; nama: string; status: string; devices?: number }> = [];
    let totalSentStudents = 0;

    for (const student of targetStudents) {
      if (!forceResend && alreadySentSet.has(String(student.nisn))) {
        results.push({ nisn: student.nisn, nama: student.nama_lengkap, status: "already_sent" });
        continue;
      }

      const firstName = getFirstName(student.nama_lengkap);
      const title = `🎂 Selamat Ulang Tahun, ${firstName}!`;
      const message =
        "Selamat ulang tahun dari keluarga besar SMP Budi Mulia Jakarta! Semoga sehat selalu, makin berprestasi, dan penuh kebahagiaan di usia baru! 🎉";

      // A. Kirim Push Notification layar usap (KHUSUS AKUN SISWA) lewat fcm-send
      let sentDevices = 0;
      try {
        const fcmRes = await fetch(`${supabaseUrl}/functions/v1/fcm-send`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${serviceRoleKey}`,
            apikey: serviceRoleKey,
          },
          body: JSON.stringify({
            nisn: String(student.nisn),
            role: "Siswa",
            title,
            body: message,
            targetMenu: "BERANDA",
            data: {
              url: "/dashboard",
              tag: `birthday-${year}-${student.nisn}`,
              role: "Siswa",
              nisn: String(student.nisn),
            },
          }),
        });
        const fcmJson = await fcmRes.json().catch(() => ({}));
        sentDevices = Number(fcmJson?.sentCount) || 0;
      } catch (pushErr) {
        console.warn(`[birthday-push] Gagal kirim FCM ke ${student.nisn}:`, pushErr);
      }

      // B. Simpan juga ke lonceng notifikasi in-app siswa
      try {
        await supabase.from("notifikasi").insert({
          target_nisn: String(student.nisn),
          judul: title,
          pesan: message,
          tipe: "ultah",
          dibuat_oleh: "SMP Budi Mulia",
        });
      } catch (notifErr) {
        console.warn(`[birthday-push] Gagal insert notifikasi ke ${student.nisn}:`, notifErr);
      }

      // C. Catat di log anti-dobel
      try {
        await supabase.from("siswa_ultah_push_log").upsert(
          {
            nisn: String(student.nisn),
            tahun: year,
            tanggal_kirim: todayStr,
            sent_devices: sentDevices,
            sent_at: new Date().toISOString(),
          },
          { onConflict: "nisn,tahun" }
        );
      } catch (logErr) {
        console.warn(`[birthday-push] Gagal catat log untuk ${student.nisn}:`, logErr);
      }

      totalSentStudents += 1;
      results.push({
        nisn: student.nisn,
        nama: student.nama_lengkap,
        status: "sent",
        devices: sentDevices,
      });
    }

    return jsonResponse({
      success: true,
      date_wib: todayStr,
      birthday_count: targetStudents.length,
      sent_count: totalSentStudents,
      results,
    });
  } catch (err) {
    console.error("[birthday-push] Error:", err);
    return jsonResponse({ success: false, error: "Terjadi kesalahan pada birthday-push" }, 500);
  }
});
