const crypto = require('node:crypto')
const mongoose = require('mongoose')
const Payment = require('../models/Payment')
const LedgerEntry = require('../models/LedgerEntry')
const Appointment = require('../models/Appointment')
const TestBooking = require('../models/TestBooking')
const Admission = require('../models/Admission')
const Revisit = require('../models/Revisit')
const DischargeRequest = require('../models/DischargeRequest')
const { DispensingEvent } = require('../models/Operations')
const { RadiologyRequest } = require('../models/Radiology')
const { SurgeryCase } = require('../models/OperationTheatre')
const { BloodBankRequest } = require('../models/BloodBank')
const PatientBill = require('../models/PatientBill')
const Invoice = require('../models/Invoice')
const Patient = require('../models/Patient')
const Hospital = require('../models/Hospital')
const Refund = require('../models/Refund')
const { nextCounter } = require('./sequence')
const { notifyEvent } = require('./notifications')
const { notifyStaff } = require('./staffNotifications')

const models = { appointment: Appointment, test_booking: TestBooking, admission: Admission, revisit: Revisit, discharge: DischargeRequest, pharmacy_sale: DispensingEvent, radiology: RadiologyRequest, surgery: SurgeryCase, blood_bank: BloodBankRequest, patient_bill: PatientBill }
function paise(amount) { if (!Number.isFinite(amount) || amount < 0) throw new Error('Invalid service amount'); const value = Math.round(amount * 100); if (!Number.isSafeInteger(value)) throw new Error('Service amount exceeds supported range'); return value }
const INSURER_PAYER_CATEGORIES = new Set(['insurance_tpa', 'government_scheme', 'corporate_employer', 'charity_sponsor'])

function computeBillBreakdown(bill) {
  const totalPaise = Math.max(0, Number(bill?.totalPaise || 0))
  const insurerResponsibilityPaise = Math.min(totalPaise, Math.max(0, Number(bill?.insurerReceivablePaise || 0)))
  const patientResponsibilityPaise = bill?.patientResponsibilityPaise !== undefined
    ? Math.max(0, Number(bill.patientResponsibilityPaise))
    : Math.max(0, totalPaise - insurerResponsibilityPaise)
  const amountPaidPaise = Math.max(0, Number(bill?.amountPaidPaise || 0))
  const patientPaidPaise = Math.max(0, Number(bill?.patientPaidPaise || 0))
  const insurerPaidPaise = Math.max(0, Number(bill?.insurerPaidPaise || 0))
  const totalBalancePaise = bill?.balancePaise !== undefined
    ? Math.max(0, Number(bill.balancePaise))
    : Math.max(0, totalPaise - amountPaidPaise)
  const patientBalancePaise = Math.min(totalBalancePaise, Math.max(0, patientResponsibilityPaise - patientPaidPaise))
  const insurerBalancePaise = Math.min(totalBalancePaise, Math.max(0, insurerResponsibilityPaise - insurerPaidPaise))
  return {
    totalPaise,
    patientResponsibilityPaise,
    insurerResponsibilityPaise,
    amountPaidPaise,
    patientPaidPaise,
    insurerPaidPaise,
    totalBalancePaise,
    patientBalancePaise,
    insurerBalancePaise,
  }
}

async function reconcilePatientBill(pb, session) {
  const pays = await Payment.find({
    hospital: pb.hospital,
    serviceType: 'patient_bill',
    serviceReference: pb._id,
    status: { $in: ['captured', 'partially_refunded', 'refunded'] },
  }).select('amountPaise refundPaise payerCategory').session(session).lean()

  let patientPaid = 0
  let insurerPaid = 0
  let totalPaid = 0
  for (const p of pays) {
    const net = Math.max(0, Number(p.amountPaise || 0) - Number(p.refundPaise || 0))
    totalPaid += net
    if (INSURER_PAYER_CATEGORIES.has(p.payerCategory)) insurerPaid += net
    else if (p.payerCategory) patientPaid += net
  }

  const totalPaise = Math.max(0, Number(pb.totalPaise || 0))
  const insurerResp = Math.min(totalPaise, Math.max(0, Number(pb.insurerReceivablePaise || 0)))
  const patientResp = pb.patientResponsibilityPaise !== undefined
    ? Math.max(0, Number(pb.patientResponsibilityPaise))
    : Math.max(0, totalPaise - insurerResp)

  pb.amountPaidPaise = totalPaid
  pb.patientPaidPaise = patientPaid
  pb.insurerPaidPaise = insurerPaid
  pb.balancePaise = Math.max(0, totalPaise - totalPaid)
  pb.patientBalancePaise = Math.min(pb.balancePaise, Math.max(0, patientResp - patientPaid))
  pb.insurerBalancePaise = Math.min(pb.balancePaise, Math.max(0, insurerResp - insurerPaid))
  pb.paymentStatus = pb.balancePaise === 0 ? 'paid' : totalPaid > 0 ? 'partially_paid' : 'unpaid'
  return pb
}

async function quote(type, id, hospitalId, patientId, options = {}) {
  const Model = models[type]; const publicId = { appointment: 'appointmentId', test_booking: 'bookingId', admission: 'admissionId', revisit: 'revisitId', discharge: 'dischargeId', pharmacy_sale: 'receiptNumber', radiology: 'requestNumber', surgery: 'caseNumber', blood_bank: 'requestNumber', patient_bill: 'billNumber' }[type]; if (!Model || (typeof id !== 'string' || id.length > 80)) throw new Error('Unsupported service or invalid reference')
  const refQuery = mongoose.isValidObjectId(id) ? { $or: [{ _id: id }, { [publicId]: id }] } : { [publicId]: id }
  const service = await Model.findOne({ ...refQuery, hospital: hospitalId, patient: patientId })
  if (!service) throw new Error('Service was not found for this patient and hospital')
  let amount, description
  if (type === 'appointment') { const Doctor = require('../models/Doctor'); const doctor = await Doctor.findOne({ _id: service.doctor, hospital: hospitalId, isActive: true }); if (!doctor || service.bookingStatus === 'cancelled' || service.paymentStatus === 'paid') throw new Error('Appointment is not payable'); amount = service.consultationFee ?? doctor.consultationFees; description = `Consultation with ${doctor.fullName}` }
  if (type === 'test_booking') { if (['cancelled','rejected'].includes(service.bookingStatus) || service.paymentStatus === 'paid') throw new Error('Test booking is not payable'); amount = service.items.reduce((sum, item) => sum + Number(item.price), 0); description = `Medical tests (${service.bookingId})` }
  if (type === 'admission') { if (['rejected','cancelled','discharged'].includes(service.status)) throw new Error('Admission is not payable'); const Hospital = require('../models/Hospital'); const hospital = await Hospital.findById(hospitalId).select('settings.payment.admissionAdvance'); const policy = hospital?.settings?.payment?.admissionAdvance; if (!service.estimatedChargesPaise || !policy?.value) throw new Error('Admission estimate and advance policy must be configured'); const target = policy.type === 'percentage' ? Math.round(service.estimatedChargesPaise * policy.value / 100) : paise(policy.value); if (target > service.estimatedChargesPaise) throw new Error('Admission advance cannot exceed estimated charges'); amount = Math.max(0, target - service.advancePaidPaise) / 100; if (!amount) throw new Error('Admission advance is already paid'); description = `Admission advance (${service.admissionId})` }
  if (type === 'revisit') { if (service.paymentStatus === 'paid' || service.status === 'cancelled' || service.applicableFee <= 0) throw new Error('Revisit is not payable'); amount = service.applicableFee; description = `Revisit (${service.revisitId})` }
  if (type === 'discharge') {
    if (service.status === 'rejected') throw new Error('Discharge bill is not payable')
    if (service.admission) {
      const openPharmacy = await DispensingEvent.find({ hospital: hospitalId, admission: service.admission, settledByDischarge: null, paymentStatus: { $in: ['pending', 'partially_paid'] } }).select('totalAmount totalPaise returnedPaise amountPaidPaise').lean()
      const livePharmacyCharges = openPharmacy.reduce((sum, d) => {
        const tp = d.totalPaise > 0 ? d.totalPaise : paise(Number(d.totalAmount || 0))
        return sum + Math.max(0, tp - Number(d.returnedPaise || 0) - Number(d.amountPaidPaise || 0))
      }, 0) / 100
      if (livePharmacyCharges !== Number(service.billing.pharmacyCharges || 0)) {
        service.billing.pharmacyCharges = livePharmacyCharges
        service.billing.totalAmount = Math.max(0, Number(service.billing.roomCharges || 0) + Number(service.billing.testCharges || 0) + Number(service.billing.consultationCharges || 0) + livePharmacyCharges + Number(service.billing.otherCharges || 0) - Number(service.billing.discounts || 0))
        service.billing.pendingAmount = Math.max(0, service.billing.totalAmount - Number(service.billing.amountPaid || 0))
        await service.save()
      }
    }
    amount = Math.max(0, Number(service.billing.totalAmount || 0) - Number(service.billing.amountPaid || 0))
    description = `Discharge bill (${service.dischargeId})`
  }
  if (type === 'pharmacy_sale') {
    if (service.settledByDischarge) throw new Error('Pharmacy bill is settled under discharge billing')
    if (service.paymentStatus === 'paid' || service.paymentStatus === 'refunded') throw new Error('Pharmacy bill is already paid or refunded')
    const totalP = service.totalPaise > 0 ? service.totalPaise : paise(Number(service.totalAmount || 0))
    const effectiveP = Math.max(0, totalP - Number(service.returnedPaise || 0))
    const remP = Math.max(0, effectiveP - Number(service.amountPaidPaise || 0))
    amount = remP / 100
    description = `Pharmacy bill (${service.receiptNumber})`
  }
  if (type === 'radiology') {
    if (service.status === 'cancelled') throw new Error('Cancelled radiology request is not payable')
    if (service.paymentStatus === 'paid' || service.paymentStatus === 'refunded') throw new Error('Radiology request is already paid or refunded')
    const remP = Math.max(0, Number(service.chargePaise || 0) - Number(service.amountPaidPaise || 0))
    amount = remP / 100
    description = `Radiology: ${service.examinationName} (${service.requestNumber})`
  }
  if (type === 'surgery') {
    if (service.status === 'cancelled') throw new Error('Cancelled surgery case is not payable')
    if (service.paymentStatus === 'paid' || service.paymentStatus === 'refunded') throw new Error('Surgery case is already paid or refunded')
    const remP = Math.max(0, Number(service.chargePaise || 0) - Number(service.amountPaidPaise || 0))
    amount = remP / 100
    description = `Surgery: ${service.procedureName} (${service.caseNumber})`
  }
  if (type === 'blood_bank') {
    if (service.status === 'cancelled') throw new Error('Cancelled blood bank request is not payable')
    if (service.paymentStatus === 'paid' || service.paymentStatus === 'refunded') throw new Error('Blood bank request is already paid or refunded')
    const remP = Math.max(0, Number(service.chargePaise || 0) - Number(service.amountPaidPaise || 0))
    amount = remP / 100
    description = `Blood Bank Service: ${service.componentType} (${service.requestNumber})`
  }
  if (type === 'patient_bill') {
    if (service.paymentStatus === 'void' || service.paymentStatus === 'paid') throw new Error('Patient bill is already paid or void')
    const b = computeBillBreakdown(service)
    const payerCat = String(options?.payerCategory || '').trim()
    let remP = b.totalBalancePaise
    if (payerCat === 'patient_attendant') {
      remP = b.patientBalancePaise
      if (remP <= 0) throw new Error('No remaining patient responsibility on this bill')
    } else if (INSURER_PAYER_CATEGORIES.has(payerCat)) {
      remP = b.insurerBalancePaise
      if (remP <= 0) throw new Error('No remaining insurer/sponsor responsibility on this bill')
    }
    amount = remP / 100
    description = `Patient bill (${service.billNumber})`
  }
  const amountPaise = paise(amount); if (amountPaise <= 0) throw new Error('This service has no payable balance')
  return { service, amountPaise, description }
}
function currentDbName() {
  if (mongoose.connection?.name) return String(mongoose.connection.name).trim().toLowerCase()
  const rawUri = String(process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || '').trim()
  const match = rawUri.match(/\/([a-zA-Z0-9_-]+)(?:\?|$)/)
  return match ? match[1].toLowerCase() : ''
}

function isLiveEnvironmentAllowed() {
  if (process.env.NODE_ENV !== 'production') return false
  if (String(process.env.HMS_DEPLOY_ENV || '').trim().toLowerCase() !== 'production') return false
  if (String(process.env.RAZORPAY_LIVE_ENABLED || '').trim().toLowerCase() !== 'true') return false
  const approvedProdDb = String(process.env.HMS_PROD_DB_NAME || 'careflow_hms_prod').trim().toLowerCase()
  const dbName = currentDbName()
  if (!dbName || dbName !== approvedProdDb) return false
  return true
}

function maskKeyId(keyId) {
  const s = String(keyId || '').trim()
  if (!s) return 'none'
  if (s.length <= 12) return `${s.slice(0, 4)}****`
  return `${s.slice(0, 9)}****${s.slice(-4)}`
}

function resolveModeCredentials(mode, hospital = null) {
  if (mode === 'live') {
    const paymentCfg = hospital?.settings?.payment || {}
    if (paymentCfg.settlementMode === 'direct_merchant') {
      const merchantId = String(paymentCfg.merchantAccountId || '').trim()
      const envKey = merchantId.replace(/[^A-Za-z0-9_]/g, '_')
      if (!envKey) return { keyId: '', keySecret: '', webhookSecret: '', directMerchant: true, merchantAccountId: '', keySource: 'none' }
      const keyId = String(process.env[`RAZORPAY_DIRECT_${envKey}_KEY_ID`] || '').trim()
      const keySecret = String(process.env[`RAZORPAY_DIRECT_${envKey}_KEY_SECRET`] || '').trim()
      const webhookSecret = String(process.env[`RAZORPAY_DIRECT_${envKey}_WEBHOOK_SECRET`] || '').trim()
      return { keyId, keySecret, webhookSecret, directMerchant: true, merchantAccountId: merchantId, keySource: `RAZORPAY_DIRECT_${envKey}` }
    }
    const envMode = String(process.env.RAZORPAY_MODE || 'test').toLowerCase()
    const keyId = String(process.env.RAZORPAY_LIVE_KEY_ID || (envMode === 'live' ? process.env.RAZORPAY_KEY_ID : '') || '').trim()
    const keySecret = String(process.env.RAZORPAY_LIVE_KEY_SECRET || (envMode === 'live' ? process.env.RAZORPAY_KEY_SECRET : '') || '').trim()
    const webhookSecret = String(process.env.RAZORPAY_LIVE_WEBHOOK_SECRET || (envMode === 'live' ? process.env.RAZORPAY_WEBHOOK_SECRET : '') || '').trim()
    const keySource = process.env.RAZORPAY_LIVE_KEY_ID ? 'RAZORPAY_LIVE_KEY_ID' : (envMode === 'live' && process.env.RAZORPAY_KEY_ID ? 'RAZORPAY_KEY_ID' : 'none')
    return { keyId, keySecret, webhookSecret, directMerchant: false, merchantAccountId: String(paymentCfg.merchantAccountId || '').trim(), keySource }
  }
  const envMode = String(process.env.RAZORPAY_MODE || 'test').toLowerCase()
  const keyId = String(process.env.RAZORPAY_TEST_KEY_ID || (envMode === 'test' ? process.env.RAZORPAY_KEY_ID : '') || '').trim()
  const keySecret = String(process.env.RAZORPAY_TEST_KEY_SECRET || (envMode === 'test' ? process.env.RAZORPAY_KEY_SECRET : '') || '').trim()
  const webhookSecret = String(process.env.RAZORPAY_TEST_WEBHOOK_SECRET || (envMode === 'test' ? process.env.RAZORPAY_WEBHOOK_SECRET : '') || '').trim()
  const keySource = process.env.RAZORPAY_TEST_KEY_ID ? 'RAZORPAY_TEST_KEY_ID' : (envMode === 'test' && process.env.RAZORPAY_KEY_ID ? 'RAZORPAY_KEY_ID' : 'none')
  return { keyId, keySecret, webhookSecret, directMerchant: false, merchantAccountId: '', keySource }
}

function resolveGatewayConfig(hospital = null) {
  const paymentCfg = hospital?.settings?.payment || {}
  const envMode = String(process.env.RAZORPAY_MODE || 'test').toLowerCase()
  const requestedMode = hospital ? (paymentCfg.mode === 'live' ? 'live' : 'test') : (envMode === 'live' ? 'live' : 'test')

  if (requestedMode === 'live') {
    if (!isLiveEnvironmentAllowed()) {
      return { configured: false, mode: 'live', reason: 'Razorpay Live Mode is disabled in this environment' }
    }
    if (hospital) {
      if (!paymentCfg.liveApproved) {
        return { configured: false, mode: 'live', reason: 'Hospital is not approved for Razorpay Live Mode' }
      }
      if (!['linked_account_route', 'direct_merchant'].includes(paymentCfg.settlementMode) || !String(paymentCfg.merchantAccountId || '').trim()) {
        return { configured: false, mode: 'live', reason: 'Hospital merchant account and settlement routing are not configured' }
      }
    }
    const { keyId, keySecret, webhookSecret, directMerchant } = resolveModeCredentials('live', hospital)
    if (!keyId.startsWith('rzp_live_') || !keySecret || (directMerchant && !webhookSecret)) {
      return {
        configured: false,
        mode: 'live',
        reason: directMerchant
          ? 'Direct merchant Razorpay live credentials for this hospital are not configured on the server'
          : 'Razorpay live credentials are not configured or have an invalid key prefix',
      }
    }
    return {
      configured: true,
      mode: 'live',
      keyId,
      keySecret,
      webhookSecret,
      settlementMode: paymentCfg.settlementMode || 'unconfigured',
      merchantAccountId: String(paymentCfg.merchantAccountId || '').trim(),
      platformFeePercent: Number(paymentCfg.platformFeePercent || 0),
    }
  }

  if (envMode !== 'test' && !hospital) {
    return { configured: false, mode: 'test', reason: 'Razorpay test mode is not active' }
  }
  const { keyId, keySecret, webhookSecret } = resolveModeCredentials('test')
  if (!keyId.startsWith('rzp_test_') || !keySecret) {
    return { configured: false, mode: 'test', reason: 'Razorpay test credentials are not configured or have an invalid key prefix' }
  }
  return {
    configured: true,
    mode: 'test',
    keyId,
    keySecret,
    webhookSecret,
    settlementMode: paymentCfg.settlementMode || 'unconfigured',
    merchantAccountId: String(paymentCfg.merchantAccountId || '').trim(),
    platformFeePercent: Number(paymentCfg.platformFeePercent || 0),
  }
}

function gatewayConfigured(hospital = null) {
  return resolveGatewayConfig(hospital).configured
}

async function createGatewayOrder(payment, hospital = null) {
  const cfg = resolveGatewayConfig(hospital)
  if (!cfg.configured) throw new Error(cfg.reason || 'Razorpay credentials are not configured')
  const orderPayload = {
    amount: payment.amountPaise,
    currency: payment.currency,
    receipt: payment.paymentId,
    notes: {
      hospitalId: String(payment.hospital),
      paymentId: payment.paymentId,
      gatewayMode: cfg.mode,
      ...(cfg.merchantAccountId ? { merchantAccountId: cfg.merchantAccountId } : {}),
    },
  }
  if (cfg.mode === 'live' && cfg.settlementMode === 'linked_account_route' && cfg.merchantAccountId) {
    const feePaise = Math.round(payment.amountPaise * (cfg.platformFeePercent || 0) / 100)
    const transferAmount = Math.max(0, payment.amountPaise - feePaise)
    if (transferAmount > 0) {
      orderPayload.transfers = [{
        account: cfg.merchantAccountId,
        amount: transferAmount,
        currency: payment.currency,
        notes: { hospitalId: String(payment.hospital), paymentId: payment.paymentId },
      }]
    }
  }
  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString('base64')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(orderPayload),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || !data?.id || !String(data.id).startsWith('order_')) {
    console.warn('[razorpay] order.create.failed', JSON.stringify({
      paymentId: payment.paymentId,
      gatewayMode: cfg.mode,
      keyId: maskKeyId(cfg.keyId),
      httpStatus: response.status,
      errorCode: data?.error?.code || 'UNKNOWN',
      errorDescription: String(data?.error?.description || 'Invalid order response').slice(0, 160),
    }))
    throw new Error('Payment gateway could not create an order')
  }
  console.info('[razorpay] order.created', JSON.stringify({
    paymentId: payment.paymentId,
    orderId: data.id,
    gatewayMode: cfg.mode,
    keyId: maskKeyId(cfg.keyId),
    amountPaise: data.amount,
    currency: data.currency,
  }))
  return { ...data, _gatewayMode: cfg.mode, _gatewayKeyId: cfg.keyId, _merchantAccountId: cfg.merchantAccountId }
}

function validCheckoutSignature(orderId, paymentId, signature, modeOrHospital = 'test') {
  const isHospitalObj = modeOrHospital && typeof modeOrHospital === 'object'
  const mode = isHospitalObj ? (modeOrHospital?.settings?.payment?.mode === 'live' ? 'live' : 'test') : modeOrHospital
  const { keySecret } = resolveModeCredentials(mode, isHospitalObj ? modeOrHospital : null)
  if (!keySecret) return false
  const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest()
  let supplied; try { supplied = Buffer.from(signature || '', 'hex') } catch { return false }
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied)
}
async function capture(payment, gatewayPaymentId, method, source = 'verification', meta = {}) {
  if (payment.status === 'refunded' || payment.status === 'partially_refunded') return payment
  if (payment.status === 'captured') { await generateInvoice(payment); return payment }
  const session = await mongoose.startSession()
  try { await session.withTransaction(async () => {
    const capturedAt = new Date()
    const isOffline = payment.gatewayMode === 'offline' || source === 'offline' || /^OFFLINE-/i.test(String(gatewayPaymentId || ''))
    const feePaise = Math.max(0, Number(meta.gatewayFeePaise || 0))
    const taxPaise = Math.max(0, Number(meta.gatewayTaxPaise || 0))
    const netSettlementPaise = meta.netSettlementPaise != null ? Math.max(0, Number(meta.netSettlementPaise)) : Math.max(0, payment.amountPaise - feePaise - taxPaise)
    const updated = await Payment.findOneAndUpdate(
      { _id: payment._id, status: { $nin: ['captured','refunded','partially_refunded'] } },
      {
        $set: {
          status: 'captured',
          gatewayPaymentId,
          paymentMethod: method || '',
          capturedAt,
          gatewayStatusAt: capturedAt,
          ...(isOffline ? { gatewayMode: 'offline', settlementStatus: 'not_applicable' } : { gatewayFeePaise: feePaise, gatewayTaxPaise: taxPaise, netSettlementPaise, settlementStatus: meta.settlementStatus || 'pending' }),
        },
        $unset: { activeServiceKey: 1 },
        $push: { timeline: { status: 'captured', source } },
      },
      { returnDocument: 'after', session }
    )
    if (!updated) return
    // Shared Invoice-level concurrency guard against concurrent insurer settlement allocations
    const linkedInvoice = await Invoice.findOneAndUpdate(
      { hospital: updated.hospital, serviceType: updated.serviceType, serviceReference: String(updated.serviceReference) },
      { $inc: { __v: 1 } },
      { session, returnDocument: 'after' }
    )
    if (linkedInvoice) {
      const { InsuranceClaim } = require('../models/Insurance')
      const invClaims = await InsuranceClaim.find({ hospital: updated.hospital, invoice: linkedInvoice._id }).select('settledPaise').session(session).lean()
      const insurerSettledPaise = invClaims.reduce((s, c) => s + Number(c.settledPaise || 0), 0)
      if (insurerSettledPaise > 0) {
        const otherPatPays = await Payment.find({
          hospital: updated.hospital,
          _id: { $ne: updated._id },
          serviceType: updated.serviceType,
          serviceReference: updated.serviceReference,
          status: { $in: ['captured', 'partially_refunded'] },
        }).select('amountPaise refundPaise').session(session).lean()
        const otherPatNet = otherPatPays.reduce((s, p) => s + Math.max(0, Number(p.amountPaise || 0) - Number(p.refundPaise || 0)), 0)
        if (otherPatNet + updated.amountPaise + insurerSettledPaise > Number(linkedInvoice.amountPaise || 0)) {
          throw Object.assign(
            new Error(`Combined patient payments (${otherPatNet + updated.amountPaise}) and insurer settlements (${insurerSettledPaise}) exceed invoice payable amount (${linkedInvoice.amountPaise})`),
            { status: 409 }
          )
        }
      }
    }
    let department = null
    if (updated.serviceType === 'appointment') department = (await Appointment.findById(updated.serviceReference).select('department').session(session))?.department || null
    if (updated.serviceType === 'test_booking') department = (await TestBooking.findById(updated.serviceReference).populate({ path: 'items.test', select: 'department' }).session(session))?.items?.map(item => item.test?.department).find(Boolean) || null
    if (updated.serviceType === 'revisit') department = (await Revisit.findById(updated.serviceReference).populate({ path: 'appointment', select: 'department' }).session(session))?.appointment?.department || null
    if (updated.serviceType === 'admission') { const admission = await Admission.findById(updated.serviceReference).select('assignedDoctor').session(session); if (admission?.assignedDoctor) department = (await require('../models/Doctor').findById(admission.assignedDoctor).select('department').session(session))?.department || null }
    if (updated.serviceType === 'discharge') { const discharge = await DischargeRequest.findById(updated.serviceReference).select('doctor').session(session); if (discharge?.doctor) department = (await require('../models/Doctor').findById(discharge.doctor).select('department').session(session))?.department || null }
    await LedgerEntry.create([{ hospital: updated.hospital, entryId: `LED-${crypto.randomUUID()}`, entryType: 'payment_received', referenceId: updated._id, patient: updated.patient, department, serviceType: updated.serviceType, serviceReference: String(updated.serviceReference), transactionReference: updated.gatewayPaymentId || updated.paymentId, paymentMethod: updated.paymentMethod || '', status: updated.status, creditPaise: updated.amountPaise, amountPaise: updated.amountPaise, currency: updated.currency, description: updated.description, createdBy: null }], { session })
    if (updated.serviceType === 'appointment') await Appointment.updateOne({ _id: updated.serviceReference, hospital: updated.hospital }, { $set: { bookingStatus: 'confirmed', paymentStatus: 'paid' } }, { session })
    if (updated.serviceType === 'test_booking') await TestBooking.updateOne({ _id: updated.serviceReference, hospital: updated.hospital }, { $set: { paymentStatus: 'paid', amountPaid: updated.amountPaise / 100, bookingStatus: 'confirmed' } }, { session })
    if (updated.serviceType === 'revisit') await Revisit.updateOne({ _id: updated.serviceReference, hospital: updated.hospital }, { $set: { paymentStatus: 'paid' } }, { session })
    if (updated.serviceType === 'admission') await Admission.updateOne({ _id: updated.serviceReference, hospital: updated.hospital }, { $inc: { advancePaidPaise: updated.amountPaise } }, { session })
    if (updated.serviceType === 'discharge') {
      const discharge = await DischargeRequest.findOne({ _id: updated.serviceReference, hospital: updated.hospital }).session(session)
      if (discharge) {
        if (discharge.admission) {
          const openPharmacy = await DispensingEvent.find({ hospital: updated.hospital, admission: discharge.admission, settledByDischarge: null, paymentStatus: { $in: ['pending', 'partially_paid'] } }).session(session)
          const livePharmacyCharges = openPharmacy.reduce((sum, d) => {
            const tp = d.totalPaise > 0 ? d.totalPaise : paise(Number(d.totalAmount || 0))
            return sum + Math.max(0, tp - Number(d.returnedPaise || 0) - Number(d.amountPaidPaise || 0))
          }, 0) / 100
          discharge.billing.pharmacyCharges = livePharmacyCharges
          discharge.billing.totalAmount = Math.max(0, Number(discharge.billing.roomCharges || 0) + Number(discharge.billing.testCharges || 0) + Number(discharge.billing.consultationCharges || 0) + livePharmacyCharges + Number(discharge.billing.otherCharges || 0) - Number(discharge.billing.discounts || 0))
        }
        const paidPaise = paise(Number(discharge.billing.amountPaid || 0)) + updated.amountPaise
        const totalPaise = paise(Number(discharge.billing.totalAmount || 0))
        const pendingPaise = Math.max(0, totalPaise - paidPaise)
        discharge.billing.amountPaid = paidPaise / 100
        discharge.billing.pendingAmount = pendingPaise / 100
        discharge.billing.paymentStatus = pendingPaise === 0 ? 'paid' : paidPaise > 0 ? 'partially_paid' : 'pending'
        await discharge.save({ session })
        if (discharge.billing.paymentStatus === 'paid' && discharge.admission) {
          await DispensingEvent.updateMany({ hospital: updated.hospital, admission: discharge.admission, settledByDischarge: null, paymentStatus: { $in: ['pending', 'partially_paid'] } }, { $set: { settledByDischarge: discharge._id, paymentStatus: 'paid' } }, { session })
        }
      }
    }
    if (updated.serviceType === 'pharmacy_sale') {
      const sale = await DispensingEvent.findOne({ _id: updated.serviceReference, hospital: updated.hospital }).session(session)
      if (sale) {
        const totalP = sale.totalPaise > 0 ? sale.totalPaise : paise(Number(sale.totalAmount || 0))
        const effectiveP = Math.max(0, totalP - Number(sale.returnedPaise || 0))
        if (sale.settledByDischarge || Number(sale.amountPaidPaise || 0) >= effectiveP) {
          await Payment.updateOne({ _id: updated._id }, { $push: { timeline: { status: 'reconciliation_exception', source, note: 'Late capture after independent settlement — eligible for refund/credit' } } }, { session })
        } else {
          sale.amountPaidPaise = Math.min(effectiveP, Number(sale.amountPaidPaise || 0) + updated.amountPaise)
          sale.paymentStatus = sale.amountPaidPaise >= effectiveP ? 'paid' : 'partially_paid'
          await sale.save({ session })
          if (sale.admission) {
            const openDischarge = await DischargeRequest.findOne({ hospital: updated.hospital, admission: sale.admission, status: { $in: ['requested', 'approved'] } }).session(session)
            if (openDischarge) {
              const openPharmacy = await DispensingEvent.find({ hospital: updated.hospital, admission: sale.admission, settledByDischarge: null, paymentStatus: { $in: ['pending', 'partially_paid'] } }).select('totalAmount totalPaise returnedPaise amountPaidPaise').session(session).lean()
              const livePharmacyCharges = openPharmacy.reduce((sum, d) => {
                const tp = d.totalPaise > 0 ? d.totalPaise : paise(Number(d.totalAmount || 0))
                return sum + Math.max(0, tp - Number(d.returnedPaise || 0) - Number(d.amountPaidPaise || 0))
              }, 0) / 100
              const b = openDischarge.billing
              b.pharmacyCharges = livePharmacyCharges
              b.totalAmount = Math.max(0, Number(b.roomCharges || 0) + Number(b.testCharges || 0) + Number(b.consultationCharges || 0) + livePharmacyCharges + Number(b.otherCharges || 0) - Number(b.discounts || 0))
              b.pendingAmount = Math.max(0, b.totalAmount - Number(b.amountPaid || 0))
              b.paymentStatus = Number(b.amountPaid || 0) === 0 ? (b.pendingAmount === 0 ? 'paid' : 'pending') : b.pendingAmount === 0 ? 'paid' : 'partially_paid'
              await openDischarge.save({ session })
            }
          }
        }
      }
    }
    if (updated.serviceType === 'radiology') {
      const rr = await RadiologyRequest.findOne({ _id: updated.serviceReference, hospital: updated.hospital }).session(session)
      if (rr) {
        rr.amountPaidPaise = Math.min(Number(rr.chargePaise || 0), Number(rr.amountPaidPaise || 0) + updated.amountPaise)
        rr.paymentStatus = rr.amountPaidPaise >= Number(rr.chargePaise || 0) ? 'paid' : 'partially_paid'
        await rr.save({ session })
      }
    }
    if (updated.serviceType === 'surgery') {
      const sc = await SurgeryCase.findOne({ _id: updated.serviceReference, hospital: updated.hospital }).session(session)
      if (sc) {
        sc.amountPaidPaise = Math.min(Number(sc.chargePaise || 0), Number(sc.amountPaidPaise || 0) + updated.amountPaise)
        sc.paymentStatus = sc.amountPaidPaise >= Number(sc.chargePaise || 0) ? 'paid' : 'partially_paid'
        await sc.save({ session })
      }
    }
    if (updated.serviceType === 'blood_bank') {
      const br = await BloodBankRequest.findOne({ _id: updated.serviceReference, hospital: updated.hospital }).session(session)
      if (br) {
        br.amountPaidPaise = Math.min(Number(br.chargePaise || 0), Number(br.amountPaidPaise || 0) + updated.amountPaise)
        br.paymentStatus = br.amountPaidPaise >= Number(br.chargePaise || 0) ? 'paid' : 'partially_paid'
        await br.save({ session })
      }
    }
    if (updated.serviceType === 'patient_bill') {
      const pb = await PatientBill.findOneAndUpdate(
        { _id: updated.serviceReference, hospital: updated.hospital },
        { $inc: { __v: 1 } },
        { session, returnDocument: 'after' }
      )
      if (pb) {
        await reconcilePatientBill(pb, session)
        if (pb.amountPaidPaise > pb.totalPaise) {
          throw Object.assign(new Error('Payment exceeds the total bill amount'), { status: 409 })
        }
        if (updated.payerCategory === 'patient_attendant' && pb.patientPaidPaise > pb.patientResponsibilityPaise) {
          throw Object.assign(new Error('Payment exceeds the remaining patient responsibility'), { status: 409 })
        }
        if (INSURER_PAYER_CATEGORIES.has(updated.payerCategory) && pb.insurerPaidPaise > pb.insurerReceivablePaise) {
          throw Object.assign(new Error('Settlement exceeds the remaining insurer/sponsor responsibility'), { status: 409 })
        }
        await pb.save({ session })
      }
    }
  }) } finally { await session.endSession() }
  const captured = await Payment.findById(payment._id)
  if (captured?.status === 'captured') {
    const invoice=await generateInvoice(captured)
    void notifyEvent({hospitalId:captured.hospital,patientId:captured.patient,eventType:'payment_success',idempotencyKey:`payment:${captured._id}:success`,variables:{amount:`${captured.currency} ${(captured.amountPaise/100).toFixed(2)}`,serviceName:captured.description,invoiceNumber:invoice?.invoiceNumber||captured.paymentId||'N/A'}})
    if(invoice)void notifyEvent({hospitalId:captured.hospital,patientId:captured.patient,eventType:'invoice_available',idempotencyKey:`invoice:${invoice._id}:available`,variables:{invoiceNumber:invoice.invoiceNumber,portalLink:`${process.env.FRONTEND_URL||''}/portal`}})
    void notifyStaff({hospitalId:captured.hospital,targetRoles:['accountant','hospital_admin'],requiredPermission:'accounts:view',serviceType:'payment',referenceId:captured.paymentId,title:`Payment received (${captured.paymentId})`,message:`${captured.currency} ${(captured.amountPaise/100).toFixed(2)} captured for ${captured.description}`,serviceStatus:'completed',paymentStatus:'captured',nextAction:'Review ledger & receipt',targetNav:'Accounts',targetTab:'Transactions'})
  }
  return captured
}
async function generateInvoice(payment) {
  if (payment.status !== 'captured') return null
  const old = await Invoice.findOne({ payment: payment._id }); if (old) return old
  const [patient, hospital] = await Promise.all([Patient.findById(payment.patient).select('patientId fullName address'), Hospital.findById(payment.hospital).select('name code address phone email logoUrl settings')])
  if (!patient || !hospital) throw new Error('Invoice identity snapshot could not be loaded')
  const at = payment.capturedAt || new Date(), month = at.getMonth() + 1, fy = month >= 4 ? `${at.getFullYear()}-${at.getFullYear()+1}` : `${at.getFullYear()-1}-${at.getFullYear()}`
  const seq = await nextCounter(`invoice-${hospital._id}-${fy}`); const prefix = hospital.settings?.payment?.invoicePrefix || 'INV'
  let billSummary
  if (payment.serviceType === 'patient_bill') {
    const pb = await PatientBill.findById(payment.serviceReference).lean()
    if (pb) {
      const b = computeBillBreakdown(pb)
      billSummary = {
        totalPaise: b.totalPaise,
        patientResponsibilityPaise: b.patientResponsibilityPaise,
        insurerReceivablePaise: b.insurerResponsibilityPaise,
        patientPaidPaise: b.patientPaidPaise,
        insurerPaidPaise: b.insurerPaidPaise,
        patientBalancePaise: b.patientBalancePaise,
        insurerBalancePaise: b.insurerBalancePaise,
        totalBalancePaise: b.totalBalancePaise,
      }
    }
  }
  try { const branding=hospital.settings?.branding||{};return await Invoice.create({ hospital: hospital._id, patient: patient._id, payment: payment._id, invoiceNumber: `${prefix}/${fy}/${String(seq).padStart(6,'0')}`, financialYear: fy, currency: payment.currency, amountPaise: payment.amountPaise, taxPaise: 0, patientSnapshot: { name: patient.fullName, patientId: patient.patientId, address: patient.address || '' }, hospitalSnapshot: { name: branding.displayName||hospital.name, code: hospital.code, address: hospital.address || '', phone: hospital.phone || '', email: hospital.email || '', logoUrl: hospital.logoUrl || '', logoFile: branding.logoFile||'', primaryColor:branding.primaryColor||'#176c75',secondaryColor:branding.secondaryColor||'#56b6a5',gstin: '' }, serviceType: payment.serviceType, serviceReference: String(payment.serviceReference), serviceDescription: payment.description, paymentMethod: payment.paymentMethod || '', gatewayPaymentId: payment.gatewayPaymentId || '', payerCategory: payment.payerCategory || '', payerName: payment.payerName || '', paymentReference: payment.paymentReference || payment.referenceNumber || '', ...(billSummary ? { billSummary } : {}), paidAt: at }) }
  catch (error) { if (error.code === 11000) return Invoice.findOne({ payment: payment._id }); throw error }
}
async function finalizeRefund(refund, gatewayRefundId, source = 'webhook') {
  const session = await mongoose.startSession()
  try { await session.withTransaction(async () => {
    const updated = await Refund.findOneAndUpdate({ _id: refund._id, status: { $in: ['processing','approved'] } }, { $set: { status: 'processed', gatewayRefundId, processedAt: new Date() }, $push: { timeline: { status: 'processed', source } } }, { returnDocument: 'after', session })
    if (!updated) return
    const payment = await Payment.findById(updated.payment).session(session); if (!payment || payment.refundPaise + updated.amountPaise > payment.amountPaise) throw new Error('Refund exceeds captured balance')
    payment.refundPaise += updated.amountPaise; payment.status = payment.refundPaise === payment.amountPaise ? 'refunded' : 'partially_refunded'; await payment.save({ session })
    await LedgerEntry.create([{ hospital: payment.hospital, entryId: `LED-${crypto.randomUUID()}`, entryType: 'refund_issued', referenceId: updated._id, debitPaise: updated.amountPaise, amountPaise: updated.amountPaise, description: `Refund ${updated.refundId}: ${updated.reason}`, createdBy: updated.approvedBy }], { session })
    if (payment.serviceType === 'radiology') {
      const rr = await RadiologyRequest.findOne({ _id: payment.serviceReference, hospital: payment.hospital }).session(session)
      if (rr) {
        rr.amountPaidPaise = Math.max(0, Number(rr.amountPaidPaise || 0) - updated.amountPaise)
        rr.paymentStatus = rr.amountPaidPaise >= Number(rr.chargePaise || 0) ? 'paid' : rr.amountPaidPaise > 0 ? 'partially_paid' : 'refunded'
        await rr.save({ session })
      }
    }
    if (payment.serviceType === 'surgery') {
      const sc = await SurgeryCase.findOne({ _id: payment.serviceReference, hospital: payment.hospital }).session(session)
      if (sc) {
        sc.amountPaidPaise = Math.max(0, Number(sc.amountPaidPaise || 0) - updated.amountPaise)
        sc.paymentStatus = sc.amountPaidPaise >= Number(sc.chargePaise || 0) ? 'paid' : sc.amountPaidPaise > 0 ? 'partially_paid' : 'refunded'
        await sc.save({ session })
      }
    }
    if (payment.serviceType === 'blood_bank') {
      const br = await BloodBankRequest.findOne({ _id: payment.serviceReference, hospital: payment.hospital }).session(session)
      if (br) {
        br.amountPaidPaise = Math.max(0, Number(br.amountPaidPaise || 0) - updated.amountPaise)
        br.paymentStatus = br.amountPaidPaise >= Number(br.chargePaise || 0) ? 'paid' : br.amountPaidPaise > 0 ? 'partially_paid' : 'refunded'
        await br.save({ session })
      }
    }
    if (payment.serviceType === 'patient_bill') {
      const pb = await PatientBill.findOneAndUpdate(
        { _id: payment.serviceReference, hospital: payment.hospital },
        { $inc: { __v: 1 } },
        { session, returnDocument: 'after' }
      )
      if (pb) {
        await reconcilePatientBill(pb, session)
        await pb.save({ session })
      }
    }
  }) } finally { await session.endSession() }
  const completed=await Refund.findById(refund._id);if(completed?.status==='processed'){const payment=await Payment.findById(completed.payment).select('hospital patient');if(payment){const invoice=await Invoice.findOne({payment:payment._id}).select('invoiceNumber').lean();void notifyEvent({hospitalId:payment.hospital,patientId:payment.patient,eventType:'refund_completed',idempotencyKey:`refund:${completed._id}:completed`,variables:{amount:`INR ${(completed.amountPaise/100).toFixed(2)}`,invoiceNumber:invoice?.invoiceNumber||completed.refundId||'N/A'}})}}return completed
}
module.exports = { quote, paise, maskKeyId, isLiveEnvironmentAllowed, resolveModeCredentials, resolveGatewayConfig, gatewayConfigured, createGatewayOrder, validCheckoutSignature, capture, generateInvoice, finalizeRefund, reconcilePatientBill, computeBillBreakdown, INSURER_PAYER_CATEGORIES }
