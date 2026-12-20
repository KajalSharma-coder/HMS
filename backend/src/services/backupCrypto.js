const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const PDFDocument = require('pdfkit')
const { createTextPdf } = require('../utils/pdf')

const FONT_DIR = path.resolve(__dirname, '../../assets/fonts')
const LATIN_FONT_PATH = path.join(FONT_DIR, 'NotoSans-Regular.ttf')
const DEVA_FONT_PATH = path.join(FONT_DIR, 'NotoSansDevanagari-Regular.ttf')

const ENC_MAGIC = Buffer.from('CFBK1') // Careflow Backup Format v1 (AES-256-GCM)
const IV_BYTES = 12
const TAG_BYTES = 16

function resolveEncryptionKey() {
  const raw = String(process.env.BACKUP_ENCRYPTION_KEY || '').trim()
  if (!raw) {
    const err = new Error('Backup encryption key (BACKUP_ENCRYPTION_KEY) is not configured.')
    err.status = 503
    err.code = 'BACKUP_ENCRYPTION_KEY_MISSING'
    throw err
  }
  let key
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    key = Buffer.from(raw, 'hex')
  } else {
    key = Buffer.from(raw, 'base64')
  }
  if (key.length !== 32) {
    const err = new Error('BACKUP_ENCRYPTION_KEY must decode to exactly 32 bytes (256-bit).')
    err.status = 503
    err.code = 'BACKUP_ENCRYPTION_KEY_INVALID'
    throw err
  }
  const keyId = String(process.env.BACKUP_ENCRYPTION_KEY_ID || crypto.createHash('sha256').update(key).digest('hex').slice(0, 12))
  return { key, keyId, version: 'v1-aes-256-gcm' }
}

function encryptBuffer(plainBuf, keyOverride) {
  const { key, keyId, version } = keyOverride || resolveEncryptionKey()
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()])
  const authTag = cipher.getAuthTag()
  const packed = Buffer.concat([ENC_MAGIC, iv, authTag, ciphertext])
  const sha256 = crypto.createHash('sha256').update(packed).digest('hex')
  return { buffer: packed, sha256, keyId, version, sizeBytes: packed.length }
}

function decryptBuffer(packedBuf, keyOverride) {
  if (!Buffer.isBuffer(packedBuf) || packedBuf.length < ENC_MAGIC.length + IV_BYTES + TAG_BYTES) {
    throw Object.assign(new Error('Encrypted archive is truncated or malformed'), { code: 'BACKUP_CORRUPTED' })
  }
  if (!packedBuf.subarray(0, ENC_MAGIC.length).equals(ENC_MAGIC)) {
    throw Object.assign(new Error('Invalid encrypted archive header'), { code: 'BACKUP_CORRUPTED' })
  }
  const { key } = keyOverride || resolveEncryptionKey()
  const ivStart = ENC_MAGIC.length
  const tagStart = ivStart + IV_BYTES
  const ctStart = tagStart + TAG_BYTES
  const iv = packedBuf.subarray(ivStart, tagStart)
  const authTag = packedBuf.subarray(tagStart, ctStart)
  const ciphertext = packedBuf.subarray(ctStart)
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(authTag)
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()])
  } catch {
    throw Object.assign(new Error('Backup authentication failed: archive tampered or wrong encryption key'), { code: 'BACKUP_TAMPERED' })
  }
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

// Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) return ''
  const str = String(value)
  if (/^[=+\-@\t\r]/.test(str)) return `'${str}`
  return str
}

function toSafeCsv(rows, columns, summaryRow = null) {
  const esc = (v) => {
    const safe = sanitizeSpreadsheetCell(v).replace(/"/g, '""')
    return `"${safe}"`
  }
  const header = columns.map(esc).join(',')
  const lines = rows.map((r) => columns.map((c) => esc(r[c])).join(','))
  if (summaryRow) {
    lines.push(columns.map((c) => esc(summaryRow[c] ?? '')).join(','))
  }
  // Prepend UTF-8 BOM for clean Unicode rendering in Excel
  return `\uFEFF${[header, ...lines].join('\r\n')}`
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function colIndexToName(idx) {
  let n = idx + 1
  let name = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    name = String.fromCharCode(65 + rem) + name
    n = Math.floor((n - 1) / 26)
  }
  return name
}

// Minimal zero-dependency ZIP writer for valid OpenXML (.xlsx) packages
function buildZipArchive(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8')
    const crc = zlib.crc32(rawBuf) >>> 0
    const compBuf = zlib.deflateRawSync(rawBuf)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4) // version needed
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8) // deflate
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compBuf.length, 18)
    localHeader.writeUInt32LE(rawBuf.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, compBuf)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(8, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(compBuf.length, 20)
    centralHeader.writeUInt32LE(rawBuf.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + compBuf.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

function toSafeXlsx(rows, columns, sheetName = 'Export', summaryRow = null) {
  const allRows = [columns.reduce((acc, c) => ({ ...acc, [c]: c }), {}), ...rows]
  if (summaryRow) allRows.push(summaryRow)

  const sheetRowsXml = allRows.map((row, rIdx) => {
    const rowNum = rIdx + 1
    const cellsXml = columns.map((col, cIdx) => {
      const ref = `${colIndexToName(cIdx)}${rowNum}`
      const raw = row[col]
      if (rIdx > 0 && typeof raw === 'number' && Number.isFinite(raw)) {
        return `<c r="${ref}" t="n"><v>${raw}</v></c>`
      }
      const safe = sanitizeSpreadsheetCell(raw)
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(safe)}</t></is></c>`
    }).join('')
    return `<row r="${rowNum}">${cellsXml}</row>`
  }).join('')

  const safeSheet = escapeXml(String(sheetName || 'Export').replace(/[:\\/?*\[\]]/g, '').slice(0, 31) || 'Export')

  const entries = [
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        + '</Types>',
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        + '</Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        + `<sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets>`
        + '</workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        + '</Relationships>',
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + `<sheetData>${sheetRowsXml}</sheetData>`
        + '</worksheet>',
    },
  ]
  return buildZipArchive(entries)
}

function splitScriptRuns(text) {
  const str = String(text ?? '')
  if (!str) return [{ text: '', deva: false }]
  const runs = []
  const re = /([\u0900-\u097F\u200C\u200D]+)|([^\u0900-\u097F\u200C\u200D]+)/g
  let m
  while ((m = re.exec(str)) !== null) {
    runs.push({ text: m[0], deva: Boolean(m[1]) })
  }
  return runs.length ? runs : [{ text: '', deva: false }]
}

function writeMixedLine(doc, text, opts = {}) {
  const runs = splitScriptRuns(text)
  runs.forEach((run, idx) => {
    doc.font(run.deva ? 'NotoDeva' : 'NotoLatin')
    const isLast = idx === runs.length - 1
    const segOpts = idx === 0 ? { ...opts, continued: !isLast } : { continued: !isLast }
    doc.text(run.text, segOpts)
  })
}

async function toSafePdf(title, rows, columns, summaryLines = [], meta = {}) {
  const hasFonts = fs.existsSync(LATIN_FONT_PATH) && fs.existsSync(DEVA_FONT_PATH)
  if (!hasFonts) {
    const fallbackLines = [
      `Generated: ${new Date().toISOString()} | Records: ${rows.length}`,
      `Columns: ${columns.join(', ')}`,
      ...rows.slice(0, 250).map((row, idx) => `${idx + 1}. ${columns.map((c) => `${c}=${sanitizeSpreadsheetCell(row[c] ?? '')}`).join(' | ')}`),
      ...summaryLines,
    ]
    return createTextPdf(title, fallbackLines)
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true })
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    doc.registerFont('NotoLatin', LATIN_FONT_PATH)
    doc.registerFont('NotoDeva', DEVA_FONT_PATH)

    doc.fontSize(15)
    writeMixedLine(doc, title)
    if (meta.hospitalName) {
      doc.fontSize(10).fillColor('#0f5c64')
      writeMixedLine(doc, meta.hospitalName)
    }
    if (meta.hospitalAddress) {
      doc.fontSize(9).fillColor('#475569')
      writeMixedLine(doc, meta.hospitalAddress)
    }
    doc.fontSize(9).fillColor('#334155')
    writeMixedLine(doc, `Generated: ${new Date().toISOString()} | Records: ${rows.length}`)
    writeMixedLine(doc, `Columns: ${columns.join(', ')}`)
    doc.moveDown(0.5)

    doc.fontSize(9).fillColor('#0f172a')
    for (let idx = 0; idx < rows.length; idx += 1) {
      const row = rows[idx]
      const line = `${idx + 1}. ${columns.map((c) => `${c}: ${sanitizeSpreadsheetCell(row[c] ?? '')}`).join(' | ')}`
      if (doc.y > doc.page.height - 70) doc.addPage()
      writeMixedLine(doc, line, { width: doc.page.width - 80 })
    }

    if (summaryLines.length > 0) {
      doc.moveDown(0.5)
      if (doc.y > doc.page.height - 70) doc.addPage()
      doc.fontSize(10).fillColor('#0f5c64')
      for (const sLine of summaryLines) {
        writeMixedLine(doc, sLine, { width: doc.page.width - 80 })
      }
    }

    doc.end()
  })
}

function getEncryptionStatus() {
  try {
    const { keyId, version } = resolveEncryptionKey()
    return { configured: true, keyId, version }
  } catch {
    return { configured: false, keyId: '', version: 'v1-aes-256-gcm' }
  }
}

module.exports = {
  resolveEncryptionKey,
  encryptBuffer,
  decryptBuffer,
  sha256Hex,
  sanitizeSpreadsheetCell,
  toSafeCsv,
  toSafeXlsx,
  toSafePdf,
  getEncryptionStatus,
}
