require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const sharp = require('sharp')
const { PDFParse } = require('pdf-parse')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { saveHospitalGatewayConfig, setHospitalGatewayEnabled } = require('../src/services/paymentGateways/gatewayManager')
const HospitalPaymentGateway = require('../src/models/HospitalPaymentGateway')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Appointment = require('../src/models/Appointment')
const Payment = require('../src/models/Payment')
const LedgerEntry = require('../src/models/LedgerEntry')
const WebhookEvent = require('../src/models/PaymentWebhookEvent')
const Invoice = require('../src/models/Invoice')
const Refund = require('../src/models/Refund')
const AuditLog = require('../src/models/AuditLog')
const TestBooking = require('../src/models/TestBooking')
const Admission = require('../src/models/Admission')
const Revisit = require('../src/models/Revisit')
const DischargeRequest = require('../src/models/DischargeRequest')

describe('Phase 5 payment, invoice and refund flow', { concurrency: 1 }, () => {
  let server, base, hospital, user, patient, appointment, cookie, patientToken, oldFetch, oldEnv, eventPrefix, orderCount=0, requestCount=0
  const req = (path, method = 'GET', body, headers = {}) => fetch(`${base}${path}`, { method, headers: { Origin: 'http://localhost:5173', ...(body ? { 'content-type': 'application/json' } : {}), cookie, 'x-forwarded-for':`198.51.100.${(requestCount++%240)+1}`, ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const signature = (order, pay) => crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(`${order}|${pay}`).digest('hex')
  const webhook = async (eventId, event) => { const raw = Buffer.from(JSON.stringify(event)); return fetch(`${base}/accounts/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-event-id': eventId, 'x-razorpay-signature': crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex') }, body: raw }) }
  before(async () => {
    app.set('trust proxy',1)
    assert.ok(process.env.JWT_SECRET?.length >= 32, 'Configure backend/.env before integration tests')
    await connectDatabase()
    oldFetch = global.fetch; oldEnv = { id: process.env.RAZORPAY_KEY_ID, secret: process.env.RAZORPAY_KEY_SECRET, mode: process.env.RAZORPAY_MODE, hook: process.env.RAZORPAY_WEBHOOK_SECRET }
    process.env.RAZORPAY_KEY_ID = 'rzp_test_phase5'; process.env.RAZORPAY_KEY_SECRET = 'phase5-test-secret'; process.env.RAZORPAY_MODE = 'test'; process.env.RAZORPAY_WEBHOOK_SECRET = 'phase5-hook-secret'
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({ name: 'Phase 5 Test Hospital', code: `P5-${stamp}`, settings: { payment: { enabled: true, mode: 'test', currency: 'INR', invoicePrefix: 'TST', admissionAdvance: { type: 'percentage', value: 20 } } } })
    await saveHospitalGatewayConfig({
      hospitalId: hospital._id,
      provider: 'razorpay',
      payload: { mode: 'test', keyId: 'rzp_test_phase5', keySecret: 'phase5-test-secret', webhookSecret: 'phase5-hook-secret' },
    })
    await setHospitalGatewayEnabled({ hospitalId: hospital._id, provider: 'razorpay', enabled: true })
    eventPrefix = `p5-${hospital._id}`
    user = await User.create({ name: 'Phase 5 Admin', email: `phase5-${stamp}@example.test`, password: await User.hashPassword('Synthetic-Test-Password-123'), role: 'hospital_admin', hospital: hospital._id })
    cookie = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    patient = await Patient.create({ patientId: `P5-${stamp}`, hospital: hospital._id, fullName: 'Synthetic Phase Five Patient', gender: 'female', mobile: '9876543210' })
    patientToken = jwt.sign({ sub: String(patient._id), hospital: String(hospital._id) }, process.env.JWT_SECRET, { expiresIn: '20m', issuer: 'careflow-hms', audience: 'hms-patient-portal' })
    const department = await Department.create({ name: 'Phase 5 Test Department', slug: `phase5-${stamp}`, hospital: hospital._id })
    const doctor = await Doctor.create({ doctorId: `D5-${stamp}`, hospital: hospital._id, department: department._id, fullName: 'Synthetic Test Doctor', qualification: 'MBBS', specialization: 'Medicine', experience: 5, mobile: '9876543211', consultationFees: 250 })
    appointment = await Appointment.create({ appointmentId: `APT5-${stamp}`, hospital: hospital._id, patient: patient._id, doctor: doctor._id, department: department._id, appointmentDate: new Date(), slotStart: '10:00', tokenNumber: 1 })
    await Promise.all([Payment.init(), LedgerEntry.init(), WebhookEvent.init(), Invoice.init(), Refund.init()])
    global.fetch = async (url, options = {}) => {
      if (String(url)==='https://api.razorpay.com/v1/orders/order_test_phase5') { const payment=await Payment.findOne({gatewayOrderId:'order_test_phase5'});return new Response(JSON.stringify({id:'order_test_phase5',receipt:payment?.paymentId,amount:payment?.amountPaise,currency:payment?.currency}),{status:200}) }
      if (String(url).includes('/v1/orders')&&options.method==='POST') { orderCount+=1; return new Response(JSON.stringify({ id: orderCount===1?'order_test_phase5':`order_test_phase5_${orderCount}` }), { status: 200 }) }
      if (String(url).includes('/v1/payments/pay_test_phase5/refunds')) { const rows=await Refund.find({status:'processed'}).lean(); return new Response(JSON.stringify({items:rows.map(row=>({id:row.gatewayRefundId,payment_id:'pay_test_phase5',amount:row.amountPaise,status:'processed'}))}),{status:200}) }
      if (String(url).includes('/v1/payments/pay_test_phase5/refund')) { const input=JSON.parse(options.body); return new Response(JSON.stringify({ id: `rfnd_${input.notes.refundId}`, amount: input.amount, status: 'pending' }), { status: 200 }) }
      if (String(url).includes('/v1/payments/pay_test_phase5')) return new Response(JSON.stringify({ id: 'pay_test_phase5', order_id: 'order_test_phase5', amount: 25000, currency: 'INR', status: 'captured', method: 'upi' }), { status: 200 })
      return oldFetch(url, options)
    }
    server = app.listen(0); await new Promise(resolve => server.once('listening', resolve)); base = `http://127.0.0.1:${server.address().port}/api/v1`
  })
  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    global.fetch = oldFetch
    for (const [key, value] of [['RAZORPAY_KEY_ID', oldEnv?.id], ['RAZORPAY_KEY_SECRET', oldEnv?.secret], ['RAZORPAY_MODE', oldEnv?.mode], ['RAZORPAY_WEBHOOK_SECRET', oldEnv?.hook]]) value === undefined ? delete process.env[key] : process.env[key] = value
    if (hospital) { const filter = { hospital: hospital._id }; await Promise.all([HospitalPaymentGateway.deleteMany(filter), Refund.deleteMany(filter), Invoice.deleteMany(filter), LedgerEntry.deleteMany(filter), Payment.deleteMany(filter), WebhookEvent.deleteMany({ eventId: new RegExp(`^${eventPrefix}`) }), DischargeRequest.deleteMany(filter), Revisit.deleteMany(filter), Admission.deleteMany(filter), TestBooking.deleteMany(filter), Appointment.deleteMany(filter), Doctor.deleteMany(filter), Department.deleteMany(filter), Patient.deleteMany(filter), User.deleteMany({ hospital: hospital._id }), Hospital.deleteOne({ _id: hospital._id })]) }
    await mongoose.disconnect()
  })
  test('hospital branding upload, appearance, invoice and receipt preserve immutable snapshots', async () => {
    const logo = await sharp({ create: { width: 8, height: 8, channels: 4, background: '#176c75' } }).png().toBuffer()
    const uploaded = await fetch(`${base}/hospitals/${hospital._id}/branding/logo`, { method: 'POST', headers: { Origin: 'http://localhost:5173', cookie, 'content-type': 'image/png', 'x-forwarded-for': '198.51.100.245' }, body: logo })
    assert.equal(uploaded.status, 201)
    const brandingResponse = await req(`/hospitals/${hospital._id}/branding`, 'PUT', { displayName: 'Phase 8A Snapshot Hospital', welcomeMessage: 'Welcome to our hospital', address: 'Synthetic Test Address', phone: '9876543210', primaryColor: '#176c75', secondaryColor: '#56b6a5' })
    assert.equal(brandingResponse.status, 200)
    const appearanceResponse = await req(`/hospitals/${hospital._id}/appearance`, 'PUT', { theme: 'ocean-blue', layout: 'top-nav', language: 'hi' })
    assert.equal(appearanceResponse.status, 200)
    const persisted = await Hospital.findById(hospital._id)
    assert.equal(persisted.settings.appearance.theme, 'ocean-blue')
    assert.equal(persisted.settings.appearance.layout, 'top-nav')
    assert.equal(persisted.settings.appearance.defaultLanguage, 'hi')
    assert.equal((await req(`/hospitals/${hospital._id}/appearance`, 'PUT', { theme: 'custom-css', layout: 'arbitrary', language: 'en' })).status, 400)
    const otherHospital = await Hospital.create({ name: 'Synthetic Foreign Hospital', code: `P8X-${Date.now()}` })
    try {
      assert.equal((await req(`/hospitals/${otherHospital._id}/appearance`, 'PUT', { theme: 'ocean-blue', layout: 'top-nav', language: 'en' })).status, 404)
      assert.equal((await req(`/hospitals/${otherHospital._id}/branding`, 'PUT', { displayName: 'Unauthorized change' })).status, 404)
    }
    finally { await Hospital.deleteOne({ _id: otherHospital._id }) }
    const restrictedUser = await User.create({ name: 'Synthetic Receptionist', email: `p8a-rbac-${Date.now()}@example.test`, password: await User.hashPassword('Synthetic-Test-Password-123'), role: 'receptionist', hospital: hospital._id })
    try {
      const denied = await fetch(`${base}/hospitals/${hospital._id}/appearance`, { method: 'PUT', headers: { Origin: 'http://localhost:5173', cookie: `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(restrictedUser._id) }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms', audience: 'careflow-users' })}`, 'content-type': 'application/json' }, body: JSON.stringify({ theme: 'ocean-blue', layout: 'top-nav', language: 'en' }) })
      assert.equal(denied.status, 403)
    } finally { await User.deleteOne({ _id: restrictedUser._id }) }
  })
  test('server-priced order capture creates one ledger entry and immutable receipt', async () => {
    const orderResponse = await req('/accounts/orders', 'POST', { patientId: patient._id, serviceType: 'appointment', serviceReference: appointment._id, amount: 1 })
    assert.equal(orderResponse.status, 201); const order = (await orderResponse.json()).data; assert.equal(order.amount, 25000)
    const verifyResponse = await req('/accounts/verify', 'POST', { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_test_phase5', razorpay_signature: signature(order.orderId, 'pay_test_phase5') })
    assert.equal(verifyResponse.status, 200); assert.equal((await verifyResponse.json()).data.status, 'captured')
    const payment = await Payment.findOne({ paymentId: order.paymentId }); assert.equal(payment.status, 'captured')
    assert.equal(await LedgerEntry.countDocuments({ referenceId: payment._id, entryType: 'payment_received' }), 1)
    assert.equal(await Invoice.countDocuments({ payment: payment._id }), 1)
    const invoice = await Invoice.findOne({ payment: payment._id })
    assert.equal(invoice.hospitalSnapshot.name, 'Phase 8A Snapshot Hospital')
    assert.match(invoice.hospitalSnapshot.logoFile, /^[0-9a-f-]{36}\.png$/)
    const pdf = await req(`/accounts/invoices/${invoice._id}.pdf`)
    const pdfBytes = Buffer.from(await pdf.arrayBuffer())
    const parsedPdf = await new PDFParse({ data: pdfBytes }).getText()
    assert.equal(pdf.status, 200); assert.match(pdf.headers.get('content-type'), /application\/pdf/); assert.match(parsedPdf.text, /Phase 8A Snapshot Hospital/); assert.match(pdfBytes.toString('latin1'), /\/SMask/)
    const changed = await req(`/hospitals/${hospital._id}/branding`, 'PUT', { displayName: 'Later Hospital Branding' })
    assert.equal(changed.status, 200)
    const unchanged = await Invoice.findById(invoice._id).lean()
    assert.equal(unchanged.hospitalSnapshot.name, 'Phase 8A Snapshot Hospital')
    assert.equal(unchanged.hospitalSnapshot.logoFile, invoice.hospitalSnapshot.logoFile)
    assert.equal((await Appointment.findById(appointment._id)).paymentStatus, 'paid')
    const repeated = await req('/accounts/verify', 'POST', { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_test_phase5', razorpay_signature: signature(order.orderId, 'pay_test_phase5') })
    assert.equal(repeated.status, 200); assert.equal(await LedgerEntry.countDocuments({ referenceId: payment._id, entryType: 'payment_received' }), 1)
  })
  test('signed webhook is idempotent and a late failure cannot overwrite captured state', async () => {
    const payment = await Payment.findOne({ hospital: hospital._id }); const captureEvent = { event: 'payment.captured', payload: { payment: { entity: { id: 'pay_test_phase5', order_id: payment.gatewayOrderId, amount: payment.amountPaise, currency: 'INR', method: 'upi' } } } }
    assert.equal((await webhook(`${eventPrefix}-captured`, captureEvent)).status, 200); assert.equal((await webhook(`${eventPrefix}-captured`, captureEvent)).status, 200)
    const failed = { event: 'payment.failed', payload: { payment: { entity: { order_id: payment.gatewayOrderId } } } }; assert.equal((await webhook(`${eventPrefix}-late-failed`, failed)).status, 200)
    assert.equal((await Payment.findById(payment._id)).status, 'captured'); assert.equal(await LedgerEntry.countDocuments({ referenceId: payment._id, entryType: 'payment_received' }), 1)
  })
  test('refund waits for gateway processed event, then posts one reversal', async () => {
    const payment = await Payment.findOne({ hospital: hospital._id }); const create = await req('/accounts/refunds', 'POST', { paymentId: payment._id, amountPaise: 10000, reason: 'Synthetic test refund' }); assert.equal(create.status, 201); const refund = (await create.json()).data.refund
    const approved = await req(`/accounts/refunds/${refund._id}/approve`, 'POST', {}); assert.equal(approved.status, 200); assert.equal((await approved.json()).data.refund.status, 'processing')
    const event = { event: 'refund.processed', payload: { refund: { entity: { id: `rfnd_${refund.refundId}`, payment_id: payment.gatewayPaymentId, amount: 10000, notes: { refundId: refund.refundId } } } } }
    assert.equal((await webhook(`${eventPrefix}-refund`, event)).status, 200); assert.equal((await webhook(`${eventPrefix}-refund`, event)).status, 200)
    const saved = await Refund.findById(refund._id); assert.equal(saved.status, 'processed'); assert.equal((await Payment.findById(payment._id)).status, 'partially_refunded'); assert.equal(await LedgerEntry.countDocuments({ referenceId: refund._id, entryType: 'refund_issued' }), 1)
    assert.equal((await req('/accounts/refunds', 'POST', { paymentId: payment._id, amountPaise: 15001, reason: 'Too much' })).status, 400)
    assert.equal((await req('/accounts/refunds', 'POST', { paymentId: payment._id, amountPaise: 10000, reason: 'Duplicate amount' })).status, 409)
    const remainder=(await req('/accounts/refunds','POST',{paymentId:payment._id,amountPaise:15000,reason:'Refund remaining captured balance'}));assert.equal(remainder.status,201);const second=(await remainder.json()).data.refund
    assert.equal((await req(`/accounts/refunds/${second._id}/approve`,'POST',{})).status,200)
    const secondEvent={event:'refund.processed',payload:{refund:{entity:{id:`rfnd_${second.refundId}`,payment_id:payment.gatewayPaymentId,amount:15000,notes:{refundId:second.refundId}}}}};assert.equal((await webhook(`${eventPrefix}-refund-2`,secondEvent)).status,200)
    assert.equal((await Payment.findById(payment._id)).status,'refunded')
  })
  test('rejects forged signatures and service IDs, and patient receipts stay tenant scoped', async () => {
    const badService = await req('/accounts/orders', 'POST', { patientId: patient._id, serviceType: 'appointment', serviceReference: new mongoose.Types.ObjectId().toString() })
    assert.equal(badService.status, 400)
    const payment = await Payment.findOne({ hospital: hospital._id }); const badVerify = await req('/accounts/verify', 'POST', { razorpay_order_id: payment.gatewayOrderId, razorpay_payment_id: 'pay_test_phase5', razorpay_signature: '00'.repeat(32) })
    assert.equal(badVerify.status, 400)
    const badHook = await fetch(`${base}/accounts/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-event-id': `${eventPrefix}-bad`, 'x-razorpay-signature': '00'.repeat(32) }, body: JSON.stringify({ event: 'payment.captured' }) })
    assert.equal(badHook.status, 400)
    const history = await fetch(`${base}/accounts/portal/test-slug/history`, { headers: { authorization: `Bearer ${patientToken}` } }); assert.equal(history.status, 401)
    const invoice = await Invoice.findOne({ hospital: hospital._id }); const hospitalRow = await Hospital.findById(hospital._id); const portal = await fetch(`${base}/accounts/portal/${hospitalRow.publicSlug}/invoices/${invoice._id}.pdf`, { headers: { authorization: `Bearer ${patientToken}` } }); const portalPdf = Buffer.from(await portal.arrayBuffer()); const parsedPortalPdf = await new PDFParse({ data: portalPdf }).getText(); assert.equal(portal.status, 200); assert.match(portal.headers.get('content-type'), /application\/pdf/); assert.match(parsedPortalPdf.text, /Phase 8A Snapshot Hospital/); assert.match(portalPdf.toString('latin1'), /\/SMask/)
    const nextAppointment = await Appointment.create({ appointmentId: `APT5-NEXT-${Date.now()}`, hospital: hospital._id, patient: patient._id, doctor: appointment.doctor, department: appointment.department, appointmentDate: new Date(Date.now()+86400000), slotStart: '11:00', tokenNumber: 2 })
    const patientOrder = await req(`/accounts/portal/${hospitalRow.publicSlug}/orders`, 'POST', { serviceType: 'appointment', serviceReference: nextAppointment.appointmentId }, { authorization: `Bearer ${patientToken}` }); assert.equal(patientOrder.status, 201); const firstOrder = (await patientOrder.json()).data
    const reused = await req(`/accounts/portal/${hospitalRow.publicSlug}/orders`, 'POST', { serviceType: 'appointment', serviceReference: nextAppointment.appointmentId }, { authorization: `Bearer ${patientToken}` }); assert.equal((await reused.json()).data.orderId, firstOrder.orderId)
  })
  test('accounts reports, invoice list, ledger, settings and reconciliation remain consistent', async () => {
    const summaryResponse = await req('/accounts/summary'); assert.equal(summaryResponse.status, 200); const summary = (await summaryResponse.json()).data; assert.equal(summary.grossCollections, 250); assert.equal(summary.totalRefunds, 250); assert.equal(summary.netCollections, 0)
    const invoices = await req('/accounts/invoices'); assert.equal(invoices.status, 200); assert.equal((await invoices.json()).data.invoices.length, 1)
    const ledger = await req('/accounts/ledger'); assert.equal((await ledger.json()).data.entries.length, 3)
    const reconciliation = await req('/accounts/reconciliation'); assert.equal((await reconciliation.json()).data.status, 'reconciled')
    const payment = await Payment.findOne({ hospital: hospital._id }); assert.equal((await req(`/accounts/transactions/${payment.paymentId}`)).status, 200)
    assert.equal((await req('/accounts/settings')).status, 200)
    const blockedLive = await req('/accounts/settings', 'PUT', { enabled: true, hospitalId: hospital._id, invoicePrefix: 'TST', refundApprovalRequired: true, admissionAdvance: { type: 'percentage', value: 20 }, mode: 'live' }); assert.equal(blockedLive.status, 403)
    const saved = await req('/accounts/settings', 'PUT', { enabled: true, hospitalId: hospital._id, invoicePrefix: 'TST', refundApprovalRequired: true, admissionAdvance: { type: 'percentage', value: 20 }, mode: 'test' }); assert.equal(saved.status, 200); assert.equal((await saved.json()).data.payment.mode, 'test')
    const otherHospital = new mongoose.Types.ObjectId().toString(); const scoped = await req(`/accounts/transactions?hospitalId=${otherHospital}`); assert.equal((await scoped.json()).data.transactions.length, 2)
  })
  test('ledger corrections are permissioned, tenant scoped, reasoned, immutable, and audited', async () => {
    const payment=await Payment.findOne({hospital:hospital._id,status:{$in:['captured','partially_refunded','refunded']}})
    const adjustment=await req('/accounts/ledger/adjustments','POST',{paymentId:payment._id,amountPaise:100,direction:'debit',reason:'Synthetic reconciliation correction'})
    assert.equal(adjustment.status,201);const entry=(await adjustment.json()).data.entry
    assert.equal(entry.entryType,'adjustment');assert.equal(entry.originalTransactionReference,payment.paymentId);assert.match(entry.adjustmentReference,/^ADJ-/);assert.equal(String(entry.createdBy),String(user._id));assert.equal(entry.debitPaise,100)
    const secondAdj=await req('/accounts/ledger/adjustments','POST',{paymentId:payment._id,amountPaise:100,direction:'debit',reason:'Second distinct correction (CF-AUDIT-012)'})
    assert.equal(secondAdj.status,201)
    assert.notEqual((await secondAdj.json()).data.entry.adjustmentReference,entry.adjustmentReference)
    assert.equal((await req('/accounts/ledger/adjustments','POST',{paymentId:payment._id,amountPaise:payment.amountPaise+1,direction:'credit',reason:'Invalid oversized correction'})).status,400)
    assert.equal((await req('/accounts/ledger/adjustments','POST',{paymentId:payment._id,amountPaise:100,direction:'credit',reason:'  '})).status,400)
    const foreign=new mongoose.Types.ObjectId().toString();assert.equal((await req('/accounts/ledger/adjustments','POST',{paymentId:foreign,amountPaise:100,direction:'credit',reason:'Cross hospital correction'})).status,404)
    const cashier=await User.create({name:'Synthetic cashier',email:`cashier-${Date.now()}@example.test`,password:await User.hashPassword('Synthetic-Test-Password-456'),role:'receptionist',hospital:hospital._id})
    const cashierCookie=`${process.env.COOKIE_NAME||'hms_token'}=${jwt.sign({sub:String(cashier._id)},process.env.JWT_SECRET,{expiresIn:'15m',issuer:'careflow-hms',audience:'careflow-users'})}`
    assert.equal((await req('/accounts/ledger/adjustments','POST',{paymentId:payment._id,amountPaise:100,direction:'debit',reason:'Unauthorized correction'},{cookie:cashierCookie})).status,403)
    const audit=await AuditLog.findOne({action:'accounts.ledger.adjustment',resourceId:String(entry._id)}).lean();assert.ok(audit);assert.equal(String(audit.actor),String(user._id));assert.equal(String(audit.hospital),String(hospital._id))
    assert.equal((await LedgerEntry.findById(entry._id)).description,'Synthetic reconciliation correction')
  })
  test('gateway-backed reconciliation is explicitly labeled, mocked, and read only',async()=>{
    const before=await Payment.findOne({hospital:hospital._id}).lean(),ledgerCount=await LedgerEntry.countDocuments({hospital:hospital._id}),invoiceCount=await Invoice.countDocuments({hospital:hospital._id})
    const response=await req('/accounts/reconciliation?gateway=true'),body=(await response.json()).data
    assert.equal(response.status,200);assert.equal(body.mode,'gateway_backed');assert.match(body.label,/Test Mode/);assert.equal(body.gatewayDiscrepancies.length,0)
    assert.equal((await Payment.findById(before._id)).status,before.status);assert.equal(await LedgerEntry.countDocuments({hospital:hospital._id}),ledgerCount);assert.equal(await Invoice.countDocuments({hospital:hospital._id}),invoiceCount)
    const baseGateway=global.fetch
    try{global.fetch=async(url,options)=>String(url)==='https://api.razorpay.com/v1/payments/pay_test_phase5'?new Response('{}',{status:404}):baseGateway(url,options);const missing=await req('/accounts/reconciliation?gateway=true');assert.equal((await missing.json()).data.gatewayDiscrepancies[0].type,'gateway_payment_missing');global.fetch=async(url,options)=>String(url)==='https://api.razorpay.com/v1/payments/pay_test_phase5'?new Response('{}',{status:502}):baseGateway(url,options);const failure=await req('/accounts/reconciliation?gateway=true');const failureBody=await failure.text();assert.match(failureBody,/gateway_api_failure/);assert.doesNotMatch(failureBody,/phase5-test-secret|phase5-hook-secret/)}finally{global.fetch=baseGateway}
  })
  test('appointment, test, admission, revisit, and discharge payments each cover retry, cancel, failure, capture idempotency, tenant and reference checks',async()=>{
    const baseGateway=global.fetch,orderMap=new Map(),testId=new mongoose.Types.ObjectId()
    const fixtures=[]
    const nextDate=()=>new Date(Date.now()+3*86400000)
    const appointmentFor=async(tag)=>Appointment.create({appointmentId:`APT5-${tag}-${Date.now()}-${Math.floor(Math.random()*10000)}`,hospital:hospital._id,patient:patient._id,doctor:appointment.doctor,department:appointment.department,appointmentDate:nextDate(),slotStart:'12:00',tokenNumber:3})
    const newAdmission=async(tag)=>Admission.create({admissionId:`ADM5-${tag}-${Date.now()}-${Math.floor(Math.random()*10000)}`,hospital:hospital._id,patient:patient._id,preferredCategory:'general_ward',reason:'Synthetic admission payment fixture',estimatedChargesPaise:100000,advancePaidPaise:0})
    const appt=await appointmentFor('PAY');const booking=await TestBooking.create({bookingId:`LAB5-${Date.now()}`,hospital:hospital._id,patient:patient._id,items:[{test:testId,name:'Synthetic CBC',category:'Blood',price:125}],totalAmount:125,preferredDate:nextDate(),slotStart:'09:00'});const admit=await newAdmission('ADV');const original=await appointmentFor('ORIG');const revisitAppt=await appointmentFor('REV');const revisit=await Revisit.create({revisitId:`REV5-${Date.now()}`,hospital:hospital._id,patient:patient._id,originalAppointment:original._id,appointment:revisitAppt._id,originalVisitDate:new Date(Date.now()-60*86400000),revisitDate:nextDate(),eligible:false,freePeriodDays:30,applicableFee:75});const dischargeAdmission=admit;const discharge=await DischargeRequest.create({dischargeId:`DIS5-${Date.now()}`,hospital:hospital._id,admission:dischargeAdmission._id,patient:patient._id,doctor:appointment.doctor,proposedDate:nextDate(),reason:'Synthetic discharge payment fixture',initiatedBy:user._id,billing:{totalAmount:900,amountPaid:200,pendingAmount:700,paymentStatus:'partially_paid'}})
    fixtures.push(['appointment',appt._id,25000],['test_booking',booking._id,12500],['admission',admit._id,20000],['revisit',revisit._id,7500],['discharge',discharge._id,70000])
    global.fetch=async(url,options={})=>{const target=String(url);if(target.includes('/v1/orders')){const input=JSON.parse(options.body),id=`order_${input.receipt}`;orderMap.set(id,{amount:input.amount,currency:input.currency,paymentId:`pay_${input.receipt}`});return new Response(JSON.stringify({id}),{status:200})}if(target.includes('/v1/payments/')){const id=decodeURIComponent(target.split('/v1/payments/')[1]),order=[...orderMap.entries()].find(([,x])=>x.paymentId===id);if(order)return new Response(JSON.stringify({id,order_id:order[0],amount:order[1].amount,currency:order[1].currency,status:'captured',method:'upi'}),{status:200})}return baseGateway(url,options)}
    try{
      const otherHospital=await Hospital.create({name:'Other Phase 5 Hospital',code:`P5O-${Date.now()}`});const otherPatient=await Patient.create({patientId:`P5O-${Date.now()}`,hospital:otherHospital._id,fullName:'Synthetic Other Patient',gender:'male',mobile:'9876543212'})
      for(const [serviceType,serviceReference,expectedAmount] of fixtures){
        assert.equal((await req('/accounts/orders','POST',{patientId:otherPatient._id,serviceType,serviceReference})).status,404,`${serviceType}: cross-hospital patient rejected`)
        assert.equal((await req('/accounts/orders','POST',{patientId:patient._id,serviceType,serviceReference:new mongoose.Types.ObjectId().toString()})).status,400,`${serviceType}: bad service reference rejected`)
        const first=await req('/accounts/orders','POST',{patientId:patient._id,serviceType,serviceReference,amount:1});assert.equal(first.status,201,`${serviceType}: order created`);const firstOrder=(await first.json()).data;assert.equal(firstOrder.amount,expectedAmount,`${serviceType}: server quote wins`)
        const duplicate=await req('/accounts/orders','POST',{patientId:patient._id,serviceType,serviceReference});assert.equal((await duplicate.json()).data.orderId,firstOrder.orderId,`${serviceType}: duplicate request reuses order`)
        const firstPayment=await Payment.findOne({paymentId:firstOrder.paymentId});const mismatch={event:'payment.captured',payload:{payment:{entity:{id:`wrong_${serviceType}`,order_id:firstOrder.orderId,amount:firstPayment.amountPaise+1,currency:firstPayment.currency}}}};assert.equal((await webhook(`${eventPrefix}-${serviceType}-wrong-amount`,mismatch)).status,200);assert.equal((await Payment.findById(firstPayment._id)).status,'pending');assert.equal(await LedgerEntry.countDocuments({referenceId:firstPayment._id,entryType:'payment_received'}),0)
        const failedOrder=orderMap.get(firstOrder.orderId);const failure={event:'payment.failed',payload:{payment:{entity:{id:`failed_${serviceType}`,order_id:firstOrder.orderId,amount:failedOrder.amount,currency:failedOrder.currency,created_at:Math.floor(Date.now()/1000)}}}};assert.equal((await webhook(`${eventPrefix}-${serviceType}-failed`,failure)).status,200)
        const retry=await req('/accounts/orders','POST',{patientId:patient._id,serviceType,serviceReference});assert.equal(retry.status,201);const retryOrder=(await retry.json()).data;assert.notEqual(retryOrder.orderId,firstOrder.orderId,`${serviceType}: retry after failure gets a fresh order`)
        // Closing checkout leaves the new order pending; repeated initiation must reuse it.
        const cancelledCheckoutRetry=await req('/accounts/orders','POST',{patientId:patient._id,serviceType,serviceReference});assert.equal((await cancelledCheckoutRetry.json()).data.orderId,retryOrder.orderId,`${serviceType}: cancelled checkout safely reuses pending order`)
        const payId=orderMap.get(retryOrder.orderId).paymentId;const verified=await req('/accounts/verify','POST',{razorpay_order_id:retryOrder.orderId,razorpay_payment_id:payId,razorpay_signature:signature(retryOrder.orderId,payId)});assert.equal(verified.status,200,`${serviceType}: capture`);assert.equal((await verified.json()).data.status,'captured')
        const payment=await Payment.findOne({paymentId:retryOrder.paymentId});const event={event:'payment.captured',payload:{payment:{entity:{id:payId,order_id:retryOrder.orderId,amount:payment.amountPaise,currency:payment.currency,method:'upi',created_at:Math.floor(Date.now()/1000)}}}};assert.equal((await webhook(`${eventPrefix}-${serviceType}-captured`,event)).status,200);assert.equal((await webhook(`${eventPrefix}-${serviceType}-captured`,event)).status,200)
        const late={event:'payment.failed',payload:{payment:{entity:{id:payId,order_id:retryOrder.orderId,amount:payment.amountPaise,currency:payment.currency,created_at:1}}}};assert.equal((await webhook(`${eventPrefix}-${serviceType}-late-failed`,late)).status,200)
        assert.equal((await Payment.findById(payment._id)).status,'captured',`${serviceType}: late failure cannot reverse capture`);assert.equal(await LedgerEntry.countDocuments({referenceId:payment._id,entryType:'payment_received'}),1,`${serviceType}: exactly one ledger credit`)
      }
      await Hospital.deleteOne({_id:otherHospital._id});await Patient.deleteOne({_id:otherPatient._id})
    }finally{global.fetch=baseGateway}
  })
})
