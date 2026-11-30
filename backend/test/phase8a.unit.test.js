const { test } = require('node:test')
const assert = require('node:assert/strict')
const zlib = require('node:zlib')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { presets, resolveAppearance, canManageHospital, validPaletteColor } = require('../src/config/appearance')
const sharp = require('sharp')
const { MAX_BYTES, MAX_PIXELS, storeHospitalImage, readHospitalImage, decodeAndReencodeImage, cleanupAbandonedTemporaryFiles, STALE_TEMP_AGE_MS } = require('../src/utils/hospitalBrandingFiles')
const { pngImage } = require('../src/utils/receiptLogo')
const { createTextPdf } = require('../src/utils/pdf')

function crc32(buffer) { let crc = 0xffffffff; for (const byte of buffer) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0) }; return (crc ^ 0xffffffff) >>> 0 }
function pngChunk(type, data) { const name = Buffer.from(type); const length = Buffer.alloc(4); length.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([name, data]))); return Buffer.concat([length, name, data, crc]) }
function png(width = 1, height = 1) {
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6
  const row = Buffer.alloc((width * 4 + 1) * height)
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), pngChunk('IHDR', header), pngChunk('IDAT', zlib.deflateSync(row)), pngChunk('IEND', Buffer.alloc(0))])
}
function jpeg() {
  const sof = Buffer.from([0xff,0xc0,0x00,0x0b,0x08,0x00,0x01,0x00,0x01,0x01,0x01,0x11,0x00])
  const sos = Buffer.from([0xff,0xda,0x00,0x08,0x01,0x01,0x00,0x00,0x3f,0x00])
  return Buffer.concat([Buffer.from([0xff,0xd8]),sof,sos,Buffer.from([0x00,0xff,0xd9])])
}

test('shared approved configuration has exactly 100 themes and 100 layouts', () => {
  assert.equal(presets.themes.length, 100); assert.equal(presets.layouts.length, 100)
  assert.equal(new Set(presets.themes.map((item) => item.id)).size, 100)
  assert.equal(new Set(presets.layouts.map((item) => item.id)).size, 100)
  assert.ok(presets.themes.every(item => item.category && item.vars?.primary && item.vars?.bg && item.vars?.text))
  assert.equal(new Set(presets.layouts.map(item => `${item.category}:${JSON.stringify(item.structure)}`)).size, 100)
})

test('invalid or unavailable hospital choices safely resolve to platform defaults', () => {
  const platform = { defaultTheme: 'ocean-blue', defaultLayout: 'top-nav', defaultLanguage: 'hi', availableThemes: ['ocean-blue'], availableLayouts: ['top-nav'] }
  assert.deepEqual(resolveAppearance({ theme: 'inject-me', layout: 'not-a-layout', defaultLanguage: 'fr' }, platform), { theme: 'ocean-blue', layout: 'top-nav', language: 'hi' })
  assert.deepEqual(resolveAppearance({ theme: 'care-teal', layout: 'classic', defaultLanguage: 'en' }, platform), { theme: 'ocean-blue', layout: 'top-nav', language: 'en' })
  assert.equal(resolveAppearance({}, { availableThemes: [], availableLayouts: [] }).theme, presets.defaultTheme)
})

test('hospital administrator changes are restricted to the same tenant', () => {
  assert.equal(canManageHospital({ role: 'hospital_admin', hospital: { _id: 'hospital-a' } }, 'hospital-a'), true)
  assert.equal(canManageHospital({ role: 'hospital_admin', hospital: { _id: 'hospital-a' } }, 'hospital-b'), false)
  assert.equal(canManageHospital({ role: 'receptionist', hospital: { _id: 'hospital-a' } }, 'hospital-a'), false)
  assert.equal(canManageHospital({ role: 'super_admin' }, 'hospital-b'), true)
})

test('branding upload fully decodes and re-encodes PNG, and rejects SVG and spoofed content', async () => {
  const output = await decodeAndReencodeImage(png(), 'image/png')
  assert.equal(output.mime, 'image/png'); assert.equal(output.width, 1); assert.equal(output.height, 1)
  assert.equal((await sharp(output.data).metadata()).format, 'png')
  const pdfImage = pngImage(png())
  assert.ok(pdfImage.maskData?.length)
  assert.match(createTextPdf('Hospital', ['Receipt'], pdfImage).toString('latin1'), /\/SMask/)
  await assert.rejects(decodeAndReencodeImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml'), /valid PNG or JPEG|only PNG and JPEG|malformed/i)
  await assert.rejects(decodeAndReencodeImage(Buffer.from('not an image'), 'image/png'), /malformed/)
  const corrupt = png(); corrupt[41] ^= 0xff
  await assert.rejects(decodeAndReencodeImage(corrupt, 'image/png'), /malformed|safely re-encoded/)
  await assert.rejects(decodeAndReencodeImage(png(), 'image/jpeg'), /does not match/)
})

test('branding upload fully decodes and re-encodes JPEG; malformed JPEG is rejected', async () => {
  const validJpeg = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#336699' } }).jpeg().toBuffer()
  const output = await decodeAndReencodeImage(validJpeg, 'image/jpeg')
  assert.equal(output.mime, 'image/jpeg'); assert.equal((await sharp(output.data).metadata()).format, 'jpeg')
  await assert.rejects(decodeAndReencodeImage(jpeg(), 'image/jpeg'), /malformed|safely re-encoded/i)
  await assert.rejects(decodeAndReencodeImage(Buffer.from([0xff,0xd8,0xff,0xd9]), 'image/jpeg'), /malformed|safely re-encoded/i)
})

test('branding upload enforces 2 MB compressed size and 4 megapixel decoded bounds', async () => {
  await assert.rejects(decodeAndReencodeImage(Buffer.alloc(MAX_BYTES + 1), 'image/png'), /2 MB/)
  const tooManyPixels = await sharp({ create: { width: 2001, height: 2000, channels: 3, background: '#ffffff' } }).png().toBuffer()
  await assert.rejects(decodeAndReencodeImage(tooManyPixels, 'image/png'), /4 megapixels|malformed/i)
  assert.equal(MAX_PIXELS, 4_000_000)
  assert.equal(validPaletteColor('#abcdef'), true)
  assert.equal(validPaletteColor('url(javascript:alert(1))'), false)
  assert.equal(validPaletteColor('#fff'), false)
})

test('stored assets use generated filenames and cannot be read with traversal paths', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hms-branding-test-'))
  const previous = process.env.UPLOAD_DIR
  try {
    process.env.UPLOAD_DIR = dir
    const stored = await storeHospitalImage(png(), 'image/png')
    assert.match(stored.filename, /^[0-9a-f-]{36}\.png$/)
    const saved = await readHospitalImage(stored.filename)
    assert.equal((await sharp(saved.data).metadata()).format, 'png')
    assert.equal(await readHospitalImage('../secret.png'), null)
    assert.equal(await readHospitalImage('00000000-0000-4000-8000-000000000000.png'), null)
    const abandoned = path.join(dir, '00000000-0000-4000-8000-000000000001.tmp')
    await fs.writeFile(abandoned, 'partial')
    const old = new Date(Date.now() - STALE_TEMP_AGE_MS - 1000)
    await fs.utimes(abandoned, old, old)
    assert.equal(await cleanupAbandonedTemporaryFiles(dir), 1)
    await assert.rejects(storeHospitalImage(png(), 'image/jpeg'), /does not match/)
  } finally {
    if (previous === undefined) delete process.env.UPLOAD_DIR; else process.env.UPLOAD_DIR = previous
    await fs.rm(dir, { recursive: true, force: true })
  }
})
