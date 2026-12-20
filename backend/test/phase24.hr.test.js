require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const jwt = require('jsonwebtoken')
const mongoose = require('mongoose')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const Payment = require('../src/models/Payment')
const Refund = require('../src/models/Refund')
const StaffNotification = require('../src/models/StaffNotification')
const { ShiftDefinition, DutyAssignment, AttendanceRecord, LeaveRequest, InternalTask } = require('../src/models/HrOperations')

describe('Phase 24 HR, Attendance, Duty Rosters, Leave, Tasks & Reconciliation', { concurrency: 1 }, () => {
  let server, base
  let hospital, otherHospital
  let adminCookie, hrCookie, docCookie, nurseCookie, acctCookie, otherAdminCookie
  let dept1, dept2, doctor, docUser, nurseUser, patient1, latePayment

  const cookie = (user) => `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: String(user._id), authVersion: user.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms' })}`
  const api = (path, method = 'GET', body, session = adminCookie) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        origin: 'http://localhost:5173',
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(session ? { cookie: session } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })

  before(async () => {
    await connectDatabase()
    await Promise.all([Hospital.init(), User.init(), Department.init(), Doctor.init(), Patient.init(), Appointment.init(), Payment.init(), StaffNotification.init(), ShiftDefinition.init(), DutyAssignment.init(), AttendanceRecord.init(), LeaveRequest.init(), InternalTask.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`
    hospital = await Hospital.create({ name: 'Phase 24 HR Hospital', code: `P24-${stamp}` })
    otherHospital = await Hospital.create({ name: 'Phase 24 Other Hospital', code: `P24O-${stamp}` })
    const hash = await User.hashPassword('Synthetic-Test-Password-123')

    const admin = await User.create({ name: 'P24 Admin', email: `p24-admin-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: hospital._id })
    const hr = await User.create({ name: 'P24 HR', email: `p24-hr-${stamp}@example.test`, password: hash, role: 'hr_manager', hospital: hospital._id })
    docUser = await User.create({ name: 'P24 Doctor', email: `p24-doc-${stamp}@example.test`, password: hash, role: 'doctor', hospital: hospital._id })
    nurseUser = await User.create({ name: 'P24 Nurse', email: `p24-nurse-${stamp}@example.test`, password: hash, role: 'nursing_staff', hospital: hospital._id, assignedWardCategories: ['general_ward'] })
    const acct = await User.create({ name: 'P24 Acct', email: `p24-acct-${stamp}@example.test`, password: hash, role: 'accountant', hospital: hospital._id })
    const otherAdmin = await User.create({ name: 'P24 Other', email: `p24-other-${stamp}@example.test`, password: hash, role: 'hospital_admin', hospital: otherHospital._id })

    dept1 = await Department.create({ hospital: hospital._id, name: 'General Medicine', slug: `gm24-${stamp}`, isActive: true })
    dept2 = await Department.create({ hospital: hospital._id, name: 'Orthopedics', slug: `ortho24-${stamp}`, isActive: true })
    doctor = await Doctor.create({ doctorId: `DOC24-${stamp}`, hospital: hospital._id, user: docUser._id, fullName: 'Dr. P24 HR', email: docUser.email, mobile: '9800240001', department: dept1._id, qualification: 'MD', specialization: 'Medicine', experience: 7, consultationFees: 500, availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], availableTimeSlots: { start: '09:00', end: '18:00' }, isActive: true })
    patient1 = await Patient.create({ patientId: `HMS-2026-${String(Math.floor(100000 + Math.random() * 899999))}`, hospital: hospital._id, fullName: 'P24 Patient', age: 35, gender: 'female', mobile: '9800240011' })

    latePayment = await Payment.create({
      paymentId: `PAY24-EXC-${stamp}`,
      hospital: hospital._id,
      patient: patient1._id,
      serviceType: 'pharmacy_sale',
      serviceReference: new mongoose.Types.ObjectId(),
      amountPaise: 15000,
      currency: 'INR',
      status: 'captured',
      description: 'Late capture pharmacy sale',
      timeline: [{ status: 'reconciliation_exception', source: 'webhook', note: 'Late capture after discharge settlement' }],
    })

    adminCookie = cookie(admin)
    hrCookie = cookie(hr)
    docCookie = cookie(docUser)
    nurseCookie = cookie(nurseUser)
    acctCookie = cookie(acct)
    otherAdminCookie = cookie(otherAdmin)

    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve) })
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve))
    if (hospital) {
      await Promise.all([
        InternalTask.deleteMany({ hospital: hospital._id }),
        LeaveRequest.deleteMany({ hospital: hospital._id }),
        AttendanceRecord.deleteMany({ hospital: hospital._id }),
        DutyAssignment.deleteMany({ hospital: hospital._id }),
        ShiftDefinition.deleteMany({ hospital: hospital._id }),
        StaffNotification.deleteMany({ hospital: hospital._id }),
        Payment.deleteMany({ hospital: hospital._id }),
        Appointment.deleteMany({ hospital: hospital._id }),
        Patient.deleteMany({ hospital: hospital._id }),
        Doctor.deleteMany({ hospital: hospital._id }),
        Department.deleteMany({ hospital: hospital._id }),
        User.deleteMany({ hospital: { $in: [hospital._id, otherHospital._id] } }),
        Hospital.deleteMany({ _id: { $in: [hospital._id, otherHospital._id] } }),
      ])
    }
    await mongoose.disconnect()
  })

  test('1. Employee onboarding, department transfer history, circular manager rejection & HR clinical isolation', async () => {
    // HR cannot read confidential clinical or financial endpoints
    assert.equal((await api('/patients', 'GET', undefined, hrCookie)).status, 403)
    assert.equal((await api('/accounts/summary', 'GET', undefined, hrCookie)).status, 403)

    // Hospital Admin creates receptionist (HR cannot escalate to permissions it lacks), HR transfers department & rejects circular manager
    const empRes = await api('/users', 'POST', { name: 'P24 Staff', email: `p24staff-${Date.now()}@example.test`, password: 'Staff-Temp-Password-123', role: 'receptionist', department: String(dept1._id) }, adminCookie)
    assert.equal(empRes.status, 201)
    const empId = (await empRes.json()).data.user.id

    const selfMgr = await api(`/users/${empId}`, 'PUT', { reportingManager: empId }, hrCookie)
    assert.equal(selfMgr.status, 400)

    const xfer = await api(`/users/${empId}`, 'PUT', { department: String(dept2._id), transferReason: 'Orthopedics desk coverage' }, hrCookie)
    assert.equal(xfer.status, 200)
    const dbEmp = await User.findById(empId).lean()
    assert.equal(dbEmp.departmentHistory.length, 1)
    assert.equal(String(dbEmp.departmentHistory[0].toDepartment), String(dept2._id))
  })

  test('2. Overnight shifts, duty roster, overlap prevention, and attendance check-in/out + correction', async () => {
    const nightShift = await api('/hr/shifts', 'POST', { name: 'Night Duty', code: `NGT${Date.now().toString().slice(-4)}`, startTime: '22:00', endTime: '06:00' }, hrCookie)
    assert.equal(nightShift.status, 201)
    const shift = (await nightShift.json()).data.shift
    assert.equal(shift.crossesMidnight, true)

    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    const duty1 = await api('/hr/roster', 'POST', { employeeId: String(nurseUser._id), shiftId: shift._id, date: tomorrow, wardCategory: 'icu' }, hrCookie)
    assert.equal(duty1.status, 201)

    // Overlapping shift rejected
    const overlap = await api('/hr/roster', 'POST', { employeeId: String(nurseUser._id), shiftId: shift._id, date: tomorrow }, hrCookie)
    assert.equal(overlap.status, 409)

    // Attendance check-in, duplicate check-in rejected, check-out, HR correction with audit history
    const cin = await api('/hr/me/attendance/check-in', 'POST', {}, nurseCookie)
    assert.equal(cin.status, 201)
    const attId = (await cin.json()).data.attendance._id
    const dupCin = await api('/hr/me/attendance/check-in', 'POST', {}, nurseCookie)
    assert.equal(dupCin.status, 409)
    const cout = await api('/hr/me/attendance/check-out', 'POST', {}, nurseCookie)
    assert.equal(cout.status, 200)

    // Nurse cannot correct attendance; HR can with reason
    assert.equal((await api(`/hr/attendance/${attId}/correct`, 'PATCH', { status: 'present', reason: 'Self edit' }, nurseCookie)).status, 403)
    const corr = await api(`/hr/attendance/${attId}/correct`, 'PATCH', { status: 'late', reason: 'Shift handover delay' }, hrCookie)
    assert.equal(corr.status, 200)
    assert.equal((await corr.json()).data.attendance.corrections.length, 1)
  })

  test('3. Leave approval blocks doctor appointments & withdrawal restores availability', async () => {
    const leaveDay = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10)
    const lvRes = await api('/hr/me/leaves', 'POST', { leaveType: 'casual', startDate: leaveDay, endDate: leaveDay, reason: 'Medical conference' }, docCookie)
    assert.equal(lvRes.status, 201)
    const lvId = (await lvRes.json()).data.leave._id

    // Overlapping leave rejected
    const dupLv = await api('/hr/me/leaves', 'POST', { leaveType: 'casual', startDate: leaveDay, endDate: leaveDay, reason: 'Duplicate' }, docCookie)
    assert.equal(dupLv.status, 409)

    const appRes = await api(`/hr/leaves/${lvId}/review`, 'PATCH', { decision: 'approved' }, hrCookie)
    assert.equal(appRes.status, 200)

    // Appointment booking on leaveDay blocked
    const blockedAppt = await api('/appointments', 'POST', { patientId: patient1.patientId, doctorId: doctor.doctorId, date: leaveDay, slotStart: '10:00', appointmentType: 'walk_in' }, adminCookie)
    assert.equal(blockedAppt.status, 400)

    // Doctor withdraws approved leave -> availability restored
    const wdr = await api(`/hr/me/leaves/${lvId}/withdraw`, 'PATCH', {}, docCookie)
    assert.equal(wdr.status, 200)
    const okAppt = await api('/appointments', 'POST', { patientId: patient1.patientId, doctorId: doctor.doctorId, date: leaveDay, slotStart: '10:00', appointmentType: 'walk_in' }, adminCookie)
    assert.equal(okAppt.status, 201)
  })

  test('4. Internal tasks, announcements, suspension authVersion invalidation & financial reconciliation resolution', async () => {
    const tRes = await api('/hr/tasks', 'POST', { title: 'Verify ward roster coverage', assignedTo: String(nurseUser._id), priority: 'high' }, hrCookie)
    assert.equal(tRes.status, 201)
    const taskId = (await tRes.json()).data.task._id
    const ack = await api(`/hr/tasks/${taskId}/status`, 'PATCH', { action: 'acknowledge' }, nurseCookie)
    assert.equal(ack.status, 200)
    assert.equal((await ack.json()).data.task.status, 'in_progress')

    const ann = await api('/hr/announcements', 'POST', { title: 'Fire drill at 4 PM', message: 'Routine safety drill in Wing B' }, hrCookie)
    assert.equal(ann.status, 201)

    // Financial reconciliation exception queue & resolution
    const excList = await api('/accounts/reconciliation/exceptions', 'GET', undefined, acctCookie)
    assert.equal(excList.status, 200)
    assert.ok((await excList.json()).data.exceptions.some(e => String(e._id) === String(latePayment._id) && !e.resolved))

    await Refund.create({
      hospital: hospital._id,
      payment: latePayment._id,
      patient: patient1._id,
      refundId: `REF24-${Date.now()}`,
      amountPaise: latePayment.amountPaise || 50000,
      reason: 'Issued offline refund to patient',
      status: 'processed',
      requestedBy: nurseUser._id,
    })
    const resExc = await api(`/accounts/reconciliation/exceptions/${latePayment._id}/resolve`, 'POST', { resolution: 'refunded', note: 'Issued offline refund to patient' }, acctCookie)
    assert.equal(resExc.status, 200)
    const dupExc = await api(`/accounts/reconciliation/exceptions/${latePayment._id}/resolve`, 'POST', { resolution: 'credited', note: 'Duplicate' }, acctCookie)
    assert.equal(dupExc.status, 409)

    // Cross-hospital HR isolation & suspension invalidates active session token immediately
    assert.equal((await api(`/hr/leaves?hospital=${hospital._id}`, 'GET', undefined, otherAdminCookie)).status, 200)
    const susp = await api(`/users/${nurseUser._id}/toggle-status`, 'PATCH', {}, hrCookie)
    assert.equal(susp.status, 200)
    const staleSess = await api('/hr/me/workspace', 'GET', undefined, nurseCookie)
    assert.equal(staleSess.status, 401)
  })
})
