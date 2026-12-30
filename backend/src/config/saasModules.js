const ALL_HMS_MODULES = [
  'dashboard',
  'patients',
  'appointments',
  'doctors',
  'staff',
  'my_workspace',
  'accounts',
  'tests',
  'radiology',
  'admissions',
  'discharges',
  'revisits',
  'nursing',
  'pharmacy',
  'inventory',
  'reports',
  'hr',
  'ot',
  'insurance',
  'emergency',
  'blood_bank',
  'notifications',
  'audit',
  'exports',
]

const MODULE_ALIASES = {
  bloodbank: 'blood_bank',
}

// Clinical & operational dependencies: enabling a parent workflow guarantees its essential companion modules
const MODULE_DEPENDENCIES = {
  admissions: ['discharges', 'nursing'],
  discharges: ['admissions'],
}

function normalizeModuleKeys(modules = []) {
  if (!Array.isArray(modules)) return []
  const seen = new Set()
  for (const raw of modules) {
    const trimmed = String(raw || '').trim()
    if (!trimmed) continue
    const canonical = MODULE_ALIASES[trimmed] || trimmed
    seen.add(canonical)
  }
  return [...seen]
}

function expandEffectiveModules(modules = []) {
  const normalized = normalizeModuleKeys(modules)
  const effective = new Set(normalized)
  for (const key of normalized) {
    const deps = MODULE_DEPENDENCIES[key]
    if (Array.isArray(deps)) {
      for (const dep of deps) effective.add(dep)
    }
  }
  return [...effective]
}

function buildModuleMap(enabledModules = []) {
  const effective = new Set(expandEffectiveModules(enabledModules))
  const map = {}
  for (const key of ALL_HMS_MODULES) {
    map[key] = effective.has(key)
  }
  for (const key of effective) {
    map[key] = true
  }
  return map
}

module.exports = {
  ALL_HMS_MODULES,
  MODULE_ALIASES,
  MODULE_DEPENDENCIES,
  normalizeModuleKeys,
  expandEffectiveModules,
  buildModuleMap,
}
