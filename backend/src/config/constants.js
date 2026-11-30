const ROLES = Object.freeze({ SUPER_ADMIN: 'super_admin', HOSPITAL_ADMIN: 'hospital_admin' })
const PERMISSIONS = Object.freeze([
  'dashboard:view', 'hospitals:view', 'hospitals:create', 'hospitals:edit', 'hospitals:manage',
  'patients:view', 'patients:create', 'patients:edit', 'patients:manage',
  'doctors:view', 'doctors:create', 'doctors:edit', 'doctors:manage',
  'departments:view', 'departments:create', 'departments:edit', 'departments:manage',
  'users:view', 'users:create', 'users:edit', 'users:manage', 'settings:view', 'settings:edit',
  'appointments:view', 'appointments:create', 'appointments:edit', 'appointments:manage',
  'tests:view', 'tests:create', 'tests:edit', 'tests:manage', 'admissions:view', 'admissions:create', 'admissions:edit', 'admissions:manage',
  'discharges:view', 'discharges:create', 'discharges:edit', 'discharges:manage', 'revisits:view', 'revisits:manage',
  'pharmacy:view', 'pharmacy:create', 'pharmacy:edit', 'pharmacy:manage', 'accounts:view', 'accounts:create', 'accounts:edit', 'accounts:manage',
  'inventory:view', 'inventory:create', 'inventory:edit', 'inventory:manage', 'reports:view', 'reports:export', 'notifications:view', 'notifications:manage',
  'themes:view', 'themes:edit',
  'pharmacy:dispense','pharmacy:approve','inventory:adjust','inventory:transfer','inventory:approve',
  'purchase:view','purchase:manage','purchase:approve','analytics:view','audit:view','audit:export',
  'roles:view','roles:create','roles:edit','roles:manage',
  'tests:approve','admissions:approve','discharges:approve','accounts:approve',
  'patients:export','doctors:export','appointments:export','tests:export','admissions:export','discharges:export','accounts:export','notifications:export',
])
const ROLE_PERMISSIONS = Object.freeze({ super_admin: ['*'], hospital_admin: ['*'] })
module.exports = { ROLES, PERMISSIONS, ROLE_PERMISSIONS }
