const { test } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { connectDatabase } = require('../src/config/db')

const User = require('../src/models/User')
const Hospital = require('../src/models/Hospital')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const Announcement = require('../src/models/Announcement')
const StaffNotification = require('../src/models/StaffNotification')
const jwt = require('jsonwebtoken')
const signSession = (u) => jwt.sign({ sub: String(u._id), authVersion: u.authVersion || 0 }, process.env.JWT_SECRET || 'careflow-hms-phase39c-test-jwt-secret-key-2026', { expiresIn: '1h', issuer: 'careflow-hms', audience: 'careflow-users' })
const { processDueAnnouncements } = require('../src/services/announcements')

test('Phase 39C: announcement targeting, scheduling, duplicate prevention, retries, and clinician-only diagnosis permissions', async () => {
  await connectDatabase()

  const app = require('../src/app')
  const server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  let hospital = null

  try {
    const suffix = Date.now()
    hospital = await Hospital.create({
      name: 'Phase39C Hospital',
      code: `P39C-${suffix}`,
      publicSlug: `p39c-${suffix}`,
      email: `admin-${suffix}@p39c.test`,
      isActive: true,
    })
    const dept = await Department.create({
      hospital: hospital._id,
      name: 'Emergency',
      slug: `er-${suffix}`,
      code: `ER-${suffix}`,
      isActive: true,
    })
    const hrUser = await User.create({
      name: 'HR Lead',
      email: `hr-${suffix}@p39c.test`,
      password: 'Password@12345',
      role: 'hr_manager',
      hospital: hospital._id,
      isActive: true,
    })
    const docUser = await User.create({
      name: 'Dr. Clinical',
      email: `doc-${suffix}@p39c.test`,
      password: 'Password@12345',
      role: 'doctor',
      hospital: hospital._id,
      department: dept._id,
      isActive: true,
    })
    const recUser = await User.create({
      name: 'Front Desk',
      email: `rec-${suffix}@p39c.test`,
      password: 'Password@12345',
      role: 'receptionist',
      hospital: hospital._id,
      isActive: true,
    })
    const doctor = await Doctor.create({
      doctorId: `DOC-39C-${String(suffix).slice(-6)}`,
      hospital: hospital._id,
      user: docUser._id,
      department: dept._id,
      fullName: 'Dr. Clinical',
      email: docUser.email,
      mobile: '9876543210',
      experience: 5,
      specialization: 'Emergency Medicine',
      qualification: 'MBBS, MD',
      consultationFees: 500,
      isActive: true,
    })
    const patient = await Patient.create({
      patientId: `HMS-2026-${String(suffix).slice(-6)}`,
      hospital: hospital._id,
      fullName: 'Test Patient',
      age: 34,
      gender: 'male',
      mobile: '9876543210',
      email: `pat-${suffix}@p39c.test`,
      emailVerified: true,
    })
    const appointment = await Appointment.create({
      appointmentId: `APT-39C-${String(suffix).slice(-6)}`,
      hospital: hospital._id,
      patient: patient._id,
      doctor: doctor._id,
      department: dept._id,
      appointmentDate: new Date(),
      slotStart: '10:00',
      tokenNumber: 1,
      consultationFee: 500,
      bookingStatus: 'confirmed',
      queueStatus: 'in_consultation',
    })

    const cookieKey = process.env.COOKIE_NAME || 'hms_token'
    const hrCookie = `${cookieKey}=${signSession(hrUser)}`
    const docCookie = `${cookieKey}=${signSession(docUser)}`
    const recCookie = `${cookieKey}=${signSession(recUser)}`

    // 1. Scheduled announcement stays scheduled until due
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const schedRes = await fetch(`${baseUrl}/hr/announcements`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: hrCookie },
      body: JSON.stringify({
        title: 'Scheduled Safety Drill',
        message: 'Fire drill at 4 PM',
        priority: 'high',
        targetType: 'roles',
        targetRoles: ['doctor'],
        channels: { inApp: true, email: false, whatsapp: false },
        scheduledFor: futureIso,
        idempotencyKey: `sched-${suffix}`,
      }),
    })
    assert.equal(schedRes.status, 201)
    const schedBody = await schedRes.json()
    assert.equal(schedBody.data.announcement.status, 'scheduled')

    // Duplicate idempotencyKey returns existing 200 duplicate:true
    const dupRes = await fetch(`${baseUrl}/hr/announcements`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: hrCookie },
      body: JSON.stringify({
        title: 'Scheduled Safety Drill',
        message: 'Fire drill at 4 PM',
        priority: 'high',
        targetType: 'roles',
        targetRoles: ['doctor'],
        channels: { inApp: true, email: false, whatsapp: false },
        scheduledFor: futureIso,
        idempotencyKey: `sched-${suffix}`,
      }),
    })
    assert.equal(dupRes.status, 200)
    const dupBody = await dupRes.json()
    assert.equal(dupBody.duplicate, true)
    assert.equal(dupBody.data.announcement._id, schedBody.data.announcement._id)

    // Move scheduledFor to past and run processDueAnnouncements()
    await Announcement.updateOne({ _id: schedBody.data.announcement._id }, { $set: { scheduledFor: new Date(Date.now() - 1000) } })
    const processedCount = await processDueAnnouncements()
    assert.equal(processedCount, 1)
    const processedDoc = await Announcement.findById(schedBody.data.announcement._id).lean()
    assert.equal(processedDoc.status, 'sent')
    assert.equal(processedDoc.recipientCount, 1)
    assert.equal(processedDoc.deliverySummary.inApp.sent, 1)

    // 2. Retry endpoint rejects already-sent announcement with 409
    const retrySentRes = await fetch(`${baseUrl}/hr/announcements/${processedDoc._id}/retry`, {
      method: 'POST',
      headers: { Origin: 'http://localhost:5173', Cookie: hrCookie },
    })
    assert.equal(retrySentRes.status, 409)

    // 3. Clinician-only diagnosis permission: receptionist gets 403, doctor succeeds with conditional accident fields
    const recClinicalRes = await fetch(`${baseUrl}/appointments/${appointment.appointmentId}/clinical`, {
      method: 'PATCH',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: recCookie },
      body: JSON.stringify({ diagnosis: 'Unauthorized diagnosis', action: 'draft' }),
    })
    assert.equal(recClinicalRes.status, 403)

    const docClinicalRes = await fetch(`${baseUrl}/appointments/${appointment.appointmentId}/clinical`, {
      method: 'PATCH',
      headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: docCookie },
      body: JSON.stringify({
        visitType: 'accident',
        medicalCondition: 'Trauma',
        conditionalDetails: { accidentDate: '2026-12-16', injuryType: 'Fracture' },
        diagnosis: 'Radius fracture',
        treatmentDetails: 'Immobilization cast',
        allergyStatus: 'none_known',
        action: 'finalize',
      }),
    })
    assert.equal(docClinicalRes.status, 200)
    const docClinicalBody = await docClinicalRes.json()
    assert.equal(docClinicalBody.data.appointment.visitType, 'accident')
    assert.equal(docClinicalBody.data.appointment.conditionalDetails.injuryType, 'Fracture')
    assert.equal(docClinicalBody.data.appointment.clinicalStatus, 'finalized')

    // 4. Announcement email delivery via Gmail API (mocked HTTPS), retry on transient error, and duplicate prevention
    const prevEnv = {
      EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
      GMAIL_CLIENT_ID: process.env.GMAIL_CLIENT_ID,
      GMAIL_CLIENT_SECRET: process.env.GMAIL_CLIENT_SECRET,
      GMAIL_REFRESH_TOKEN: process.env.GMAIL_REFRESH_TOKEN,
      GMAIL_SENDER_EMAIL: process.env.GMAIL_SENDER_EMAIL,
    }
    const origFetch = global.fetch
    let gmailSendCalls = 0
    process.env.EMAIL_PROVIDER = 'gmail_api'
    process.env.GMAIL_CLIENT_ID = 'test-client-id'
    process.env.GMAIL_CLIENT_SECRET = 'test-client-secret'
    process.env.GMAIL_REFRESH_TOKEN = 'test-refresh-token'
    process.env.GMAIL_SENDER_EMAIL = 'noreply@careflow.test'
    global.fetch = async (url, init) => {
      const s = String(url)
      if (s.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock-access-token', expires_in: 3600 }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (s.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
        gmailSendCalls += 1
        if (gmailSendCalls === 1) {
          return new Response(JSON.stringify({ error: { message: 'Temporary Gmail 503' } }), { status: 503, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify({ id: `gmail-msg-${gmailSendCalls}` }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return origFetch(url, init)
    }

    try {
      const emailRes = await fetch(`${baseUrl}/hr/announcements`, {
        method: 'POST',
        headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json', Cookie: hrCookie },
        body: JSON.stringify({
          title: 'Urgent Clinical Update',
          message: 'Please review updated triage protocol.',
          priority: 'urgent',
          targetType: 'roles',
          targetRoles: ['doctor'],
          channels: { inApp: true, email: true, whatsapp: false },
          idempotencyKey: `email-${suffix}`,
        }),
      })
      assert.equal(emailRes.status, 201)
      const emailBody = await emailRes.json()
      assert.equal(emailBody.data.announcement.status, 'sent')
      assert.equal(emailBody.data.announcement.deliverySummary.email.sent, 1)
      assert.equal(emailBody.data.announcement.deliverySummary.email.failed, 0)
      assert.equal(gmailSendCalls, 2) // 1 transient 503 + 1 retry success
      assert.deepEqual(emailBody.data.announcement.deliveredEmailRecipients, [docUser.email.toLowerCase()])

      // Re-delivering the same announcement must NOT send a duplicate email to docUser.email
      const { deliverAnnouncement } = require('../src/services/announcements')
      const annDoc = await Announcement.findById(emailBody.data.announcement._id)
      await deliverAnnouncement(annDoc)
      assert.equal(gmailSendCalls, 2)
    } finally {
      global.fetch = origFetch
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
    if (hospital?._id) {
      await Promise.all([
        Announcement.deleteMany({ hospital: hospital._id }),
        StaffNotification.deleteMany({ hospital: hospital._id }),
        Appointment.deleteMany({ hospital: hospital._id }),
        Patient.deleteMany({ hospital: hospital._id }),
        Doctor.deleteMany({ hospital: hospital._id }),
        Department.deleteMany({ hospital: hospital._id }),
        User.deleteMany({ hospital: hospital._id }),
        Hospital.deleteOne({ _id: hospital._id }),
      ])
    }
    await mongoose.disconnect()
  }
})
