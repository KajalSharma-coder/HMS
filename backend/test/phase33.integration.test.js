const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const http = require('node:http')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Patient = require('../src/models/Patient')
const Payment = require('../src/models/Payment')
const Refund = require('../src/models/Refund')
const LedgerEntry = require('../src/models/LedgerEntry')
const { Medicine, Supplier, Warehouse, PurchaseOrder, StockRequest } = require('../src/models/Operations')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')

describe('Phase 33 financial reconciliation & stock request fulfilment evidence', () => {
  let server, baseUrl
  let hosp, acctUser, invUser, pharmUser, patient
  let acctCookie, invCookie, pharmCookie
  let med, supplier, warehouse

  const cookieFor = (u) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' })}`

  async function api(p, method = 'GET', body, cookie) {
    const headers = { Origin: 'http://localhost:5173' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (cookie) headers.Cookie = cookie
    const res = await fetch(`${baseUrl}/api/v1${p}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
    const data = await res.json().catch(() => ({}))
    return { status: res.status, data }
  }

  before(async () => {
    const target = resolveTestTarget()
    if (mongoose.connection.readyState === 0) await mongoose.connect(target.uri)
    await verifyConnectedTestDatabase(mongoose.connection, target)
    await new Promise((resolve) => {
      server = http.createServer(app)
      server.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`
        resolve()
      })
    })
    const stamp = Date.now().toString(36)
    const hash = await User.hashPassword('Phase33Test@123')
    hosp = await Hospital.create({ name: `P33 Hospital ${stamp}`, code: `P33-${stamp}`, slug: `p33-${stamp}`, qrSlug: `p33-${stamp}`, isActive: true })
    const dept = await Department.create({ hospital: hosp._id, name: 'General', code: `GEN-${stamp}`, slug: `general-${stamp}` })
    acctUser = await User.create({ name: 'P33 Accountant', email: `acct-${stamp}@p33.test`, password: hash, role: 'accountant', hospital: hosp._id, employeeId: `EMP-A-${stamp}`, customPermissions: ['accounts:view', 'accounts:manage'] })
    invUser = await User.create({ name: 'P33 Inventory', email: `inv-${stamp}@p33.test`, password: hash, role: 'inventory_manager', hospital: hosp._id, employeeId: `EMP-I-${stamp}`, customPermissions: ['inventory:view', 'inventory:manage', 'purchase:manage'] })
    pharmUser = await User.create({ name: 'P33 Pharmacist', email: `pharm-${stamp}@p33.test`, password: hash, role: 'pharmacist', hospital: hosp._id, employeeId: `EMP-P-${stamp}`, customPermissions: ['pharmacy:view', 'pharmacy:dispense'] })
    acctCookie = cookieFor(acctUser)
    invCookie = cookieFor(invUser)
    pharmCookie = cookieFor(pharmUser)

    patient = await Patient.create({ hospital: hosp._id, patientId: `HMS-2026-93${String(Date.now()).slice(-4)}`, fullName: 'P33 Synthetic Patient', age: 30, gender: 'female', mobile: '9876543210', department: dept._id })
    med = await Medicine.create({ hospital: hosp._id, code: `MED33-${stamp}`, name: 'Amoxicillin 500mg', unit: 'capsule', reorderLevel: 10, isActive: true })
    supplier = await Supplier.create({ hospital: hosp._id, name: `Supplier ${stamp}`, code: `SUP-${stamp}`, isActive: true })
    warehouse = await Warehouse.create({ hospital: hosp._id, name: `Main Store ${stamp}`, code: `WH-${stamp}`, isActive: true })
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (hosp?._id) {
      await Promise.all([
        StockRequest.deleteMany({ hospital: hosp._id }),
        PurchaseOrder.deleteMany({ hospital: hosp._id }),
        Medicine.deleteMany({ hospital: hosp._id }),
        Supplier.deleteMany({ hospital: hosp._id }),
        Warehouse.deleteMany({ hospital: hosp._id }),
        LedgerEntry.deleteMany({ hospital: hosp._id }),
        Refund.deleteMany({ hospital: hosp._id }),
        Payment.deleteMany({ hospital: hosp._id }),
        Patient.deleteMany({ hospital: hosp._id }),
        User.deleteMany({ hospital: hosp._id }),
        Department.deleteMany({ hospital: hosp._id }),
        Hospital.deleteMany({ _id: hosp._id }),
      ])
    }
    await mongoose.disconnect()
  })

  test('reconciliation exception resolution requires real refund or ledger evidence', async () => {
    const payId = `PAY-P33-${Date.now()}`
    const payment = await Payment.create({
      hospital: hosp._id,
      patient: patient._id,
      paymentId: payId,
      serviceType: 'appointment',
      serviceReference: new mongoose.Types.ObjectId(),
      description: 'Phase 33 reconciliation test',
      amountPaise: 50000,
      status: 'captured',
      timeline: [{ status: 'reconciliation_exception', source: 'gateway', note: 'Gateway mismatch' }],
    })

    for (const resolution of ['refunded', 'credited', 'adjusted']) {
      const denied = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution, note: 'Attempting without evidence' }, acctCookie)
      assert.equal(denied.status, 409, `Expected 409 for ${resolution} without evidence`)
    }

    await Refund.create({
      hospital: hosp._id,
      payment: payment._id,
      patient: patient._id,
      refundId: `REF-P33-${Date.now()}`,
      amountPaise: 50000,
      reason: 'Duplicate charge',
      status: 'processed',
      requestedBy: acctUser._id,
    })

    const resolved = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution: 'refunded', note: 'Verified approved refund record' }, acctCookie)
    assert.equal(resolved.status, 200)

    const duplicate = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution: 'refunded', note: 'Duplicate attempt' }, acctCookie)
    assert.equal(duplicate.status, 409)
  })

  test('stock request cannot be marked received without a received purchase order', async () => {
    const createRes = await api('/operations/stock-requests', 'POST', { medicine: med._id, requestedQuantity: 25, reason: 'Low ward stock' }, pharmCookie)
    assert.equal(createRes.status, 201)
    const reqId = createRes.data.item._id

    const po = await PurchaseOrder.create({
      hospital: hosp._id,
      orderNumber: `PO-P33-${Date.now()}`,
      supplier: supplier._id,
      warehouse: warehouse._id,
      items: [{ medicine: med._id, quantity: 25, receivedQuantity: 0, purchasePrice: 12 }],
      status: 'submitted',
      createdBy: invUser._id,
    })

    const orderedRes = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'ordered', purchaseOrder: po._id }, invCookie)
    assert.equal(orderedRes.status, 200)

    const prematurelyReceived = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'received' }, invCookie)
    assert.equal(prematurelyReceived.status, 409)

    await PurchaseOrder.updateOne({ _id: po._id }, { $set: { status: 'received', 'items.0.receivedQuantity': 25 } })

    const receivedRes = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'received' }, invCookie)
    assert.equal(receivedRes.status, 200)
    assert.equal(receivedRes.data.item.status, 'received')
  })
})

