import { useCallback, useEffect, useState } from 'react'
import { defaultLayout, defaultTheme, themes, layouts } from './presets'
import { CustomizationContext } from './customization-context'
import api from '../services/api'
import { translate, loadLanguagePreference, saveLanguagePreference, isSupportedLanguage } from '../i18n/messages'
import { readCustomizationPreference, writeCustomizationPreference } from './preferences'
import { readableText } from './colors'

const safeId = (value, presets, fallback) => presets.some((item) => item.id === value) ? value : fallback

export function CustomizationProvider({ children, scope = 'platform', managed = false }) {
  const [portal, setPortal] = useState('admin')
  const key = `hms-customization:${scope}${portal === 'admin' ? '' : ':patient'}`
  const [availableThemes, setAvailableThemes] = useState(themes.map((item) => item.id))
  const [availableLayouts, setAvailableLayouts] = useState(layouts.map((item) => item.id))
  const [defaults, setDefaults] = useState({ theme: defaultTheme, layout: defaultLayout, language: 'en' })
  const [saveError, setSaveError] = useState('')
  const [config, setConfig] = useState(() => { const saved = readCustomizationPreference(localStorage, key); return { ...saved, language: loadLanguagePreference(localStorage, scope, saved.language) } })
  const theme = themes.find((item) => item.id === config.theme) || themes[0]
  const layout = layouts.find((item) => item.id === config.layout) || layouts[0]

  useEffect(() => {
    if (!managed) return
    const endpoint = scope === 'platform' ? '/hospitals/platform/appearance' : `/hospitals/${encodeURIComponent(scope)}/appearance?portal=${portal}`
    api.get(endpoint).then(({ data }) => {
      const result = data.data
      setAvailableThemes(result.availableThemes || result.appearance?.availableThemes || themes.map((item) => item.id))
      setAvailableLayouts(result.availableLayouts || result.appearance?.availableLayouts || layouts.map((item) => item.id))
      const appearance = result.appearance || {}
      setDefaults({ theme: safeId(scope === 'platform' ? appearance.defaultTheme : result.defaults?.theme, themes, defaultTheme), layout: safeId(scope === 'platform' ? appearance.defaultLayout : result.defaults?.layout, layouts, defaultLayout), language: isSupportedLanguage(scope === 'platform' ? appearance.defaultLanguage : result.defaults?.language) ? (scope === 'platform' ? appearance.defaultLanguage : result.defaults.language) : 'en' })
      const serverLanguage = isSupportedLanguage(scope === 'platform' ? appearance.defaultLanguage : appearance.language) ? (scope === 'platform' ? appearance.defaultLanguage : appearance.language) : 'en'
      let localLanguage = ''
      try { localLanguage = JSON.parse(localStorage.getItem(key) || '{}').language || '' } catch {}
      setConfig((old) => ({ ...old, theme: safeId(scope === 'platform' ? appearance.defaultTheme : appearance.theme, themes, defaultTheme), layout: safeId(scope === 'platform' ? appearance.defaultLayout : appearance.layout, layouts, defaultLayout), language: localLanguage || serverLanguage, defaultLanguage: serverLanguage }))
      setSaveError('')
    }).catch(() => setSaveError('Server preferences could not be loaded. Using the safe local defaults.'))
  }, [key, managed, scope, portal])

  useEffect(() => {
    writeCustomizationPreference(localStorage, key, config)
    saveLanguagePreference(localStorage, scope, config.language)
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = config.mode === 'dark' || (config.mode === 'system' && media.matches)
      const values = dark ? { ...theme.vars, bg: '#111a23', surface: '#1b2733', text: '#e8eff5', border: '#31404d' } : theme.id === 'midnight' ? { ...theme.vars, primary: '#087E8B', secondary: '#149B9B', accent: '#0E6B75', bg: '#F7F9FC', surface: '#FFFFFF', text: '#182230', border: '#E2E8F0' } : theme.vars
      const root = document.documentElement
      Object.entries(values).forEach(([name, value]) => root.style.setProperty(`--hms-${name}`, value))
      root.style.setProperty('--hms-on-primary', readableText(values.primary))
      root.style.setProperty('--hms-text-secondary', dark ? '#c0ccd6' : '#526174')
      root.style.setProperty('--hms-success', '#15803D')
      root.style.setProperty('--hms-warning', '#B45309')
      root.style.setProperty('--hms-error', '#B91C1C')
      root.dataset.theme = theme.id
      root.dataset.mode = dark ? 'dark' : 'light'
      root.dataset.layout = config.layout
      root.dataset.layoutFamily = layout.category || layout.id
      root.dataset.layoutDensity = layout.structure?.density || ''
      root.dataset.gridColumns = String(layout.structure?.gridColumns || '')
      root.dataset.cardArrangement = layout.structure?.cards || ''
      if (!window.location.pathname.startsWith('/portal/')) root.lang = config.language
    }
    apply()
    if (config.mode === 'system') media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [config, key, scope, theme, layout])

  const saveServerAppearance = async (next) => {
    if (!managed) return true
    try {
      if (scope === 'platform') {
        const payload = { defaultTheme: next.theme, defaultLayout: next.layout, defaultLanguage: next.defaultLanguage || next.language, availableThemes, availableLayouts }
        await api.put('/hospitals/platform/appearance', payload)
        setDefaults({ theme: payload.defaultTheme, layout: payload.defaultLayout, language: payload.defaultLanguage })
      } else {
        await api.put(`/hospitals/${encodeURIComponent(scope)}/appearance`, { theme: next.theme, layout: next.layout, language: next.defaultLanguage || next.language })
      }
      setSaveError('')
      return true
    } catch { setSaveError('Could not save these settings. The previous server configuration is still active.'); return false }
  }
  const updateAppearance = async (partial) => {
    const next = { ...config, ...partial }
    if (await saveServerAppearance(next)) setConfig(next)
  }
  const setTheme = (id) => { const themeId = safeId(id, themes, defaultTheme); if (availableThemes.includes(themeId)) updateAppearance({ theme: themeId }) }
  const setLayout = (id) => { const layoutId = safeId(id, layouts, defaultLayout); if (availableLayouts.includes(layoutId)) updateAppearance({ layout: layoutId }) }
  const setMode = (mode) => setConfig((old) => ({ ...old, mode: ['light', 'dark', 'system'].includes(mode) ? mode : 'light' }))
  const setLanguage = (language) => setConfig((old) => ({ ...old, language: saveLanguagePreference(localStorage, scope, language) }))
  const setDefaultLanguage = (language) => updateAppearance({ defaultLanguage: isSupportedLanguage(language) ? language : 'en' })
  const setAvailablePresets = async (nextThemes, nextLayouts) => {
    if (scope !== 'platform' || !managed) return
    if (!nextThemes.length || !nextLayouts.length) return
    const payload = { defaultTheme: nextThemes.includes(config.theme) ? config.theme : nextThemes[0], defaultLayout: nextLayouts.includes(config.layout) ? config.layout : nextLayouts[0], defaultLanguage: config.defaultLanguage || config.language, availableThemes: nextThemes, availableLayouts: nextLayouts }
    try { await api.put('/hospitals/platform/appearance', payload); setAvailableThemes(nextThemes); setAvailableLayouts(nextLayouts); setDefaults({ theme: payload.defaultTheme, layout: payload.defaultLayout, language: payload.defaultLanguage }); setConfig((old) => ({ ...old, theme: payload.defaultTheme, layout: payload.defaultLayout, defaultLanguage: payload.defaultLanguage })); setSaveError('') } catch { setSaveError('Could not update available presets.') }
  }
  const saveDraft = async () => {
    if (!managed || scope === 'platform') return false
    try { await api.put(`/hospitals/${encodeURIComponent(scope)}/appearance`, { portal, action: 'save', theme: config.theme, layout: config.layout, language: config.defaultLanguage || config.language }); setSaveError(''); return true } catch { setSaveError('Could not save this draft.'); return false }
  }
  const publishDraft = async () => {
    if (!managed || scope === 'platform') return false
    try { await api.put(`/hospitals/${encodeURIComponent(scope)}/appearance`, { portal, action: 'publish', theme: config.theme, layout: config.layout, language: config.defaultLanguage || config.language }); setSaveError(''); return true } catch { setSaveError('Could not publish this draft.'); return false }
  }
  const reset = () => updateAppearance({ theme: defaultTheme, layout: defaultLayout, mode: 'light', language: 'en', defaultLanguage: 'en' })
  const t = useCallback((key) => translate(config.language, key), [config.language])
  const value = { config, theme, defaults, availableThemes, availableLayouts, saveError, portal, setPortal, t, setTheme, setLayout, setMode, setLanguage, setDefaultLanguage, setAvailablePresets, saveDraft, publishDraft, reset }
  return <CustomizationContext.Provider value={value}>{children}</CustomizationContext.Provider>
}

