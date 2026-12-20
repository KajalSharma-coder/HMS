require('dotenv').config()
const { describe, test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const jwt = require('jsonwebtoken')
const app = require('../src/app')
const { connectDatabase } = require('../src/config/db')
const Hospital = require('../src/models/Hospital')
const User = require('../src/models/User')
const Department = require('../src/models/Department')
const Doctor = require('../src/models/Doctor')
const Patient = require('../src/models/Patient')
const Appointment = require('../src/models/Appointment')
const NotificationOtp = require('../src/models/NotificationOtp')
const NotificationOtpRateLimit = require('../src/models/NotificationOtpRateLimit')
const { hmac } = require('../src/services/patientOtp')
const AuditLog = require('../src/models/AuditLog')

describe('Phase 3 QR patient portal and scheduling', { concurrency: 1 }, () => {
  let server, base, hospital, otherHospital, adminCookie, doctorCookie, department, doctor, doctorUser, portalUrl, slug, foreignPatient, foreignAppointment
  async function request(path, options={}) { return fetch(`${base}${path}`, { ...options, headers: { Origin: 'http://localhost:5173', ...(options.headers || {}) } }) }
  async function post(path, body, token) { return request(path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)}) }
  before(async()=>{
    assert.ok(process.env.JWT_SECRET?.length>=32,'Configure backend/.env before integration tests')
    await connectDatabase(); await Promise.all([Hospital.init(),User.init(),Department.init(),Doctor.init(),Patient.init(),Appointment.init(),NotificationOtp.init()])
    const stamp=`${Date.now()}-${Math.floor(Math.random()*10000)}`
    hospital=await Hospital.create({name:'Phase 3 Portal Test',code:`P3-${stamp}`})
    otherHospital=await Hospital.create({name:'Phase 3 Other Test',code:`P3X-${stamp}`})
    const admin=await User.create({name:'Portal Admin',email:`p3-${stamp}@example.test`,password:await User.hashPassword('Synthetic-Test-Password-123'),role:'hospital_admin',hospital:hospital._id})
    adminCookie=`${process.env.COOKIE_NAME||'hms_token'}=${jwt.sign({sub:String(admin._id)},process.env.JWT_SECRET,{expiresIn:'10m',issuer:'careflow-hms',audience:'careflow-users'})}`
    department=await Department.create({name:'Portal Cardiology',slug:'portal-cardiology',hospital:hospital._id})
    foreignPatient=await Patient.create({patientId:`HMS-2099-${String(Math.floor(Math.random()*999999)).padStart(6,'0')}`,hospital:otherHospital._id,fullName:'Foreign Synthetic Patient',age:25,gender:'female',mobile:'9876543210'})
    const foreignDepartment=await Department.create({hospital:otherHospital._id,name:'Foreign Portal Department',slug:'foreign-portal-department'})
    const foreignDoctor=await Doctor.create({doctorId:`DOC-P3X-${stamp}`,hospital:otherHospital._id,department:foreignDepartment._id,fullName:'Foreign Test Doctor',qualification:'MBBS',specialization:'General',experience:5,mobile:'9876543223',consultationFees:300})
    foreignAppointment=await Appointment.create({appointmentId:`APT-2099-${String(Math.floor(Math.random()*999999)).padStart(6,'0')}`,hospital:otherHospital._id,patient:foreignPatient._id,doctor:foreignDoctor._id,department:foreignDepartment._id,appointmentDate:new Date(Date.now()+30*86400000),slotStart:'10:00',tokenNumber:1})
    const istDay=(d)=>new Intl.DateTimeFormat('en-US',{weekday:'long',timeZone:'Asia/Kolkata'}).format(d);const future=new Date(Date.now()+40*86400000);const day=istDay(future)
    doctor=await Doctor.create({doctorId:`DOC-P3-${stamp}`,hospital:hospital._id,department:department._id,fullName:'Portal Test Doctor',qualification:'MBBS, MD',specialization:'Cardiology',experience:10,mobile:'9876543222',consultationFees:500,availableDays:[day],availableFrom:'09:00',availableTo:'12:00'})
    doctorUser=await User.create({name:'Assigned Doctor',email:`p3-doctor-${stamp}@example.test`,password:await User.hashPassword('Synthetic-Test-Password-123'),role:'doctor',hospital:hospital._id,customPermissions:['appointments:view','appointments:edit']})
    doctor.user=doctorUser._id;await doctor.save()
    doctorCookie=`${process.env.COOKIE_NAME||'hms_token'}=${jwt.sign({sub:String(doctorUser._id)},process.env.JWT_SECRET,{expiresIn:'10m',issuer:'careflow-hms',audience:'careflow-users'})}`
    server=app.listen(0);await new Promise(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}/api/v1`
    const qr=await request(`/hospitals/${hospital._id}/qr`,{headers:{cookie:adminCookie}});assert.equal(qr.status,200);const payload=(await qr.json()).data;portalUrl=payload.url;slug=new URL(portalUrl).pathname.split('/').pop()
  })
  after(async()=>{
    if(server) await new Promise(resolve=>server.close(resolve))
    if(hospital&&otherHospital) await Promise.all([Appointment.deleteMany({hospital:{$in:[hospital._id,otherHospital._id]}}),NotificationOtp.deleteMany({hospital:{$in:[hospital._id,otherHospital._id]}}),NotificationOtpRateLimit.deleteMany({hospital:{$in:[hospital._id,otherHospital._id]}}),Patient.deleteMany({hospital:{$in:[hospital._id,otherHospital._id]}}),Doctor.deleteMany({hospital:{$in:[hospital._id,otherHospital._id]}}),Department.deleteMany({hospital:{$in:[hospital._id,otherHospital._id]}}),User.deleteMany({hospital:{$in:[hospital._id,otherHospital._id]}}),AuditLog.deleteMany({hospital:{$in:[hospital._id,otherHospital._id]}}),Hospital.deleteMany({_id:{$in:[hospital._id,otherHospital._id]}})])
    await mongoose.disconnect()
  })
  test('QR returns a random portal URL without database identifiers and inactive hospitals are hidden',async()=>{
    assert.ok(!portalUrl.includes(String(hospital._id)));assert.match(slug,/^[A-Za-z0-9_-]{16,}$/)
    assert.equal((await request(`/public/hospitals/${slug}`)).status,200)
    await Hospital.updateOne({_id:hospital._id},{$set:{isActive:false}})
    assert.equal((await request(`/public/hospitals/${slug}`)).status,404)
    assert.equal((await request(`/hospitals/${hospital._id}/qr`,{headers:{cookie:adminCookie}})).status,403)
    await Hospital.updateOne({_id:hospital._id},{$set:{isActive:true}})
  })
  test('lists only active tenant doctors and supports department filtering',async()=>{
    const response=await request(`/public/hospitals/${slug}/doctors?department=${department.slug}`);assert.equal(response.status,200)
    const list=(await response.json()).data.doctors;assert.equal(list.length,1);assert.equal(list[0].doctorId,doctor.doctorId);assert.equal(Object.hasOwn(list[0],'mobile'),false)
    assert.equal((await (await request(`/public/hospitals/${slug}/doctors?department=wrong`)).json()).data.doctors.length,0)
    assert.equal((await request(`/public/hospitals/invalid-slug/doctors`)).status,404)
  })
  test('hospital staff cannot read another hospital appointment',async()=>{
    assert.equal((await request(`/appointments/${foreignAppointment.appointmentId}`,{headers:{cookie:adminCookie}})).status,404)
  })
  test('doctor appointment access is limited to the linked doctor profile',async()=>{
    const patient=await Patient.create({patientId:`HMS-2098-${String(Math.floor(Math.random()*999999)).padStart(6,'0')}`,hospital:hospital._id,fullName:'Assigned Appointment Patient',age:40,gender:'male',mobile:'9876543255'})
    const otherDoctor=await Doctor.create({doctorId:`DOC-P3-OTHER-${Date.now()}`,hospital:hospital._id,department:department._id,fullName:'Unassigned Test Doctor',qualification:'MBBS',specialization:'Cardiology',experience:5,mobile:'9876543256',consultationFees:400})
    const assigned=await Appointment.create({appointmentId:`APT-2098-${String(Math.floor(Math.random()*999999)).padStart(6,'0')}`,hospital:hospital._id,patient:patient._id,doctor:doctor._id,department:department._id,appointmentDate:new Date(Date.now()+50*86400000),slotStart:'09:00',tokenNumber:21})
    const unassigned=await Appointment.create({appointmentId:`APT-2098-${String(Math.floor(Math.random()*999999)).padStart(6,'0')}`,hospital:hospital._id,patient:patient._id,doctor:otherDoctor._id,department:department._id,appointmentDate:new Date(Date.now()+50*86400000),slotStart:'10:00',tokenNumber:22})
    const list=await request('/appointments',{headers:{cookie:doctorCookie}});assert.equal(list.status,200);assert.deepEqual((await list.json()).data.appointments.map(a=>a.appointmentId),[assigned.appointmentId])
    assert.equal((await request(`/appointments/${unassigned.appointmentId}`,{headers:{cookie:doctorCookie}})).status,404)
    const scoped=await request(`/appointments?doctor=${otherDoctor.doctorId}`,{headers:{cookie:doctorCookie}});assert.equal((await scoped.json()).data.appointments.length,0)
  })
  test('registration, multi-factor verification, atomic booking and patient cancellation',async()=>{
    const istDay=(d)=>new Intl.DateTimeFormat('en-US',{weekday:'long',timeZone:'Asia/Kolkata'}).format(d);const dateObj=new Date(Date.now()+40*86400000);while(!doctor.availableDays.includes(istDay(dateObj))) dateObj.setDate(dateObj.getDate()+1)
    const date=dateObj.toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})
    const registered = await Patient.create({patientId:`HMS-2097-${String(Math.floor(Math.random()*999999)).padStart(6,'0')}`,hospital:hospital._id,fullName:'Synthetic Portal Patient',age:37,gender:'female',mobile:'9876543218',email:`p3-pat-${Date.now()}@example.test`,emailVerified:true})
    const challengeResponse=await post(`/public/hospitals/${slug}/patient-access`,{patientId:registered.patientId,mobile:'9876543218',age:37});assert.equal(challengeResponse.status,202);const challenge=(await challengeResponse.json()).data;assert.ok(challenge.challengeId);assert.equal(challenge.accessToken,undefined)
    await NotificationOtp.updateOne({_id:challenge.challengeId},{$set:{codeHash:hmac(`${challenge.challengeId}:314159`)}})
    assert.equal((await post(`/public/hospitals/${slug}/patient-otp/verify`,{challengeId:challenge.challengeId,code:'000000'})).status,401)
    const wrongHospital=await post(`/public/hospitals/${otherHospital.publicSlug}/patient-otp/verify`,{challengeId:challenge.challengeId,code:'314159'});assert.equal(wrongHospital.status,401)
    const verifiedSession=await post(`/public/hospitals/${slug}/patient-otp/verify`,{challengeId:challenge.challengeId,code:'314159'});assert.equal(verifiedSession.status,200);const verifiedToken=(await verifiedSession.json()).data.accessToken;assert.ok(verifiedToken)
    assert.equal((await post(`/public/hospitals/${slug}/patient-otp/verify`,{challengeId:challenge.challengeId,code:'314159'})).status,401)
    assert.equal((await post(`/public/hospitals/${slug}/patient-access`,{patientId:registered.patientId,age:37})).status,400)
    assert.equal((await post(`/public/hospitals/${slug}/appointments`,{doctorId:doctor.doctorId,date,slotStart:'09:00'},verifiedToken)).status,201)
    const conflict=await post(`/public/hospitals/${slug}/appointments`,{doctorId:doctor.doctorId,date,slotStart:'09:00'},verifiedToken);assert.equal(conflict.status,409)
    const appointment=(await Appointment.findOne({hospital:hospital._id,patient:(await Patient.findOne({patientId:registered.patientId}))._id})).appointmentId
    const cancelled=await request(`/public/hospitals/${slug}/appointments/${appointment}/cancel`,{method:'POST',headers:{authorization:`Bearer ${verifiedToken}`}});assert.equal(cancelled.status,200)
  })
  test('rejects cross-hospital portal access and overlapping concurrent requests',async()=>{
    const mkPortal = async (fullName, mobile, idx) => { const p = await Patient.create({ patientId: `HMS-2095-${idx}${String(Date.now()).slice(-5)}`, hospital: hospital._id, fullName, age: 22 + idx, gender: idx % 2 ? 'female' : 'male', mobile, email: `p3-c-${idx}-${Date.now()}@example.test`, emailVerified: true }); return jwt.sign({ sub: String(p._id), hospital: String(hospital._id) }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'careflow-hms', audience: 'hms-patient-portal' }) }
    const istDay=(d)=>new Intl.DateTimeFormat('en-US',{weekday:'long',timeZone:'Asia/Kolkata'}).format(d);const dateObj=new Date(Date.now()+41*86400000);while(!doctor.availableDays.includes(istDay(dateObj))) dateObj.setDate(dateObj.getDate()+1);const date=dateObj.toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})
    const tokens=await Promise.all([mkPortal('Concurrent Patient','9876543277',1),mkPortal('Race Patient Two','9876543278',2),mkPortal('Race Patient Three','9876543279',3)]);const results=await Promise.all(tokens.map(token=>post(`/public/hospitals/${slug}/appointments`,{doctorId:doctor.doctorId,date,slotStart:'09:00'},token)));assert.equal(results.filter(r=>r.status===201).length,1);assert.equal(results.filter(r=>r.status===409).length,2)
    const foreign=await post(`/public/hospitals/${slug}/patient-access`,{patientId:foreignPatient.patientId,mobile:'9876543210',age:25});assert.equal(foreign.status,202);const foreignData=(await foreign.json()).data;assert.ok(foreignData.challengeId);assert.equal(foreignData.accessToken,undefined)
  })
  test('portal translation catalog includes English and Hindi flow labels',async()=>{
    const {getPortalMessages}=await import('../../frontend/src/i18n/portal.js')
    assert.equal(getPortalMessages('en').book,'Book appointment')
    assert.equal(getPortalMessages('hi').book,'अपॉइंटमेंट बुक करें')
    assert.equal(getPortalMessages('hi').upcoming,'जल्द आ रहा है')
    assert.equal(getPortalMessages('fr').confirm,getPortalMessages('en').confirm)
  })
})
