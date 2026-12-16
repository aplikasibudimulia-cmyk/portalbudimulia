import { supabase } from '../supabaseClient'
import { downloadFile } from './fileDownloader'
import { fetchHiddenKelasSet, isHiddenKelas, sortKelasList } from './kelasHelper'

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
]

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
]

async function fetchAllPaginated(buildQuery, pageSize = 1000) {
  let all = []
  let from = 0
  while (true) {
    const { data, error } = await buildQuery(from, from + pageSize - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    all = all.concat(data)
    if (data.length < pageSize) break
    from += pageSize
  }
  return all
}

/**
 * Menghasilkan daftar bulan untuk 1 semester berdasarkan tahun & semester (1: Jul-Des, 2: Jan-Jun).
 */
function buildSemesterMonths(year, semesterNumber) {
  if (semesterNumber === 1) {
    return [7, 8, 9, 10, 11, 12].map(m => ({
      year,
      month: m,
      key: `${year}-${String(m).padStart(2, '0')}`,
      label: `${MONTH_NAMES[m - 1]} ${year}`,
      short: MONTH_SHORT[m - 1]
    }))
  }
  return [1, 2, 3, 4, 5, 6].map(m => ({
    year,
    month: m,
    key: `${year}-${String(m).padStart(2, '0')}`,
    label: `${MONTH_NAMES[m - 1]} ${year}`,
    short: MONTH_SHORT[m - 1]
  }))
}

/**
 * Export Rekap Presensi Semester (format Rapor) ke Excel (.xlsx)
 * - Sheet 1: RINGKASAN per kelas
 * - Sheet 2..N: 1 sheet per kelas (rinci S/I/A per bulan, S/I/A total, Hadir, Hari Efektif,
 *   serta jumlah hari & rincian bulan tanpa data presensi).
 */
export async function exportRekapPresensiExcel({
  activeTa = null,
  semesterNumber = 1,
  year = new Date().getFullYear(),
  targetClasses = null, // null = semua kelas aktif (kecuali kelas tersembunyi), atau array ['7A', ...]
  onProgress = null
} = {}) {
  const report = (msg) => {
    if (typeof onProgress === 'function') onProgress(msg)
  }

  const months = buildSemesterMonths(year, semesterNumber)
  const startDate = `${months[0].key}-01`
  const lastMonthObj = months[months.length - 1]
  const lastDay = new Date(lastMonthObj.year, lastMonthObj.month, 0).getDate()
  const endDate = `${lastMonthObj.key}-${String(lastDay).padStart(2, '0')}`

  report('Mengambil daftar siswa aktif...')
  const [rawStudents, hiddenSet] = await Promise.all([
    fetchAllPaginated((from, to) => {
      let q = supabase
        .from('siswa_lengkap')
        .select('nisn, nama_lengkap, kelas')
        .eq('is_aktif', true)
        .order('kelas', { ascending: true })
        .order('nama_lengkap', { ascending: true })
        .range(from, to)
      if (activeTa?.id) q = q.eq('tahun_ajaran_id', activeTa.id)
      return q
    }),
    fetchHiddenKelasSet(supabase, activeTa?.id)
  ])

  let students = (rawStudents || []).filter(s => s.kelas && !isHiddenKelas(s.kelas, hiddenSet))
  if (Array.isArray(targetClasses) && targetClasses.length > 0) {
    const allowedSet = new Set(targetClasses.map(c => String(c).trim().toUpperCase()))
    students = students.filter(s => allowedSet.has(String(s.kelas).trim().toUpperCase()))
  }

  if (students.length === 0) {
    throw new Error('Tidak ada data siswa aktif untuk diekspor.')
  }

  const classNames = sortKelasList([...new Set(students.map(s => s.kelas))])
  const studentsByClass = {}
  classNames.forEach(cls => {
    studentsByClass[cls] = students
      .filter(s => s.kelas === cls)
      .sort((a, b) => String(a.nama_lengkap || '').localeCompare(String(b.nama_lengkap || ''), 'id'))
  })

  report(`Mengambil data presensi (${startDate} s/d ${endDate})...`)
  const PAGE_SIZE = 1000
  const applyPresensiFilter = (q) => q
    .or('tipe.eq.masuk,tipe.is.null')
    .gte('tanggal', startDate)
    .lte('tanggal', endDate)

  let rawPresensi = []
  const { count: totalPresensiCount, error: countErr } = await applyPresensiFilter(
    supabase.from('presensi_harian').select('id', { count: 'exact', head: true })
  )

  if (!countErr && typeof totalPresensiCount === 'number' && totalPresensiCount > 0) {
    const totalPages = Math.ceil(totalPresensiCount / PAGE_SIZE)
    const CONCURRENCY = 6
    for (let startPage = 0; startPage < totalPages; startPage += CONCURRENCY) {
      const endPage = Math.min(totalPages, startPage + CONCURRENCY)
      report(`Mengambil data presensi (${Math.min(totalPresensiCount, endPage * PAGE_SIZE).toLocaleString('id-ID')} / ${totalPresensiCount.toLocaleString('id-ID')} baris)...`)
      const batch = []
      for (let p = startPage; p < endPage; p++) {
        const from = p * PAGE_SIZE
        const to = from + PAGE_SIZE - 1
        batch.push(
          applyPresensiFilter(
            supabase
              .from('presensi_harian')
              .select('id, siswa_nisn, tanggal, status, tipe')
              .order('id', { ascending: true })
              .range(from, to)
          )
        )
      }
      const results = await Promise.all(batch)
      for (const res of results) {
        if (res.error) throw res.error
        if (res.data) rawPresensi.push(...res.data)
      }
    }
  } else {
    rawPresensi = await fetchAllPaginated((from, to) =>
      applyPresensiFilter(
        supabase
          .from('presensi_harian')
          .select('id, siswa_nisn, tanggal, status, tipe')
          .order('id', { ascending: true })
          .range(from, to)
      )
    )
  }

  // Hitung jumlah siswa unik yang tercatat presensi per tanggal di seluruh sekolah
  // untuk menentukan Hari Efektif Sekolah yang SAMA untuk semua kelas.
  const allVisibleNisns = new Set(
    (rawStudents || [])
      .filter(s => s.kelas && !isHiddenKelas(s.kelas, hiddenSet))
      .map(s => String(s.nisn).trim())
  )
  const dateUniqueStudents = new Map() // tanggal -> Set<nisn>
  const studentDayMap = new Map() // `${nisn}|${tanggal}` -> status ('H','T','S','I','A')

  const nisnToKelas = new Map()
  students.forEach(s => nisnToKelas.set(String(s.nisn).trim(), s.kelas))

  ;(rawPresensi || []).forEach(r => {
    if (!r.tanggal || !r.siswa_nisn) return
    if (r.tipe === 'pulang') return
    const nisn = String(r.siswa_nisn).trim()
    if (!allVisibleNisns.has(nisn)) return

    const status = String(r.status || '').trim().toUpperCase()
    if (!['H', 'T', 'S', 'I', 'A'].includes(status)) return

    if (!dateUniqueStudents.has(r.tanggal)) dateUniqueStudents.set(r.tanggal, new Set())
    dateUniqueStudents.get(r.tanggal).add(nisn)

    if (nisnToKelas.has(nisn)) {
      const key = `${nisn}|${r.tanggal}`
      const existing = studentDayMap.get(key)
      if (!existing || r.tipe === 'masuk') {
        studentDayMap.set(key, status)
      }
    }
  })

  // Suatu tanggal dihitung Hari Efektif Sekolah jika minimal 10% total siswa aktif sekolah
  // (minimal 5 siswa) memiliki catatan presensi pada tanggal tersebut — mencegah hari libur
  // yang kebetulan ada 1-2 salah input ikut terhitung sebagai hari efektif.
  const minStudentsForEffectiveDay = Math.max(5, Math.floor(allVisibleNisns.size * 0.1))
  const schoolEffectiveDates = Array.from(dateUniqueStudents.entries())
    .filter(([, nisnSet]) => nisnSet.size >= minStudentsForEffectiveDay)
    .map(([tgl]) => tgl)
    .sort()

  // Kelompokkan tanggal efektif sekolah per bulan (IDENTIK untuk semua kelas)
  const schoolDatesByMonth = {}
  months.forEach(m => { schoolDatesByMonth[m.key] = [] })
  schoolEffectiveDates.forEach(tgl => {
    const mk = tgl.slice(0, 7)
    if (schoolDatesByMonth[mk]) schoolDatesByMonth[mk].push(tgl)
  })

  report('Menyusun workbook Excel...')
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'eBudiMulia - SMP Budi Mulia Jakarta'
  wb.created = new Date()

  const taLabel = activeTa?.nama || `${year}/${year + 1}`
  const semLabel = semesterNumber === 1 ? `Semester 1 (Juli - Desember ${year})` : `Semester 2 (Januari - Juni ${year})`

  // Styling helpers
  const thinBorder = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
  }

  const headerFillNavy = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } }
  const headerFillBlue = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } }
  const headerFillAmber = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } }
  const headerFillRose = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBE123C' } }
  const subFillS = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } }
  const subFillI = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDE9FE' } }
  const subFillA = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } }
  const totalFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } }
  const warnFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } }

  // ─── Sheet 1: RINGKASAN PER KELAS ────────────────────────────────────────────
  const summaryWs = wb.addWorksheet('RINGKASAN', {
    views: [{ state: 'frozen', ySplit: 5 }]
  })

  summaryWs.mergeCells('A1:K1')
  summaryWs.getCell('A1').value = 'REKAPITULASI PRESENSI SISWA PER KELAS (RAPOR)'
  summaryWs.getCell('A1').font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF0F172A' } }
  summaryWs.getCell('A1').alignment = { vertical: 'middle', horizontal: 'left' }

  summaryWs.mergeCells('A2:K2')
  summaryWs.getCell('A2').value = `SMP Budi Mulia Jakarta  •  Tahun Ajaran ${taLabel}  •  ${semLabel}`
  summaryWs.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF475569' } }

  summaryWs.mergeCells('A3:K3')
  summaryWs.getCell('A3').value = `Total Hari Efektif Presensi Sekolah (Sama untuk Semua Kelas): ${schoolEffectiveDates.length} hari  •  Dicetak: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`
  summaryWs.getCell('A3').font = { name: 'Calibri', size: 9, color: { argb: 'FF64748B' } }

  const sumHeaders = [
    'No', 'Kelas', 'Jumlah Siswa', 'Hari Efektif',
    'Total Hadir (H+T)', 'Total Sakit (S)', 'Total Izin (I)', 'Total Alpha (A)',
    'Total S+I+A', 'Total Hari Tanpa Data', 'Siswa Punya Hari Tanpa Data'
  ]
  const sumHeaderRow = summaryWs.getRow(5)
  sumHeaderRow.height = 28
  sumHeaders.forEach((h, i) => {
    const cell = sumHeaderRow.getCell(i + 1)
    cell.value = h
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = i >= 9 ? headerFillRose : headerFillNavy
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    cell.border = thinBorder
  })

  const summaryRowsData = []
  const auditBolongRows = [] // { tanggal, hari, bulan, kelas, nisn, nama }

  // ─── Sheet 2..N: RINCIAN PER KELAS ───────────────────────────────────────────
  classNames.forEach((cls, clsIdx) => {
    report(`Menyusun sheet kelas ${cls} (${clsIdx + 1}/${classNames.length})...`)
    const clsStudents = studentsByClass[cls] || []
    const clsEffectiveDates = schoolEffectiveDates
    const clsDatesByMonth = schoolDatesByMonth

    const safeSheetName = String(cls).replace(/[\\/*?:[\]]/g, '_').slice(0, 31)
    const ws = wb.addWorksheet(safeSheetName, {
      views: [{ state: 'frozen', xSplit: 3, ySplit: 6 }]
    })

    // Kolom:
    // 1: No, 2: NISN, 3: Nama Siswa
    // 4..(4 + months.length*3 - 1): Per Bulan (S, I, A)
    // Next 4: TOTAL (S, I, A, S+I+A)
    // Next 3: Hadir (H+T), Hari Efektif, Tanpa Data (Hari)
    // Next 1: Keterangan Tanpa Data Presensi
    const monthStartCol = 4
    const totalStartCol = monthStartCol + months.length * 3
    const hadirCol = totalStartCol + 4
    const efektifCol = hadirCol + 1
    const missingCol = efektifCol + 1
    const ketCol = missingCol + 1

    const colLetter = (colNum) => {
      let s = ''
      let n = colNum
      while (n > 0) {
        const mod = (n - 1) % 26
        s = String.fromCharCode(65 + mod) + s
        n = Math.floor((n - 1) / 26)
      }
      return s
    }

    const lastColLet = colLetter(ketCol)

    // Title rows
    ws.mergeCells(`A1:${lastColLet}1`)
    ws.getCell('A1').value = `REKAPITULASI PRESENSI SISWA - KELAS ${cls}`
    ws.getCell('A1').font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF0F172A' } }

    ws.mergeCells(`A2:${lastColLet}2`)
    ws.getCell('A2').value = `SMP Budi Mulia Jakarta  •  Tahun Ajaran ${taLabel}  •  ${semLabel}`
    ws.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF475569' } }

    ws.mergeCells(`A3:${lastColLet}3`)
    ws.getCell('A3').value = `Jumlah Siswa: ${clsStudents.length}  •  Hari Efektif Sekolah: ${clsEffectiveDates.length} hari`
    ws.getCell('A3').font = { name: 'Calibri', size: 9, color: { argb: 'FF64748B' } }

    // Header Row 5 (Group) & Row 6 (Sub-header)
    const r5 = ws.getRow(5)
    const r6 = ws.getRow(6)
    r5.height = 24
    r6.height = 22

    const fixedLeft = [
      { col: 1, title: 'NO' },
      { col: 2, title: 'NISN' },
      { col: 3, title: 'NAMA SISWA' }
    ]
    fixedLeft.forEach(({ col, title }) => {
      ws.mergeCells(5, col, 6, col)
      const c = ws.getCell(5, col)
      c.value = title
      c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
      c.fill = headerFillNavy
      c.alignment = { vertical: 'middle', horizontal: 'center' }
      c.border = thinBorder
      ws.getCell(6, col).border = thinBorder
    })

    // Per-month grouped headers
    months.forEach((m, idx) => {
      const cStart = monthStartCol + idx * 3
      const cEnd = cStart + 2
      ws.mergeCells(5, cStart, 5, cEnd)
      const gCell = ws.getCell(5, cStart)
      const mDays = clsDatesByMonth[m.key]?.length || 0
      gCell.value = `${m.short.toUpperCase()} (${mDays}h)`
      gCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
      gCell.fill = headerFillBlue
      gCell.alignment = { vertical: 'middle', horizontal: 'center' }
      for (let c = cStart; c <= cEnd; c++) ws.getCell(5, c).border = thinBorder

      const subs = [
        { label: 'S', fill: subFillS, color: 'FF1E40AF' },
        { label: 'I', fill: subFillI, color: 'FF5B21B6' },
        { label: 'A', fill: subFillA, color: 'FF991B1B' }
      ]
      subs.forEach((sub, sIdx) => {
        const sc = ws.getCell(6, cStart + sIdx)
        sc.value = sub.label
        sc.font = { name: 'Calibri', size: 9, bold: true, color: { argb: sub.color } }
        sc.fill = sub.fill
        sc.alignment = { vertical: 'middle', horizontal: 'center' }
        sc.border = thinBorder
      })
    })

    // TOTAL S / I / A / JML group header
    ws.mergeCells(5, totalStartCol, 5, totalStartCol + 3)
    const totGroupCell = ws.getCell(5, totalStartCol)
    totGroupCell.value = 'TOTAL SEMESTER'
    totGroupCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
    totGroupCell.fill = headerFillAmber
    totGroupCell.alignment = { vertical: 'middle', horizontal: 'center' }
    for (let c = totalStartCol; c <= totalStartCol + 3; c++) ws.getCell(5, c).border = thinBorder

    const totSubs = [
      { label: 'S', fill: subFillS, color: 'FF1E40AF' },
      { label: 'I', fill: subFillI, color: 'FF5B21B6' },
      { label: 'A', fill: subFillA, color: 'FF991B1B' },
      { label: 'S+I+A', fill: warnFill, color: 'FF92400E' }
    ]
    totSubs.forEach((sub, idx) => {
      const sc = ws.getCell(6, totalStartCol + idx)
      sc.value = sub.label
      sc.font = { name: 'Calibri', size: 9, bold: true, color: { argb: sub.color } }
      sc.fill = sub.fill
      sc.alignment = { vertical: 'middle', horizontal: 'center' }
      sc.border = thinBorder
    })

    // Right-side summary & missing-data columns
    const rightHeaders = [
      { col: hadirCol, title: 'HADIR\n(H+T)', fill: headerFillNavy },
      { col: efektifCol, title: 'HARI\nEFEKTIF', fill: headerFillNavy },
      { col: missingCol, title: 'TANPA DATA\n(HARI)', fill: headerFillRose },
      { col: ketCol, title: 'KETERANGAN DATA PRESENSI', fill: headerFillRose }
    ]
    rightHeaders.forEach(({ col, title, fill }) => {
      ws.mergeCells(5, col, 6, col)
      const c = ws.getCell(5, col)
      c.value = title
      c.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FFFFFFFF' } }
      c.fill = fill
      c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
      c.border = thinBorder
      ws.getCell(6, col).border = thinBorder
    })

    // Populate student rows
    let clsSumHadir = 0
    let clsSumS = 0
    let clsSumI = 0
    let clsSumA = 0
    let clsSumMissing = 0
    let clsStudentsWithMissing = 0

    const monthTotalsS = months.map(() => 0)
    const monthTotalsI = months.map(() => 0)
    const monthTotalsA = months.map(() => 0)

    clsStudents.forEach((student, sIdx) => {
      const nisn = String(student.nisn).trim()
      const rowNum = 7 + sIdx
      const row = ws.getRow(rowNum)
      row.height = 20

      row.getCell(1).value = sIdx + 1
      row.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' }
      row.getCell(2).value = nisn
      row.getCell(2).alignment = { vertical: 'middle', horizontal: 'center' }
      row.getCell(3).value = student.nama_lengkap || '-'
      row.getCell(3).alignment = { vertical: 'middle', horizontal: 'left' }

      let totS = 0
      let totI = 0
      let totA = 0
      let totHadir = 0
      let totMissing = 0
      const missingPerMonthParts = []

      months.forEach((m, mIdx) => {
        const dates = clsDatesByMonth[m.key] || []
        let mS = 0
        let mI = 0
        let mA = 0
        let mMissing = 0

        dates.forEach(tgl => {
          const st = studentDayMap.get(`${nisn}|${tgl}`)
          if (st === 'S') mS++
          else if (st === 'I') mI++
          else if (st === 'A') mA++
          else if (st === 'H' || st === 'T') totHadir++
          else {
            mMissing++
            auditBolongRows.push({
              tanggal: tgl,
              bulan: m.label,
              kelas: cls,
              nisn,
              nama: student.nama_lengkap || '-'
            })
          }
        })

        totS += mS
        totI += mI
        totA += mA
        totMissing += mMissing
        monthTotalsS[mIdx] += mS
        monthTotalsI[mIdx] += mI
        monthTotalsA[mIdx] += mA

        if (mMissing > 0) {
          missingPerMonthParts.push(`${m.short}: ${mMissing}`)
        }

        const cBase = monthStartCol + mIdx * 3
        const cS = row.getCell(cBase)
        const cI = row.getCell(cBase + 1)
        const cA = row.getCell(cBase + 2)
        cS.value = mS
        cI.value = mI
        cA.value = mA
        ;[cS, cI, cA].forEach(cell => {
          cell.alignment = { vertical: 'middle', horizontal: 'center' }
          if (cell.value === 0) cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF94A3B8' } }
          else cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } }
        })
      })

      const totSIA = totS + totI + totA
      clsSumHadir += totHadir
      clsSumS += totS
      clsSumI += totI
      clsSumA += totA
      clsSumMissing += totMissing
      if (totMissing > 0) clsStudentsWithMissing++

      row.getCell(totalStartCol).value = totS
      row.getCell(totalStartCol + 1).value = totI
      row.getCell(totalStartCol + 2).value = totA
      row.getCell(totalStartCol + 3).value = totSIA

      for (let c = totalStartCol; c <= totalStartCol + 3; c++) {
        const cell = row.getCell(c)
        cell.alignment = { vertical: 'middle', horizontal: 'center' }
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: c === totalStartCol + 2 && totA > 0 ? 'FFB91C1C' : 'FF0F172A' } }
        cell.fill = totalFill
      }

      row.getCell(hadirCol).value = totHadir
      row.getCell(hadirCol).alignment = { vertical: 'middle', horizontal: 'center' }

      row.getCell(efektifCol).value = clsEffectiveDates.length
      row.getCell(efektifCol).alignment = { vertical: 'middle', horizontal: 'center' }

      const missCell = row.getCell(missingCol)
      missCell.value = totMissing
      missCell.alignment = { vertical: 'middle', horizontal: 'center' }
      if (totMissing > 0) {
        missCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFBE123C' } }
        missCell.fill = subFillA
      } else {
        missCell.font = { name: 'Calibri', size: 10, color: { argb: 'FF059669' } }
      }

      const ketCell = row.getCell(ketCol)
      ketCell.value = totMissing === 0
        ? 'Data presensi lengkap'
        : `${totMissing} hari tanpa data (${missingPerMonthParts.join(', ')})`
      ketCell.alignment = { vertical: 'middle', horizontal: 'left' }
      ketCell.font = {
        name: 'Calibri',
        size: 9,
        italic: totMissing === 0,
        color: { argb: totMissing > 0 ? 'FF9F1239' : 'FF047857' }
      }

      // Borders for entire row
      for (let c = 1; c <= ketCol; c++) {
        const cell = row.getCell(c)
        if (!cell.font) cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } }
        cell.border = thinBorder
      }
    })

    // Footer Total Row
    const footerRowNum = 7 + clsStudents.length
    const fRow = ws.getRow(footerRowNum)
    fRow.height = 24
    ws.mergeCells(footerRowNum, 1, footerRowNum, 3)
    fRow.getCell(1).value = `TOTAL KELAS ${cls} (${clsStudents.length} Siswa)`
    fRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'right' }

    months.forEach((_, mIdx) => {
      const cBase = monthStartCol + mIdx * 3
      fRow.getCell(cBase).value = monthTotalsS[mIdx]
      fRow.getCell(cBase + 1).value = monthTotalsI[mIdx]
      fRow.getCell(cBase + 2).value = monthTotalsA[mIdx]
    })
    fRow.getCell(totalStartCol).value = clsSumS
    fRow.getCell(totalStartCol + 1).value = clsSumI
    fRow.getCell(totalStartCol + 2).value = clsSumA
    fRow.getCell(totalStartCol + 3).value = clsSumS + clsSumI + clsSumA
    fRow.getCell(hadirCol).value = clsSumHadir
    fRow.getCell(efektifCol).value = clsEffectiveDates.length
    fRow.getCell(missingCol).value = clsSumMissing
    fRow.getCell(ketCol).value = clsStudentsWithMissing === 0
      ? 'Semua siswa lengkap'
      : `${clsStudentsWithMissing} siswa memiliki hari tanpa data`

    for (let c = 1; c <= ketCol; c++) {
      const cell = fRow.getCell(c)
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } }
      cell.fill = totalFill
      cell.border = thinBorder
      if (c > 3 && c < ketCol) cell.alignment = { vertical: 'middle', horizontal: 'center' }
    }

    // Column widths
    ws.getColumn(1).width = 5
    ws.getColumn(2).width = 14
    ws.getColumn(3).width = 30
    for (let c = monthStartCol; c < totalStartCol; c++) ws.getColumn(c).width = 5
    ws.getColumn(totalStartCol).width = 6
    ws.getColumn(totalStartCol + 1).width = 6
    ws.getColumn(totalStartCol + 2).width = 6
    ws.getColumn(totalStartCol + 3).width = 8
    ws.getColumn(hadirCol).width = 9
    ws.getColumn(efektifCol).width = 9
    ws.getColumn(missingCol).width = 12
    ws.getColumn(ketCol).width = 42

    summaryRowsData.push({
      cls,
      siswaCount: clsStudents.length,
      efektif: clsEffectiveDates.length,
      hadir: clsSumHadir,
      s: clsSumS,
      i: clsSumI,
      a: clsSumA,
      sia: clsSumS + clsSumI + clsSumA,
      missing: clsSumMissing,
      studentsWithMissing: clsStudentsWithMissing
    })
  })

  // Fill RINGKASAN sheet
  summaryRowsData.forEach((d, idx) => {
    const r = summaryWs.getRow(6 + idx)
    r.height = 20
    const vals = [
      idx + 1, d.cls, d.siswaCount, d.efektif,
      d.hadir, d.s, d.i, d.a, d.sia,
      d.missing, `${d.studentsWithMissing} siswa`
    ]
    vals.forEach((v, cIdx) => {
      const cell = r.getCell(cIdx + 1)
      cell.value = v
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: cIdx === 1 || (cIdx === 9 && d.missing > 0),
        color: { argb: cIdx === 9 && d.missing > 0 ? 'FFBE123C' : 'FF0F172A' }
      }
      cell.alignment = { vertical: 'middle', horizontal: 'center' }
      cell.border = thinBorder
      if (cIdx === 9 && d.missing > 0) cell.fill = subFillA
    })
  })

  // Grand total row on RINGKASAN
  const gRow = summaryWs.getRow(6 + summaryRowsData.length)
  gRow.height = 24
  const grandSiswa = summaryRowsData.reduce((a, b) => a + b.siswaCount, 0)
  const grandHadir = summaryRowsData.reduce((a, b) => a + b.hadir, 0)
  const grandS = summaryRowsData.reduce((a, b) => a + b.s, 0)
  const grandI = summaryRowsData.reduce((a, b) => a + b.i, 0)
  const grandA = summaryRowsData.reduce((a, b) => a + b.a, 0)
  const grandMissing = summaryRowsData.reduce((a, b) => a + b.missing, 0)
  const grandWithMissing = summaryRowsData.reduce((a, b) => a + b.studentsWithMissing, 0)

  summaryWs.mergeCells(6 + summaryRowsData.length, 1, 6 + summaryRowsData.length, 2)
  gRow.getCell(1).value = 'TOTAL SEKOLAH'
  gRow.getCell(3).value = grandSiswa
  gRow.getCell(4).value = schoolEffectiveDates.length
  gRow.getCell(5).value = grandHadir
  gRow.getCell(6).value = grandS
  gRow.getCell(7).value = grandI
  gRow.getCell(8).value = grandA
  gRow.getCell(9).value = grandS + grandI + grandA
  gRow.getCell(10).value = grandMissing
  gRow.getCell(11).value = `${grandWithMissing} siswa`

  for (let c = 1; c <= 11; c++) {
    const cell = gRow.getCell(c)
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } }
    cell.fill = totalFill
    cell.alignment = { vertical: 'middle', horizontal: 'center' }
    cell.border = thinBorder
  }

  const sumWidths = [5, 10, 14, 13, 16, 14, 14, 14, 13, 18, 22]
  sumWidths.forEach((w, i) => { summaryWs.getColumn(i + 1).width = w })

  // ─── Sheet AUDIT_BOLONG: Daftar Rinci Tanggal & Siswa Tanpa Data ─────────────
  const auditWs = wb.addWorksheet('AUDIT_BOLONG', {
    views: [{ state: 'frozen', ySplit: 5 }]
  })

  auditWs.mergeCells('A1:H1')
  auditWs.getCell('A1').value = 'DAFTAR HARI BOLONG / TANPA DATA PRESENSI (PANDUAN CEK BUKU FISIK)'
  auditWs.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FF0F172A' } }

  auditWs.mergeCells('A2:H2')
  auditWs.getCell('A2').value = `SMP Budi Mulia Jakarta  •  Tahun Ajaran ${taLabel}  •  ${semLabel}  •  Total Sel Bolong: ${auditBolongRows.length}`
  auditWs.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF475569' } }

  auditWs.mergeCells('A3:H3')
  auditWs.getCell('A3').value = 'Urutan kronologis (Tanggal → Kelas → Nama) agar mudah dicocokkan langsung dengan halaman buku harian fisik.'
  auditWs.getCell('A3').font = { name: 'Calibri', size: 9, color: { argb: 'FF64748B' } }

  const auditHeaders = ['No', 'Tanggal', 'Hari', 'Bulan', 'Kelas', 'NISN', 'Nama Siswa', 'Cek Buku Fisik (H/S/I/A)']
  const auditHeaderRow = auditWs.getRow(5)
  auditHeaderRow.height = 26
  auditHeaders.forEach((h, i) => {
    const cell = auditHeaderRow.getCell(i + 1)
    cell.value = h
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = i === 7 ? headerFillAmber : headerFillNavy
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    cell.border = thinBorder
  })

  auditBolongRows.sort((a, b) =>
    a.tanggal.localeCompare(b.tanggal) ||
    a.kelas.localeCompare(b.kelas, undefined, { numeric: true }) ||
    a.nama.localeCompare(b.nama, 'id')
  )

  const dayNamesId = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']
  if (auditBolongRows.length === 0) {
    auditWs.mergeCells('A6:H6')
    const emptyCell = auditWs.getCell('A6')
    emptyCell.value = 'Semua siswa memiliki data presensi lengkap di seluruh hari efektif.'
    emptyCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF047857' } }
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' }
  } else {
    auditBolongRows.forEach((item, idx) => {
      const r = auditWs.getRow(6 + idx)
      r.height = 19
      const dObj = new Date(`${item.tanggal}T00:00:00`)
      const hariStr = Number.isNaN(dObj.getTime()) ? '-' : dayNamesId[dObj.getDay()]
      const vals = [idx + 1, item.tanggal, hariStr, item.bulan, item.kelas, item.nisn, item.nama, '']
      vals.forEach((v, cIdx) => {
        const cell = r.getCell(cIdx + 1)
        cell.value = v
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } }
        cell.alignment = { vertical: 'middle', horizontal: cIdx === 6 ? 'left' : 'center' }
        cell.border = thinBorder
      })
    })
    auditWs.autoFilter = {
      from: { row: 5, column: 1 },
      to: { row: 5 + auditBolongRows.length, column: 8 }
    }
  }

  const auditWidths = [6, 13, 10, 16, 8, 14, 30, 22]
  auditWidths.forEach((w, i) => { auditWs.getColumn(i + 1).width = w })

  report('Mengunduh file Excel...')
  const buffer = await wb.xlsx.writeBuffer()
  const scopeTag = Array.isArray(targetClasses) && targetClasses.length === 1
    ? `Kelas_${targetClasses[0]}`
    : 'Semua_Kelas'
  const filename = `Rekap_Presensi_Rapor_Sem${semesterNumber}_${year}_${scopeTag}.xlsx`

  await downloadFile(
    buffer,
    filename,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )

  return { filename, classCount: classNames.length, studentCount: students.length }
}
