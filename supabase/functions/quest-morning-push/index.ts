// ==============================================================================
// quest-morning-push — Pengingat Pagi Tantangan Harian Pukul 06:00 WIB
// ------------------------------------------------------------------------------
// Dipicu otomatis setiap pukul 06:00 WIB (23:00 UTC) melalui pg_cron + pg_net,
// atau secara manual dari Panel Admin Tantangan Harian (fitur Tes Push).
// Hanya mengirim di Hari Efektif Sekolah ketika `is_enabled` & `morning_push_enabled`
// bernilai true. Mengingatkan siswa untuk Presensi Pejuang Pagi & Kuis Kilat
// (batas pengerjaan soal maksimal pukul 18:00 WIB / jam 6 sore).
//
// Deploy:
//   npx supabase functions deploy quest-morning-push --no-verify-jwt --project-ref ftnmlsuwevctifxdqtkb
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

function getJakartaDateStr(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const cronSecret = Deno.env.get("QUEST_CRON_SECRET") ?? Deno.env.get("AGENDA_CRON_SECRET") ?? "";

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ success: false, error: "Konfigurasi Supabase belum lengkap." }, 500);
    }

    // Autentikasi ketat: service_role key, cron secret, atau Admin/Staff terotorisasi
    const authHeader = req.headers.get("authorization") || "";
    const reqCronSecret = req.headers.get("x-cron-secret") || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

    let isAuthorized = false;
    if (bearerToken && bearerToken === serviceRoleKey) {
      isAuthorized = true;
    } else if (cronSecret && reqCronSecret && reqCronSecret === cronSecret) {
      isAuthorized = true;
    } else if (bearerToken) {
      try {
        const probeClient = createClient(supabaseUrl, bearerToken, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: {
            headers: {
              "x-client-info": req.headers.get("x-client-info") || "",
            },
          },
        });
        const { data: isStaffRes, error: probeErr } = await probeClient.rpc("fn_is_authorized_staff");
        if (!probeErr && isStaffRes === true) {
          isAuthorized = true;
        }
      } catch (_) {}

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
    const todayWib = getJakartaDateStr();

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    // 1. Cek pengaturan quest_settings
    const { data: cfg } = await supabase
      .from("quest_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();

    if ((!cfg || !cfg.is_enabled || !cfg.morning_push_enabled) && !forceResend && !testNisn) {
      return jsonResponse({
        success: true,
        skipped: true,
        date_wib: todayWib,
        message: "Pengingat pagi Tantangan Harian sedang dinonaktifkan.",
      });
    }

    // 2. Cek apakah hari ini Hari Efektif Sekolah
    const { data: isEffective } = await supabase.rpc("fn_quest_is_effective_day", {
      p_date: todayWib,
    });

    if (!isEffective && !forceResend && !testNisn) {
      return jsonResponse({
        success: true,
        skipped: true,
        date_wib: todayWib,
        message: "Hari ini bukan hari efektif sekolah. Tidak ada pengingat pagi yang dikirim.",
      });
    }

    // 3. Cek log anti-dobel pengiriman harian (kecuali mode tes / force)
    if (!testNisn && !forceResend) {
      const { data: existingLog } = await supabase
        .from("quest_morning_push_logs")
        .select("tanggal")
        .eq("tanggal", todayWib)
        .maybeSingle();

      if (existingLog) {
        return jsonResponse({
          success: true,
          skipped: true,
          date_wib: todayWib,
          message: "Pengingat pagi untuk hari ini sudah pernah dikirim.",
        });
      }
    }

    // 4. Ambil siswa aktif pada Tahun Ajaran berjalan
    const { data: activeTa } = await supabase
      .from("tahun_ajaran")
      .select("id")
      .eq("is_aktif", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let enrQuery = supabase.from("enrollment").select("nisn, kelas");
    if (activeTa?.id) enrQuery = enrQuery.eq("tahun_ajaran_id", activeTa.id);
    if (testNisn) enrQuery = enrQuery.eq("nisn", testNisn);

    const { data: enrollments, error: enrErr } = await enrQuery;
    if (enrErr) throw enrErr;

    const targetNisns = Array.from(
      new Set(
        (enrollments || [])
          .map((e) => String(e.nisn || "").trim())
          .filter(Boolean)
      )
    );

    if (targetNisns.length === 0) {
      return jsonResponse({
        success: true,
        date_wib: todayWib,
        total_targets: 0,
        sent_count: 0,
        message: "Tidak ditemukan siswa target.",
      });
    }

    const cutoffStr = String(cfg?.early_bird_cutoff || "06:40:00").slice(0, 5);
    const closeStr = String(cfg?.quiz_close_time || "18:00:00").slice(0, 5);
    const notifTitle = "🎯 Tantangan Harian Hari Ini Dibuka!";
    const notifBody =
      `Raih Pejuang Pagi dengan presensi sebelum ${cutoffStr} WIB & kerjakan Kuis Kilat 30 detik sebelum pukul ${closeStr} WIB!`;

    // Simpan ke lonceng notifikasi in-app secara batch
    const inAppRows = targetNisns.map((nisn) => ({
      target_nisn: nisn,
      judul: notifTitle,
      pesan: notifBody,
      tipe: "tantangan_harian",
      dibuat_oleh: "Tantangan Harian",
    }));

    for (let i = 0; i < inAppRows.length; i += 250) {
      try {
        await supabase.from("notifikasi").insert(inAppRows.slice(i, i + 250));
      } catch (_) {}
    }

    // Kirim push FCM paralel terbatas (chunk 20 siswa per gelombang agar cepat & aman)
    let sentCount = 0;
    const chunkSize = 20;
    for (let i = 0; i < targetNisns.length; i += chunkSize) {
      const batch = targetNisns.slice(i, i + chunkSize);
      const results = await Promise.all(
        batch.map(async (nisn) => {
          try {
            const fcmRes = await fetch(`${supabaseUrl}/functions/v1/fcm-send`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${serviceRoleKey}`,
                apikey: serviceRoleKey,
              },
              body: JSON.stringify({
                nisn,
                role: "Siswa",
                title: notifTitle,
                body: notifBody,
                targetMenu: "BM_SPACE_TANTANGAN",
                data: {
                  url: "/dashboard?space=tantangan",
                  targetMenu: "BM_SPACE_TANTANGAN",
                  tag: `quest-morning-${todayWib}-${nisn}`,
                  role: "Siswa",
                  nisn,
                },
              }),
            });
            const fcmJson = await fcmRes.json().catch(() => ({}));
            return Number(fcmJson?.sentCount) > 0 ? 1 : 0;
          } catch {
            return 0;
          }
        })
      );
      sentCount += results.reduce((acc, v) => acc + v, 0);
    }

    if (!testNisn) {
      try {
        await supabase.from("quest_morning_push_logs").upsert(
          {
            tanggal: todayWib,
            total_targets: targetNisns.length,
            sent_count: sentCount,
            triggered_by: forceResend ? "admin_force" : "cron",
            sent_at: new Date().toISOString(),
          },
          { onConflict: "tanggal" }
        );
      } catch (_) {}
    }

    return jsonResponse({
      success: true,
      date_wib: todayWib,
      test_mode: Boolean(testNisn),
      total_targets: targetNisns.length,
      sent_devices_students: sentCount,
    });
  } catch (err) {
    console.error("[quest-morning-push] Error:", err);
    return jsonResponse({ success: false, error: "Terjadi kesalahan pada quest-morning-push." }, 500);
  }
});
