-- ============================================================================
-- Seed Dummy eBudiMulia Form (10 Tipe Pertanyaan + Jawaban Siswa Aktif)
-- ----------------------------------------------------------------------------
-- Aman & tidak muncul di Beranda siswa sungguhan (show_on_dashboard = false).
-- Menghapus form ini dari menu Admin/Guru otomatis menghapus semua jawaban
-- dummy-nya (ON DELETE CASCADE).
-- ============================================================================

DO $$
DECLARE
  v_form_id uuid;
  v_ta_id uuid;
  v_sig_svg text := 'data:image/svg+xml;utf8,' ||
    '%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22320%22 height=%22110%22 viewBox=%220 0 320 110%22%3E' ||
    '%3Crect width=%22320%22 height=%22110%22 fill=%22%23ffffff%22/%3E' ||
    '%3Cpath d=%22M28 78 C 55 24, 82 95, 112 46 C 134 18, 152 82, 186 52 C 215 28, 238 76, 286 44%22 stroke=%22%230f172a%22 stroke-width=%223.2%22 fill=%22none%22 stroke-linecap=%22round%22/%3E' ||
    '%3C/svg%3E';
  v_rec record;
  v_idx integer := 0;
  v_ikut boolean;
  v_ukuran text;
  v_alergi jsonb;
  v_skala integer;
  v_saran text;
  v_answers jsonb;
BEGIN
  -- 1. Buat / perbarui 1 formulir dummy (tidak tampil di beranda siswa agar aman)
  INSERT INTO public.ebm_forms (
    slug,
    judul,
    deskripsi,
    header_color,
    creator_role,
    creator_id,
    creator_nama,
    target_roles,
    target_kelas,
    sections,
    questions,
    is_active,
    is_anonymous,
    allow_edit_response,
    show_on_dashboard,
    max_responses,
    deadline_at
  )
  VALUES (
    'contoh-form-10-tipe-demo',
    '[DEMO] Persetujuan & Survei Study Tour (10 Tipe Pertanyaan)',
    '<p><b>Yth. Siswa &amp; Orang Tua SMP Budi Mulia Jakarta,</b></p><p>Formulir contoh ini menampilkan seluruh <u>10 tipe pertanyaan</u>, penomoran bertingkat, dan tabel jadwal.</p><ol><li>Ketentuan Umum<ol><li>Peserta wajib memakai seragam kegiatan.</li><li>Membawa obat pribadi bila diperlukan.<ol><li>Cantumkan catatan alergi di Bagian 2.</li><li>Sertakan nomor darurat orang tua.</li></ol></li></ol></li><li>Batas pengisian sesuai jadwal yang tertera.</li></ol><table><thead><tr><th>Hari</th><th>Agenda Utama</th><th>Waktu</th></tr></thead><tbody><tr><td>Hari 1</td><td>Keberangkatan &amp; Kunjungan Edukasi</td><td>06.30 - 17.00 WIB</td></tr><tr><td>Hari 2</td><td>Workshop &amp; Perjalanan Pulang</td><td>08.00 - 18.00 WIB</td></tr></tbody></table>',
    '#0F3460',
    'Admin',
    'admin',
    'Administrator',
    ARRAY['Siswa']::text[],
    ARRAY['SEMUA']::text[],
    '[
      {"id":"sec_demo_1","title":"Bagian 1: Konfirmasi & Data Singkat","description":"<p>Silakan isi konfirmasi keikutsertaan terlebih dahulu.</p>","imageUrl":""},
      {"id":"sec_demo_2","title":"Bagian 2: Preferensi Kegiatan & Jadwal","description":"<p>Pilih ukuran kaos, catatan kesehatan, skala minat, serta tanggal &amp; waktu.</p>","imageUrl":""},
      {"id":"sec_demo_3","title":"Bagian 3: Pesan, Lampiran & Tanda Tangan Digital","description":"<p>Lengkapi saran dan bubuhkan <b>Tanda Tangan Digital</b>.</p>","imageUrl":""}
    ]'::jsonb,
    '[
      {"id":"q_demo_1","sectionId":"sec_demo_1","type":"wa_confirm","label":"<p><b>Nomor WhatsApp Aktif Orang Tua / Wali</b></p>","description":"","required":true,"options":[],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""},
      {"id":"q_demo_2","sectionId":"sec_demo_1","type":"multiple_choice","label":"<p><b>Apakah ananda bersedia mengikuti kegiatan Study Tour?</b></p>","description":"","required":true,"options":[{"id":"opt_d2_1","label":"Ya, bersedia mengikuti kegiatan","jumpSectionId":"","imageUrl":""},{"id":"opt_d2_2","label":"Tidak dapat mengikuti (Lompat ke Bagian 3)","jumpSectionId":"sec_demo_3","imageUrl":""}],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""},
      {"id":"q_demo_3","sectionId":"sec_demo_2","type":"dropdown","label":"<p><b>Pilih Ukuran Kaos Kegiatan</b></p>","description":"","required":true,"options":[{"id":"opt_d3_1","label":"S (Lebar 46 cm)","jumpSectionId":"","imageUrl":""},{"id":"opt_d3_2","label":"M (Lebar 49 cm)","jumpSectionId":"","imageUrl":""},{"id":"opt_d3_3","label":"L (Lebar 52 cm)","jumpSectionId":"","imageUrl":""},{"id":"opt_d3_4","label":"XL (Lebar 55 cm)","jumpSectionId":"","imageUrl":""}],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""},
      {"id":"q_demo_4","sectionId":"sec_demo_2","type":"checkbox","label":"<p><b>Catatan Kondisi Kesehatan / Alergi</b></p>","description":"","required":false,"options":[{"id":"opt_d4_1","label":"Tidak ada alergi / kondisi khusus","jumpSectionId":"","imageUrl":""},{"id":"opt_d4_2","label":"Alergi makanan laut (seafood)","jumpSectionId":"","imageUrl":""},{"id":"opt_d4_3","label":"Mabuk perjalanan (butuh obat anti mabuk)","jumpSectionId":"","imageUrl":""},{"id":"opt_d4_4","label":"Asma / membawa inhaler pribadi","jumpSectionId":"","imageUrl":""}],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""},
      {"id":"q_demo_5","sectionId":"sec_demo_2","type":"linear_scale","label":"<p><b>Seberapa antusias ananda dengan destinasi kegiatan ini?</b></p>","description":"","required":true,"options":[],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"Kurang Tertarik","scaleMaxLabel":"Sangat Antusias","imageUrl":""},
      {"id":"q_demo_6","sectionId":"sec_demo_2","type":"date","label":"<p><b>Tanggal Preferensi Keberangkatan</b></p>","description":"","required":false,"options":[],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""},
      {"id":"q_demo_7","sectionId":"sec_demo_2","type":"time","label":"<p><b>Perkiraan Jam Penjemputan Saat Pulang</b></p>","description":"","required":false,"options":[],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""},
      {"id":"q_demo_8","sectionId":"sec_demo_3","type":"paragraph","label":"<p><b>Saran, Masukan, atau Alasan Ketidakhadiran</b></p>","description":"","required":false,"options":[],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""},
      {"id":"q_demo_9","sectionId":"sec_demo_3","type":"file_upload","label":"<p><b>Unggah Foto Kartu Pelajar / Surat Keterangan</b></p>","description":"","required":false,"options":[],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""},
      {"id":"q_demo_10","sectionId":"sec_demo_3","type":"signature","label":"<p><b>Tanda Tangan Digital Orang Tua / Siswa</b></p>","description":"","required":true,"options":[],"scaleMin":1,"scaleMax":5,"scaleMinLabel":"","scaleMaxLabel":"","imageUrl":""}
    ]'::jsonb,
    true,
    false,
    true,
    false,
    NULL,
    now() + interval '14 days'
  )
  ON CONFLICT (slug) DO UPDATE SET
    judul = EXCLUDED.judul,
    deskripsi = EXCLUDED.deskripsi,
    sections = EXCLUDED.sections,
    questions = EXCLUDED.questions,
    updated_at = now()
  RETURNING id INTO v_form_id;

  -- 2. Ambil Tahun Ajaran aktif
  SELECT id INTO v_ta_id
  FROM public.tahun_ajaran
  WHERE is_aktif = true
  LIMIT 1;

  IF v_ta_id IS NULL THEN
    RAISE NOTICE 'Tidak ada tahun_ajaran aktif.';
    RETURN;
  END IF;

  -- 3. Isi jawaban dummy untuk ~60% siswa aktif (acak bervariasi per kelas agar progres per kelas terlihat nyata)
  FOR v_rec IN
    SELECT
      e.nisn,
      e.kelas,
      COALESCE(s.nama_lengkap, e.nisn) AS nama_lengkap,
      ROW_NUMBER() OVER (PARTITION BY e.kelas ORDER BY s.nama_lengkap) AS rn_kelas
    FROM public.enrollment e
    LEFT JOIN public.siswa_lengkap s ON s.nisn = e.nisn
    WHERE e.tahun_ajaran_id = v_ta_id
      AND e.kelas IS NOT NULL
      AND btrim(e.kelas) <> ''
    ORDER BY e.kelas, s.nama_lengkap
  LOOP
    -- Ambil sekitar 60% siswa per kelas (sisanya tetap "Belum Mengisi" agar tab Progres & Belum Mengisi terlihat!)
    IF (v_rec.rn_kelas % 5) IN (1, 2, 3) THEN
      v_idx := v_idx + 1;
      v_ikut := (v_idx % 7) <> 0;
      v_ukuran := (ARRAY['S (Lebar 46 cm)', 'M (Lebar 49 cm)', 'L (Lebar 52 cm)', 'XL (Lebar 55 cm)'])[1 + (v_idx % 4)];
      v_skala := CASE
        WHEN (v_idx % 10) IN (0, 1, 2, 3, 4) THEN 5
        WHEN (v_idx % 10) IN (5, 6, 7) THEN 4
        WHEN (v_idx % 10) = 8 THEN 3
        ELSE 2
      END;
      v_alergi := CASE
        WHEN (v_idx % 5) = 0 THEN '["Alergi makanan laut (seafood)"]'::jsonb
        WHEN (v_idx % 5) = 1 THEN '["Mabuk perjalanan (butuh obat anti mabuk)"]'::jsonb
        WHEN (v_idx % 9) = 0 THEN '["Alergi makanan laut (seafood)","Mabuk perjalanan (butuh obat anti mabuk)"]'::jsonb
        ELSE '["Tidak ada alergi / kondisi khusus"]'::jsonb
      END;
      v_saran := CASE
        WHEN NOT v_ikut THEN 'Mohon maaf belum bisa ikut karena ada acara keluarga di tanggal tersebut.'
        WHEN (v_idx % 4) = 0 THEN 'Semoga jadwal keberangkatan tepat waktu dan banyak sesi foto bersama!'
        WHEN (v_idx % 4) = 1 THEN 'Mohon pastikan menu makan siang ramah untuk yang tidak makan pedas.'
        WHEN (v_idx % 4) = 2 THEN 'Sangat antusias! Semoga bus-nya nyaman dan AC dingin.'
        ELSE 'Terima kasih panitia SMP Budi Mulia sudah menyiapkan kegiatan seru ini.'
      END;

      v_answers := jsonb_build_object(
        'q_demo_1', '0812-' || lpad(((1000 + v_idx * 17) % 9000)::text, 4, '0') || '-' || lpad(((2000 + v_idx * 31) % 9000)::text, 4, '0'),
        'q_demo_2', CASE WHEN v_ikut THEN 'Ya, bersedia mengikuti kegiatan' ELSE 'Tidak dapat mengikuti (Lompat ke Bagian 3)' END,
        'q_demo_3', CASE WHEN v_ikut THEN v_ukuran ELSE NULL END,
        'q_demo_4', CASE WHEN v_ikut THEN v_alergi ELSE '[]'::jsonb END,
        'q_demo_5', CASE WHEN v_ikut THEN v_skala ELSE NULL END,
        'q_demo_6', CASE WHEN v_ikut THEN (ARRAY['2027-02-12','2027-02-19','2027-02-26'])[1 + (v_idx % 3)] ELSE NULL END,
        'q_demo_7', CASE WHEN v_ikut THEN (ARRAY['17:30','18:00','18:30'])[1 + (v_idx % 3)] ELSE NULL END,
        'q_demo_8', v_saran,
        'q_demo_9', '',
        'q_demo_10', v_sig_svg
      );

      INSERT INTO public.ebm_form_responses (
        form_id,
        respondent_role,
        respondent_key,
        respondent_nama,
        respondent_kelas,
        answers,
        submitted_at,
        updated_at
      )
      VALUES (
        v_form_id,
        'Siswa',
        v_rec.nisn,
        v_rec.nama_lengkap,
        v_rec.kelas,
        v_answers,
        now() - ((v_idx % 36) || ' hours')::interval,
        now() - ((v_idx % 36) || ' hours')::interval
      )
      ON CONFLICT (form_id, respondent_role, respondent_key) DO UPDATE SET
        answers = EXCLUDED.answers,
        respondent_nama = EXCLUDED.respondent_nama,
        respondent_kelas = EXCLUDED.respondent_kelas,
        updated_at = now();
    END IF;
  END LOOP;

  RAISE NOTICE 'Berhasil membuat form dummy [DEMO] dengan % jawaban siswa aktif.', v_idx;
END $$;
