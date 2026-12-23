-- ============================================================================
-- MIGRASI SUPABASE INDIA (ngdepacckohoxemlauhd) -> SINGAPORE (ftnmlsuwevctifxdqtkb)
-- Jalankan HANYA di project BARU (Singapore), setelah restore DB + copy Storage.
--
-- Pemakaian (psql):
--   psql "<conn-baru>" -v new_anon_jwt="<LEGACY ANON JWT project baru>" -f supabase/MIGRATE_SINGAPORE_POST_RESTORE_20261224.sql
--
-- Isi:
--   1. Ganti domain URL lama -> baru di kolom data (selfie, bukti, TTD/cap, lampiran)
--   2. Perbarui fungsi trigger yang memanggil Edge Function (URL + apikey)
--   3. Buat ulang cron 'invoke-presensi-reminder' ke project baru
-- Script ini idempotent (aman dijalankan ulang).
-- ============================================================================
\set ON_ERROR_STOP on
select set_config('app.new_anon_jwt', :'new_anon_jwt', false);

begin;

-- 1. Ganti domain URL di data (trigger USER dimatikan sementara agar guard/FCM/LINE tidak aktif) -----
alter table public.presensi_harian            disable trigger user;
alter table public.laporan_kendala_presensi   disable trigger user;
alter table public.pengaturan_sekolah         disable trigger user;
alter table public.nilai_komponen             disable trigger user;

update public.presensi_harian
   set selfie_url = replace(selfie_url, 'ngdepacckohoxemlauhd.supabase.co', 'ftnmlsuwevctifxdqtkb.supabase.co')
 where selfie_url like '%ngdepacckohoxemlauhd%';

update public.laporan_kendala_presensi
   set bukti_url = replace(bukti_url, 'ngdepacckohoxemlauhd.supabase.co', 'ftnmlsuwevctifxdqtkb.supabase.co')
 where bukti_url like '%ngdepacckohoxemlauhd%';

update public.pengaturan_sekolah
   set setting_value = replace(setting_value, 'ngdepacckohoxemlauhd.supabase.co', 'ftnmlsuwevctifxdqtkb.supabase.co')
 where setting_value like '%ngdepacckohoxemlauhd%';

update public.nilai_komponen
   set lampiran_urls = replace(lampiran_urls::text, 'ngdepacckohoxemlauhd.supabase.co', 'ftnmlsuwevctifxdqtkb.supabase.co')::jsonb
 where lampiran_urls::text like '%ngdepacckohoxemlauhd%';

alter table public.presensi_harian            enable trigger user;
alter table public.laporan_kendala_presensi   enable trigger user;
alter table public.pengaturan_sekolah         enable trigger user;
alter table public.nilai_komponen             enable trigger user;

-- 2. Fungsi trigger yang memanggil Edge Function: ganti URL & JWT anon lama (LINE dihapus) --------
drop trigger if exists trg_presensi_line_notify on public.presensi_harian;
drop function if exists public.fn_trigger_line_notify();

do $$
declare
  f record;
  v_def text;
begin
  for f in
    select p.oid, p.proname
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('trigger_fcm_presensi_harian', 'trigger_fcm_tabungan_transaksi')
  loop
    v_def := pg_get_functiondef(f.oid);
    v_def := replace(v_def, 'ngdepacckohoxemlauhd.supabase.co', 'ftnmlsuwevctifxdqtkb.supabase.co');
    v_def := regexp_replace(v_def, 'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+', current_setting('app.new_anon_jwt'), 'g');
    execute v_def;
    raise notice 'fungsi diperbarui: %', f.proname;
  end loop;
end $$;

-- 3. Cron presensi-reminder (Senin-Jumat, tiap menit) -> project baru --------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'invoke-presensi-reminder') then
    perform cron.unschedule('invoke-presensi-reminder');
  end if;
  perform cron.schedule(
    'invoke-presensi-reminder',
    '* * * * 1-5',
    format($cmd$
      SELECT net.http_post(
        url := 'https://ftnmlsuwevctifxdqtkb.supabase.co/functions/v1/presensi-reminder',
        headers := '{"Content-Type": "application/json", "Authorization": "Bearer %s"}'::jsonb,
        body := '{}'::jsonb
      ) AS request_id;
    $cmd$, current_setting('app.new_anon_jwt'))
  );
end $$;

commit;

-- Verifikasi: seharusnya semua 0
select 'sisa_url_lama_presensi' as cek, count(*) from public.presensi_harian where selfie_url like '%ngdepacckohoxemlauhd%'
union all select 'sisa_url_lama_pengaturan', count(*) from public.pengaturan_sekolah where setting_value like '%ngdepacckohoxemlauhd%'
union all select 'fungsi_masih_ref_lama', count(*) from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%ngdepacckohoxemlauhd%';
