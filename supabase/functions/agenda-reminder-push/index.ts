// ==============================================================================
// agenda-reminder-push — Pengingat Tugas, PR & Ulangan H-2 & H-1 Pukul 18.00 WIB
// ------------------------------------------------------------------------------
// Dipicu otomatis tiap hari pukul 18.00 WIB (11:00 UTC) via pg_cron + pg_net.
// Mengirim Push Notification layar usap + lonceng in-app ke SISWA & ORANG TUA
// untuk setiap item `agenda_kelas` ber-deadline H+1 (besok) atau H+2 (2 hari lagi),
// KECUALI item yang sudah dicentang "Sudah Selesai" oleh siswa di `agenda_kelas_selesai`.
//
// Deploy:
//   npx supabase functions deploy agenda-reminder-push --no-verify-jwt --project-ref ftnmlsuwevctifxdqtkb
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

const HARI_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BULAN_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

function getJakartaDateStr(offsetDays = 0): string {
  const now = new Date();
  const baseStr = now.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const [y, m, d] = baseStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function formatIndoDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${HARI_ID[dt.getUTCDay()]}, ${d} ${BULAN_ID[m - 1]}`;
}

function formatAgendaShort(item: { jenis: string; mapel: string; tanggal: string; catatan?: string | null }, isTomorrow: boolean): string {
  const jenisLabel =
    item.jenis === "ulangan"
      ? "Ulangan"
      : item.jenis === "praktik"
        ? "Praktik"
        : item.jenis === "info"
          ? "Info"
          : "Tugas";
  const whenLabel = isTomorrow ? "BESOK" : "2 hari lagi";
  const tglLabel = formatIndoDate(item.tanggal);
  const extra = item.catatan && item.catatan.trim() ? ` (${item.catatan.trim().slice(0, 55)})` : "";
  return `${jenisLabel} ${item.mapel} (${whenLabel}, ${tglLabel})${extra}`;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const cronSecret = Deno.env.get("AGENDA_CRON_SECRET") ?? "";

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ success: false, error: "Konfigurasi Supabase belum lengkap." }, 500);
    }

    // Autentikasi ketat: service_role key (legacy JWT / sb_secret_*), cron secret, atau Admin JWT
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

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    // 1. Pastikan fitur Info Tugas sedang AKTIF di pengaturan_sekolah
    const { data: toggleRow } = await supabase
      .from("pengaturan_sekolah")
      .select("setting_value")
      .eq("setting_key", "show_feature_info_tugas")
      .maybeSingle();

    if (toggleRow?.setting_value === "false" && !forceResend) {
      return jsonResponse({
        success: true,
        skipped: true,
        message: "Fitur Info Tugas & Ulangan sedang dinonaktifkan oleh Admin.",
      });
    }

    const todayWib = getJakartaDateStr(0);
    const tomorrowWib = getJakartaDateStr(1); // H-1
    const inTwoDaysWib = getJakartaDateStr(2); // H-2

    // 2. Ambil semua agenda kelas yang jatuh pada H+1 (besok) atau H+2 (2 hari lagi)
    const { data: agendas, error: agendaErr } = await supabase
      .from("agenda_kelas")
      .select("id, kelas, tahun_ajaran_id, jenis, mapel, tanggal, judul, catatan")
      .in("tanggal", [tomorrowWib, inTwoDaysWib])
      .order("tanggal", { ascending: true });

    if (agendaErr) throw agendaErr;

    if (!agendas || agendas.length === 0) {
      return jsonResponse({
        success: true,
        date_wib: todayWib,
        target_dates: [tomorrowWib, inTwoDaysWib],
        agenda_count: 0,
        sent_count: 0,
        message: "Tidak ada tugas/ulangan untuk H-1 atau H-2 hari ini.",
      });
    }

    // 3. Kelompokkan agenda per kelas (case-insensitive trimmed)
    const agendasByKelas = new Map<string, typeof agendas>();
    const rawKelasList = new Set<string>();
    for (const a of agendas) {
      const k = String(a.kelas || "").trim();
      if (!k) continue;
      rawKelasList.add(k);
      const key = k.toLowerCase();
      if (!agendasByKelas.has(key)) agendasByKelas.set(key, []);
      agendasByKelas.get(key)!.push(a);
    }

    // 4. Cari Tahun Ajaran aktif & siswa-siswa di kelas yang punya agenda H-1 / H-2
    const { data: activeTa } = await supabase
      .from("tahun_ajaran")
      .select("id")
      .eq("is_aktif", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let enrQuery = supabase
      .from("enrollment")
      .select("nisn, kelas")
      .in("kelas", Array.from(rawKelasList));
    if (activeTa?.id) enrQuery = enrQuery.eq("tahun_ajaran_id", activeTa.id);
    if (testNisn) enrQuery = enrQuery.eq("nisn", testNisn);

    const { data: enrollments, error: enrErr } = await enrQuery;
    if (enrErr) throw enrErr;

    if (!enrollments || enrollments.length === 0) {
      return jsonResponse({
        success: true,
        date_wib: todayWib,
        agenda_count: agendas.length,
        sent_count: 0,
        message: "Tidak ada siswa terdaftar pada kelas terkait.",
      });
    }

    // Ambil nama siswa agar pesan ke Orang Tua lebih personal
    const nisns = Array.from(new Set(enrollments.map((e) => String(e.nisn || "").trim()).filter(Boolean)));
    const nameByNisn = new Map<string, string>();
    for (let i = 0; i < nisns.length; i += 400) {
      const chunk = nisns.slice(i, i + 400);
      const { data: spRows } = await supabase
        .from("siswa_permanent")
        .select("nisn, nama_lengkap")
        .in("nisn", chunk);
      (spRows || []).forEach((sp) => {
        nameByNisn.set(String(sp.nisn).trim(), String(sp.nama_lengkap || "").trim());
      });
    }

    // 5. Ambil daftar ceklist "Sudah Selesai" untuk agenda-agenda ini
    const agendaIds = agendas.map((a) => a.id);
    const doneSet = new Set<string>(); // `${agenda_id}:${nisn}`
    const { data: doneRows } = await supabase
      .from("agenda_kelas_selesai")
      .select("agenda_id, siswa_nisn")
      .in("agenda_id", agendaIds);
    (doneRows || []).forEach((d) => {
      doneSet.add(`${d.agenda_id}:${String(d.siswa_nisn).trim()}`);
    });

    // 6. Cek log anti-dobel untuk hari ini
    const sentTodaySet = new Set<string>(); // `${nisn}:${role}`
    if (!forceResend) {
      const { data: logs } = await supabase
        .from("agenda_kelas_push_log")
        .select("siswa_nisn, target_role")
        .eq("tanggal_kirim", todayWib)
        .in("siswa_nisn", nisns);
      (logs || []).forEach((l) => {
        sentTodaySet.add(`${String(l.siswa_nisn).trim()}:${l.target_role}`);
      });
    }

    let sentNotifications = 0;
    let skippedDone = 0;

    for (const enr of enrollments) {
      const nisn = String(enr.nisn || "").trim();
      const kelas = String(enr.kelas || "").trim();
      if (!nisn || !kelas) continue;

      const classAgendas = agendasByKelas.get(kelas.toLowerCase()) || [];
      // Filter keluar item yang sudah dicentang "Sudah Selesai" oleh siswa
      const pendingAgendas = classAgendas.filter((a) => !doneSet.has(`${a.id}:${nisn}`));

      if (pendingAgendas.length === 0) {
        skippedDone += 1;
        continue;
      }

      const hasH1 = pendingAgendas.some((a) => a.tanggal === tomorrowWib);
      const hasUlangan = pendingAgendas.some((a) => a.jenis === "ulangan");
      const firstName = (nameByNisn.get(nisn) || "Anak Anda").split(/\s+/)[0];

      const summaryList = pendingAgendas
        .slice(0, 3)
        .map((a) => formatAgendaShort(a, a.tanggal === tomorrowWib))
        .join("; ");
      const moreSuffix = pendingAgendas.length > 3 ? ` (+${pendingAgendas.length - 3} lainnya)` : "";

      const siswaTitle = hasH1
        ? (hasUlangan ? "⏰ Pengingat Besok: Ulangan & Tugas!" : "⏰ Pengingat Besok: Deadline Tugas!")
        : "📚 Pengingat H-2: Tugas & Ulangan";

      const siswaBody =
        `${summaryList}${moreSuffix}. Pastikan sudah diselesaikan atau disiapkan malam ini ya!`;

      const ortuTitle = hasH1
        ? `⏰ Pengingat Besok untuk ${firstName}`
        : `📚 Pengingat H-2 Tugas/Ulangan ${firstName}`;

      const ortuBody =
        `Kelas ${kelas}: ${summaryList}${moreSuffix}. Mohon bantu ingatkan ${firstName} untuk menyelesaikannya ya.`;

      const targets: Array<{ role: "Siswa" | "Orang Tua"; title: string; body: string; url: string }> = [
        { role: "Siswa", title: siswaTitle, body: siswaBody, url: "/dashboard?menu=JADWAL" },
        { role: "Orang Tua", title: ortuTitle, body: ortuBody, url: "/dashboard-orang-tua?menu=JADWAL" },
      ];

      for (const t of targets) {
        if (!forceResend && sentTodaySet.has(`${nisn}:${t.role}`)) continue;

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
              nisn,
              role: t.role,
              title: t.title,
              body: t.body,
              targetMenu: "JADWAL",
              data: {
                url: t.url,
                targetMenu: "JADWAL",
                targetTab: "info_tugas",
                tag: `agenda-${todayWib}-${nisn}-${t.role}`,
                role: t.role,
                nisn,
              },
            }),
          });
          const fcmJson = await fcmRes.json().catch(() => ({}));
          sentDevices = Number(fcmJson?.sentCount) || 0;
        } catch (err) {
          console.warn(`[agenda-reminder-push] FCM gagal untuk ${nisn} (${t.role}):`, err);
        }

        // Simpan juga ke lonceng notifikasi in-app (sekali per siswa agar tidak dobel di tabel notifikasi)
        if (t.role === "Siswa") {
          try {
            await supabase.from("notifikasi").insert({
              target_nisn: nisn,
              judul: siswaTitle,
              pesan: siswaBody,
              tipe: "agenda_kelas",
              dibuat_oleh: "Sekretaris Kelas",
            });
          } catch (_) {}
        }

        try {
          await supabase.from("agenda_kelas_push_log").upsert(
            {
              siswa_nisn: nisn,
              target_role: t.role,
              tanggal_kirim: todayWib,
              sent_devices: sentDevices,
              item_count: pendingAgendas.length,
              sent_at: new Date().toISOString(),
            },
            { onConflict: "siswa_nisn,target_role,tanggal_kirim" }
          );
        } catch (_) {}

        sentNotifications += 1;
      }
    }

    return jsonResponse({
      success: true,
      date_wib: todayWib,
      target_dates: [tomorrowWib, inTwoDaysWib],
      agenda_count: agendas.length,
      students_checked: enrollments.length,
      skipped_all_done: skippedDone,
      sent_notifications: sentNotifications,
    });
  } catch (err) {
    console.error("[agenda-reminder-push] Error:", err);
    return jsonResponse({ success: false, error: "Terjadi kesalahan pada agenda-reminder-push" }, 500);
  }
});
