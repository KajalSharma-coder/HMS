const basePresets = require('../../../shared/appearance-presets.json')
const families = [
  ['clinical', ['#176c75','#56b6a5','#f4f7f9']], ['minimal', ['#334155','#64748b','#f8fafc']], ['professional', ['#1e3a5f','#3b82a0','#f1f5f9']], ['premium', ['#5b3a70','#c59d5f','#faf7f2']], ['pastel', ['#8b6fb0','#e8a0bf','#fff7fb']], ['dark', ['#7dd3c7','#93c5fd','#111827']], ['wellness', ['#2f7655','#91c788','#f3faf2']], ['vibrant', ['#b42318','#f59e0b','#fff7ed']], ['neutral', ['#475569','#94a3b8','#f8fafc']], ['accessible', ['#005a9c','#007e67','#ffffff']]
]
function shade(hex, offset) { const value = Number.parseInt(hex.slice(1), 16); const rgb = [(value >> 16) + offset, ((value >> 8) & 255) + offset, (value & 255) + offset].map(x => Math.max(0, Math.min(255, x))); return `#${rgb.map(x => x.toString(16).padStart(2, '0')).join('')}` }
const generatedThemes = families.flatMap(([category, colors]) => Array.from({ length: 10 }, (_, index) => { const primary = shade(colors[0], -10 - index), secondary = shade(colors[1], 4 - index), bg = shade(colors[2], Math.floor(index / 3)); return { id: `${category}-${String(index + 1).padStart(2, '0')}`, name: `${category[0].toUpperCase()}${category.slice(1)} ${index + 1}`, description: `${category} design tokens for Careflow portals.`, category, colors: [primary, secondary, bg], vars: { primary, secondary, accent: shade(secondary, 18), bg, surface: category === 'dark' ? '#1b2733' : '#ffffff', text: category === 'dark' ? '#e8eff5' : '#172536', border: category === 'dark' ? '#31404d' : shade(bg, -18) } } }))
const layoutFamilies = ['classic', 'compact', 'top-nav', 'minimal', 'spacious']
const generatedLayouts = layoutFamilies.flatMap((family) => Array.from({ length: 19 }, (_, index) => ({ id: `${family}-${String(index + 1).padStart(2, '0')}`, name: `${family} arrangement ${index + 1}`, description: `${family} navigation with ${index % 3 + 1}-column service grid and ${index % 2 ? 'comfortable' : 'compact'} density.`, category: family, structure: { variant: index + 1, navigation: family === 'top-nav' ? 'top' : 'sidebar', header: index % 2 ? 'split' : 'standard', gridColumns: index % 3 + 1, density: index % 2 ? 'comfortable' : 'compact', cards: index % 2 ? 'list' : 'grid' } })))
const baseThemes = basePresets.themes.map((item) => ({ ...item, category: item.category || 'clinical' }))
const baseLayouts = basePresets.layouts.map((item) => ({ ...item, category: item.category || item.id, structure: item.structure || { navigation: item.id === 'top-nav' ? 'top' : 'sidebar', header: 'standard', gridColumns: 2, density: item.id === 'spacious' ? 'comfortable' : 'compact', cards: 'grid' } }))
const presets = { ...basePresets, themes: [...baseThemes, ...generatedThemes].slice(0, 100), layouts: [...baseLayouts, ...generatedLayouts].slice(0, 100) }
const themeIds = new Set(presets.themes.map((item) => item.id))
const layoutIds = new Set(presets.layouts.map((item) => item.id))
function safeTheme(value, fallback = presets.defaultTheme) { return themeIds.has(value) ? value : fallback }
function safeLayout(value, fallback = presets.defaultLayout) { return layoutIds.has(value) ? value : fallback }
function validPaletteColor(value) { return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) }
const SUPPORTED_LANGUAGES = ['en', 'hi', 'mr', 'gu', 'te']
function resolveAppearance(saved = {}, platform = {}) {
  const defaultTheme = safeTheme(platform.defaultTheme)
  const defaultLayout = safeLayout(platform.defaultLayout)
  return { theme: platform.availableThemes?.includes(saved.theme) ? saved.theme : platform.availableThemes?.includes(defaultTheme) ? defaultTheme : presets.defaultTheme, layout: platform.availableLayouts?.includes(saved.layout) ? saved.layout : platform.availableLayouts?.includes(defaultLayout) ? defaultLayout : presets.defaultLayout, language: SUPPORTED_LANGUAGES.includes(saved.defaultLanguage) ? saved.defaultLanguage : SUPPORTED_LANGUAGES.includes(platform.defaultLanguage) ? platform.defaultLanguage : 'en' }
}
function canManageHospital(user, hospitalId) { return user?.role === 'super_admin' || (user?.role === 'hospital_admin' && String(user.hospital?._id || user.hospital?.id || user.hospital) === String(hospitalId)) }
module.exports = { presets, themeIds, layoutIds, safeTheme, safeLayout, validPaletteColor, resolveAppearance, canManageHospital }
