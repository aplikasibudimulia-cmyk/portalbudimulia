import JSZip from 'jszip'

const DRAWING_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing'
const CHART_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart'
const DRAWING_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawing+xml'
const CHART_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'

const escapeXml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

const unescapeXml = (str = '') =>
  String(str)
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')

const normalizeZipPath = (baseDir, target) => {
  if (!target) return ''
  const clean = String(target).replace(/^\/+/, '')
  if (target.startsWith('/')) return clean
  const parts = (baseDir ? `${baseDir}/${clean}` : clean).split('/')
  const resolved = []
  for (const p of parts) {
    if (!p || p === '.') continue
    if (p === '..') resolved.pop()
    else resolved.push(p)
  }
  return resolved.join('/')
}

const getNextRelId = (relsXml) => {
  let maxId = 0
  const matches = relsXml.matchAll(/Id="rId(\d+)"/g)
  for (const m of matches) {
    const n = parseInt(m[1], 10)
    if (n > maxId) maxId = n
  }
  return `rId${maxId + 1}`
}

const appendRelationship = (relsXml, id, type, target) => {
  const relTag = `<Relationship Id="${escapeXml(id)}" Type="${escapeXml(type)}" Target="${escapeXml(target)}"/>`
  if (relsXml.includes('</Relationships>')) {
    return relsXml.replace('</Relationships>', `${relTag}</Relationships>`)
  }
  return relsXml.replace(/<Relationships([^>]*)\/>/, `<Relationships$1>${relTag}</Relationships>`)
}

const appendContentTypeOverride = (ctXml, partName, contentType) => {
  const needle = `PartName="${partName}"`
  if (ctXml.includes(needle)) return ctXml
  const tag = `<Override PartName="${escapeXml(partName)}" ContentType="${escapeXml(contentType)}"/>`
  if (ctXml.includes('</Types>')) {
    return ctXml.replace('</Types>', `${tag}</Types>`)
  }
  return ctXml
}

const insertDrawingTagInSheet = (sheetXml, drawingRelId) => {
  const tag = `<drawing r:id="${escapeXml(drawingRelId)}"/>`
  const anchorTags = [
    '<legacyDrawing',
    '<legacyDrawingHF',
    '<picture',
    '<oleObjects',
    '<controls',
    '<webPublishItems',
    '<tableParts',
    '<extLst',
    '</worksheet>'
  ]
  for (const marker of anchorTags) {
    const idx = sheetXml.indexOf(marker)
    if (idx !== -1) {
      return sheetXml.slice(0, idx) + tag + sheetXml.slice(idx)
    }
  }
  return sheetXml
}

const appendAnchorToDrawing = (drawingXml, anchorXml) => {
  if (drawingXml.includes('</xdr:wsDr>')) {
    return drawingXml.replace('</xdr:wsDr>', `${anchorXml}</xdr:wsDr>`)
  }
  return drawingXml.replace(/<xdr:wsDr([^>]*)\/>/, `<xdr:wsDr$1>${anchorXml}</xdr:wsDr>`)
}

function buildChartXml({ title, catFormula, valFormula, categories = [], values = [], barColorHex = 'C0504D' }) {
  const safeColor = String(barColorHex || 'C0504D').replace(/^#/, '').toUpperCase()
  const catPts = categories
    .map((label, idx) => `<c:pt idx="${idx}"><c:v>${escapeXml(label ?? '')}</c:v></c:pt>`)
    .join('')
  const valPts = values
    .map((val, idx) => {
      const n = Number(val)
      if (val === null || val === undefined || Number.isNaN(n)) return ''
      return `<c:pt idx="${idx}"><c:v>${n}</c:v></c:pt>`
    })
    .filter(Boolean)
    .join('')

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:date1904 val="0"/>
  <c:lang val="en-US"/>
  <c:roundedCorners val="0"/>
  <c:style val="2"/>
  <c:chart>
    <c:title>
      <c:tx>
        <c:rich>
          <a:bodyPr rot="0" spcFirstLastPara="1" vertOverflow="ellipsis" vert="horz" wrap="square" anchor="ctr" anchorCtr="1"/>
          <a:lstStyle/>
          <a:p>
            <a:pPr>
              <a:defRPr sz="1300" b="1" i="0" u="none" strike="noStrike" kern="1200" baseline="0">
                <a:solidFill><a:srgbClr val="1E293B"/></a:solidFill>
                <a:latin typeface="Calibri"/>
              </a:defRPr>
            </a:pPr>
            <a:r>
              <a:rPr lang="id-ID" sz="1300" b="1"/>
              <a:t>${escapeXml(title || '')}</a:t>
            </a:r>
          </a:p>
        </c:rich>
      </c:tx>
      <c:overlay val="0"/>
    </c:title>
    <c:autoTitleDeleted val="0"/>
    <c:plotArea>
      <c:layout/>
      <c:barChart>
        <c:barDir val="col"/>
        <c:grouping val="clustered"/>
        <c:varyColors val="0"/>
        <c:ser>
          <c:idx val="0"/>
          <c:order val="0"/>
          <c:spPr>
            <a:solidFill><a:srgbClr val="${safeColor}"/></a:solidFill>
            <a:ln><a:noFill/></a:ln>
          </c:spPr>
          <c:invertIfNegative val="0"/>
          <c:dLbls>
            <c:numFmt formatCode="0.00" sourceLinked="0"/>
            <c:showLegendKey val="0"/>
            <c:showVal val="1"/>
            <c:showCatName val="0"/>
            <c:showSerName val="0"/>
            <c:showPercent val="0"/>
            <c:showBubbleSize val="0"/>
          </c:dLbls>
          <c:cat>
            <c:strRef>
              <c:f>${escapeXml(catFormula)}</c:f>
              <c:strCache>
                <c:ptCount val="${categories.length}"/>
                ${catPts}
              </c:strCache>
            </c:strRef>
          </c:cat>
          <c:val>
            <c:numRef>
              <c:f>${escapeXml(valFormula)}</c:f>
              <c:numCache>
                <c:formatCode>0.00</c:formatCode>
                <c:ptCount val="${values.length}"/>
                ${valPts}
              </c:numCache>
            </c:numRef>
          </c:val>
        </c:ser>
        <c:dLbls>
          <c:numFmt formatCode="0.00" sourceLinked="0"/>
          <c:showLegendKey val="0"/>
          <c:showVal val="1"/>
          <c:showCatName val="0"/>
          <c:showSerName val="0"/>
          <c:showPercent val="0"/>
          <c:showBubbleSize val="0"/>
        </c:dLbls>
        <c:gapWidth val="120"/>
        <c:axId val="1001"/>
        <c:axId val="1002"/>
      </c:barChart>
      <c:catAx>
        <c:axId val="1001"/>
        <c:scaling><c:orientation val="minMax"/></c:scaling>
        <c:delete val="0"/>
        <c:axPos val="b"/>
        <c:numFmt formatCode="General" sourceLinked="1"/>
        <c:majorTickMark val="none"/>
        <c:minorTickMark val="none"/>
        <c:tickLblPos val="nextTo"/>
        <c:txPr>
          <a:bodyPr rot="-1800000" spcFirstLastPara="1" vertOverflow="ellipsis" vert="horz" wrap="square" anchor="ctr" anchorCtr="1"/>
          <a:lstStyle/>
          <a:p>
            <a:pPr>
              <a:defRPr sz="850" b="0">
                <a:solidFill><a:srgbClr val="334155"/></a:solidFill>
                <a:latin typeface="Calibri"/>
              </a:defRPr>
            </a:pPr>
            <a:endParaRPr lang="id-ID"/>
          </a:p>
        </c:txPr>
        <c:crossAx val="1002"/>
        <c:crosses val="autoZero"/>
        <c:auto val="1"/>
        <c:lblAlgn val="ctr"/>
        <c:lblOffset val="100"/>
      </c:catAx>
      <c:valAx>
        <c:axId val="1002"/>
        <c:scaling>
          <c:orientation val="minMax"/>
          <c:max val="100"/>
          <c:min val="0"/>
        </c:scaling>
        <c:delete val="0"/>
        <c:axPos val="l"/>
        <c:majorGridlines>
          <c:spPr>
            <a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln>
          </c:spPr>
        </c:majorGridlines>
        <c:numFmt formatCode="0" sourceLinked="0"/>
        <c:majorTickMark val="none"/>
        <c:minorTickMark val="none"/>
        <c:tickLblPos val="nextTo"/>
        <c:crossAx val="1001"/>
        <c:crosses val="autoZero"/>
        <c:crossBetween val="between"/>
      </c:valAx>
    </c:plotArea>
    <c:plotVisOnly val="1"/>
    <c:dispBlanksAs val="gap"/>
  </c:chart>
  <c:spPr>
    <a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>
    <a:ln w="9525"><a:solidFill><a:srgbClr val="CBD5E1"/></a:solidFill></a:ln>
  </c:spPr>
</c:chartSpace>`
}

function buildChartAnchorXml({ fromCol, fromRow, toCol, toRow, chartRelId, frameId, chartName }) {
  return `<xdr:twoCellAnchor editAs="oneCell">
  <xdr:from>
    <xdr:col>${Math.max(0, Math.round(fromCol))}</xdr:col>
    <xdr:colOff>0</xdr:colOff>
    <xdr:row>${Math.max(0, Math.round(fromRow))}</xdr:row>
    <xdr:rowOff>0</xdr:rowOff>
  </xdr:from>
  <xdr:to>
    <xdr:col>${Math.max(0, Math.round(toCol))}</xdr:col>
    <xdr:colOff>0</xdr:colOff>
    <xdr:row>${Math.max(0, Math.round(toRow))}</xdr:row>
    <xdr:rowOff>0</xdr:rowOff>
  </xdr:to>
  <xdr:graphicFrame macro="">
    <xdr:nvGraphicFramePr>
      <xdr:cNvPr id="${frameId}" name="${escapeXml(chartName)}"/>
      <xdr:cNvGraphicFramePr/>
    </xdr:nvGraphicFramePr>
    <xdr:xfrm>
      <a:off x="0" y="0"/>
      <a:ext cx="0" cy="0"/>
    </xdr:xfrm>
    <a:graphic>
      <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
        <c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${escapeXml(chartRelId)}"/>
      </a:graphicData>
    </a:graphic>
  </xdr:graphicFrame>
  <xdr:clientData/>
</xdr:twoCellAnchor>`
}

/**
 * Menambahkan chart native Excel (.xlsx OOXML) ke workbook hasil ExcelJS secara aman di browser.
 * @param {ArrayBuffer|Uint8Array} xlsxBytes
 * @param {Array<Object>} chartSpecs
 * @returns {Promise<Uint8Array|ArrayBuffer>}
 */
export async function injectNativeExcelCharts(xlsxBytes, chartSpecs = []) {
  if (!xlsxBytes || !Array.isArray(chartSpecs) || chartSpecs.length === 0) {
    return xlsxBytes
  }

  try {
    const zip = await JSZip.loadAsync(xlsxBytes)
    const wbXml = await zip.file('xl/workbook.xml')?.async('string')
    const wbRelsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string')
    let contentTypesXml = await zip.file('[Content_Types].xml')?.async('string')

    if (!wbXml || !wbRelsXml || !contentTypesXml) {
      return xlsxBytes
    }

    // Map workbook rId -> target path
    const wbRelMap = {}
    for (const m of wbRelsXml.matchAll(/<Relationship\b[^>]*>/g)) {
      const tag = m[0]
      const id = tag.match(/Id="([^"]+)"/)?.[1]
      const target = tag.match(/Target="([^"]+)"/)?.[1]
      if (id && target) {
        wbRelMap[id] = normalizeZipPath('xl', target)
      }
    }

    // Map sheet name -> worksheet zip path
    const sheetPathMap = {}
    for (const m of wbXml.matchAll(/<sheet\b[^>]*>/g)) {
      const tag = m[0]
      const rawName = tag.match(/name="([^"]+)"/)?.[1]
      const rId = tag.match(/r:id="([^"]+)"/)?.[1]
      if (rawName && rId && wbRelMap[rId]) {
        sheetPathMap[unescapeXml(rawName)] = wbRelMap[rId]
      }
    }

    // Find max existing drawing & chart indices
    let maxDrawingIdx = 0
    let maxChartIdx = 0
    zip.forEach((relPath) => {
      const dm = relPath.match(/^xl\/drawings\/drawing(\d+)\.xml$/)
      if (dm) maxDrawingIdx = Math.max(maxDrawingIdx, parseInt(dm[1], 10))
      const cm = relPath.match(/^xl\/charts\/chart(\d+)\.xml$/)
      if (cm) maxChartIdx = Math.max(maxChartIdx, parseInt(cm[1], 10))
    })

    // Group chartSpecs by sheetName
    const specsBySheet = new Map()
    for (const spec of chartSpecs) {
      if (!spec?.sheetName) continue
      if (!specsBySheet.has(spec.sheetName)) specsBySheet.set(spec.sheetName, [])
      specsBySheet.get(spec.sheetName).push(spec)
    }

    let nextFrameId = 100

    for (const [sheetName, specs] of specsBySheet.entries()) {
      const sheetPath = sheetPathMap[sheetName]
      if (!sheetPath) continue

      let sheetXml = await zip.file(sheetPath)?.async('string')
      if (!sheetXml) continue

      const sheetFileName = sheetPath.split('/').pop()
      const sheetRelsPath = `xl/worksheets/_rels/${sheetFileName}.rels`
      let sheetRelsXml =
        (await zip.file(sheetRelsPath)?.async('string')) ||
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'

      let drawingPath = null
      const drawingMatch = sheetXml.match(/<drawing\b[^>]*r:id="([^"]+)"[^>]*\/?>/)
      if (drawingMatch) {
        const drId = drawingMatch[1]
        for (const rm of sheetRelsXml.matchAll(/<Relationship\b[^>]*>/g)) {
          const tag = rm[0]
          if (tag.includes(`Id="${drId}"`)) {
            const tgt = tag.match(/Target="([^"]+)"/)?.[1]
            if (tgt) drawingPath = normalizeZipPath('xl/worksheets', tgt)
            break
          }
        }
      }

      if (!drawingPath) {
        maxDrawingIdx += 1
        drawingPath = `xl/drawings/drawing${maxDrawingIdx}.xml`
        const drRelsId = getNextRelId(sheetRelsXml)
        sheetRelsXml = appendRelationship(sheetRelsXml, drRelsId, DRAWING_REL_TYPE, `../drawings/drawing${maxDrawingIdx}.xml`)
        zip.file(sheetRelsPath, sheetRelsXml)

        sheetXml = insertDrawingTagInSheet(sheetXml, drRelsId)
        zip.file(sheetPath, sheetXml)

        contentTypesXml = appendContentTypeOverride(contentTypesXml, `/${drawingPath}`, DRAWING_CONTENT_TYPE)
      }

      const drawingFileName = drawingPath.split('/').pop()
      const drawingRelsPath = `xl/drawings/_rels/${drawingFileName}.rels`
      let drawingXml =
        (await zip.file(drawingPath)?.async('string')) ||
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"></xdr:wsDr>'
      let drawingRelsXml =
        (await zip.file(drawingRelsPath)?.async('string')) ||
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'

      for (const spec of specs) {
        maxChartIdx += 1
        const chartFileName = `chart${maxChartIdx}.xml`
        const chartPath = `xl/charts/${chartFileName}`
        const chartXml = buildChartXml(spec)
        zip.file(chartPath, chartXml)

        contentTypesXml = appendContentTypeOverride(contentTypesXml, `/${chartPath}`, CHART_CONTENT_TYPE)

        const chartRId = getNextRelId(drawingRelsXml)
        drawingRelsXml = appendRelationship(drawingRelsXml, chartRId, CHART_REL_TYPE, `../charts/${chartFileName}`)

        nextFrameId += 1
        const anchorXml = buildChartAnchorXml({
          fromCol: spec.fromCol,
          fromRow: spec.fromRow,
          toCol: spec.toCol,
          toRow: spec.toRow,
          chartRelId: chartRId,
          frameId: nextFrameId,
          chartName: `Chart ${maxChartIdx}`
        })
        drawingXml = appendAnchorToDrawing(drawingXml, anchorXml)
      }

      zip.file(drawingPath, drawingXml)
      zip.file(drawingRelsPath, drawingRelsXml)
    }

    zip.file('[Content_Types].xml', contentTypesXml)
    return await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  } catch (err) {
    console.warn('[OfficialLeger] Native chart injection skipped:', err)
    return xlsxBytes
  }
}
