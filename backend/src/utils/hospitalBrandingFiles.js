const fs = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const sharp = require('sharp')

const MAX_BYTES = 2 * 1024 * 1024
const MAX_PIXELS = 4_000_000
const STALE_TEMP_AGE_MS = 60 * 60 * 1000
const FORMATS = Object.freeze({ png: { mime: 'image/png', extension: '.png' }, jpeg: { mime: 'image/jpeg', extension: '.jpg' } })

function uploadDirectory() {
  const directory = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads/hospitals'))
  const publicDirectory = path.resolve(__dirname, '../../public')
  if (directory === publicDirectory || directory.startsWith(`${publicDirectory}${path.sep}`)) throw new Error('Branding uploads must be stored outside the public application directory')
  return directory
}

function uploadError(message, status = 400) {
  const error = new Error(message)
  error.status = status
  return error
}

function validateStoredFilename(filename) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg)$/.test(String(filename))
}

async function cleanupAbandonedTemporaryFiles(directory = uploadDirectory(), now = Date.now()) {
  let entries
  try { entries = await fs.readdir(directory, { withFileTypes: true }) } catch (error) { if (error.code === 'ENOENT') return 0; throw error }
  let removed = 0
  for (const entry of entries) {
    if (!entry.isFile() || !/^[0-9a-f-]{36}\.tmp$/.test(entry.name)) continue
    const filename = path.resolve(directory, entry.name)
    if (path.dirname(filename) !== directory) continue
    try {
      const stat = await fs.stat(filename)
      if (now - stat.mtimeMs >= STALE_TEMP_AGE_MS) { await fs.unlink(filename); removed += 1 }
    } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  return removed
}

async function decodeAndReencodeImage(buffer, claimedMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw uploadError('Upload a valid PNG or JPEG image')
  if (buffer.length > MAX_BYTES) throw uploadError('Image uploads must be 2 MB or smaller', 413)

  let metadata
  let pipeline
  try {
    pipeline = sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'error', animated: false, sequentialRead: true })
    metadata = await pipeline.metadata()
  } catch {
    throw uploadError('The uploaded image is malformed or cannot be safely decoded')
  }

  const format = FORMATS[metadata.format]
  if (!format || !['png', 'jpeg'].includes(metadata.format)) throw uploadError('Only PNG and JPEG images are accepted')
  if (claimedMime && claimedMime !== format.mime) throw uploadError('Image content does not match its declared media type')
  if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height) || metadata.width < 1 || metadata.height < 1 || metadata.width * metadata.height > MAX_PIXELS) {
    throw uploadError('Image dimensions must not exceed 4 megapixels')
  }
  if ((metadata.pages || 1) !== 1) throw uploadError('Animated and multi-page images are not accepted')

  try {
    const result = await pipeline.rotate().toFormat(metadata.format, metadata.format === 'jpeg' ? { quality: 88, mozjpeg: true } : { compressionLevel: 9, adaptiveFiltering: true }).toBuffer({ resolveWithObject: true })
    if (result.data.length > MAX_BYTES) throw uploadError('Processed image exceeds the 2 MB storage limit', 413)
    return { data: result.data, mime: format.mime, extension: format.extension, width: result.info.width, height: result.info.height }
  } catch (error) {
    if (error.status) throw error
    throw uploadError('The uploaded image could not be safely re-encoded')
  }
}

async function storeHospitalImage(buffer, claimedMime) {
  const safeImage = await decodeAndReencodeImage(buffer, claimedMime)
  const directory = uploadDirectory()
  await fs.mkdir(directory, { recursive: true, mode: 0o750 })
  const realDirectory = await fs.realpath(directory)
  if (realDirectory !== directory) throw new Error('Branding upload directory must not resolve through a symbolic link')
  await cleanupAbandonedTemporaryFiles(directory).catch(() => {})

  const id = crypto.randomUUID()
  const filename = `${id}${safeImage.extension}`
  const tempFilename = `${id}.tmp`
  const target = path.resolve(directory, filename)
  const temporary = path.resolve(directory, tempFilename)
  if (path.dirname(target) !== directory || path.dirname(temporary) !== directory) throw new Error('Invalid generated image path')
  try {
    await fs.writeFile(temporary, safeImage.data, { flag: 'wx', mode: 0o600 })
    await fs.rename(temporary, target)
  } finally {
    await fs.unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error })
  }
  return { filename, mime: safeImage.mime, width: safeImage.width, height: safeImage.height, size: safeImage.data.length }
}

async function readHospitalImage(filename) {
  if (!validateStoredFilename(filename)) return null
  const directory = uploadDirectory()
  const target = path.resolve(directory, filename)
  if (path.dirname(target) !== directory) return null
  try {
    const stat = await fs.lstat(target)
    if (!stat.isFile() || stat.isSymbolicLink()) return null
    return { data: await fs.readFile(target), mime: filename.endsWith('.png') ? 'image/png' : 'image/jpeg' }
  } catch { return null }
}

module.exports = { MAX_BYTES, MAX_PIXELS, STALE_TEMP_AGE_MS, decodeAndReencodeImage, storeHospitalImage, readHospitalImage, cleanupAbandonedTemporaryFiles, validateStoredFilename }
