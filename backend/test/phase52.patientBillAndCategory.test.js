require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Doctor = require('../src/models/Doctor')
const Appointment = require('../src/models/Appointment')
const PatientBill = require('../src/models/PatientBill')
const Payment = require('../src/models/Payment')
const Invoice = require('../src/models/Invoice')
const Refund = require('../src/models/Refund')
const LedgerEntry = require('../src/models/LedgerEntry')
const AuditLog = require('../src/models/AuditLog')

describe('Phase 52 Patient Bill Creation, Arrival Source & Billing Category', { concurrency: 1 }, () => {
  let hospital, otherHospital, adminUser, accountantUser, otherAdminUser
  let patient, dept, doctor, appointment, server, base, prefix
  const secret = process.env.JWT_SECRET
  const cookie = process.env.COOKIE_NAME || 'hms_token'

  function token(sub) {
    return jwt.sign({ sub }, process.env.JWT_SECRET, {
      expiresIn: '1h',
      issuer: 'careflow-hms',
      audience: 'careflow-users',
    })
  }

  async function call(path, { as = adminUser, method = 'GET', body, headers = {} } = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: 'http://localhost:5173',
        Cookie: `${cookie}=${token(as._id)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    let data = {}
    const ct = response.headers.get('content-type') || ''
    if (ct.includes('application/json')) {
      try {
        data = await response.json()
      } catch {
        data = {}
      }
    }
    return { response, data }
  }

  before(async () => {
    const target = resolveTestTarget(process.env)
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'phase52-isolated-test-secret-value-1234567890'
    await connectDatabase()
    await verifyConnectedTestDatabase(mongoose.connection, target)

    prefix = `P52-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    hospital = await Hospital.create({ name: `${prefix} Hospital`, code: `${prefix}-A` })
    otherHospital = await Hospital.create({ name: `${prefix} Other`, code: `${prefix}-B` })

    const pw = await User.hashPassword('Synthetic-Test-Password-123')
    adminUser = await User.create({
      name: 'P52 Admin',
      email: `${prefix.toLowerCase()}-admin@example.test`,
      password: pw,
      role: 'hospital_admin',
      hospital: hospital._id,
    })
    accountantUser = await User.create({
      name: 'P52 Accountant',
      email: `${prefix.toLowerCase()}-acct@example.test`,
      password: pw,
      role: 'accountant',
      hospital: hospital._id,
      customPermissions: ['accounts:view', 'accounts:create'],
    })
    otherAdminUser = await User.create({
      name: 'P52 Other Admin',
      email: `${prefix.toLowerCase()}-other@example.test`,
      password: pw,
      role: 'hospital_admin',
      hospital: otherHospital._id,
    })

    dept = await mongoose.model('Department').create({
      hospital: hospital._id,
      name: 'General Medicine',
      slug: `gen-med-${Date.now()}`,
    })
    doctor = await Doctor.create({
      hospital: hospital._id,
      department: dept._id,
      doctorId: `${prefix}-DOC`,
      fullName: 'Dr. Synthetic P52',
      qualification: 'MBBS',
      specialization: 'General Medicine',
      experience: 5,
      mobile: '9880001122',
      consultationFees: 500,
    })

    await Promise.all([
      Patient.init(),
      Appointment.init(),
      PatientBill.init(),
      Payment.init(),
      Invoice.init(),
      Refund.init(),
      LedgerEntry.init(),
    ])

    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (hospital) {
      const hIds = [hospital._id, otherHospital?._id].filter(Boolean)
      await Promise.all([
        LedgerEntry.deleteMany({ hospital: { $in: hIds } }),
        Refund.deleteMany({ hospital: { $in: hIds } }),
        Invoice.deleteMany({ hospital: { $in: hIds } }),
        Payment.deleteMany({ hospital: { $in: hIds } }),
        PatientBill.deleteMany({ hospital: { $in: hIds } }),
        Appointment.deleteMany({ hospital: { $in: hIds } }),
        AuditLog.deleteMany({ hospital: { $in: hIds } }),
        Doctor.deleteMany({ hospital: { $in: hIds } }),
        mongoose.model('Department').deleteMany({ hospital: { $in: hIds } }),
        Patient.deleteMany({ hospital: { $in: hIds } }),
        User.deleteMany({ _id: { $in: [adminUser?._id, accountantUser?._id, otherAdminUser?._id].filter(Boolean) } }),
        Hospital.deleteMany({ _id: { $in: hIds } }),
      ])
    }
    if (secret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = secret
    await mongoose.disconnect()
  })

  test('1. Patient registration persists structured arrivalSource and billingCategory', async () => {
    const { response, data } = await call('/patients', {
      method: 'POST',
      body: {
        fullName: 'P52 Arrival Patient',
        gender: 'female',
        age: 34,
        mobile: '9887766554',
        visitType: 'general_illness',
        arrivalSource: 'doctor_referral',
        arrivalSourceDetails: 'Referred by Dr. Mehta Clinic',
        billingCategory: 'health_insurance',
        billingInsurance: {
          providerName: 'Star Health',
          policyNumber: 'POL-52001',
          claimStatus: 'pre_auth_pending',
        },
      },
    })
    assert.equal(response.status, 201)
    patient = data.data.patient
    assert.equal(patient.arrivalSource, 'doctor_referral')
    assert.equal(patient.arrivalSourceDetails, 'Referred by Dr. Mehta Clinic')
    assert.equal(patient.billingCategory, 'health_insurance')
    assert.equal(patient.billingInsurance?.providerName, 'Star Health')

    appointment = await Appointment.create({
      hospital: hospital._id,
      patient: patient._id,
      doctor: doctor._id,
      department: dept._id,
      tokenNumber: 1,
      appointmentId: `${prefix}-APT-1`,
      appointmentDate: new Date(),
      slotStart: '10:00',
      slotEnd: '10:15',
      bookingStatus: 'confirmed',
      arrivalSource: patient.arrivalSource,
      billingCategory: patient.billingCategory,
    })
  })

  test('2. Non-manager cannot apply discount on PatientBill creation', async () => {
    const { response } = await call('/accounts/bills', {
      as: accountantUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        visitType: 'opd',
        lineItems: [{ description: 'OPD Consultation', quantity: 1, unitRatePaise: 50000 }],
        discountPaise: 5000,
      },
    })
    assert.equal(response.status, 403)
  })

  let createdBillId, createdBillNumber
  test('3. Create PatientBill with server-authoritative totals, insurance separation & duplicate encounter block', async () => {
    const { response, data } = await call('/accounts/bills', {
      as: adminUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        encounterType: 'opd_appointment',
        encounterId: String(appointment._id),
        encounterRef: appointment.appointmentId,
        visitType: 'opd',
        arrivalSource: 'doctor_referral',
        arrivalSourceDetails: 'Dr. Mehta',
        billingCategory: 'tpa_cashless',
        insuranceDetails: {
          providerName: 'MediAssist TPA',
          policyNumber: 'MA-9988',
          claimStatus: 'approved',
          approvedCoveragePaise: 100000,
        },
        lineItems: [
          { description: 'Specialist Consultation', quantity: 1, unitRatePaise: 100000 },
          { description: 'ECG & Vitals', quantity: 2, unitRatePaise: 25000 },
        ],
        discountPaise: 10000,
        discountReason: 'Senior citizen concession',
        taxRatePercent: 5,
        notes: 'TPA pre-auth attached',
      },
    })
    assert.equal(response.status, 201)
    const bill = data.data.bill
    createdBillId = bill._id
    createdBillNumber = bill.billNumber
    // Subtotal = 100000 + 50000 = 150000; Discount = 10000; Taxable = 140000; Tax 5% = 7000; Total = 147000
    assert.equal(bill.subtotalPaise, 150000)
    assert.equal(bill.discountPaise, 10000)
    assert.equal(bill.taxPaise, 7000)
    assert.equal(bill.totalPaise, 147000)
    // Insurance coverage must NOT be counted as received payment
    assert.equal(bill.amountPaidPaise, 0)
    assert.equal(bill.balancePaise, 147000)
    assert.equal(bill.insurerReceivablePaise, 100000)
    assert.equal(bill.patientResponsibilityPaise, 47000)
    assert.equal(bill.paymentStatus, 'unpaid')

    // Duplicate encounter billing must be blocked with 409
    const dup = await call('/accounts/bills', {
      as: adminUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        encounterType: 'opd_appointment',
        encounterId: String(appointment._id),
        lineItems: [{ description: 'Duplicate Consultation', quantity: 1, unitRatePaise: 50000 }],
      },
    })
    assert.equal(dup.response.status, 409)
  })

  test('4. Outstanding bills filter, bill detail, PDF download & tenant isolation', async () => {
    const listRes = await call('/accounts/outstanding?billingCategory=tpa_cashless')
    assert.equal(listRes.response.status, 200)
    const found = listRes.data.data.bills.find((b) => String(b.billId) === String(createdBillId))
    assert.ok(found, 'Created bill must appear in outstanding bills')
    assert.equal(found.billingCategory, 'tpa_cashless')
    assert.equal(found.balancePaise, 147000)

    const pdfRes = await fetch(`${base}/accounts/bills/${createdBillId}.pdf`, {
      headers: {
        Origin: 'http://localhost:5173',
        Cookie: `${cookie}=${token(adminUser._id)}`,
      },
    })
    assert.equal(pdfRes.status, 200)
    assert.ok((pdfRes.headers.get('content-type') || '').includes('application/pdf'))

    const crossRes = await call(`/accounts/bills/${createdBillId}`, { as: otherAdminUser })
    assert.equal(crossRes.response.status, 404)
  })

  let capturedPaymentId
  test('5. Partial offline payment updates PatientBill balance, creates Invoice & LedgerEntry, and Refund restores balance', async () => {
    const payRes = await call('/accounts/offline-payments', {
      as: accountantUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        serviceType: 'patient_bill',
        serviceReference: createdBillNumber,
        amountPaise: 47000,
        paymentMethod: 'upi',
        referenceNumber: `UTR-${prefix}`,
      },
    })
    assert.equal(payRes.response.status, 201)
    capturedPaymentId = payRes.data.data.payment._id

    const billAfterPay = await PatientBill.findById(createdBillId).lean()
    assert.equal(billAfterPay.amountPaidPaise, 47000)
    assert.equal(billAfterPay.balancePaise, 100000)
    assert.equal(billAfterPay.paymentStatus, 'partially_paid')

    const ledgerPay = await LedgerEntry.findOne({ referenceId: capturedPaymentId, entryType: 'payment_received' }).lean()
    assert.ok(ledgerPay, 'Payment ledger entry must exist')
    assert.equal(ledgerPay.creditPaise, 47000)

    // Request and approve partial refund of ₹200
    const reqRefund = await call('/accounts/refunds', {
      as: adminUser,
      method: 'POST',
      body: {
        paymentId: capturedPaymentId,
        amountPaise: 20000,
        reason: 'Overpayment adjustment',
      },
    })
    assert.equal(reqRefund.response.status, 201)
    const refundId = reqRefund.data.data.refund._id

    const appRefund = await call(`/accounts/refunds/${refundId}/approve`, {
      as: adminUser,
      method: 'POST',
      body: {},
    })
    assert.equal(appRefund.response.status, 200)

    const billAfterRefund = await PatientBill.findById(createdBillId).lean()
    assert.equal(billAfterRefund.amountPaidPaise, 27000)
    assert.equal(billAfterRefund.balancePaise, 120000)
    assert.equal(billAfterRefund.paymentStatus, 'partially_paid')
  })

  test('6. INR 1,000 split bill (INR 700 insurer / INR 300 patient): payer-specific payments, overpayment rejection, concurrency, idempotency & refund reconciliation', async () => {
    const splitRes = await call('/accounts/bills', {
      as: adminUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        visitType: 'opd',
        billingCategory: 'health_insurance',
        insuranceDetails: {
          providerName: 'HDFC Ergo',
          policyNumber: 'HE-1000',
          claimStatus: 'approved',
          approvedCoveragePaise: 70000,
        },
        lineItems: [{ description: 'Procedure & Consultation', quantity: 1, unitRatePaise: 100000 }],
      },
    })
    assert.equal(splitRes.response.status, 201)
    const splitBill = splitRes.data.data.bill
    assert.equal(splitBill.totalPaise, 100000)
    assert.equal(splitBill.insurerReceivablePaise, 70000)
    assert.equal(splitBill.patientResponsibilityPaise, 30000)
    assert.equal(splitBill.patientBalancePaise, 30000)
    assert.equal(splitBill.insurerBalancePaise, 70000)

    // Reject patient overpayment (₹400 > ₹300 patient share)
    const overPat = await call('/accounts/offline-payments', {
      as: accountantUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        serviceType: 'patient_bill',
        serviceReference: splitBill.billNumber,
        amountPaise: 40000,
        paymentMethod: 'cash',
        payerCategory: 'patient_attendant',
      },
    })
    assert.equal(overPat.response.status, 400)

    // Pay exact ₹300 patient share
    const idemKey = `idem-pat-${prefix}`
    const patPay = await call('/accounts/offline-payments', {
      as: accountantUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        serviceType: 'patient_bill',
        serviceReference: splitBill.billNumber,
        amountPaise: 30000,
        paymentMethod: 'upi',
        payerCategory: 'patient_attendant',
        referenceNumber: `PAT-UTR-${prefix}`,
        idempotencyKey: idemKey,
      },
    })
    assert.equal(patPay.response.status, 201)

    // Duplicate idempotencyKey rejected with 409
    const dupIdem = await call('/accounts/offline-payments', {
      as: accountantUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        serviceType: 'patient_bill',
        serviceReference: splitBill.billNumber,
        amountPaise: 30000,
        paymentMethod: 'upi',
        payerCategory: 'patient_attendant',
        referenceNumber: `PAT-UTR-DUP-${prefix}`,
        idempotencyKey: idemKey,
      },
    })
    assert.equal(dupIdem.response.status, 409)

    const afterPat = await PatientBill.findById(splitBill._id).lean()
    assert.equal(afterPat.patientPaidPaise, 30000)
    assert.equal(afterPat.patientBalancePaise, 0)
    assert.equal(afterPat.insurerPaidPaise, 0)
    assert.equal(afterPat.insurerBalancePaise, 70000)
    assert.equal(afterPat.balancePaise, 70000)
    assert.equal(afterPat.paymentStatus, 'partially_paid')

    // Insurer settlement without evidence note rejected (400)
    const missingEv = await call('/accounts/offline-payments', {
      as: accountantUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        serviceType: 'patient_bill',
        serviceReference: splitBill.billNumber,
        amountPaise: 30000,
        paymentMethod: 'bank_transfer',
        payerCategory: 'insurance_tpa',
        referenceNumber: `INS-NEFT-1-${prefix}`,
      },
    })
    assert.equal(missingEv.response.status, 400)

    // Partial insurer settlement ₹300, then concurrent ₹400 settlements -> only 1 succeeds
    const insPart = await call('/accounts/offline-payments', {
      as: accountantUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        serviceType: 'patient_bill',
        serviceReference: splitBill.billNumber,
        amountPaise: 30000,
        paymentMethod: 'bank_transfer',
        payerCategory: 'insurance_tpa',
        payerName: 'HDFC Ergo',
        referenceNumber: `INS-NEFT-P1-${prefix}`,
        evidenceNote: 'TPA Batch #1',
      },
    })
    assert.equal(insPart.response.status, 201)

    const [c1, c2] = await Promise.all([
      call('/accounts/offline-payments', {
        as: accountantUser,
        method: 'POST',
        body: {
          patientId: patient._id,
          serviceType: 'patient_bill',
          serviceReference: splitBill.billNumber,
          amountPaise: 40000,
          paymentMethod: 'bank_transfer',
          payerCategory: 'insurance_tpa',
          payerName: 'HDFC Ergo',
          referenceNumber: `INS-NEFT-C1-${prefix}`,
          evidenceNote: 'TPA Batch #2A',
        },
      }),
      call('/accounts/offline-payments', {
        as: accountantUser,
        method: 'POST',
        body: {
          patientId: patient._id,
          serviceType: 'patient_bill',
          serviceReference: splitBill.billNumber,
          amountPaise: 40000,
          paymentMethod: 'bank_transfer',
          payerCategory: 'insurance_tpa',
          payerName: 'HDFC Ergo',
          referenceNumber: `INS-NEFT-C2-${prefix}`,
          evidenceNote: 'TPA Batch #2B',
        },
      }),
    ])
    const statuses = [c1.response.status, c2.response.status].sort()
    assert.equal(statuses[0], 201)
    assert.ok([400, 409].includes(statuses[1]), `Expected 400/409 for concurrent excess settlement, got ${statuses[1]}`)

    const paidBill = await PatientBill.findById(splitBill._id).lean()
    assert.equal(paidBill.amountPaidPaise, 100000)
    assert.equal(paidBill.patientPaidPaise, 30000)
    assert.equal(paidBill.insurerPaidPaise, 70000)
    assert.equal(paidBill.balancePaise, 0)
    assert.equal(paidBill.patientBalancePaise, 0)
    assert.equal(paidBill.insurerBalancePaise, 0)
    assert.equal(paidBill.paymentStatus, 'paid')

    // Refund ₹100 on insurer payment restores insurerBalancePaise to 10000 (not patientBalancePaise)
    const refReq = await call('/accounts/refunds', {
      as: adminUser,
      method: 'POST',
      body: {
        paymentId: insPart.data.data.payment._id,
        amountPaise: 10000,
        reason: 'TPA clawback adjustment',
      },
    })
    assert.equal(refReq.response.status, 201)
    const refApp = await call(`/accounts/refunds/${refReq.data.data.refund._id}/approve`, {
      as: adminUser,
      method: 'POST',
      body: {},
    })
    assert.equal(refApp.response.status, 200)

    const afterInsRefund = await PatientBill.findById(splitBill._id).lean()
    assert.equal(afterInsRefund.patientBalancePaise, 0)
    assert.equal(afterInsRefund.insurerBalancePaise, 10000)
    assert.equal(afterInsRefund.balancePaise, 10000)
    assert.equal(afterInsRefund.paymentStatus, 'partially_paid')

    // Phase 52C: Pay remaining ₹100 insurer balance -> fully paid bill remains accessible in /bills, /transactions, /invoices, and consolidated PDF
    const finalIns = await call('/accounts/offline-payments', {
      as: accountantUser,
      method: 'POST',
      body: {
        patientId: patient._id,
        serviceType: 'patient_bill',
        serviceReference: splitBill.billNumber,
        amountPaise: 10000,
        paymentMethod: 'bank_transfer',
        payerCategory: 'insurance_tpa',
        payerName: 'HDFC Ergo',
        referenceNumber: `INS-NEFT-FINAL-${prefix}`,
        evidenceNote: 'Final TPA Settlement',
      },
    })
    assert.equal(finalIns.response.status, 201)

    const billsHist = await call(`/accounts/bills?paymentStatus=paid&search=${encodeURIComponent(splitBill.billNumber)}`)
    assert.equal(billsHist.response.status, 200)
    assert.equal(billsHist.data.data.bills.length, 1)
    assert.equal(billsHist.data.data.bills[0].paymentStatus, 'paid')
    assert.equal(billsHist.data.data.bills[0].balancePaise, 0)

    const txRes = await call(`/accounts/transactions?payerCategory=insurance_tpa&search=${encodeURIComponent(splitBill.billNumber)}`)
    assert.equal(txRes.response.status, 200)
    const capturedTxs = txRes.data.data.transactions.filter((t) => ['captured', 'partially_refunded', 'refunded'].includes(t.status))
    assert.ok(capturedTxs.length >= 2)
    assert.ok(capturedTxs.every((t) => t.billNumber === splitBill.billNumber && t.invoiceNumber))

    const invRes = await call(`/accounts/invoices?payerCategory=patient_attendant&search=${encodeURIComponent(splitBill.billNumber)}`)
    assert.equal(invRes.response.status, 200)
    assert.equal(invRes.data.data.invoices.length, 1)
    assert.equal(invRes.data.data.invoices[0].billNumber, splitBill.billNumber)
    assert.equal(invRes.data.data.invoices[0].payerCategory, 'patient_attendant')

    const pdfRes = await fetch(`${base}/accounts/bills/${splitBill._id}.pdf`, {
      headers: { Origin: 'http://localhost:5173', Cookie: `${cookie}=${token(adminUser._id)}` },
    })
    assert.equal(pdfRes.status, 200)
    assert.ok((pdfRes.headers.get('content-type') || '').includes('application/pdf'))

    // Tenant isolation on /accounts/bills
    const otherBills = await call(`/accounts/bills?search=${encodeURIComponent(splitBill.billNumber)}`, { as: otherAdminUser })
    assert.equal(otherBills.response.status, 200)
    assert.equal(otherBills.data.data.bills.length, 0)
  })
})
