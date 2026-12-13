const fs = require('fs')
const path = require('path')
const mongoose = require('mongoose')
const Hospital = require('../models/Hospital')
const User = require('../models/User')
const Department = require('../models/Department')
const Doctor = require('../models/Doctor')
const Patient = require('../models/Patient')
const MedicalTest = require('../models/MedicalTest')
const Room = require('../models/Room')
const Bed = require('../models/Bed')
const Appointment = require('../models/Appointment')
const Admission = require('../models/Admission')
const { nextIdentifier, nextCounter } = require('../services/sequence')

const BLOCKED_DBS = new Set(['careflow_hms_dev', 'careflow_hms', 'careflow_hms_prod', 'careflow_hms_production'])

const HOSPITALS = [
  {
    name: 'Apex Care Multispecialty Hospital',
    code: 'APEX-CARE',
    email: 'contact@apexcare.demo',
    phone: '+91 80 4120 8800',
    address: '42 Residency Road, Bengaluru 560025',
    welcomeMessage: 'Welcome to Apex Care. Book consultations, lab tests, and track your care.',
    primaryColor: '#087E8B',
    secondaryColor: '#149B9B',
    domain: 'apexcare.demo',
  },
  {
    name: 'Lotus Wellness & General Hospital',
    code: 'LOTUS-WELL',
    email: 'care@lotuswell.demo',
    phone: '+91 20 2610 4400',
    address: '18 Bund Garden Road, Pune 411001',
    welcomeMessage: 'Compassionate care for every family at Lotus Wellness.',
    primaryColor: '#1D5B79',
    secondaryColor: '#468B97',
    domain: 'lotuswell.demo',
  },
]

const DOCTOR_SPECS = [
  { dept: 'Cardiology', desc: 'Heart and vascular care', name: 'Dr. Aarav Deshmukh', qual: 'DM, MD, MBBS', spec: 'Interventional Cardiology', exp: 14, fee: 900 },
  { dept: 'General Medicine', desc: 'Primary adult care', name: 'Dr. Meera Krishnan', qual: 'MD, MBBS', spec: 'Internal Medicine', exp: 10, fee: 500 },
  { dept: 'Orthopedics', desc: 'Bone and joint care', name: 'Dr. Vikramaditya Sen', qual: 'MS Ortho, MBBS', spec: 'Joint Replacement', exp: 12, fee: 750 },
  { dept: 'Pediatrics', desc: 'Child and infant care', name: 'Dr. Ananya Kulkarni', qual: 'MD Pediatrics', spec: 'Pediatric Care', exp: 9, fee: 550 },
  { dept: 'Gynecology', desc: 'Women and maternity care', name: 'Dr. Priya Nair', qual: 'MS OBG, MBBS', spec: 'Obstetrics & Gynecology', exp: 11, fee: 700 },
]

const LAB_TESTS = [
  { code: 'CBC-01', name: 'Complete Blood Count (CBC)', category: 'Blood Tests', price: 450, prep: 'No special preparation required' },
  { code: 'LFT-02', name: 'Liver Function Test (LFT)', category: 'Blood Tests', price: 850, prep: '8 hours fasting recommended' },
  { code: 'KFT-03', name: 'Kidney Function Test (KFT)', category: 'Blood Tests', price: 800, prep: 'Stay hydrated' },
  { code: 'LIP-04', name: 'Lipid Profile', category: 'Blood Tests', price: 700, prep: '10-12 hours overnight fasting' },
  { code: 'HBA-05', name: 'HbA1c (Glycated Hemoglobin)', category: 'Blood Tests', price: 550, prep: 'No fasting required' },
  { code: 'TSH-06', name: 'Thyroid Profile (T3, T4, TSH)', category: 'Hormone Tests', price: 650, prep: 'Morning sample preferred' },
  { code: 'URI-07', name: 'Urine Routine & Microscopy', category: 'Urine Tests', price: 250, prep: 'Mid-stream clean catch sample' },
  { code: 'ECG-08', name: '12-Lead ECG', category: 'Heart Tests', price: 400, prep: 'Wear comfortable clothing' },
  { code: 'ECHO-09', name: '2D Echocardiography', category: 'Heart Tests', price: 1800, prep: 'Bring prior ECG if available' },
  { code: 'XRAY-10', name: 'Chest X-Ray (PA View)', category: 'Imaging Tests', price: 600, prep: 'Remove metallic jewelry' },
]

const DEMO_PASS = 'DemoPass@2026!'

async function seedDemo({ uri, publicPortalBase = 'http://192.168.0.114:3000' } = {}) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed demo data in production')
  }
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 })
  const dbName = mongoose.connection.name
  if (BLOCKED_DBS.has(String(dbName || '').toLowerCase())) {
    await mongoose.disconnect()
    throw new Error(`Refusing to seed demo data into protected database "${dbName}"`)
  }

  try {
    const hashPass = await User.hashPassword(DEMO_PASS)
    const superEmail = 'superadmin@careflow.demo'
    if (!await User.exists({ email: superEmail })) {
      await User.create({ name: 'Careflow Demo Super Admin', email: superEmail, password: hashPass, role: 'super_admin' })
    }

    const docReport = []

    for (const hSpec of HOSPITALS) {
      let hospital = await Hospital.findOne({ code: hSpec.code })
      if (!hospital) {
        hospital = await Hospital.create({
          name: hSpec.name,
          code: hSpec.code,
          email: hSpec.email,
          phone: hSpec.phone,
          address: hSpec.address,
          settings: {
            revisitFreeDays: 30,
            payment: { enabled: true, mode: 'test', currency: 'INR', invoicePrefix: hSpec.code.slice(0, 4), admissionAdvance: { type: 'fixed', value: 500 } },
            branding: { displayName: hSpec.name, primaryColor: hSpec.primaryColor, secondaryColor: hSpec.secondaryColor, welcomeMessage: hSpec.welcomeMessage },
          },
        })
      }

      const adminEmail = `admin@${hSpec.domain}`
      if (!await User.exists({ email: adminEmail })) {
        await User.create({ name: `${hSpec.code} Admin`, email: adminEmail, password: hashPass, role: 'hospital_admin', hospital: hospital._id })
      }

      const staffAccounts = [
        { role: 'receptionist', email: `reception@${hSpec.domain}`, name: `${hSpec.code} Reception`, perms: ['dashboard:view', 'patients:view', 'patients:create', 'patients:edit', 'appointments:view', 'appointments:create', 'appointments:edit', 'revisits:view', 'doctors:view', 'departments:view', 'tests:view', 'tests:create'] },
        { role: 'lab_staff', email: `lab@${hSpec.domain}`, name: `${hSpec.code} Lab Staff`, perms: ['dashboard:view', 'tests:view', 'tests:edit', 'tests:manage', 'tests:approve'] },
        { role: 'ward_manager', email: `ward@${hSpec.domain}`, name: `${hSpec.code} Admission & Discharge`, perms: ['dashboard:view', 'patients:view', 'doctors:view', 'admissions:view', 'admissions:create', 'admissions:edit', 'admissions:manage', 'discharges:view', 'discharges:create', 'discharges:edit', 'discharges:manage', 'nursing:view', 'nursing:manage'] },
        { role: 'nursing_staff', email: `nurse@${hSpec.domain}`, name: `${hSpec.code} Nursing Staff`, perms: [], assignedWardCategories: ['general_ward'] },
        { role: 'hr_manager', email: `hr@${hSpec.domain}`, name: `${hSpec.code} HR Manager`, perms: [] },
        { role: 'accountant', email: `accounts@${hSpec.domain}`, name: `${hSpec.code} Accounts`, perms: ['dashboard:view', 'accounts:view', 'accounts:create', 'accounts:edit', 'accounts:manage', 'reports:view', 'discharges:view'] },
      ]
      for (const s of staffAccounts) {
        const existingStaff = await User.findOne({ email: s.email })
        if (!existingStaff) {
          await User.create({ name: s.name, email: s.email, password: hashPass, role: s.role, hospital: hospital._id, customPermissions: s.perms, ...(s.assignedWardCategories ? { assignedWardCategories: s.assignedWardCategories } : {}) })
        } else if ((s.role === 'receptionist' && !existingStaff.customPermissions?.includes('tests:create')) || (s.role === 'accountant' && !existingStaff.customPermissions?.includes('accounts:create')) || (s.role === 'ward_manager' && (!existingStaff.customPermissions?.includes('nursing:manage') || !existingStaff.customPermissions?.includes('admissions:create')))) {
          existingStaff.customPermissions = s.perms
          await existingStaff.save()
        }
      }

      const createdDoctors = []
      for (let i = 0; i < DOCTOR_SPECS.length; i++) {
        const d = DOCTOR_SPECS[i]
        const deptSlug = `${d.dept.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
        let dept = await Department.findOne({ hospital: hospital._id, slug: deptSlug })
        if (!dept) {
          dept = await Department.create({ hospital: hospital._id, name: d.dept, slug: deptSlug, description: d.desc })
        }
        const docEmail = `doctor${i + 1}@${hSpec.domain}`
        const docPerms = ['dashboard:view', 'appointments:view', 'appointments:edit', 'revisits:view', 'tests:view', 'tests:create', 'admissions:view', 'admissions:approve', 'discharges:view', 'discharges:edit', 'discharges:approve', 'patients:view', 'pharmacy:view', 'pharmacy:create', 'pharmacy:manage']
        let docUser = await User.findOne({ email: docEmail })
        if (!docUser) {
          docUser = await User.create({
            name: d.name,
            email: docEmail,
            password: hashPass,
            role: 'doctor',
            hospital: hospital._id,
            department: dept._id,
            customPermissions: docPerms,
          })
        } else if (!docUser.customPermissions?.includes('pharmacy:view') || !docUser.customPermissions?.includes('tests:view')) {
          docUser.customPermissions = docPerms
          await docUser.save()
        }
        let doc = await Doctor.findOne({ hospital: hospital._id, user: docUser._id })
        if (!doc) {
          doc = await Doctor.create({
            hospital: hospital._id,
            user: docUser._id,
            doctorId: await nextIdentifier('DOC'),
            fullName: d.name,
            department: dept._id,
            qualification: d.qual,
            specialization: d.spec,
            experience: d.exp,
            mobile: `98000${hSpec.code === 'APEX-CARE' ? '1' : '2'}000${i}`,
            email: docEmail,
            consultationFees: d.fee,
            appointmentDurationMinutes: 30,
            availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
            availableFrom: '08:00',
            availableTo: '21:00',
          })
        }
        createdDoctors.push({ doc, email: docEmail, dept })
      }

      for (const t of LAB_TESTS) {
        if (!await MedicalTest.exists({ hospital: hospital._id, code: t.code })) {
          await MedicalTest.create({ hospital: hospital._id, code: t.code, name: t.name, category: t.category, price: t.price, preparationInstructions: t.prep })
        }
      }

      const roomConfigs = [
        { num: 'GW-101', cat: 'general_ward', cap: 3, rate: 1500, floor: '1' },
        { num: 'PR-201', cat: 'private_room', cap: 2, rate: 3500, floor: '2' },
        { num: 'VIP-301', cat: 'vip_room', cap: 1, rate: 6500, floor: '3' },
        { num: 'ICU-401', cat: 'icu', cap: 2, rate: 9000, floor: '4' },
      ]
      let firstBed = null
      let firstRoom = null
      for (const r of roomConfigs) {
        let room = await Room.findOne({ hospital: hospital._id, roomNumber: r.num })
        if (!room) {
          room = await Room.create({ hospital: hospital._id, roomNumber: r.num, category: r.cat, capacity: r.cap, perDayCharge: r.rate, floor: r.floor })
        }
        if (!firstRoom && r.cat === 'general_ward') firstRoom = room
        for (let b = 1; b <= r.cap; b++) {
          const bedNum = `${r.num}-B${b}`
          let bed = await Bed.findOne({ hospital: hospital._id, room: room._id, bedNumber: bedNum })
          if (!bed) {
            bed = await Bed.create({ hospital: hospital._id, room: room._id, bedNumber: bedNum, category: r.cat, status: 'available' })
          }
          if (!firstBed && r.cat === 'general_ward') firstBed = bed
        }
      }

      // Synthetic Patients
      const suffix = hSpec.code === 'APEX-CARE' ? '1' : '2'
      const patientSpecs = [
        { key: 'freeRevisit', fullName: `Kiran Rao (${hSpec.code})`, mobile: `98111${suffix}0001`, age: 35, gender: 'female' },
        { key: 'paidRevisit', fullName: `Suresh Patel (${hSpec.code})`, mobile: `98111${suffix}0002`, age: 48, gender: 'male' },
        { key: 'admitted', fullName: `Neha Gupta (${hSpec.code})`, mobile: `98111${suffix}0003`, age: 41, gender: 'female' },
        { key: 'general', fullName: `Arjun Mehta (${hSpec.code})`, mobile: `98111${suffix}0004`, age: 29, gender: 'male' },
      ]

      const seededPatients = {}
      for (const ps of patientSpecs) {
        let pt = await Patient.findOne({ hospital: hospital._id, mobile: ps.mobile })
        if (!pt) {
          pt = await Patient.create({
            patientId: await nextIdentifier('HMS'),
            hospital: hospital._id,
            fullName: ps.fullName,
            age: ps.age,
            gender: ps.gender,
            mobile: ps.mobile,
          })
        }
        seededPatients[ps.key] = pt
      }

      // Sample completed visit 5 days ago (free revisit eligible)
      if (!await Appointment.exists({ hospital: hospital._id, patient: seededPatients.freeRevisit._id })) {
        const d5 = new Date(Date.now() - 5 * 86400000)
        await Appointment.create({
          appointmentId: await nextIdentifier('APT'),
          hospital: hospital._id,
          patient: seededPatients.freeRevisit._id,
          doctor: createdDoctors[0].doc._id,
          department: createdDoctors[0].dept._id,
          appointmentDate: d5,
          slotStart: '10:00',
          durationMinutes: 30,
          consultationFee: createdDoctors[0].doc.consultationFees,
          tokenNumber: await nextCounter(`token-demo-${hospital._id}-5d`),
          bookingStatus: 'completed',
          paymentStatus: 'paid',
          slotReserved: false,
        })
      }

      // Sample completed visit 40 days ago (paid revisit)
      if (!await Appointment.exists({ hospital: hospital._id, patient: seededPatients.paidRevisit._id })) {
        const d40 = new Date(Date.now() - 40 * 86400000)
        await Appointment.create({
          appointmentId: await nextIdentifier('APT'),
          hospital: hospital._id,
          patient: seededPatients.paidRevisit._id,
          doctor: createdDoctors[1].doc._id,
          department: createdDoctors[1].dept._id,
          appointmentDate: d40,
          slotStart: '11:00',
          durationMinutes: 30,
          consultationFee: createdDoctors[1].doc.consultationFees,
          tokenNumber: await nextCounter(`token-demo-${hospital._id}-40d`),
          bookingStatus: 'completed',
          paymentStatus: 'paid',
          slotReserved: false,
        })
      }

      // Active admission for discharge testing
      if (!await Admission.exists({ hospital: hospital._id, patient: seededPatients.admitted._id })) {
        const adm = await Admission.create({
          admissionId: await nextIdentifier('ADM'),
          hospital: hospital._id,
          patient: seededPatients.admitted._id,
          preferredCategory: 'general_ward',
          reason: 'Post-operative monitoring (Demo)',
          guardianName: 'Rajesh Gupta',
          guardianMobile: `98222${suffix}0003`,
          assignedDoctor: createdDoctors[1].doc._id,
          room: firstRoom._id,
          bed: firstBed._id,
          roomRatePaise: 150000,
          estimatedChargesPaise: 150000,
          status: 'admitted',
          admissionDate: new Date(Date.now() - 2 * 86400000),
          doctorApprovedAt: new Date(Date.now() - 2 * 86400000),
        })
        await Bed.updateOne({ _id: firstBed._id }, { $set: { status: 'occupied', currentAdmission: adm._id } })
      }

      docReport.push({
        hospital,
        adminEmail,
        staffAccounts,
        doctors: createdDoctors,
        patients: seededPatients,
        lanPortalUrl: `${publicPortalBase.replace(/\/$/, '')}/portal/${hospital.publicSlug}`,
        localPortalUrl: `http://localhost:3000/portal/${hospital.publicSlug}`,
      })
    }

    const mdLines = [
      '# Careflow HMS — Interactive Demo Accounts & Testing Guide',
      '',
      '> Synthetic demo data only. Never use these accounts in production.',
      '',
      `- **Admin Web App**: \`http://localhost:3000\``,
      `- **Demo Database**: \`${dbName}\` (isolated from \`careflow_hms_dev\` and \`careflow_hms_test\`)`,
      `- **Shared Demo Password (all staff/admin accounts)**: \`${DEMO_PASS}\``,
      `- **Super Admin**: \`superadmin@careflow.demo\` / \`${DEMO_PASS}\``,
      '',
    ]

    for (const item of docReport) {
      mdLines.push(`## ${item.hospital.name} (\`${item.hospital.code}\`)`)
      mdLines.push('')
      mdLines.push(`- **Local Patient Portal**: ${item.localPortalUrl}`)
      mdLines.push(`- **Mobile LAN Patient Portal**: ${item.lanPortalUrl}`)
      mdLines.push(`- **Hospital Admin**: \`${item.adminEmail}\` / \`${DEMO_PASS}\``)
      for (const s of item.staffAccounts) {
        mdLines.push(`- **${s.role}**: \`${s.email}\` / \`${DEMO_PASS}\``)
      }
      mdLines.push('- **Doctors**:')
      for (const d of item.doctors) {
        mdLines.push(`  - ${d.doc.fullName} (${d.dept.name}, ₹${d.doc.consultationFees}): \`${d.email}\` / \`${DEMO_PASS}\``)
      }
      mdLines.push('- **Synthetic Patients (use Mock OTP shown on screen)**:')
      mdLines.push(`  - Free Revisit Eligible (5d ago): \`${item.patients.freeRevisit.patientId}\` | Mobile: \`${item.patients.freeRevisit.mobile}\` | Age: \`${item.patients.freeRevisit.age}\``)
      mdLines.push(`  - Paid Revisit (40d ago): \`${item.patients.paidRevisit.patientId}\` | Mobile: \`${item.patients.paidRevisit.mobile}\` | Age: \`${item.patients.paidRevisit.age}\``)
      mdLines.push(`  - Currently Admitted (for Discharge): \`${item.patients.admitted.patientId}\` | Mobile: \`${item.patients.admitted.mobile}\` | Age: \`${item.patients.admitted.age}\``)
      mdLines.push(`  - General Existing Patient: \`${item.patients.general.patientId}\` | Mobile: \`${item.patients.general.mobile}\` | Age: \`${item.patients.general.age}\``)
      mdLines.push('')
    }

    mdLines.push('## Quick Service Testing Guide')
    mdLines.push('1. **QR & Mobile**: Sign in as Hospital Admin -> click **Patient QR** in the topbar -> scan on phone (same Wi-Fi) or open the portal link.')
    mdLines.push('2. **New Patient**: Choose **Register as a new patient**, submit details, enter the `[Test OTP: ...]` code, and save your generated `HMS-...` Patient ID.')
    mdLines.push('3. **Appointment + Simulated Payment + Doctor Inbox**: Book a doctor slot -> click **Pay consultation fee** -> click **Simulate Payment Success** -> sign in as that doctor to see the notification bell & appointment queue.')
    mdLines.push('4. **Medical Tests**: Select tests from the 10-test catalog, pay via simulated checkout, then sign in as Lab Staff to collect sample, enter & verify results, and complete.')
    mdLines.push('5. **Admission & Discharge**: Submit admission request or sign in with the `Currently Admitted` patient to request discharge, then process as Doctor + Ward/Admin.')
    mdLines.push('6. **Free vs Paid Revisit**: Test `Free Revisit Eligible` (₹0, no gateway) vs `Paid Revisit` (40d expired -> simulated payment required).')

    const outPath = path.resolve(__dirname, '../../../DEMO_ACCOUNTS.md')
    fs.writeFileSync(outPath, mdLines.join('\n'), 'utf8')
    return { dbName, hospitals: docReport.length, demoAccountsPath: outPath }
  } finally {
    await mongoose.disconnect()
  }
}

module.exports = { seedDemo }

