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

describe('Phase 34 strict reconciliation evidence & stock request partial/full fulfilment', () => {
  let server, baseUrl
  let hosp, acctUser, invUser, pharmUser, patient
  let acctCookie, invCookie, pharmCookie
  let medA, medB, supplier, warehouse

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
    const hash = await User.hashPassword('Phase34Test@123')
    hosp = await Hospital.create({ name: `P34 Hospital ${stamp}`, code: `P34-${stamp}`, slug: `p34-${stamp}`, qrSlug: `p34-${stamp}`, isActive: true })
    const dept = await Department.create({ hospital: hosp._id, name: 'General', code: `GEN-${stamp}`, slug: `general-${stamp}` })
    acctUser = await User.create({ name: 'P34 Accountant', email: `acct-${stamp}@p34.test`, password: hash, role: 'accountant', hospital: hosp._id, employeeId: `EMP34-A-${stamp}`, customPermissions: ['accounts:view', 'accounts:manage'] })
    invUser = await User.create({ name: 'P34 Inventory', email: `inv-${stamp}@p34.test`, password: hash, role: 'inventory_manager', hospital: hosp._id, employeeId: `EMP34-I-${stamp}`, customPermissions: ['inventory:view', 'inventory:manage', 'purchase:manage'] })
    pharmUser = await User.create({ name: 'P34 Pharmacist', email: `pharm-${stamp}@p34.test`, password: hash, role: 'pharmacist', hospital: hosp._id, employeeId: `EMP34-P-${stamp}`, customPermissions: ['pharmacy:view', 'pharmacy:dispense'] })
    acctCookie = cookieFor(acctUser)
    invCookie = cookieFor(invUser)
    pharmCookie = cookieFor(pharmUser)

    patient = await Patient.create({ hospital: hosp._id, patientId: `HMS-2026-94${String(Date.now()).slice(-4)}`, fullName: 'P34 Synthetic Patient', age: 32, gender: 'male', mobile: '9876543211', department: dept._id })
    medA = await Medicine.create({ hospital: hosp._id, code: `MED34A-${stamp}`, name: 'Azithromycin 500mg', unit: 'tablet', reorderLevel: 10, isActive: true })
    medB = await Medicine.create({ hospital: hosp._id, code: `MED34B-${stamp}`, name: 'Cetirizine 10mg', unit: 'tablet', reorderLevel: 10, isActive: true })
    supplier = await Supplier.create({ hospital: hosp._id, name: `Supplier34 ${stamp}`, code: `SUP34-${stamp}`, isActive: true })
    warehouse = await Warehouse.create({ hospital: hosp._id, name: `Store34 ${stamp}`, code: `WH34-${stamp}`, isActive: true })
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

  test('refunded reconciliation rejects pending/approved/processing/failed/partial refunds and succeeds only on full processed refund', async () => {
    const payId = `PAY-P34-${Date.now()}`
    const payment = await Payment.create({
      hospital: hosp._id,
      patient: patient._id,
      paymentId: payId,
      serviceType: 'appointment',
      serviceReference: new mongoose.Types.ObjectId(),
      description: 'Phase 34 strict refund test',
      amountPaise: 50000,
      status: 'captured',
      timeline: [{ status: 'reconciliation_exception', source: 'gateway', note: 'Duplicate capture' }],
    })

    for (const st of ['requested', 'approved', 'processing', 'rejected', 'failed']) {
      await Refund.create({
        hospital: hosp._id,
        payment: payment._id,
        patient: patient._id,
        refundId: `REF-${st}-${Date.now()}`,
        amountPaise: 50000,
        reason: `Test ${st}`,
        status: st,
        requestedBy: acctUser._id,
      })
      const res = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution: 'refunded', note: `Attempt with ${st}` }, acctCookie)
      assert.equal(res.status, 409, `Expected 409 for ${st} refund`)
    }

    // Partial processed refund (20000 of 50000)
    await Refund.create({
      hospital: hosp._id,
      payment: payment._id,
      patient: patient._id,
      refundId: `REF-PART1-${Date.now()}`,
      amountPaise: 20000,
      reason: 'Partial refund 1',
      status: 'processed',
      requestedBy: acctUser._id,
    })

    const listPartial = await api('/accounts/reconciliation/exceptions', 'GET', undefined, acctCookie)
    const itemPartial = listPartial.data.data.exceptions.find((e) => e.paymentId === payId)
    assert.equal(itemPartial.resolutionState, 'partially_resolved')
    assert.equal(itemPartial.unresolvedAmountPaise, 30000)

    const partialAttempt = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution: 'refunded', note: 'Partial attempt' }, acctCookie)
    assert.equal(partialAttempt.status, 409)

    // Remaining processed refund (30000 -> 50000 total)
    await Refund.create({
      hospital: hosp._id,
      payment: payment._id,
      patient: patient._id,
      refundId: `REF-PART2-${Date.now()}`,
      amountPaise: 30000,
      reason: 'Partial refund 2',
      status: 'processed',
      requestedBy: acctUser._id,
    })

    const fullResolve = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution: 'refunded', note: 'Full processed refund verified' }, acctCookie)
    assert.equal(fullResolve.status, 200)

    const duplicateResolve = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution: 'refunded', note: 'Duplicate' }, acctCookie)
    assert.equal(duplicateResolve.status, 409)
  })

  test('credited reconciliation rejects insufficient credit ledger entry and succeeds when credit covers full amount', async () => {
    const payId = `PAY-P34-CR-${Date.now()}`
    const payment = await Payment.create({
      hospital: hosp._id,
      patient: patient._id,
      paymentId: payId,
      serviceType: 'test_booking',
      serviceReference: new mongoose.Types.ObjectId(),
      description: 'Phase 34 credit test',
      amountPaise: 50000,
      status: 'captured',
      timeline: [{ status: 'reconciliation_exception', source: 'gateway', note: 'Overcharge' }],
    })

    await LedgerEntry.create({
      hospital: hosp._id,
      entryId: `LED-P34-1-${Date.now()}`,
      entryType: 'adjustment',
      referenceId: new mongoose.Types.ObjectId(),
      originalTransactionReference: payId,
      creditPaise: 10000,
      amountPaise: 10000,
      description: 'Partial credit 100 INR',
      createdBy: acctUser._id,
    })

    const insuf = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution: 'credited', note: 'Insufficient credit' }, acctCookie)
    assert.equal(insuf.status, 409)

    await LedgerEntry.create({
      hospital: hosp._id,
      entryId: `LED-P34-2-${Date.now()}`,
      entryType: 'refund_issued',
      referenceId: payment._id,
      originalTransactionReference: payId,
      creditPaise: 40000,
      amountPaise: 40000,
      description: 'Remaining credit 400 INR',
      createdBy: acctUser._id,
    })

    const ok = await api(`/accounts/reconciliation/exceptions/${payId}/resolve`, 'POST', { resolution: 'credited', note: 'Full credit ledger entries verified' }, acctCookie)
    assert.equal(ok.status, 200)
  })

  test('stock request tracks partial vs full PO fulfilment and prevents unrelated PO or duplicate stock allocation', async () => {
    const createRes = await api('/operations/stock-requests', 'POST', { medicine: medA._id, requestedQuantity: 100, reason: 'Ward replenishment' }, pharmCookie)
    assert.equal(createRes.status, 201)
    const reqId = createRes.data.item._id

    const unrelatedPo = await PurchaseOrder.create({
      hospital: hosp._id,
      orderNumber: `PO-UNREL-${Date.now()}`,
      supplier: supplier._id,
      warehouse: warehouse._id,
      items: [{ medicine: medB._id, quantity: 100, receivedQuantity: 100, purchasePrice: 10 }],
      status: 'received',
      createdBy: invUser._id,
    })

    const badLink = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'ordered', purchaseOrder: unrelatedPo._id }, invCookie)
    assert.equal(badLink.status, 409)

    const validPo = await PurchaseOrder.create({
      hospital: hosp._id,
      orderNumber: `PO-34-${Date.now()}`,
      supplier: supplier._id,
      warehouse: warehouse._id,
      items: [{ medicine: medA._id, quantity: 100, receivedQuantity: 40, purchasePrice: 15 }],
      status: 'partially_received',
      createdBy: invUser._id,
    })

    const ordered = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'ordered', purchaseOrder: validPo._id }, invCookie)
    assert.equal(ordered.status, 200)

    // Cannot mark fully received with only 40/100 received
    const prematureFull = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'received' }, invCookie)
    assert.equal(prematureFull.status, 409)

    // Sync partial fulfilment -> 40 received, 60 remaining
    const partial = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'partially_fulfilled' }, invCookie)
    assert.equal(partial.status, 200)
    assert.equal(partial.data.item.status, 'partially_fulfilled')
    assert.equal(partial.data.item.receivedQuantity, 40)

    const listRes = await api('/operations/stock-requests', 'GET', undefined, invCookie)
    const listed = listRes.data.items.find((r) => String(r._id) === String(reqId))
    assert.equal(listed.remainingQuantity, 60)

    // Another request cannot double-allocate the same 40 received units on validPo
    const secondReq = await StockRequest.create({
      hospital: hosp._id,
      requestNumber: `REQ-DUP-${Date.now()}`,
      medicine: medA._id,
      requestedQuantity: 40,
      status: 'ordered',
      purchaseOrder: validPo._id,
      requestedBy: pharmUser._id,
    })
    const dupAlloc = await api(`/operations/stock-requests/${secondReq._id}/status`, 'PATCH', { status: 'received' }, invCookie)
    assert.equal(dupAlloc.status, 409)

    // Receive remaining 60 units on validPo -> full fulfilment succeeds
    await PurchaseOrder.updateOne({ _id: validPo._id }, { $set: { status: 'received', 'items.0.receivedQuantity': 100 } })
    const full = await api(`/operations/stock-requests/${reqId}/status`, 'PATCH', { status: 'received' }, invCookie)
    assert.equal(full.status, 200)
    assert.equal(full.data.item.status, 'received')
    assert.equal(full.data.item.receivedQuantity, 100)
  })
})

