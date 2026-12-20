require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const Hospital = require('../src/models/Hospital')
const Patient = require('../src/models/Patient')
const Template = require('../src/models/NotificationTemplate')
const Preference = require('../src/models/NotificationPreference')
const Notification = require('../src/models/Notification')
const NotificationOtp = require('../src/models/NotificationOtp')
const OtpRateLimit = require('../src/models/NotificationOtpRateLimit')
const WebhookEvent = require('../src/models/NotificationWebhookEvent')
const User = require('../src/models/User')
const { allowedVariables, renderTemplate, enqueueNotification, processOne, updateDelivery, safeFailure } = require('../src/services/notifications')
const { hmac, requestOtp, verifyOtp } = require('../src/services/patientOtp')

describe('Phase 6 notification hardening', { concurrency: 1 }, () => {
  let hospitals = [], patients = [], prefix, server, base, staff, admin
  const originalMode = process.env.NOTIFICATION_DELIVERY_MODE

  before(async () => {
    const target = resolveTestTarget(process.env)
    await connectDatabase()
    await verifyConnectedTestDatabase(mongoose.connection, target)
    process.env.NOTIFICATION_DELIVERY_MODE = 'mock'
    prefix = `P6-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    for (let i = 0; i < 2; i++) {
      const hospital = await Hospital.create({ name: `${prefix} Hospital ${i}`, code: `${prefix}-${i}`, settings: { notifications: { enabled: true, smsEnabled: true, whatsappEnabled: true, defaultLanguage: 'en', retryLimit: 3 } } })
      hospitals.push(hospital)
      patients.push(await Patient.create({ hospital: hospital._id, patientId: `${prefix.toUpperCase()}-${i}`, fullName: 'Synthetic Patient', gender: 'prefer_not_to_say', mobile: `98765432${String(i).padStart(2, '0')}`, age: 30 }))
    }
    await Promise.all([Template.init(), Preference.init(), Notification.init(), NotificationOtp.init(), OtpRateLimit.init()])
    staff = await User.create({ name: 'Synthetic Phase Six Staff', email: `${prefix.toLowerCase()}@example.test`, password: await User.hashPassword('Synthetic-Test-Password-123'), role: 'receptionist', hospital: hospitals[0]._id, customPermissions: [] })
    admin = await User.create({ name: 'Synthetic Phase Six Admin', email: `admin-${prefix.toLowerCase()}@example.test`, password: await User.hashPassword('Synthetic-Test-Password-123'), role: 'hospital_admin', hospital: hospitals[0]._id })
    server = app.listen(0); await new Promise(resolve => server.once('listening', resolve)); base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    if (hospitals.length) {
      const ids = hospitals.map(x => x._id)
      await Promise.all([Notification.deleteMany({ hospital: { $in: ids } }), NotificationOtp.deleteMany({ hospital: { $in: ids } }), OtpRateLimit.deleteMany({ hospital: { $in: ids } }), WebhookEvent.deleteMany({ eventId: new RegExp(`^meta:${prefix}`) }), Preference.deleteMany({ hospital: { $in: ids } }), Template.deleteMany({ hospital: { $in: ids } }), Patient.deleteMany({ hospital: { $in: ids } }), User.deleteMany({ _id: { $in: [staff?._id,admin?._id] } }), Hospital.deleteMany({ _id: { $in: ids } })])
    }
    if (originalMode === undefined) delete process.env.NOTIFICATION_DELIVERY_MODE
    else process.env.NOTIFICATION_DELIVERY_MODE = originalMode
    await mongoose.disconnect()
  })

  test('renders English and Hindi templates and rejects missing, undeclared, or HTML content', () => {
    assert.equal(renderTemplate('Hello {{patientName}}', ['patientName'], { patientName: 'Amit' }), 'Hello Amit')
    assert.equal(renderTemplate('नमस्ते {{patientName}}', ['patientName'], { patientName: 'अमित' }), 'नमस्ते अमित')
    assert.throws(() => renderTemplate('Hello {{patientName}}', ['patientName'], {}), /Missing template variables/)
    assert.throws(() => renderTemplate('Hello {{diagnosis}}', ['diagnosis'], { diagnosis: 'x' }), /undeclared|Unsupported/)
    assert.throws(() => renderTemplate('<b>{{patientName}}</b>', ['patientName'], { patientName: 'Amit' }), /HTML/)
    assert.equal(allowedVariables.has('diagnosis'), false)
    assert.equal(allowedVariables.has('testResult'), false)
  })

  test('consent, tenant scoping, idempotency and mock delivery are enforced', async () => {
    const hospital = hospitals[0], patient = patients[0]
    const template = await Template.create({ hospital: hospital._id, eventType: 'appointment_booked', channel: 'sms', language: 'en', body: 'Appointment at {{appointmentTime}}', variables: ['appointmentTime'], active: true })
    await Preference.create({ hospital: hospital._id, patient: patient._id, sms: true, categories: { appointments: true } })
    const input = { hospitalId: hospital._id, patientId: patient._id, eventType: 'appointment_booked', idempotencyKey: `${prefix}:appointment:one`, variables: { appointmentTime: '10:00' } }
    const first = await enqueueNotification(input), duplicate = await enqueueNotification(input)
    assert.equal(first.length, 1)
    assert.equal(String(first[0]._id), String(duplicate[0]._id))
    assert.equal(await Notification.countDocuments({ idempotencyKey: `${input.idempotencyKey}:sms` }), 1)
    assert.equal(await processOne({ hospitalId: hospital._id }), true)
    const sent = await Notification.findById(first[0]._id)
    assert.equal(sent.status, 'sent')
    assert.match(sent.providerReference, /^mock_/)
    await updateDelivery(sent.providerReference, 'delivered')
    await updateDelivery(sent.providerReference, 'delivered')
    assert.equal((await Notification.findById(sent._id)).status, 'delivered')
    const crossHospital = await enqueueNotification({ ...input, hospitalId: hospitals[1]._id, idempotencyKey: `${prefix}:cross-hospital` })
    assert.equal((crossHospital || []).length, 0)
    const essentialTemplate = await Template.create({ hospital: hospital._id, eventType: 'payment_success', channel: 'sms', language: 'en', body: 'Payment received {{amount}}', variables: ['amount'], active: true, essential: true })
    await Preference.updateOne({ hospital: hospital._id, patient: patient._id }, { $set: { categories: { payments: false } } })
    assert.equal((await enqueueNotification({ hospitalId:hospital._id, patientId:patient._id, eventType:'payment_success', idempotencyKey:`${prefix}:essential`, variables:{amount:'INR 1.00'} })).length, 1)
    await Template.create({ hospital:hospital._id,eventType:'invoice_available',channel:'sms',language:'en',body:'Receipt {{invoiceNumber}} is ready',variables:['invoiceNumber'],active:true,essential:false })
    assert.equal((await enqueueNotification({hospitalId:hospital._id,patientId:patient._id,eventType:'invoice_available',idempotencyKey:`${prefix}:optional-optout`,variables:{invoiceNumber:'SYNTHETIC-1'}})).length,0)
    await Preference.updateOne({ hospital: hospital._id, patient: patient._id }, { $set: { sms: false } })
    assert.equal((await enqueueNotification({ ...input, idempotencyKey: `${prefix}:opted-out` })).length, 0)
    await Preference.updateOne({ hospital: hospital._id, patient: patient._id }, { $set: { sms: true } })
    assert.equal((await enqueueNotification({ hospitalId:hospital._id, patientId:patient._id, eventType:'payment_success', idempotencyKey:`${prefix}:essential-optout`, variables:{amount:'INR 1.00'} })).length, 1)
    assert.ok(template&&essentialTemplate)
  })

  test('OTP stores only a hash, enforces resend cooldown, expires by state, and cannot be reused', async () => {
    const hospital = hospitals[0], patient = patients[0]
    let issuedCode
    const issued = await requestOtp({ hospitalId: hospital._id, patientId: patient.patientId, mobile: patient.mobile, age: 30, ip: '198.51.100.10', deliver: async (_patient, code) => { issuedCode = code } })
    assert.equal(issued.issued, true, `OTP was not issued (limited=${Boolean(issued.limited)}, deliveryFailed=${Boolean(issued.deliveryFailed)})`)
    const saved = await NotificationOtp.findById(issued.challengeId).select('+codeHash')
    assert.notEqual(saved.codeHash, issuedCode)
    assert.equal(saved.codeHash.length, 64)
    assert.equal(Object.hasOwn(issued, 'code'), false)
    const limited = await requestOtp({ hospitalId: hospital._id, patientId: patient.patientId, mobile: patient.mobile, age: 30, ip: '198.51.100.10' })
    assert.equal(limited.issued, false)
    assert.equal(limited.challengeId, issued.challengeId)
    assert.equal((await requestOtp({ hospitalId:hospital._id, patientId:patient.patientId, mobile:patients[1].mobile, age:30, ip:'198.51.100.12' })).issued, false)
    assert.equal(await verifyOtp({ challengeId:issued.challengeId, code:issuedCode, hospitalId:hospitals[1]._id }), null)
    assert.equal(await verifyOtp({ challengeId: issued.challengeId, code: '000000' }), null)
    const verified = await verifyOtp({ challengeId: issued.challengeId, code: issuedCode })
    assert.equal(String(verified.patient), String(patient._id))
    assert.equal(await verifyOtp({ challengeId: issued.challengeId, code: issuedCode }), null)

    const lockPatient=await Patient.create({hospital:hospitals[1]._id,patientId:`${prefix.toUpperCase()}-LOCK`,fullName:'Synthetic OTP Lock Patient',gender:'prefer_not_to_say',mobile:'9876543291',age:30})
    let lockedCode
    const locked=await requestOtp({hospitalId:hospitals[1]._id,patientId:lockPatient.patientId,mobile:lockPatient.mobile,age:30,ip:'198.51.100.13',deliver:async(_patient,code)=>{lockedCode=code}})
    for(let i=0;i<5;i++)assert.equal(await verifyOtp({challengeId:locked.challengeId,code:'000001'}),null)
    assert.equal(await verifyOtp({challengeId:locked.challengeId,code:lockedCode}),null)
    const expiring=await Patient.create({hospital:hospitals[1]._id,patientId:`${prefix.toUpperCase()}-EXP`,fullName:'Synthetic OTP Expiry Patient',gender:'prefer_not_to_say',mobile:'9876543292',age:30})
    const expired=await requestOtp({hospitalId:hospitals[1]._id,patientId:expiring.patientId,mobile:expiring.mobile,age:30,ip:'198.51.100.14',deliver:async()=>{}})
    await NotificationOtp.updateOne({_id:expired.challengeId},{$set:{expiresAt:new Date(Date.now()-1000)}})
    assert.equal(await verifyOtp({challengeId:expired.challengeId,code:'123456'}),null)

    const ipPatients=[]
    for(let i=0;i<9;i++)ipPatients.push(await Patient.create({hospital:hospital._id,patientId:`${prefix.toUpperCase()}-IP${i}`,fullName:'Synthetic OTP Rate Patient',gender:'prefer_not_to_say',mobile:`98765433${String(i).padStart(2,'0')}`,age:22}))
    const ipRequests=await Promise.all(ipPatients.map(p=>requestOtp({hospitalId:hospital._id,patientId:p.patientId,mobile:p.mobile,age:22,ip:'203.0.113.77'})))
    assert.equal(ipRequests.filter(x=>x.issued).length,8)
    assert.equal(ipRequests.filter(x=>!x.issued).length,1)
    const phonePatients=[]
    for(let i=0;i<4;i++)phonePatients.push(await Patient.create({hospital:hospitals[1]._id,patientId:`${prefix.toUpperCase()}-PH${i}`,fullName:'Synthetic OTP Phone Rate Patient',gender:'prefer_not_to_say',mobile:'9876543299',age:22}))
    const phoneRequests=[]
    for(let i=0;i<phonePatients.length;i++){const p=phonePatients[i];phoneRequests.push(await requestOtp({hospitalId:hospitals[1]._id,patientId:p.patientId,mobile:p.mobile,age:22,ip:`198.51.100.${30+i}`}))}
    assert.deepEqual(phoneRequests.map(x=>x.issued),[true,true,true,false])
  })

  test('provider failure sanitization removes credential-like values', () => {
    const message = safeFailure('authkey=private token: abc123\nGateway timeout')
    assert.doesNotMatch(message, /private|abc123/)
    assert.doesNotMatch(message, /\n/)
  })

  test('Meta webhooks verify raw-byte signatures, deduplicate and ignore stale statuses; MSG91 callbacks stay disabled', async () => {
    const oldSecret = process.env.META_APP_SECRET
    process.env.META_APP_SECRET = 'phase6-meta-webhook-test-secret'
    const row = await Notification.create({ hospital: hospitals[0]._id, patient: patients[0]._id, recipientPhone: '919876543200', channel: 'whatsapp', eventType: 'appointment_booked', category: 'appointments', renderedText: 'Synthetic message', idempotencyKey: `${prefix}:webhook`, provider: 'meta', providerReference: 'provider-ref-p6', status: 'sent' })
    const event = { object: 'whatsapp_business_account', entry: [{ changes: [{ value: { statuses: [{ id: 'provider-ref-p6', status: 'delivered' }] } }] }] }
    const raw = Buffer.from(JSON.stringify(event))
    const sign = value => `sha256=${crypto.createHmac('sha256', process.env.META_APP_SECRET).update(value).digest('hex')}`
    try {
      const endpoint = `${base}/notifications/webhooks/meta`
      assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw })).status, 401)
      assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'invalid' }, body: raw })).status, 401)
      const headers = { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw), 'x-provider-event-id': `${prefix}:delivered` }
      assert.equal((await fetch(endpoint, { method: 'POST', headers, body: raw })).status, 200)
      const malformed=Buffer.from('{"object":"user","entry":[]}')
      assert.equal((await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json','x-hub-signature-256':sign(malformed)},body:malformed})).status,400)
      assert.equal((await fetch(endpoint, { method: 'POST', headers, body: raw })).status, 200)
      const stale = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { statuses: [{ id: 'provider-ref-p6', status: 'sent' }] } }] }] }))
      assert.equal((await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(stale), 'x-provider-event-id': `${prefix}:sent` }, body: stale })).status, 200)
      assert.equal((await fetch(`${base}/notifications/webhooks/msg91`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw })).status, 503)
      assert.equal((await Notification.findById(row._id)).status, 'delivered')
      assert.equal(await WebhookEvent.countDocuments({ eventId: `meta:${prefix}:delivered` }), 1)
    } finally { if (oldSecret === undefined) delete process.env.META_APP_SECRET; else process.env.META_APP_SECRET = oldSecret }
  })

  test('notification management endpoints enforce authentication and role permissions', async () => {
    const denied = await fetch(`${base}/notifications/dashboard`)
    assert.equal(denied.status, 401)
    const cookie = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(staff._id) }, process.env.JWT_SECRET, { expiresIn: '5m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    const forbidden = await fetch(`${base}/notifications/dashboard`, { headers: { cookie } })
    assert.equal(forbidden.status, 403)
  })

  test('patient endpoints enforce portal ownership and provider secrets never appear in settings responses', async () => {
    const token=jwt.sign({sub:String(patients[0]._id),hospital:String(hospitals[0]._id)},process.env.JWT_SECRET,{expiresIn:'5m',issuer:'careflow-hms',audience:'hms-patient-portal'})
    const headers={authorization:`Bearer ${token}`}
    assert.equal((await fetch(`${base}/notifications/portal/${hospitals[0].publicSlug}/preferences`,{headers})).status,200)
    assert.equal((await fetch(`${base}/notifications/portal/${hospitals[1].publicSlug}/preferences`,{headers})).status,401)
    const names=['MSG91_AUTH_KEY','META_WHATSAPP_TOKEN','META_APP_SECRET'];const old=Object.fromEntries(names.map(name=>[name,process.env[name]]))
    for(const name of names)process.env[name]=`synthetic-secret-${name}`
    const cookie=`${process.env.COOKIE_NAME||'hms_token'}=${jwt.sign({sub:String(admin._id)},process.env.JWT_SECRET,{expiresIn:'5m',issuer:'careflow-hms',audience:'careflow-users'})}`
    try{
      const response=await fetch(`${base}/notifications/settings/current`,{headers:{cookie}});assert.equal(response.status,200)
      const payload=await response.text()
      for(const name of names)assert.equal(payload.includes(process.env[name]),false)
      assert.equal(payload.includes('synthetic-secret'),false)
    }finally{for(const name of names)old[name]===undefined?delete process.env[name]:process.env[name]=old[name]}
  })

  test('transient provider failures retry and permanent failures stop', async () => {
    const hospital = hospitals[1], patient = patients[1]
    const template = await Template.create({ hospital: hospital._id, eventType: 'appointment_booked', channel: 'sms', language: 'en', body: 'Hello {{patientName}}', variables: ['patientName'], active: true })
    const row = await Notification.create({ hospital: hospital._id, patient: patient._id, recipientPhone: '919876543201', channel: 'sms', eventType: 'appointment_booked', category: 'appointments', template: template._id, templateParameters: ['Synthetic Patient'], renderedText: 'Hello Synthetic Patient', idempotencyKey: `${prefix}:retry`, status: 'queued', provider: 'msg91', attemptCount: 0, maxAttempts: 2 })
    const oldFetch = global.fetch, oldKey = process.env.MSG91_AUTH_KEY, oldTemplate = process.env.MSG91_TEMPLATE_ID
    let calls = 0
    process.env.MSG91_AUTH_KEY = 'test-only-placeholder'; process.env.MSG91_TEMPLATE_ID = 'test-only-template'
    global.fetch = async () => { calls++; return calls === 1 ? new Response('{"hasError":true,"message":"temporary"}', { status: 503 }) : new Response('{"message":"mock-message-ref"}', { status: 200 }) }
    try {
      assert.equal(await processOne({ hospitalId: hospital._id }), true)
      let saved = await Notification.findById(row._id)
      assert.equal(saved.status, 'queued'); assert.equal(saved.attemptCount, 1)
      saved.nextAttemptAt = new Date(0); await saved.save()
      assert.equal(await processOne({ hospitalId: hospital._id }), true)
      saved = await Notification.findById(row._id)
      assert.equal(saved.status, 'sent', `retry ended ${saved.status}: ${saved.failureReason}`); assert.equal(saved.attemptCount, 2)
      assert.equal(calls, 2)
      const permanent = await Notification.create({ hospital: hospital._id, patient: patient._id, recipientPhone: '919876543201', channel: 'sms', eventType: 'appointment_booked', category: 'appointments', template: template._id, templateParameters: ['Synthetic Patient'], renderedText: 'Hello Synthetic Patient', idempotencyKey: `${prefix}:permanent`, status: 'queued', provider: 'msg91', maxAttempts: 6 })
      calls = 0; global.fetch = async () => { calls++; return new Response('{"hasError":true,"message":"invalid"}', { status: 400 }) }
      await processOne({ hospitalId: hospital._id })
      assert.equal((await Notification.findById(permanent._id)).status, 'failed')
      assert.equal(calls, 1)
    } finally {
      global.fetch = oldFetch
      if (oldKey === undefined) delete process.env.MSG91_AUTH_KEY; else process.env.MSG91_AUTH_KEY = oldKey
      if (oldTemplate === undefined) delete process.env.MSG91_TEMPLATE_ID; else process.env.MSG91_TEMPLATE_ID = oldTemplate
    }
  })
})
