const express = require('express')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const { protect, requirePermission } = require('../middleware/auth')
const { enforceSubscriptionEntitlement } = require('../middleware/licenseEntitlement')
const { resolveHospital, hospitalFilter } = require('../services/tenant')
const { recordAudit } = require('../utils/audit')
const { InventoryItem, InventoryStock, Warehouse, Supplier, StockMovement, GeneralInventoryTransfer } = require('../models/Operations')

const router = express.Router()
router.use(protect)
router.use(enforceSubscriptionEntitlement({ featureModule: 'inventory' }))
const allowedTypes = ['medical_consumable', 'laboratory_supply', 'general_supply', 'equipment_asset']
const safeSearch = value => String(value || '').slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const keyOf = req => String(req.get('idempotency-key') || req.body.idempotencyKey || '').trim()
const fail = (res, status, message) => res.status(status).json({ success: false, message })

async function getHospital(req, res) {
  const result = await resolveHospital(req, req.query.hospital || req.body.hospital)
  if (result.error) { fail(res, result.status, result.error); return null }
  return result.hospitalId
}

async function transaction(fn) {
  const session = await mongoose.startSession()
  try {
    let result
    await session.withTransaction(async () => { result = await fn(session) })
    return result
  } finally { await session.endSession() }
}

router.get('/inventory-items', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (!hospital) return
    const filter = { ...hospitalFilter(req, hospital) }
    if (req.query.type && allowedTypes.includes(req.query.type)) filter.type = req.query.type
    if (req.query.active !== undefined) filter.isActive = req.query.active === 'true'
    if (req.query.search) { const term = safeSearch(req.query.search); filter.$or = ['name', 'code', 'category', 'type'].map(field => ({ [field]: new RegExp(term, 'i') })) }
    const page = Math.max(1, Number(req.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25))
    const [items, total] = await Promise.all([
      InventoryItem.find(filter).populate('supplier', 'name code').sort({ name: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      InventoryItem.countDocuments(filter),
    ])
    const stocks = await InventoryStock.find({ ...hospitalFilter(req, hospital), item: { $in: items.map(item => item._id) } }).populate('warehouse', 'name code').lean()
    const result = items.map(item => {
      const locations = stocks.filter(stock => String(stock.item) === String(item._id))
      const available = locations.reduce((sum, stock) => sum + stock.quantity, 0)
      const threshold = Number(item.reorderLevel || item.minimumStock || 0)
      return { ...item, stock: locations, available, lowStock: available > 0 && threshold > 0 && available <= threshold, outOfStock: available === 0, reorderRequired: available <= threshold }
    })
    return res.json({ success: true, items: result, page, limit, total })
  } catch (error) { return next(error) }
})

router.post('/inventory-items', requirePermission('inventory:manage'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (!hospital) return
    const { code, name, type } = req.body
    if (!code || !name || !allowedTypes.includes(type)) return fail(res, 400, 'Code, name, and a supported inventory type are required')
    const allowed = ['code', 'name', 'type', 'category', 'description', 'unit', 'supplier', 'purchasePrice', 'sellingPrice', 'minimumStock', 'reorderLevel', 'storageLocation', 'isActive']
    const payload = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)))
    if (payload.supplier === '') payload.supplier = null
    if (payload.supplier) {
      if (!mongoose.isValidObjectId(payload.supplier)) return fail(res, 400, 'Invalid supplier')
      const sup = await Supplier.findOne({ _id: payload.supplier, hospital }).select('_id').lean()
      if (!sup) return fail(res, 400, 'Supplier not found in this hospital')
    }
    for (const numField of ['purchasePrice', 'sellingPrice', 'minimumStock', 'reorderLevel']) {
      if (payload[numField] !== undefined) {
        const n = Number(payload[numField])
        if (!Number.isFinite(n) || n < 0) return fail(res, 400, `${numField} must be a non-negative number`)
        payload[numField] = n
      }
    }
    const item = await InventoryItem.create({ ...payload, hospital, code: String(code).trim().toUpperCase() })
    await recordAudit(req, { action: 'inventory.item.created', hospital, resource: 'InventoryItem', resourceId: item._id, metadata: { code: item.code, name: item.name } })
    return res.status(201).json({ success: true, item })
  } catch (error) {
    if (error.code === 11000) return fail(res, 409, 'Inventory code already exists')
    return next(error)
  }
})

router.patch('/inventory-items/:id', requirePermission('inventory:manage'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (!hospital) return
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, 'Invalid inventory item')
    const b = req.body || {}
    if (b.quantity !== undefined || b.available !== undefined || b.stock !== undefined) {
      return fail(res, 400, 'Stock quantity cannot be edited directly; use stock adjustments with a reason')
    }
    const existing = await InventoryItem.findOne({ _id: req.params.id, hospital }).lean()
    if (!existing) return fail(res, 404, 'Inventory item not found')
    if (b.code !== undefined && String(b.code).trim().toUpperCase() !== existing.code) {
      return fail(res, 400, 'Inventory item code cannot be modified once created')
    }

    const updates = {}
    if (b.name !== undefined) {
      const name = String(b.name).trim()
      if (!name || name.length > 160) return fail(res, 400, 'Item name must be between 1 and 160 characters')
      updates.name = name
    }
    if (b.type !== undefined) {
      if (!allowedTypes.includes(b.type)) return fail(res, 400, 'Unsupported inventory type')
      updates.type = b.type
    }
    if (b.category !== undefined) updates.category = String(b.category).trim().slice(0, 100)
    if (b.description !== undefined) updates.description = String(b.description).trim().slice(0, 500)
    if (b.unit !== undefined) {
      const unit = String(b.unit).trim()
      if (!unit || unit.length > 40) return fail(res, 400, 'Unit of measurement must be between 1 and 40 characters')
      updates.unit = unit
    }
    if (b.storageLocation !== undefined) updates.storageLocation = String(b.storageLocation).trim().slice(0, 160)
    if (b.supplier !== undefined) {
      if (!b.supplier) {
        updates.supplier = null
      } else {
        if (!mongoose.isValidObjectId(b.supplier)) return fail(res, 400, 'Invalid supplier')
        const sup = await Supplier.findOne({ _id: b.supplier, hospital }).select('_id').lean()
        if (!sup) return fail(res, 400, 'Supplier not found in this hospital')
        updates.supplier = sup._id
      }
    }
    for (const numField of ['purchasePrice', 'sellingPrice', 'minimumStock', 'reorderLevel']) {
      if (b[numField] !== undefined) {
        const n = Number(b[numField])
        if (!Number.isFinite(n) || n < 0) return fail(res, 400, `${numField} must be a non-negative number`)
        updates[numField] = n
      }
    }
    if (b.isActive !== undefined) updates.isActive = Boolean(b.isActive)

    const changes = {}
    for (const [key, nextVal] of Object.entries(updates)) {
      const prevRaw = existing[key]
      const prevCmp = prevRaw && typeof prevRaw === 'object' ? String(prevRaw) : (prevRaw ?? '')
      const nextCmp = nextVal && typeof nextVal === 'object' ? String(nextVal) : (nextVal ?? '')
      if (prevCmp !== nextCmp) {
        changes[key] = { from: prevRaw ?? null, to: nextVal }
      }
    }

    const item = await InventoryItem.findOneAndUpdate(
      { _id: req.params.id, hospital },
      { $set: updates },
      { returnDocument: 'after', runValidators: true }
    ).populate('supplier', 'name code')
    await recordAudit(req, {
      action: 'inventory.item.updated',
      hospital,
      resource: 'InventoryItem',
      resourceId: item._id,
      metadata: { code: item.code, changes },
    })
    return res.json({ success: true, item })
  } catch (error) {
    if (error.code === 11000) return fail(res, 409, 'Inventory code already exists')
    return next(error)
  }
})

const stockActions = {
  'opening-stock': { permission: 'inventory:manage', sign: 1, kind: 'opening' },
  receipts: { permission: 'inventory:manage', sign: 1, kind: 'purchase_receipt' },
  issues: { permission: 'inventory:manage', sign: -1, kind: 'issue' },
  returns: { permission: 'inventory:approve', sign: 1, kind: 'stock_return' },
  damaged: { permission: 'inventory:adjust', sign: -1, kind: 'damaged' },
  expired: { permission: 'inventory:adjust', sign: -1, kind: 'expired' },
  adjustments: { permission: 'inventory:adjust', sign: 0, kind: 'adjustment' },
}

for (const [action, config] of Object.entries(stockActions)) {
  router.post(`/inventory-items/:id/${action}`, requirePermission(config.permission), async (req, res, next) => {
    try {
      const hospital = await getHospital(req, res)
      if (!hospital) return
      const key = keyOf(req)
      const { warehouse, quantity, quantityDelta, reason, reference, supplier, unitPrice } = req.body
      if (!key) return fail(res, 400, 'Idempotency-Key is required')
      if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(warehouse)) return fail(res, 400, 'Valid inventory item and warehouse are required')
      const amount = config.sign === 0 ? quantityDelta : quantity
      if (!Number.isInteger(amount) || amount === 0 || (config.sign !== 0 && amount < 1) || (config.sign !== 0 && !String(reason || '').trim())) return fail(res, 400, 'A valid quantity and reason are required')
      if (action === 'adjustments' && !String(reason || '').trim()) return fail(res, 400, 'An adjustment reason is required')
      if (action === 'returns' && !mongoose.isValidObjectId(reference)) return fail(res, 400, 'Returns must reference the original stock movement')
      if (unitPrice !== undefined && (!Number.isFinite(Number(unitPrice)) || Number(unitPrice) < 0)) return fail(res, 400, 'Unit price must be a non-negative number')
      const delta = config.sign === 0 ? amount : amount * config.sign
      const movement = await transaction(async session => {
        const duplicate = await StockMovement.findOne({ hospital, idempotencyKey: key }).session(session)
        if (duplicate) return duplicate
        const [item, location] = await Promise.all([
          InventoryItem.findOne({ _id: req.params.id, hospital, isActive: true }).session(session),
          Warehouse.findOne({ _id: warehouse, hospital, isActive: true }).session(session),
        ])
        if (!item || !location) throw Object.assign(new Error('Inventory item or warehouse not found'), { status: 404 })
        if (supplier && !(await Supplier.exists({ _id: supplier, hospital, isActive: true }).session(session))) throw Object.assign(new Error('Supplier not found'), { status: 400 })
        if (action === 'returns') {
          const original = await StockMovement.findOne({ _id: reference, hospital, inventoryItem: item._id, kind: { $in: ['issue', 'damaged', 'expired'] } }).session(session)
          if (!original) throw Object.assign(new Error('Original issue movement not found'), { status: 400 })
          const previousReturns = await StockMovement.aggregate([{ $match: { hospital: new mongoose.Types.ObjectId(String(hospital)), reference: String(original._id), kind: 'stock_return' } }, { $group: { _id: null, quantity: { $sum: '$quantityDelta' } } }]).session(session)
          if ((previousReturns[0]?.quantity || 0) + quantity > Math.abs(original.quantityDelta)) throw Object.assign(new Error('Return exceeds the original issued quantity'), { status: 409 })
        }
        if (reference && ['adjustments', 'damaged', 'expired'].includes(action) && String(reference) !== String(item._id)) throw Object.assign(new Error('Reference must identify the inventory item'), { status: 400 })
        let stock = await InventoryStock.findOne({ hospital, item: item._id, warehouse }).session(session)
        if (!stock && delta < 0) throw Object.assign(new Error('Insufficient stock'), { status: 409 })
        if (!stock) stock = new InventoryStock({ hospital, item: item._id, warehouse, quantity: 0 })
        if (stock.quantity + delta < 0) throw Object.assign(new Error('Operation would create negative stock'), { status: 409 })
        stock.quantity += delta
        await stock.save({ session })
        return (await StockMovement.create([{
          hospital, inventoryItem: item._id, warehouse, kind: config.kind, quantityDelta: delta,
          unitPrice: unitPrice === undefined ? null : Number(unitPrice), reason: String(reason || action).trim(),
          actor: req.user._id, reference: String(action === 'returns' ? reference : (reference || item._id)), supplier: supplier || null, idempotencyKey: key,
        }], { session }))[0]
      })
      await recordAudit(req, { action: `inventory.item.${action}`, hospital, resource: 'StockMovement', resourceId: movement._id })
      return res.status(201).json({ success: true, item: movement })
    } catch (error) {
      if (error.status) return fail(res, error.status, error.message)
      if (error.code === 11000) return fail(res, 409, 'Stock operation was already recorded')
      return next(error)
    }
  })
}

router.get('/inventory-items/:id/movements', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (!hospital) return
    const page = Math.max(1, Number(req.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25))
    const filter = { hospital, inventoryItem: req.params.id }
    const [items, total] = await Promise.all([
      StockMovement.find(filter).populate('warehouse', 'name').populate('supplier', 'name').populate('actor', 'name').sort({ occurredAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      StockMovement.countDocuments(filter),
    ])
    return res.json({ success: true, items, page, limit, total, immutable: true })
  } catch (error) { return next(error) }
})

router.get('/inventory-items/transfers', requirePermission('inventory:view'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (!hospital) return
    const items = await GeneralInventoryTransfer.find({ ...hospitalFilter(req, hospital) }).populate('item', 'name code').populate('source destination', 'name code').sort({ createdAt: -1 }).limit(100).lean()
    return res.json({ success: true, items })
  } catch (error) { return next(error) }
})

router.post('/inventory-items/transfers', requirePermission('inventory:transfer'), async (req, res, next) => {
  try {
    const hospital = await getHospital(req, res)
    if (!hospital) return
    const { item, source, destination, quantity } = req.body
    if (![item, source, destination].every(mongoose.isValidObjectId) || String(source) === String(destination) || !Number.isInteger(quantity) || quantity < 1) return fail(res, 400, 'Select an item, distinct warehouses, and a positive quantity')
    const [catalogItem, from, to, stock] = await Promise.all([
      InventoryItem.exists({ _id: item, hospital, isActive: true }), Warehouse.exists({ _id: source, hospital, isActive: true }),
      Warehouse.exists({ _id: destination, hospital, isActive: true }), InventoryStock.findOne({ hospital, item, warehouse: source, quantity: { $gte: quantity } }),
    ])
    if (!catalogItem || !from || !to || !stock) return fail(res, 409, 'Item, warehouse, or source quantity is unavailable')
    const transfer = await GeneralInventoryTransfer.create({ hospital, item, source, destination, quantity, transferNumber: `GTR-${Date.now()}-${randomUUID().slice(0, 6)}`, requestedBy: req.user._id })
    await recordAudit(req, { action: 'inventory.general_transfer.requested', hospital, resource: 'GeneralInventoryTransfer', resourceId: transfer._id })
    return res.status(201).json({ success: true, item: transfer })
  } catch (error) { return next(error) }
})

for (const stage of ['approve', 'dispatch', 'receive', 'cancel']) {
  router.post(`/inventory-items/transfers/:id/${stage}`, requirePermission(stage === 'approve' || stage === 'cancel' ? 'inventory:approve' : 'inventory:transfer'), async (req, res, next) => {
    try {
      const hospital = await getHospital(req, res)
      if (!hospital) return
      const transfer = await transaction(async session => {
        const row = await GeneralInventoryTransfer.findOne({ _id: req.params.id, hospital }).session(session)
        if (!row) throw Object.assign(new Error('Transfer not found'), { status: 404 })
        if (stage === 'cancel') {
          if (!['requested', 'approved'].includes(row.status)) throw Object.assign(new Error('Only an undispatched transfer may be cancelled'), { status: 409 })
          row.status = 'cancelled'
        } else {
          const expected = { approve: 'requested', dispatch: 'approved', receive: 'dispatched' }[stage]
          const completed = { approve: 'approved', dispatch: 'dispatched', receive: 'received' }[stage]
          if (row.status === completed) return row
          if (row.status !== expected) throw Object.assign(new Error('Transfer is not in the required state'), { status: 409 })
          if (stage === 'approve') row.approvedBy = req.user._id
          if (stage === 'dispatch') {
            const stock = await InventoryStock.findOne({ hospital, item: row.item, warehouse: row.source, quantity: { $gte: row.quantity } }).session(session)
            if (!stock) throw Object.assign(new Error('Insufficient source stock'), { status: 409 })
            stock.quantity -= row.quantity
            await stock.save({ session })
            await StockMovement.create([{ hospital, inventoryItem: row.item, warehouse: row.source, kind: 'general_transfer_out', quantityDelta: -row.quantity, reason: 'General inventory transfer dispatched', actor: req.user._id, reference: String(row._id), idempotencyKey: `${row._id}:dispatch` }], { session })
            row.dispatchedBy = req.user._id
          }
          if (stage === 'receive') {
            let stock = await InventoryStock.findOne({ hospital, item: row.item, warehouse: row.destination }).session(session)
            if (!stock) stock = new InventoryStock({ hospital, item: row.item, warehouse: row.destination, quantity: 0 })
            stock.quantity += row.quantity
            await stock.save({ session })
            await StockMovement.create([{ hospital, inventoryItem: row.item, warehouse: row.destination, kind: 'general_transfer_in', quantityDelta: row.quantity, reason: 'General inventory transfer received', actor: req.user._id, reference: String(row._id), idempotencyKey: `${row._id}:receive` }], { session })
            row.receivedBy = req.user._id
          }
          row.status = completed
        }
        await row.save({ session })
        return row
      })
      await recordAudit(req, { action: `inventory.general_transfer.${stage}`, hospital, resource: 'GeneralInventoryTransfer', resourceId: transfer._id })
      return res.json({ success: true, item: transfer })
    } catch (error) {
      if (error.status) return fail(res, error.status, error.message)
      return next(error)
    }
  })
}

module.exports = router
