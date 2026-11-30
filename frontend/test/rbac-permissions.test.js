import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { permissionKeys, permissionModuleLabels, permissionActionLabels } from '../src/config/permissionMatrix.js'

const require = createRequire(import.meta.url)
const { PERMISSIONS } = require('../../backend/src/config/constants.js')

test('role matrix offers exactly the server permission catalog with localized labels', () => {
  assert.deepEqual([...permissionKeys].sort(), [...PERMISSIONS].sort())
  for (const permission of permissionKeys) {
    const [module, action] = permission.split(':')
    assert.ok(permissionModuleLabels[module], `Missing module label for ${module}`)
    assert.ok(permissionActionLabels[action], `Missing action label for ${action}`)
  }
})
