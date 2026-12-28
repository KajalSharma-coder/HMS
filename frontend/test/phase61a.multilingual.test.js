import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SUPPORTED_LANGUAGES,
  SUPPORTED_LANGUAGE_CODES,
  translate,
  mismatchedInterpolationKeys,
  translationCoverageReport,
  formatDate,
  formatCurrency,
  loadLanguagePreference,
  saveLanguagePreference,
} from '../src/i18n/messages.js'
import { getPortalMessages } from '../src/i18n/portal.js'
import { readCustomizationPreference, writeCustomizationPreference } from '../src/customization/preferences.js'

test('Phase 61A: Five supported languages with native script labels', () => {
  assert.deepEqual(SUPPORTED_LANGUAGE_CODES, ['en', 'hi', 'mr', 'gu', 'te'])
  assert.deepEqual(
    SUPPORTED_LANGUAGES.map((l) => l.nativeName),
    ['English', 'हिन्दी', 'मराठी', 'ગુજરાતી', 'తెలుగు']
  )
})

test('Phase 61A: Regional translations, fallback, and zero mismatched interpolation keys', () => {
  assert.equal(translate('mr', 'Dashboard'), 'डॅशबोर्ड')
  assert.equal(translate('gu', 'Dashboard'), 'ડેશબોર્ડ')
  assert.equal(translate('te', 'Dashboard'), 'డ్యాష్‌బోర్డ్')
  assert.equal(translate('mr', 'Unknown fallback key'), 'Unknown fallback key')

  for (const lang of ['hi', 'mr', 'gu', 'te']) {
    assert.deepEqual(mismatchedInterpolationKeys(undefined, lang), [], `Interpolation mismatch in ${lang}`)
  }

  const report = translationCoverageReport()
  assert.ok(report.totalKeys > 2000)
  for (const lang of ['en', 'hi', 'mr', 'gu', 'te']) {
    assert.equal(report.languages[lang].coveragePercent, 100, `Expected 100% coverage for ${lang}`)
    assert.equal(report.languages[lang].missingCount, 0, `Expected 0 missing keys for ${lang}`)
  }
})

test('Phase 61A: Patient portal dictionaries have full 5-language coverage', () => {
  const enKeys = Object.keys(getPortalMessages('en'))
  for (const lang of ['hi', 'mr', 'gu', 'te']) {
    const dict = getPortalMessages(lang)
    assert.deepEqual(Object.keys(dict).sort(), [...enKeys].sort(), `Portal key mismatch for ${lang}`)
    for (const k of enKeys) {
      assert.ok(dict[k] && String(dict[k]).trim().length > 0, `Empty portal key ${k} in ${lang}`)
    }
  }
})

test('Phase 61A: Language preference persistence and regional Intl formatting across 5 languages', () => {
  const store = new Map()
  const storage = { getItem: (k) => store.get(k) || null, setItem: (k, v) => store.set(k, v) }

  for (const lang of ['en', 'hi', 'mr', 'gu', 'te']) {
    assert.equal(saveLanguagePreference(storage, 'platform', lang), lang)
    assert.equal(loadLanguagePreference(storage, 'platform', 'en'), lang)
    const prefs = writeCustomizationPreference(storage, 'hms-cust:test', { language: lang })
    assert.equal(prefs.language, lang)
    assert.equal(readCustomizationPreference(storage, 'hms-cust:test').language, lang)

    const formattedDate = formatDate(new Date('2026-03-15T00:00:00Z'), lang)
    const formattedInr = formatCurrency(1500, lang, 'INR')
    assert.ok(formattedDate.length > 0)
    assert.ok(formattedInr.length > 0)
  }

  assert.equal(saveLanguagePreference(storage, 'platform', 'xx'), 'en')
})
