require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Patient = require('../src/models/Patient')
const Doctor = require('../src/models/Doctor')
const Department = require('../src/models/Department')
const CustomRole = require('../src/models/CustomRole')
const AuditLog = require('../src/models/AuditLog')
const Appointment = require('../src/models/Appointment')
const Admission = require('../src/models/Admission')
const Bed = require('../src/models/Bed')
const TestBooking = require('../src/models/TestBooking')
const Payment = require('../src/models/Payment')
const DischargeRequest = require('../src/models/DischargeRequest')

describe('Phase 2 tenant-scoped management APIs', () => {
  let server
  let base
  let hospitalA
  let hospitalB
  let adminA
  let adminB
  let superAdmin
  let cookieA
  let cookieB
  let cookieSuper
  let patientA
  let patientB
  let departmentA
  let departmentB
  let doctorA
  let staffA

  async function api(path, { cookie, ...options } = {}) {
    const headers = { Origin: 'http://localhost:5173', ...(options.headers || {}) }
    if (cookie) headers.cookie = cookie
    return fetch(`${base}${path}`, { ...options, headers })
  }
  function json(method, body, cookie, path) {
    return api(path, { method, cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  }

  before(async () => {
    assert.ok(process.env.JWT_SECRET?.length >= 32, 'Configure backend/.env before running integration tests')
    await connectDatabase()
    await Promise.all([Hospital.init(), User.init(), Patient.init(), Doctor.init(), Department.init(), CustomRole.init()])
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`
    hospitalA = await Hospital.create({ name: `Phase 2 Test A ${stamp}`, code: `P2A-${stamp}` })
    hospitalB = await Hospital.create({ name: `Phase 2 Test B ${stamp}`, code: `P2B-${stamp}` })
    adminA = await User.create({ name: 'Synthetic Admin A', email: `phase2-a-${stamp}@example.test`, password: await User.hashPassword('Test-Admin-Password-123'), role: 'hospital_admin', hospital: hospitalA._id })
    adminB = await User.create({ name: 'Synthetic Admin B', email: `phase2-b-${stamp}@example.test`, password: await User.hashPassword('Test-Admin-Password-123'), role: 'hospital_admin', hospital: hospitalB._id })
    superAdmin = await User.create({ name: 'Synthetic System Admin', email: `phase2-super-${stamp}@example.test`, password: await User.hashPassword('Test-Admin-Password-123'), role: 'super_admin' })
    cookieA = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: adminA._id.toString() }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    cookieB = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: adminB._id.toString() }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    cookieSuper = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: superAdmin._id.toString() }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    base = `http://127.0.0.1:${server.address().port}/api/v1`
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (hospitalA && hospitalB) {
      const hospitals = [hospitalA._id, hospitalB._id]
      await Promise.all([
        Patient.deleteMany({ hospital: { $in: hospitals } }),
        Doctor.deleteMany({ hospital: { $in: hospitals } }),
        Department.deleteMany({ hospital: { $in: hospitals } }),
        User.deleteMany({ hospital: { $in: hospitals } }),
        CustomRole.deleteMany({ hospital: { $in: hospitals } }),
        User.deleteOne({ _id: superAdmin?._id }),
        AuditLog.deleteMany({ hospital: { $in: hospitals } }),
        Appointment.deleteMany({ hospital: { $in: hospitals } }),
        Admission.deleteMany({ hospital: { $in: hospitals } }),
        Bed.deleteMany({ hospital: { $in: hospitals } }),
        TestBooking.deleteMany({ hospital: { $in: hospitals } }),
        Payment.deleteMany({ hospital: { $in: hospitals } }),
        DischargeRequest.deleteMany({ hospital: { $in: hospitals } }),
        Hospital.deleteMany({ _id: { $in: hospitals } }),
      ])
    }
    await mongoose.disconnect()
  })

  test('rejects unauthenticated patient reads', async () => {
    const response = await api('/patients')
    assert.equal(response.status, 401)
  })

  test('creates hospital-specific defaults and custom departments', async () => {
    const response = await api('/departments', { cookie: cookieA })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.data.departments.length, 10)
    assert.ok(body.data.departments.some((department) => department.name === 'General Medicine'))
    assert.ok(body.data.departments.every((department) => String(department.hospital._id) === String(hospitalA._id)))
    const created = await json('POST', { name: 'Sleep Medicine', description: 'Sleep health services' }, cookieA, '/departments')
    assert.equal(created.status, 201)
    departmentA = (await created.json()).data.department
    const searched = await api('/departments?search=Sleep%20Medicine', { cookie: cookieA })
    assert.equal((await searched.json()).data.departments[0].name, 'Sleep Medicine')
    const deactivated = await api(`/departments/${departmentA._id}/toggle-status`, { method: 'PATCH', cookie: cookieA })
    assert.equal((await deactivated.json()).data.department.isActive, false)
    const activated = await api(`/departments/${departmentA._id}/toggle-status`, { method: 'PATCH', cookie: cookieA })
    assert.equal((await activated.json()).data.department.isActive, true)
    const listB = await api('/departments', { cookie: cookieB })
    const departmentsB = (await listB.json()).data.departments
    assert.equal(departmentsB.length, 10)
    assert.ok(departmentsB.every((department) => String(department.hospital._id) === String(hospitalB._id)))
    const scoped = await json('POST', { name: 'Hospital A Specialty', hospital: hospitalB._id }, cookieA, '/departments')
    assert.equal(scoped.status, 201)
    assert.equal(String((await scoped.json()).data.department.hospital), String(hospitalA._id), 'hospital admin scope must override submitted tenant IDs')
  })

  test('registers patients with atomic globally unique IDs and omits diagnoses', async () => {
    const basePatient = { fullName: 'Synthetic Patient Alpha', age: 34, gender: 'female', mobile: '9876543210', bloodGroup: 'O+' }
    const responses = await Promise.all(Array.from({ length: 4 }, (_, index) => json('POST', { ...basePatient, fullName: `${basePatient.fullName} ${index}` }, cookieA, '/patients')))
    assert.ok(responses.every((response) => response.status === 201))
    const records = await Promise.all(responses.map((response) => response.json()))
    const ids = records.map((record) => record.data.patient.patientId)
    assert.equal(new Set(ids).size, ids.length)
    assert.match(ids[0], /^HMS-\d{4}-\d{6}$/)
    patientA = records[0].data.patient
    assert.equal(Object.hasOwn(patientA, 'diagnosis'), false)
    const other = await json('POST', { ...basePatient, fullName: 'Synthetic Patient Beta' }, cookieB, '/patients')
    assert.equal(other.status, 201)
    patientB = (await other.json()).data.patient
    assert.notEqual(patientA.patientId, patientB.patientId)
    await assert.rejects(Patient.create({ ...basePatient, patientId: patientA.patientId, hospital: hospitalB._id }), (error) => error.code === 11000)
  })

  test('searches patients by ID, name and mobile, paginates, and blocks cross-hospital profiles', async () => {
    const byId = await api(`/patients?search=${encodeURIComponent(patientA.patientId)}`, { cookie: cookieA })
    const byName = await api('/patients?search=Synthetic%20Patient%20Alpha', { cookie: cookieA })
    const byMobile = await api('/patients?search=9876543210', { cookie: cookieA })
    const page = await api('/patients?page=1&limit=2', { cookie: cookieA })
    assert.equal((await byId.json()).data.patients[0].patientId, patientA.patientId)
    assert.equal((await byName.json()).data.patients.length, 4)
    assert.equal((await byMobile.json()).data.patients.length, 4)
    assert.equal((await page.json()).data.pagination.limit, 2)
    assert.equal((await api(`/patients/${patientB.patientId}`, { cookie: cookieA })).status, 404)
  })

  test('creates departments and doctors only with a department from the same hospital', async () => {
    const departmentResponse = await json('POST', { name: 'Family Medicine' }, cookieB, '/departments')
    assert.equal(departmentResponse.status, 201)
    departmentB = (await departmentResponse.json()).data.department
    const doctor = { fullName: 'Synthetic Doctor One', department: departmentA._id, qualification: 'MBBS, MD', specialization: 'Family medicine', experience: 8, mobile: '9876543211', consultationFees: 600, availableDays: ['Monday', 'Wednesday'], availableFrom: '09:00', availableTo: '13:00' }
    const created = await json('POST', doctor, cookieA, '/doctors')
    assert.equal(created.status, 201)
    doctorA = (await created.json()).data.doctor
    assert.match(doctorA.doctorId, /^DOC-\d{4}-\d{6}$/)
    const foreignDepartment = await json('POST', { ...doctor, fullName: 'Wrong Hospital Doctor', department: departmentB._id }, cookieA, '/doctors')
    assert.equal(foreignDepartment.status, 400)
    assert.equal((await api(`/doctors/${doctorA.doctorId}`, { cookie: cookieB })).status, 404)
    const filtered = await api(`/doctors?department=${departmentA._id}`, { cookie: cookieA })
    assert.equal((await filtered.json()).data.doctors[0].doctorId, doctorA.doctorId)
  })

  test('doctor public contacts require approval and appointment creation snapshots duration and fee', async () => {
    const slug = `phase12-${Date.now()}`
    hospitalA.publicSlug = slug; await hospitalA.save()
    await Doctor.updateOne({ _id: doctorA._id }, { $set: { mobilePublicApproved: false, emailPublicApproved: false, appointmentDurationMinutes: 60, availableDays: ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'], availableFrom: '00:00', availableTo: '23:00', mobile: '9876543211', email: 'doctor@example.test' } })
    let response = await api(`/public/hospitals/${slug}/doctors`); let row = (await response.json()).data.doctors.find((item) => item.doctorId === doctorA.doctorId)
    assert.equal(row.publicMobile, ''); assert.equal(row.publicEmail, '')
    assert.equal(Object.hasOwn(row, 'mobile'), false); assert.equal(Object.hasOwn(row, 'email'), false)
    response = await json('PUT', { mobilePublicApproved: true, consultationFees: 850 }, cookieA, `/doctors/${doctorA.doctorId}`)
    assert.equal(response.status, 200)
    row = (await (await api(`/public/hospitals/${slug}/doctors`)).json()).data.doctors.find((item) => item.doctorId === doctorA.doctorId)
    assert.equal(row.publicMobile, '9876543211'); assert.equal(row.publicEmail, '')
    const tomorrow = new Date(Date.now() + 86400000); const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(tomorrow)
    const dayAfter = new Date(Date.now() + 2 * 86400000); const leaveDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(dayAfter)
    await Doctor.updateOne({ _id: doctorA._id }, { $set: { blockedSlots: [{ date, slotStart: '10:00' }], leaveDates: [leaveDate] } })
    const slots = (await (await api(`/public/hospitals/${slug}/doctors/${doctorA.doctorId}/slots?date=${date}`)).json()).data.slots
    assert.ok(slots.includes('09:00')); assert.ok(!slots.includes('10:00')); assert.equal(slots.includes('09:30'), false)
    const leaveSlots = (await (await api(`/public/hospitals/${slug}/doctors/${doctorA.doctorId}/slots?date=${leaveDate}`)).json()).data.slots
    assert.deepEqual(leaveSlots, [])
    const appointment = await json('POST', { patientId: patientA.patientId, doctorId: doctorA.doctorId, date, slotStart: '09:00' }, cookieA, '/appointments')
    assert.equal(appointment.status, 201)
    const created = (await appointment.json()).data.appointment
    assert.equal(created.consultationFee, 850); assert.equal(created.durationMinutes, 60)
    const conflict = await json('POST', { patientId: patientA.patientId, doctorId: doctorA.doctorId, date, slotStart: '09:00' }, cookieA, '/appointments')
    assert.equal(conflict.status, 409)
    const unavailableReschedule = await json('PATCH', { date: leaveDate, slotStart: '09:00' }, cookieA, `/appointments/${created.appointmentId}/reschedule`)
    assert.equal(unavailableReschedule.status, 400)
    const rescheduleDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 3 * 86400000))
    const rescheduled = await json('PATCH', { date: rescheduleDate, slotStart: '11:00' }, cookieA, `/appointments/${created.appointmentId}/reschedule`)
    assert.equal(rescheduled.status, 200)
    const prematureCompletion = await json('PATCH', { status: 'completed' }, cookieA, `/appointments/${created.appointmentId}/status`)
    assert.equal(prematureCompletion.status, 400)
    await Doctor.updateOne({ _id: doctorA._id }, { $set: { consultationFees: 1200 } })
    const persisted = await Appointment.findById(created._id)
    assert.equal(persisted.consultationFee, 850, 'existing appointment charge snapshot remains stable after fee changes')
  })

  test('dashboard patient and doctor counts stay within each hospital', async () => {
    const [statsAResponse, statsBResponse] = await Promise.all([api('/dashboard/stats', { cookie: cookieA }), api('/dashboard/stats', { cookie: cookieB })])
    const [statsA, statsB] = await Promise.all([statsAResponse.json(), statsBResponse.json()])
    assert.equal(statsA.data.totalPatients, 4)
    assert.equal(statsA.data.availableDoctors, 1)
    assert.equal(statsB.data.totalPatients, 1)
    assert.equal(statsB.data.availableDoctors, 0)
  })

  test('dashboard returns real tenant-scoped operations, captured collections, queues and transactions', async () => {
    const now = new Date(), patient2 = await Patient.create({ patientId: `P2D-${Date.now()}`, hospital: hospitalA._id, fullName: 'Synthetic Dashboard Patient', gender: 'prefer_not_to_say', mobile: '9876543290' })
    await Promise.all([
      Appointment.create({ appointmentId: `APT-D-${Date.now()}`, hospital: hospitalA._id, patient: patientA._id, doctor: doctorA._id, department: departmentA._id, appointmentDate: now, slotStart: '13:30', tokenNumber: 9211, bookingStatus: 'pending' }),
      Admission.create({ admissionId: `ADM-D-${Date.now()}`, hospital: hospitalA._id, patient: patientA._id, preferredCategory: 'general_ward', reason: 'Synthetic dashboard admission', status: 'admitted' }),
      Admission.create({ admissionId: `ADM-D2-${Date.now()}`, hospital: hospitalA._id, patient: patient2._id, preferredCategory: 'general_ward', reason: 'Synthetic pending admission', status: 'requested' }),
      Bed.create({ hospital: hospitalA._id, room: new mongoose.Types.ObjectId(), bedNumber: `DASH-A-${Date.now()}`, category: 'general_ward', status: 'available' }),
      Bed.create({ hospital: hospitalA._id, room: new mongoose.Types.ObjectId(), bedNumber: `DASH-O-${Date.now()}`, category: 'general_ward', status: 'occupied' }),
      TestBooking.create({ bookingId: `LAB-D-${Date.now()}`, hospital: hospitalA._id, patient: patientA._id, items: [{ test: new mongoose.Types.ObjectId(), name: 'Synthetic CBC', category: 'Blood Tests', price: 0 }], totalAmount: 0, preferredDate: now, slotStart: '09:00', bookingStatus: 'processing', results: [{ test: new mongoose.Types.ObjectId(), testName: 'Synthetic CBC', value: 'Pending', verificationStatus: 'pending' }] }),
      DischargeRequest.create({ dischargeId: `DIS-D-${Date.now()}`, hospital: hospitalA._id, admission: new mongoose.Types.ObjectId(), patient: patientA._id, doctor: doctorA._id, proposedDate: now, reason: 'Synthetic pending discharge', initiatedBy: adminA._id }),
      Payment.create({ paymentId: `PAY-D-${Date.now()}`, hospital: hospitalA._id, patient: patientA._id, serviceType: 'appointment', serviceReference: new mongoose.Types.ObjectId(), amountPaise: 123450, currency: 'INR', status: 'captured', description: 'Synthetic captured appointment', capturedAt: now }),
    ])
    const response = await api('/dashboard/stats', { cookie: cookieA }), stats = (await response.json()).data
    assert.equal(response.status, 200)
    assert.equal(stats.todayAppointments, 1)
    assert.equal(stats.admittedPatients, 1)
    assert.equal(stats.availableBeds, 1)
    assert.equal(stats.occupiedBeds, 1)
    assert.equal(stats.pendingTestReports, 1)
    assert.equal(stats.todayRevenue, 1234.5)
    assert.equal(stats.pendingActions.admissions, 1)
    assert.equal(stats.pendingActions.discharges, 1)
    assert.equal(stats.pendingActions.appointments, 1)
    assert.equal(stats.pendingActions.laboratory, 1)
    assert.equal(stats.recentTransactions[0].status, 'captured')
    assert.equal(stats.recentTransactions[0].patientId, patientA.patientId)
    const foreign = (await (await api('/dashboard/stats', { cookie: cookieB })).json()).data
    assert.equal(foreign.todayAppointments, 0)
    assert.equal(foreign.admittedPatients, 0)
    assert.equal(foreign.todayRevenue, 0)

    const restricted = await User.create({ name: 'Dashboard Limited User', email: `dashboard-limited-${Date.now()}@example.test`, password: await User.hashPassword('Test-Admin-Password-123'), role: 'receptionist', hospital: hospitalA._id, customPermissions: ['dashboard:view', 'patients:view'] })
    const restrictedCookie = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: restricted._id.toString() }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    const limited = (await (await api('/dashboard/stats', { cookie: restrictedCookie })).json()).data
    assert.equal(limited.totalPatients, 5)
    assert.equal(limited.activeDoctors, null)
    assert.equal(limited.todayAppointments, null)
    assert.equal(limited.pendingActions.admissions, null)
    assert.deepEqual(limited.recentTransactions, [])
  })

  test('creates staff, rejects invalid roles, and prevents cross-hospital staff access', async () => {
    const body = { name: 'Synthetic Receptionist', employeeId: `EMP-${Date.now()}`, email: `reception-${Date.now()}@example.test`, password: 'Synthetic-Staff-Password-123', role: 'receptionist', mobile: '9876543212', department: departmentA._id, permissions: ['patients:view', 'doctors:view'] }
    const invalid = await json('POST', { ...body, role: 'super_admin' }, cookieA, '/users')
    assert.equal(invalid.status, 400)
    const created = await json('POST', body, cookieA, '/users')
    assert.equal(created.status, 201)
    staffA = (await created.json()).data.user
    assert.equal(staffA.role, 'receptionist')
    assert.equal(staffA.employeeId, body.employeeId)
    assert.equal(staffA.department.id, String(departmentA._id))
    assert.equal(Object.hasOwn(staffA, 'password'), false)
    assert.deepEqual(staffA.permissions, ['patients:view', 'doctors:view'])
    assert.equal((await api(`/users/${staffA.id}`, { cookie: cookieB })).status, 404)
    assert.equal((await api(`/users/${staffA.id}`, { cookie: cookieA })).status, 200)
    const staffCookie = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: staffA.id }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    assert.equal((await api('/patients', { cookie: staffCookie })).status, 200)
    assert.equal((await json('POST', { fullName: 'Unauthorized Synthetic Patient', age: 27, gender: 'male', mobile: '9876543299' }, staffCookie, '/patients')).status, 403)
    assert.equal((await json('POST', { ...body, email: `duplicate-employee-${Date.now()}@example.test` }, cookieA, '/users')).status, 409)
    assert.equal((await json('PUT', { department: departmentB._id }, cookieA, `/users/${staffA.id}`)).status, 400)
    const departmentC = (await (await json('POST', { name: `Phase 10 Transfer ${Date.now()}` }, cookieA, '/departments')).json()).data.department
    const assignedHead = await json('PUT', { head: staffA.id }, cookieA, `/departments/${departmentA._id}`)
    assert.equal(assignedHead.status, 200)
    assert.equal((await assignedHead.json()).data.department.head._id, staffA.id)
    const transferred = await json('PUT', { department: departmentC._id }, cookieA, `/users/${staffA.id}`)
    assert.equal(transferred.status, 200)
    assert.equal((await transferred.json()).data.user.department.id, String(departmentC._id))
    assert.equal((await (await api(`/departments/${departmentA._id}`, { cookie: cookieA })).json()).data.department.head, null)
    const departmentMembers = await api(`/users?department=${departmentC._id}`, { cookie: cookieA })
    assert.equal((await departmentMembers.json()).data.users[0].id, staffA.id)
    const limited = await User.create({ name: 'Synthetic Limited Manager', email: `phase10-limited-${Date.now()}@example.test`, password: await User.hashPassword('Synthetic-Staff-Password-123'), role: 'receptionist', hospital: hospitalA._id, customPermissions: ['users:create'] })
    const limitedCookie = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: limited._id.toString() }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    assert.equal((await api('/roles', { cookie: limitedCookie })).status, 403)
    const escalated = await json('POST', { name: 'Unauthorized Escalation', email: `phase10-escalation-${Date.now()}@example.test`, password: 'Synthetic-Staff-Password-123', role: 'accountant', permissions: ['accounts:view'] }, limitedCookie, '/users')
    assert.equal(escalated.status, 403)
    const overrideEscalated = await json('POST', { name: 'Unauthorized Override', email: `phase11-override-${Date.now()}@example.test`, password: 'Synthetic-Staff-Password-123', role: 'receptionist', permissionOverrides: { allow: ['accounts:view'], deny: [] } }, limitedCookie, '/users')
    assert.equal(overrideEscalated.status, 403)
    const roleAResponse = await json('POST', { name: 'Clinical Viewer', permissions: ['patients:view', 'appointments:view'] }, cookieA, '/roles')
    assert.equal(roleAResponse.status, 201)
    const roleA = (await roleAResponse.json()).data.role
    const roleBResponse = await json('POST', { name: 'Private Tenant Role', permissions: ['patients:view'] }, cookieB, '/roles')
    assert.equal(roleBResponse.status, 201)
    const roleB = (await roleBResponse.json()).data.role
    assert.equal((await (await api('/roles', { cookie: cookieB })).json()).data.roles.some(role => role._id === roleA._id), false)
    const beforeRoleChange = await User.findById(staffA.id)
    const staleRoleCookie = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: staffA.id, authVersion: beforeRoleChange.authVersion }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    assert.equal((await json('PUT', { customRole: roleB._id }, cookieA, `/users/${staffA.id}`)).status, 400)
    const assignedRole = await json('PUT', { customRole: roleA._id, permissionOverrides: { allow: ['doctors:view'], deny: ['appointments:view'] } }, cookieA, `/users/${staffA.id}`)
    assert.equal(assignedRole.status, 200)
    assert.equal((await api('/auth/me', { cookie: staleRoleCookie })).status, 401)
    const currentStaff = await User.findById(staffA.id)
    const currentStaffCookie = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: staffA.id, authVersion: currentStaff.authVersion }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    assert.equal((await api('/patients', { cookie: currentStaffCookie })).status, 200)
    assert.equal((await api('/doctors', { cookie: currentStaffCookie })).status, 200)
    assert.equal((await api('/appointments', { cookie: currentStaffCookie })).status, 403)
    const roleUpdated = await json('PUT', { permissions: ['patients:view'] }, cookieA, `/roles/${roleA._id}`)
    assert.equal(roleUpdated.status, 200)
    assert.equal((await api('/doctors', { cookie: currentStaffCookie })).status, 401)
    const updatedStaff = await User.findById(staffA.id)
    const updatedStaffCookie = `${process.env.COOKIE_NAME || 'hms_token'}=${jwt.sign({ sub: staffA.id, authVersion: updatedStaff.authVersion }, process.env.JWT_SECRET, { expiresIn: '10m', issuer: 'careflow-hms', audience: 'careflow-users' })}`
    assert.equal((await api('/doctors', { cookie: updatedStaffCookie })).status, 200)
    const roleOff = await api(`/roles/${roleA._id}/toggle-status`, { method: 'PATCH', cookie: cookieA })
    assert.equal((await roleOff.json()).data.role.isActive, false)
    assert.equal((await api('/auth/me', { cookie: updatedStaffCookie })).status, 401)
    const protectedAdmin = await json('PUT', { permissions: [] }, cookieSuper, `/users/${adminA._id}`)
    assert.equal(protectedAdmin.status, 404)
    assert.equal((await api(`/users/${adminA._id}/toggle-status`, { method: 'PATCH', cookie: cookieSuper })).status, 404)
    assert.equal((await User.findById(adminA._id)).isActive, true)
    const suspended = await api(`/users/${staffA.id}/toggle-status`, { method: 'PATCH', cookie: cookieA })
    assert.equal(suspended.status, 200)
    assert.equal((await api('/auth/me', { cookie: staffCookie })).status, 401)
  })

  test('Super Admin can manage a selected tenant without losing system-level scope', async () => {
    const created = await json('POST', { name: 'Synthetic Lab Staff', email: `system-staff-${Date.now()}@example.test`, password: 'Synthetic-Staff-Password-123', role: 'lab_staff', hospital: hospitalB._id, permissions: ['patients:view'] }, cookieSuper, '/users')
    assert.equal(created.status, 201)
    const staff = (await created.json()).data.user
    assert.equal(String(staff.hospital.id), String(hospitalB._id))
    const listed = await api(`/users?hospital=${hospitalB._id}&search=Synthetic%20Lab%20Staff`, { cookie: cookieSuper })
    assert.equal((await listed.json()).data.users[0].id, String(staff.id))
    assert.equal((await api(`/patients/${patientB.patientId}`, { cookie: cookieSuper })).status, 403)
  })

  test('audits writes and maintains department doctor counts', async () => {
    const department = await api(`/departments/${departmentA._id}`, { cookie: cookieA })
    assert.equal((await department.json()).data.department.doctorCount, 1)
    const logs = await AuditLog.countDocuments({ hospital: hospitalA._id, action: { $in: ['patient.create', 'doctor.create', 'department.create', 'department.head.assign', 'user.create', 'user.department.transfer', 'user.deactivate'] } })
    assert.ok(logs >= 3)
  })
})
