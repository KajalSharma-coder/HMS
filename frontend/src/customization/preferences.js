import { themes, layouts, defaultTheme, defaultLayout } from './presets.js'
import { isSupportedLanguage } from '../i18n/regionalMessages.js'

const hasId = (items, value) => items.some((item) => item.id === value)
export function readCustomizationPreference(storage, key) {
  try {
    const saved = JSON.parse(storage.getItem(key) || '{}')
    return { theme: hasId(themes, saved.theme) ? saved.theme : defaultTheme, layout: hasId(layouts, saved.layout) ? saved.layout : defaultLayout, mode: ['light','dark','system'].includes(saved.mode) ? saved.mode : 'light', language: isSupportedLanguage(saved.language) ? saved.language : 'en', defaultLanguage: isSupportedLanguage(saved.defaultLanguage) ? saved.defaultLanguage : 'en' }
  } catch { return { theme: defaultTheme, layout: defaultLayout, mode: 'light', language: 'en', defaultLanguage: 'en' } }
}
export function writeCustomizationPreference(storage, key, config) {
  const safe = { ...config, theme: hasId(themes, config.theme) ? config.theme : defaultTheme, layout: hasId(layouts, config.layout) ? config.layout : defaultLayout, mode: ['light','dark','system'].includes(config.mode) ? config.mode : 'light', language: isSupportedLanguage(config.language) ? config.language : 'en', defaultLanguage: isSupportedLanguage(config.defaultLanguage) ? config.defaultLanguage : 'en' }
  storage.setItem(key, JSON.stringify(safe))
  return safe
}
