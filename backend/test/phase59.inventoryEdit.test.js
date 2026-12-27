const { describe, it, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')

process.env.NODE_ENV = 'test'
process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase59-inventory-edit-secret-min-32-chars'
process.env.COOKIE_NAME = process.env.COOKIE_NAME || 'hms_token'

const app = require('../src/app')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const AuditLog = require('../src/models/AuditLog')
const Invoice = require('../src/models/Invoice')
const { InventoryItem, InventoryStock, Warehouse, Supplier, StockMovement, PurchaseOrder } = require('../src/models/Operations')

const ORIGIN = 'http://localhost:5173'

function signJwt(user) {
  return jwt.sign(
    { sub: String(user._id), authVersion: user.authVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: '1h', issuer: 'careflow-hms', algorithm: 'HS256' }
  )
}

describe('Inventory Item Edit — Validation, RBAC, Tenant Isolation & Audit Trail', () => {
  let server
  let baseUrl = ''
  let hospitalA
  let hospitalB
  let invManagerA
  let invManagerB
  let doctorA
  let supplierA
  let supplierB
  let warehouseA
  let itemA
  let poA
  let invoiceA

  before(async () => {
    const target = resolveTestTarget()
    await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)

    const suffix = Date.now().toString().slice(-6)
    ;[hospitalA, hospitalB] = await Promise.all([
      Hospital.create({ name: `InvEdit Hosp A ${suffix}`, code: `INVA-${suffix}`, email: `inva-${suffix}@example.test`, phone: '+919800000001' }),
      Hospital.create({ name: `InvEdit Hosp B ${suffix}`, code: `INVB-${suffix}`, email: `invb-${suffix}@example.test`, phone: '+919800000002' }),
    ])

    ;[invManagerA, invManagerB, doctorA] = await Promise.all([
      User.create({ name: 'Inv Manager A', email: `invmgr.a.${suffix}@example.test`, password: 'Password123!', role: 'inventory_manager', hospital: hospitalA._id, isActive: true }),
      User.create({ name: 'Inv Manager B', email: `invmgr.b.${suffix}@example.test`, password: 'Password123!', role: 'inventory_manager', hospital: hospitalB._id, isActive: true }),
      User.create({ name: 'Doctor A', email: `invdoc.a.${suffix}@example.test`, password: 'Password123!', role: 'doctor', hospital: hospitalA._id, isActive: true }),
    ])

    ;[supplierA, supplierB] = await Promise.all([
      Supplier.create({ hospital: hospitalA._id, name: `MedSupply A ${suffix}`, isActive: true }),
      Supplier.create({ hospital: hospitalB._id, name: `MedSupply B ${suffix}`, isActive: true }),
    ])

    warehouseA = await Warehouse.create({ hospital: hospitalA._id, name: 'Central Store', code: `WH-${suffix}`, type: 'warehouse', isActive: true })

    itemA = await InventoryItem.create({
      hospital: hospitalA._id,
      code: `INV-${suffix}`,
      name: 'Surgical Gloves',
      type: 'medical_consumable',
      category: 'Consumables',
      description: 'Latex sterile gloves',
      unit: 'box',
      purchasePrice: 120,
      sellingPrice: 180,
      reorderLevel: 10,
      storageLocation: 'Rack A-1',
      isActive: true,
    })

    await InventoryStock.create({ hospital: hospitalA._id, item: itemA._id, warehouse: warehouseA._id, quantity: 25 })
    await StockMovement.create({
      hospital: hospitalA._id,
      inventoryItem: itemA._id,
      warehouse: warehouseA._id,
      kind: 'opening',
      quantityDelta: 25,
      unitPrice: 120,
      reason: 'Initial opening stock',
      actor: invManagerA._id,
      reference: `OPEN-${suffix}`,
      idempotencyKey: `open-${suffix}`,
    })

    poA = await PurchaseOrder.create({
      hospital: hospitalA._id,
      orderNumber: `PO-P59-${suffix}`,
      supplier: supplierA._id,
      warehouse: warehouseA._id,
      items: [{ medicine: new mongoose.Types.ObjectId(), quantity: 10, purchasePrice: 120 }],
      status: 'received',
      createdBy: invManagerA._id,
    })

    invoiceA = await Invoice.create({
      hospital: hospitalA._id,
      patient: new mongoose.Types.ObjectId(),
      payment: new mongoose.Types.ObjectId(),
      invoiceNumber: `INV-P59-${suffix}`,
      financialYear: '2026-2027',
      currency: 'INR',
      amountPaise: 18000,
      serviceType: 'pharmacy',
      serviceReference: `SRV-${suffix}`,
      serviceDescription: 'Historical invoice',
      paidAt: new Date(),
      status: 'paid',
    })

    server = app.listen(0)
    await new Promise((r) => server.once('listening', r))
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((r) => server.close(r))
    const hIds = [hospitalA?._id, hospitalB?._id].filter(Boolean)
    await Promise.all([
      AuditLog.deleteMany({ hospital: { $in: hIds } }),
      Invoice.deleteMany({ hospital: { $in: hIds } }),
      PurchaseOrder.deleteMany({ hospital: { $in: hIds } }),
      StockMovement.deleteMany({ hospital: { $in: hIds } }),
      InventoryStock.deleteMany({ hospital: { $in: hIds } }),
      InventoryItem.deleteMany({ hospital: { $in: hIds } }),
      Warehouse.deleteMany({ hospital: { $in: hIds } }),
      Supplier.deleteMany({ hospital: { $in: hIds } }),
      User.deleteMany({ _id: { $in: [invManagerA?._id, invManagerB?._id, doctorA?._id].filter(Boolean) } }),
      Hospital.deleteMany({ _id: { $in: hIds } }),
    ])
    await mongoose.disconnect()
  })

  it('edits all applicable fields, preserves code & historical movements, and records old/new values in audit log', async () => {
    const token = signJwt(invManagerA)
    const patchRes = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${token}`, Origin: ORIGIN },
      body: JSON.stringify({
        name: 'Surgical Gloves Pro',
        category: 'OT Consumables',
        description: 'Powder-free nitrile sterile gloves',
        unit: 'pack',
        supplier: String(supplierA._id),
        purchasePrice: 145,
        sellingPrice: 210,
        reorderLevel: 15,
        storageLocation: 'Rack B-4',
        isActive: false,
      }),
    })
    assert.equal(patchRes.status, 200)
    const patchData = await patchRes.json()
    assert.equal(patchData.item.code, itemA.code)
    assert.equal(patchData.item.name, 'Surgical Gloves Pro')
    assert.equal(patchData.item.category, 'OT Consumables')
    assert.equal(patchData.item.description, 'Powder-free nitrile sterile gloves')
    assert.equal(patchData.item.unit, 'pack')
    assert.equal(String(patchData.item.supplier._id), String(supplierA._id))
    assert.equal(patchData.item.purchasePrice, 145)
    assert.equal(patchData.item.sellingPrice, 210)
    assert.equal(patchData.item.reorderLevel, 15)
    assert.equal(patchData.item.storageLocation, 'Rack B-4')
    assert.equal(patchData.item.isActive, false)

    // Verify persistence on GET and untouched stock/movements
    const listRes = await fetch(`${baseUrl}/operations/inventory-items?search=${encodeURIComponent(itemA.code)}`, {
      headers: { Cookie: `${process.env.COOKIE_NAME}=${token}` },
    })
    assert.equal(listRes.status, 200)
    const listData = await listRes.json()
    const fetched = listData.items.find((x) => String(x._id) === String(itemA._id))
    assert.equal(fetched.name, 'Surgical Gloves Pro')
    assert.equal(fetched.available, 25)
    assert.equal(fetched.storageLocation, 'Rack B-4')

    const mvCount = await StockMovement.countDocuments({ hospital: hospitalA._id, inventoryItem: itemA._id })
    assert.equal(mvCount, 1)

    const [poAfter, invAfter] = await Promise.all([
      PurchaseOrder.findById(poA._id).lean(),
      Invoice.findById(invoiceA._id).lean(),
    ])
    assert.equal(poAfter.items[0].purchasePrice, 120)
    assert.equal(invAfter.amountPaise, 18000)

    const audit = await AuditLog.findOne({ hospital: hospitalA._id, action: 'inventory.item.updated', resourceId: String(itemA._id) }).sort({ createdAt: -1 }).lean()
    assert.ok(audit)
    assert.equal(audit.metadata.changes.name.from, 'Surgical Gloves')
    assert.equal(audit.metadata.changes.name.to, 'Surgical Gloves Pro')
    assert.equal(audit.metadata.changes.purchasePrice.from, 120)
    assert.equal(audit.metadata.changes.purchasePrice.to, 145)
  })

  it('rejects code mutation, direct stock overwrite, invalid numbers, cross-tenant supplier, and unauthorized roles', async () => {
    const tokenA = signJwt(invManagerA)
    const tokenB = signJwt(invManagerB)
    const docToken = signJwt(doctorA)

    const codeChange = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${tokenA}`, Origin: ORIGIN },
      body: JSON.stringify({ code: 'NEW-CODE-999' }),
    })
    assert.equal(codeChange.status, 400)

    const stockOverwrite = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${tokenA}`, Origin: ORIGIN },
      body: JSON.stringify({ quantity: 999 }),
    })
    assert.equal(stockOverwrite.status, 400)

    const negPrice = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${tokenA}`, Origin: ORIGIN },
      body: JSON.stringify({ purchasePrice: -10 }),
    })
    assert.equal(negPrice.status, 400)

    const crossSupplier = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${tokenA}`, Origin: ORIGIN },
      body: JSON.stringify({ supplier: String(supplierB._id) }),
    })
    assert.equal(crossSupplier.status, 400)

    const forbidden = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${docToken}`, Origin: ORIGIN },
      body: JSON.stringify({ name: 'Unauthorized Edit' }),
    })
    assert.equal(forbidden.status, 403)

    const crossTenant = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: `${process.env.COOKIE_NAME}=${tokenB}`, Origin: ORIGIN },
      body: JSON.stringify({ name: 'Cross Tenant Edit' }),
    })
    assert.equal(crossTenant.status, 404)
  })

  it('requires mandatory reason for stock adjustments via the audited adjustment workflow', async () => {
    const token = signJwt(invManagerA)
    await InventoryItem.updateOne({ _id: itemA._id }, { $set: { isActive: true } })
    const noReason = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}/adjustments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `adj-noreason-${Date.now()}`,
        Cookie: `${process.env.COOKIE_NAME}=${token}`,
        Origin: ORIGIN,
      },
      body: JSON.stringify({ warehouse: String(warehouseA._id), quantityDelta: 5, reason: '' }),
    })
    assert.equal(noReason.status, 400)

    const validAdj = await fetch(`${baseUrl}/operations/inventory-items/${itemA._id}/adjustments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `adj-valid-${Date.now()}`,
        Cookie: `${process.env.COOKIE_NAME}=${token}`,
        Origin: ORIGIN,
      },
      body: JSON.stringify({ warehouse: String(warehouseA._id), quantityDelta: 5, reason: 'Physical count match' }),
    })
    assert.equal(validAdj.status, 201)

    const stock = await InventoryStock.findOne({ hospital: hospitalA._id, item: itemA._id, warehouse: warehouseA._id }).lean()
    assert.equal(stock.quantity, 30)
  })

  it('prevents negative stock and lost updates under concurrent stock adjustments', async () => {
    const token = signJwt(invManagerA)
    const makeAdj = (idx) => fetch(`${baseUrl}/operations/inventory-items/${itemA._id}/adjustments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `adj-conc-${idx}-${Date.now()}`,
        Cookie: `${process.env.COOKIE_NAME}=${token}`,
        Origin: ORIGIN,
      },
      body: JSON.stringify({ warehouse: String(warehouseA._id), quantityDelta: -20, reason: `Concurrent deduction ${idx}` }),
    })

    const [r1, r2] = await Promise.all([makeAdj(1), makeAdj(2)])
    const statuses = [r1.status, r2.status].sort()
    assert.equal(statuses.filter((s) => s === 201).length, 1)
    assert.ok(statuses.some((s) => s === 400 || s === 409))

    const stock = await InventoryStock.findOne({ hospital: hospitalA._id, item: itemA._id, warehouse: warehouseA._id }).lean()
    assert.equal(stock.quantity, 10)
  })
})
