import appearance from '../../../shared/appearance-presets.json' with { type: 'json' }

const families = [
  ['clinical', ['#176c75','#56b6a5','#f4f7f9']], ['minimal', ['#334155','#64748b','#f8fafc']], ['professional', ['#1e3a5f','#3b82a0','#f1f5f9']],
  ['premium', ['#5b3a70','#c59d5f','#faf7f2']], ['pastel', ['#8b6fb0','#e8a0bf','#fff7fb']], ['dark', ['#7dd3c7','#93c5fd','#111827']],
  ['wellness', ['#2f7655','#91c788','#f3faf2']], ['vibrant', ['#b42318','#f59e0b','#fff7ed']], ['neutral', ['#475569','#94a3b8','#f8fafc']], ['accessible', ['#005a9c','#007e67','#ffffff']]
]
const token = (hex, offset) => { const value = Number.parseInt(hex.slice(1), 16); const r = Math.max(0, Math.min(255, (value >> 16) + offset)); const g = Math.max(0, Math.min(255, ((value >> 8) & 255) + offset)); const b = Math.max(0, Math.min(255, (value & 255) + offset)); return `#${[r,g,b].map(x => x.toString(16).padStart(2, '0')).join('')}` }
const generatedThemes = families.flatMap(([category, colors]) => Array.from({ length: 10 }, (_, index) => {
  const primary = token(colors[0], -10 - index), secondary = token(colors[1], 4 - index), bg = token(colors[2], Math.floor(index / 3))
  return { id: `${category}-${String(index + 1).padStart(2, '0')}`, name: `${category[0].toUpperCase()}${category.slice(1)} ${index + 1}`, description: `${category} design tokens for Careflow portals.`, category, colors: [primary, secondary, bg], vars: { primary, secondary, accent: token(secondary, 18), bg, surface: category === 'dark' ? '#1b2733' : '#ffffff', text: category === 'dark' ? '#e8eff5' : '#172536', border: category === 'dark' ? '#31404d' : token(bg, -18) } }
}))
const baseThemes = appearance.themes.map((item) => ({ ...item, category: item.category || 'clinical' }))
export const themes = [...baseThemes, ...generatedThemes].slice(0, 100)
const layoutFamilies = ['classic', 'compact', 'top-nav', 'minimal', 'spacious']
const generatedLayouts = layoutFamilies.flatMap((family) => Array.from({ length: 19 }, (_, index) => ({ id: `${family}-${String(index + 1).padStart(2, '0')}`, name: `${family} arrangement ${index + 1}`, description: `${family} navigation with ${index % 3 + 1}-column service grid and ${index % 2 ? 'comfortable' : 'compact'} density.`, category: family, structure: { variant: index + 1, navigation: family === 'top-nav' ? 'top' : 'sidebar', header: index % 2 ? 'split' : 'standard', gridColumns: index % 3 + 1, density: index % 2 ? 'comfortable' : 'compact', cards: index % 2 ? 'list' : 'grid' } })))
const baseLayouts = appearance.layouts.map((item) => ({ ...item, category: item.category || item.id, structure: item.structure || { navigation: item.id === 'top-nav' ? 'top' : 'sidebar', header: 'standard', gridColumns: 2, density: item.id === 'spacious' ? 'comfortable' : 'compact', cards: 'grid' } }))
export const layouts = [...baseLayouts, ...generatedLayouts].slice(0, 100)
export const defaultTheme = appearance.defaultTheme
export const defaultLayout = appearance.defaultLayout
