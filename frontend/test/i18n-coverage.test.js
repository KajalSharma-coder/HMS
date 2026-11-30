import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { messages, translate } from '../src/i18n/messages.js'

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name)
    return entry.isDirectory() ? sourceFiles(filename) : /\.(jsx|js)$/.test(entry.name) ? [filename] : []
  })
}

test('literal centralized translation calls resolve to Hindi instead of falling through', () => {
  const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url))
  const missing = new Set()
  for (const filename of sourceFiles(sourceRoot)) {
    const source = fs.readFileSync(filename, 'utf8')
    for (const match of source.matchAll(/\bt\(\s*(["'])(.*?)\1/g)) {
      const key = match[2]
      if (translate('hi', key) === (messages.en[key] || key)) missing.add(`${path.relative(sourceRoot, filename)}: ${key}`)
    }
  }
  assert.deepEqual([...missing], [])
})
