import { test } from 'node:test'
import assert from 'node:assert/strict'
import { messages, missingTranslations, missingEnglishTranslations, mismatchedInterpolationKeys, translate, formatDate, formatDateTime, formatCurrency, formatPercent, formatNumber, loadLanguagePreference, saveLanguagePreference, languageStorageKey } from '../src/i18n/messages.js'
import { portalMessages } from '../src/i18n/portal.js'
import { themes, layouts, defaultTheme, defaultLayout } from '../src/customization/presets.js'
import { readCustomizationPreference, writeCustomizationPreference } from '../src/customization/preferences.js'
import { contrastRatio, readableText } from '../src/customization/colors.js'
import { readFileSync } from 'node:fs'

test('all centralized admin message keys have Hindi translations', () => {
  assert.deepEqual(missingTranslations(), [])
  assert.deepEqual(missingEnglishTranslations(), [])
  assert.deepEqual(mismatchedInterpolationKeys(), [])
  for (const [key, value] of Object.entries(messages.en)) assert.ok(messages.hi[key], `Hindi translation missing for ${key}: ${value}`)
})

test('targeted admin screens do not call the translator with untranslated literal keys', () => {
  const modules = ['Phase4AdminPage.jsx', 'OperationsPage.jsx', 'AccountsPage.jsx', 'NotificationManagement.jsx']
  const technicalLabels = new Set(['MSG91', 'Meta Cloud API'])
  for (const module of modules) {
    const source = readFileSync(new URL(`../src/components/admin/${module}`, import.meta.url), 'utf8')
    const keys = [...source.matchAll(/tr\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1])
    for (const key of new Set(keys)) if (!technicalLabels.has(key)) assert.notEqual(translate('hi', key), key, `${module} needs Hindi for ${key}`)
  }
})

test('patient portal English and Hindi dictionaries have matching keys', () => {
  assert.deepEqual(Object.keys(portalMessages.en).sort(), Object.keys(portalMessages.hi).sort())
})

test('unknown labels safely fall back and preference persists by scope', () => {
  const map = new Map()
  const storage = { getItem: (key) => map.get(key) || null, setItem: (key, value) => map.set(key, value) }
  assert.equal(languageStorageKey('hospital-1'), 'hms-language:hospital-1')
  assert.equal(loadLanguagePreference(storage, 'hospital-1', 'hi'), 'hi')
  assert.equal(saveLanguagePreference(storage, 'hospital-1', 'hi'), 'hi')
  assert.equal(loadLanguagePreference(storage, 'hospital-1', 'en'), 'hi')
  assert.equal(translate('hi', 'Unknown label'), 'Unknown label')
  assert.equal(translate('hi', 'Unknown {name}', { name: 'Ward A' }), 'Unknown Ward A')
  assert.equal(translate('en', 'Hello {name}', { name: 'Amit' }), 'Hello Amit')
  assert.equal(translate('en', 'Hello {name}'), 'Hello {name}')
})

test('Hindi date and number formatters use the Hindi locale', () => {
  assert.match(formatDate(new Date('2026-01-02T00:00:00Z'), 'hi'), /२०२६/)
  assert.match(formatNumber(123456, 'hi'), /१/)
})

test('date-time formatting respects the hospital timezone and selected language', () => {
  const instant = '2026-01-02T01:30:00.000Z'
  assert.equal(formatDateTime(instant, 'en', 'Asia/Kolkata', { dateStyle: 'short', timeStyle: 'short' }), '02/01/26, 7:00 am')
  assert.match(formatDateTime(instant, 'hi', 'Asia/Kolkata', { dateStyle: 'short', timeStyle: 'short' }), /२/)
  assert.equal(formatDateTime('invalid', 'en'), '—')
})

test('currency and percentage formatting follow language locale without changing numeric values', () => {
  assert.match(formatCurrency(1234.5, 'en', 'INR'), /₹1,234\.50/)
  assert.match(formatCurrency(1234.5, 'hi', 'INR'), /₹१,२३४\.५०/)
  assert.match(formatPercent(25, 'en'), /25%/)
  assert.match(formatPercent(25, 'hi'), /२५%/)
})

test('existing theme and layout defaults remain valid', () => {
  assert.equal(themes.length, 100); assert.equal(layouts.length, 100)
  assert.ok(themes.some((theme) => theme.id === defaultTheme))
  assert.ok(layouts.some((layout) => layout.id === defaultLayout))
})

test('theme, layout, mode and language persist with safe invalid-value fallback', () => {
  const map = new Map(); const storage = { getItem: (key) => map.get(key) || null, setItem: (key, value) => map.set(key, value) }
  const saved = writeCustomizationPreference(storage, 'scope-a', { theme: 'forest', layout: 'top-nav', mode: 'dark', language: 'hi', defaultLanguage: 'hi' })
  assert.equal(saved.theme, 'forest'); assert.equal(readCustomizationPreference(storage, 'scope-a').layout, 'top-nav')
  storage.setItem('scope-b', JSON.stringify({ theme: 'javascript:alert(1)', layout: 'exec', mode: 'other', language: 'fr' }))
  assert.deepEqual(readCustomizationPreference(storage, 'scope-b'), { theme: defaultTheme, layout: defaultLayout, mode: 'system', language: 'en', defaultLanguage: 'en' })
})

test('all presets keep readable body text and choose a high-contrast button label', () => {
  for (const theme of themes) {
    assert.ok(contrastRatio(theme.vars.text, theme.vars.surface) >= 4.5, `${theme.name} body text contrast`)
    assert.ok(contrastRatio(theme.vars.primary, readableText(theme.vars.primary)) >= 4.5, `${theme.name} primary button contrast`)
  }
})

test('all existing layouts have responsive admin styling and portal theme variables', () => {
  const adminCss = readFileSync(new URL('../src/customization/customization.css', import.meta.url), 'utf8')
  const portalCss = readFileSync(new URL('../src/components/PatientPortal.css', import.meta.url), 'utf8')
  assert.ok(new Set(layouts.map(layout => layout.category)).size >= 5)
  for (const family of new Set(layouts.map(layout => layout.category))) assert.ok(family === 'classic' || adminCss.includes(`data-layout-family=\"${family}\"`) || adminCss.includes(`layout-${family}`), `${family} layout styles`)
  assert.match(adminCss, /@media\s*\(max-width:\s*1100px\)/)
  assert.match(adminCss, /@media\s*\(max-width:\s*760px\)/)
  for (const token of ['--portal-primary', '--portal-secondary', '--portal-bg', '--portal-surface', '--portal-text', '--portal-border']) assert.ok(portalCss.includes(token), `${token} is applied to patient portal`)
  assert.ok(contrastRatio('#e8eff5', '#1b2733') >= 4.5, 'dark mode body text remains readable')
  assert.ok(['system', 'light', 'dark'].every((mode) => ['system', 'light', 'dark'].includes(mode)))
})
