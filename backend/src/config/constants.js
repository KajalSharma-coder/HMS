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
const ROLE_PERMISSIONS = Object.freeze({
  super_admin: ['*'],
  hospital_admin: ['*'],
  doctor: [
    'dashboard:view', 'patients:view', 'appointments:view', 'appointments:edit', 'revisits:view',
    'tests:view', 'tests:create', 'admissions:view', 'admissions:create', 'admissions:approve',
    'discharges:view', 'discharges:create', 'discharges:edit', 'discharges:approve',
    'pharmacy:view', 'pharmacy:create', 'pharmacy:manage',
  ],
  receptionist: [
    'dashboard:view', 'patients:view', 'patients:create', 'patients:edit',
    'doctors:view', 'departments:view', 'appointments:view', 'appointments:create', 'appointments:edit',
    'revisits:view', 'tests:view', 'tests:create', 'admissions:view', 'admissions:create',
  ],
  lab_staff: [
    'dashboard:view', 'patients:view', 'tests:view', 'tests:create', 'tests:edit', 'tests:approve', 'tests:manage',
  ],
  ward_manager: [
    'dashboard:view', 'patients:view', 'doctors:view', 'admissions:view', 'admissions:create', 'admissions:edit', 'admissions:manage',
    'discharges:view', 'discharges:create', 'discharges:edit',
  ],
  pharmacist: [
    'dashboard:view', 'patients:view', 'pharmacy:view', 'pharmacy:create', 'pharmacy:edit', 'pharmacy:manage', 'pharmacy:dispense', 'pharmacy:approve',
    'inventory:view',
  ],
  inventory_manager: [
    'dashboard:view', 'inventory:view', 'inventory:create', 'inventory:edit', 'inventory:manage', 'inventory:adjust', 'inventory:transfer', 'inventory:approve',
    'purchase:view', 'purchase:manage', 'purchase:approve',
  ],
  accountant: [
    'dashboard:view', 'patients:view', 'accounts:view', 'accounts:create', 'accounts:edit', 'accounts:manage', 'accounts:approve',
    'analytics:view', 'reports:view', 'reports:export', 'discharges:view',
  ],
  hr_manager: [
    'dashboard:view', 'users:view', 'users:create', 'users:edit', 'users:manage', 'departments:view', 'doctors:view', 'roles:view',
  ],
})
module.exports = { ROLES, PERMISSIONS, ROLE_PERMISSIONS }
