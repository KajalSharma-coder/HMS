#!/usr/bin/env node
/**
 * Careflow HMS — Idempotent Production-Safe Demo Hospital Provisioner
 *
 * - DryRun by default (read-only)
 * - Strict production target guard: requires HMS_DEPLOY_ENV=production, --production,
 *   --allow-cloud, and --apply, with connected DB matching HMS_PROD_DB_NAME (careflow_hms_prod)
 * - Never drops, resets, or modifies other hospitals or existing records
 * - Blocks live Razorpay payments and external email/SMS/WhatsApp delivery for the demo tenant
 * - Keeps demo subscription/entitlement separate from real DIGISKY revenue (offline ₹0 internal plan)
 */
const crypto = require('node:crypto')
const path = require('node:path')
const mongoose = require('mongoose')

require('dotenv').config({ path: path.resolve(process.cwd(), '.env') })

const Hospital = require('../models/Hospital')
const User = require('../models/User')
const Department = require('../models/Department')
const Doctor = require('../models/Doctor')
const Patient = require('../models/Patient')
const Appointment = require('../models/Appointment')
const MedicalTest = require('../models/MedicalTest')
const TestBooking = require('../models/TestBooking')
const Room = require('../models/Room')
const Bed = require('../models/Bed')
const Admission = require('../models/Admission')
const DischargeRequest = require('../models/DischargeRequest')
const {
  Medicine,
  InventoryItem,
  InventoryStock,
  Warehouse,
  Supplier,
  StockBatch,
  Prescription,
} = require('../models/Operations')
const Expense = require('../models/Expense')
const { ShiftDefinition, DutyAssignment } = require('../models/HrOperations')
const { InpatientVital, NursingCareTask } = require('../models/InpatientCare')
const { SubscriptionPlan, HospitalSubscription } = require('../models/SaasBilling')
const { ALL_HMS_MODULES, buildModuleMap } = require('../config/saasModules')
const { ROLE_PERMISSIONS } = require('../config/constants')
const { nextIdentifier } = require('../services/sequence')

const DEMO_HOSPITAL_CODE = 'CAREFLOW-DEMO'
const DEMO_HOSPITAL_NAME = 'Careflow Demo Hospital (DEMO)'
const DEMO_PLAN_CODE = 'DEMO_INTERNAL'

function strongPassword(explicit) {
  const clean = String(explicit || '').trim()
  if (clean.length >= 10) return clean
  return `CfDemo!${crypto.randomBytes(8).toString('base64url')}9`
}

async function runProvisionDemoTenant({
  apply = false,
  allowCloud = false,
  production = false,
  expectedDb = undefined,
  env = process.env,
} = {}) {
  const dbName = mongoose.connection?.db?.databaseName || mongoose.connection?.name || ''
  const deployEnv = String(env.HMS_DEPLOY_ENV || '').trim().toLowerCase()
  const isTest = String(env.NODE_ENV || '').trim().toLowerCase() === 'test' && dbName === 'careflow_hms_phase7_test'

  if (production && deployEnv !== 'production') {
    throw new Error('ABORTED: --production requires HMS_DEPLOY_ENV=production.')
  }
  if (!production && deployEnv === 'production' && !isTest) {
    throw new Error('ABORTED: HMS_DEPLOY_ENV=production requires explicit --production flag.')
  }

  const prodDb = String(env.HMS_PROD_DB_NAME || 'careflow_hms_prod').trim()
  const targetDb = expectedDb || (production ? prodDb : 'careflow_hms_staging')

  if (!isTest && dbName !== targetDb) {
    throw new Error(`ABORTED: Connected database "${dbName}" does not match strict target "${targetDb}".`)
  }
  if (!isTest && apply && !allowCloud) {
    throw new Error(`ABORTED: --apply against ${production ? 'production' : 'staging'} requires explicit --allow-cloud flag.`)
  }
  if (!isTest && apply && production && (!allowCloud || deployEnv !== 'production')) {
    throw new Error('ABORTED: Production --apply requires HMS_DEPLOY_ENV=production, --production, and --allow-cloud.')
  }

  const existingHospital = await Hospital.findOne({ code: DEMO_HOSPITAL_CODE }).lean()
  const report = {
    database: dbName,
    target: production ? 'production' : 'staging',
    mode: apply ? 'Apply' : 'DryRun',
    hospitalCode: DEMO_HOSPITAL_CODE,
    hospitalExists: Boolean(existingHospital),
    createdCounts: {},
    accounts: [],
    safeguards: {
      livePaymentsBlocked: true,
      externalNotificationsDisabled: true,
      demoRevenueExcludedFromDigisky: true,
    },
  }

  if (!apply) {
    report.plannedModules = ALL_HMS_MODULES.length
    report.plannedAccounts = [
      'demo.admin@careflow.demo',
      'demo.doctor@careflow.demo',
      'demo.receptionist@careflow.demo',
      'demo.nurse@careflow.demo',
      'demo.accounts@careflow.demo',
    ]
    return report
  }

  // 1. Hospital (tenant-scoped, demo-flagged, payments & external notifications disabled)
  let hospital = await Hospital.findOne({ code: DEMO_HOSPITAL_CODE })
  if (!hospital) {
    hospital = await Hospital.create({
      name: DEMO_HOSPITAL_NAME,
      code: DEMO_HOSPITAL_CODE,
      email: 'demo.hospital@careflow.demo',
      phone: '+91 141 400 0000',
      address: 'Demo Campus, Jaipur, Rajasthan (Synthetic Demo Tenant)',
      isActive: true,
      settings: {
        dischargeMode: 'simple',
        requireDepartmentClearances: false,
        requireBillingClearance: false,
        bedReleaseStatus: 'cleaning',
        modules: buildModuleMap(ALL_HMS_MODULES),
        branding: {
          displayName: DEMO_HOSPITAL_NAME,
          primaryColor: '#176c75',
          secondaryColor: '#56b6a5',
          welcomeMessage: 'Careflow HMS Interactive Demo Environment (Synthetic Data Only).',
        },
        notifications: {
          enabled: false,
          emailEnabled: false,
          whatsappEnabled: false,
          smsEnabled: false,
          pushEnabled: false,
        },
        payment: {
          enabled: false,
          mode: 'test',
          liveApproved: false,
          merchantAccountId: '',
          merchantName: 'Careflow Demo (Payments Disabled)',
          settlementMode: 'unconfigured',
        },
      },
    })
    report.createdCounts.hospital = 1
  } else {
    report.createdCounts.hospital = 0
  }

  // 2. Authorized Demo Entitlement (internal zero-revenue plan, zero SaasPayment/SaasInvoice)
  let demoPlan = await SubscriptionPlan.findOne({ planCode: DEMO_PLAN_CODE })
  if (!demoPlan) {
    demoPlan = await SubscriptionPlan.create({
      planCode: DEMO_PLAN_CODE,
      name: 'Careflow Demo Internal License',
      licensingModel: 'lifetime_perpetual',
      isActive: true,
      isTestPlan: true,
      publicationStatus: 'archived',
      isPublic: false,
      billingCycles: { monthlyPaise: 0, quarterlyPaise: 0, yearlyPaise: 0 },
      oneTimePaise: 0,
      setupFeePaise: 0,
      limits: { maxUsers: 50, maxDoctors: 25, maxBeds: 100, maxStorageBytes: 5 * 1024 * 1024 * 1024 },
      enabledModules: ALL_HMS_MODULES,
    })
  }
  const existingSub = await HospitalSubscription.findOne({ hospital: hospital._id }).lean()
  if (!existingSub) {
    await HospitalSubscription.create({
      subscriptionId: await nextIdentifier('SUB'),
      hospital: hospital._id,
      plan: demoPlan._id,
      billingCycle: 'one_time',
      licenseType: 'lifetime_perpetual',
      isPerpetual: true,
      status: 'active',
      gatewayMode: 'offline',
      planSnapshot: {
        planCode: DEMO_PLAN_CODE,
        name: 'Careflow Demo License (Non-Revenue)',
        licensingModel: 'lifetime_perpetual',
        limits: demoPlan.limits,
        enabledModules: ALL_HMS_MODULES,
      },
    })
    report.createdCounts.subscription = 1
  }

  // 3. Departments (idempotent)
  const deptSpecs = [
    { name: 'Cardiology', slug: 'cardiology', description: 'Demo heart & vascular unit' },
    { name: 'General Medicine', slug: 'general-medicine', description: 'Demo internal medicine' },
    { name: 'Orthopedics', slug: 'orthopedics', description: 'Demo bone & joint unit' },
    { name: 'Pediatrics', slug: 'pediatrics', description: 'Demo child care unit' },
  ]
  const departments = []
  let deptCreated = 0
  for (const spec of deptSpecs) {
    let d = await Department.findOne({ hospital: hospital._id, slug: spec.slug })
    if (!d) {
      d = await Department.create({ hospital: hospital._id, ...spec, isActive: true })
      deptCreated += 1
    }
    departments.push(d)
  }
  report.createdCounts.departments = deptCreated

  // 4. Demo Staff Accounts (Admin, Doctor, Receptionist, Nurse, Accounts)
  const adminPw = strongPassword(env.DEMO_ADMIN_PASSWORD)
  const staffPw = strongPassword(env.DEMO_STAFF_PASSWORD)
  const accountSpecs = [
    { key: 'admin', name: 'Demo Hospital Admin', email: 'demo.admin@careflow.demo', role: 'hospital_admin', pw: adminPw, dept: departments[0]._id },
    { key: 'doctor', name: 'Dr. Aarav Deshmukh (Demo)', email: 'demo.doctor@careflow.demo', role: 'doctor', pw: staffPw, dept: departments[0]._id },
    { key: 'receptionist', name: 'Demo Receptionist', email: 'demo.receptionist@careflow.demo', role: 'receptionist', pw: staffPw, dept: departments[1]._id },
    { key: 'nurse', name: 'Demo Nursing Staff', email: 'demo.nurse@careflow.demo', role: 'nursing_staff', pw: staffPw, dept: departments[0]._id },
    { key: 'accounts', name: 'Demo Accounts Officer', email: 'demo.accounts@careflow.demo', role: 'accountant', pw: staffPw, dept: departments[1]._id },
  ]
  const usersByKey = {}
  let usersCreated = 0
  for (const spec of accountSpecs) {
    let u = await User.findOne({ email: spec.email })
    if (!u) {
      u = await User.create({
        name: spec.name,
        email: spec.email,
        password: await User.hashPassword(spec.pw),
        role: spec.role,
        hospital: hospital._id,
        department: spec.dept,
        employeeId: await nextIdentifier('EMP'),
        customPermissions: ROLE_PERMISSIONS[spec.role] || [],
        isActive: true,
        mustChangePassword: false,
      })
      usersCreated += 1
      report.accounts.push({ role: spec.role, email: spec.email, created: true, temporaryPassword: spec.pw })
    } else {
      report.accounts.push({ role: spec.role, email: spec.email, created: false })
    }
    usersByKey[spec.key] = u
  }
  report.createdCounts.users = usersCreated

  // 5. Doctors (link demo.doctor@careflow.demo)
  const docSpecs = [
    { fullName: 'Dr. Aarav Deshmukh (Demo)', dept: departments[0]._id, qual: 'DM, MD, MBBS', spec: 'Cardiology', exp: 12, fee: 800, user: usersByKey.doctor?._id, email: 'demo.doctor@careflow.demo' },
    { fullName: 'Dr. Meera Krishnan (Demo)', dept: departments[1]._id, qual: 'MD, MBBS', spec: 'General Medicine', exp: 9, fee: 500, email: 'demo.med@careflow.demo' },
    { fullName: 'Dr. Vikram Sen (Demo)', dept: departments[2]._id, qual: 'MS Ortho', spec: 'Orthopedics', exp: 11, fee: 700, email: 'demo.ortho@careflow.demo' },
    { fullName: 'Dr. Ananya Kulkarni (Demo)', dept: departments[3]._id, qual: 'MD Pediatrics', spec: 'Pediatrics', exp: 8, fee: 550, email: 'demo.ped@careflow.demo' },
  ]
  const doctors = []
  let docsCreated = 0
  for (const spec of docSpecs) {
    let doc = await Doctor.findOne({ hospital: hospital._id, fullName: spec.fullName })
    if (!doc) {
      doc = await Doctor.create({
        doctorId: await nextIdentifier('DOC'),
        hospital: hospital._id,
        department: spec.dept,
        user: spec.user || null,
        fullName: spec.fullName,
        qualification: spec.qual,
        specialization: spec.spec,
        experience: spec.exp,
        mobile: '9000000101',
        email: spec.email,
        consultationFees: spec.fee,
        availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        availableFrom: '09:00',
        availableTo: '17:00',
      })
      docsCreated += 1
    }
    if (spec.user && String(usersByKey.doctor?.doctorProfileId || '') !== String(doc._id)) {
      await User.updateOne({ _id: spec.user }, { $set: { doctorProfileId: doc._id } })
    }
    doctors.push(doc)
  }
  report.createdCounts.doctors = docsCreated

  // 6. Synthetic Patients
  let patients = await Patient.find({ hospital: hospital._id }).limit(10)
  if (patients.length === 0) {
    const patSpecs = [
      { fullName: 'Demo Patient Asha', age: 36, gender: 'female', mobile: '9000000201', bloodGroup: 'B+' },
      { fullName: 'Demo Patient Rohan', age: 48, gender: 'male', mobile: '9000000202', bloodGroup: 'O+' },
      { fullName: 'Demo Patient Kavya', age: 29, gender: 'female', mobile: '9000000203', bloodGroup: 'A+' },
      { fullName: 'Demo Patient Suresh', age: 62, gender: 'male', mobile: '9000000204', bloodGroup: 'AB+' },
      { fullName: 'Demo Patient Neha', age: 11, gender: 'female', mobile: '9000000205', bloodGroup: 'O-' },
    ]
    patients = []
    for (const ps of patSpecs) {
      patients.push(await Patient.create({
        patientId: await nextIdentifier('HMS'),
        hospital: hospital._id,
        ...ps,
        email: `${ps.fullName.toLowerCase().replace(/[^a-z]+/g, '.')}@careflow.demo`,
      }))
    }
    report.createdCounts.patients = patients.length
  } else {
    report.createdCounts.patients = 0
  }

  // 7. Appointments
  if (await Appointment.countDocuments({ hospital: hospital._id }) === 0) {
    const today = new Date()
    await Appointment.create([
      {
        appointmentId: await nextIdentifier('APT'),
        tokenNumber: 101,
        hospital: hospital._id,
        patient: patients[0]._id,
        doctor: doctors[0]._id,
        department: departments[0]._id,
        appointmentDate: today,
        slotStart: '10:00',
        slotEnd: '10:30',
        status: 'scheduled',
        consultationFee: doctors[0].consultationFees,
      },
      {
        appointmentId: await nextIdentifier('APT'),
        tokenNumber: 102,
        hospital: hospital._id,
        patient: patients[1]._id,
        doctor: doctors[1]._id,
        department: departments[1]._id,
        appointmentDate: today,
        slotStart: '10:30',
        slotEnd: '11:00',
        status: 'checked_in',
        consultationFee: doctors[1].consultationFees,
      },
      {
        appointmentId: await nextIdentifier('APT'),
        tokenNumber: 103,
        hospital: hospital._id,
        patient: patients[2]._id,
        doctor: doctors[2]._id,
        department: departments[2]._id,
        appointmentDate: today,
        slotStart: '11:00',
        slotEnd: '11:30',
        status: 'completed',
        consultationFee: doctors[2].consultationFees,
      },
    ])
    report.createdCounts.appointments = 3
  }

  // 8. Laboratory & Radiology Tests + Bookings
  let tests = await MedicalTest.find({ hospital: hospital._id }).limit(10)
  if (tests.length === 0) {
    tests = await MedicalTest.create([
      { hospital: hospital._id, code: 'DEMO-CBC', name: 'Complete Blood Count (CBC)', category: 'Blood Tests', price: 450, isActive: true },
      { hospital: hospital._id, code: 'DEMO-LFT', name: 'Liver Function Test (LFT)', category: 'Blood Tests', price: 850, isActive: true },
      { hospital: hospital._id, code: 'DEMO-XRAY', name: 'Chest X-Ray (PA View)', category: 'Imaging Tests', price: 600, isActive: true },
      { hospital: hospital._id, code: 'DEMO-ECHO', name: '2D Echocardiography', category: 'Heart Tests', price: 1800, isActive: true },
    ])
    report.createdCounts.medicalTests = tests.length
  }
  if (await TestBooking.countDocuments({ hospital: hospital._id }) === 0) {
    const prefDate = new Date()
    prefDate.setHours(0, 0, 0, 0)
    await TestBooking.create([
      {
        bookingId: await nextIdentifier('LAB'),
        hospital: hospital._id,
        patient: patients[0]._id,
        items: [{ test: tests[0]._id, name: tests[0].name, category: tests[0].category, price: tests[0].price, requiresSample: true }],
        orderSource: 'doctor',
        referringDoctor: doctors[0]._id,
        bookingDate: new Date(),
        preferredDate: prefDate,
        slotStart: '09:30',
        slotNumber: 1,
        assignedLab: 'Central Lab',
        totalAmount: tests[0].price,
        bookingStatus: 'confirmed',
        paymentStatus: 'pending',
      },
      {
        bookingId: await nextIdentifier('LAB'),
        hospital: hospital._id,
        patient: patients[1]._id,
        items: [{ test: tests[2]._id, name: tests[2].name, category: tests[2].category, price: tests[2].price, requiresSample: false }],
        orderSource: 'doctor',
        referringDoctor: doctors[1]._id,
        bookingDate: new Date(),
        preferredDate: prefDate,
        slotStart: '10:30',
        slotNumber: 1,
        assignedLab: 'Radiology Suite',
        totalAmount: tests[2].price,
        bookingStatus: 'sample_collected',
        paymentStatus: 'pending',
      },
    ])
    report.createdCounts.testBookings = 2
  }

  // 9. Rooms, Beds, Admissions & Discharge Request
  let rooms = await Room.find({ hospital: hospital._id })
  let beds = await Bed.find({ hospital: hospital._id })
  if (rooms.length === 0) {
    const rSpecs = [
      { roomNumber: 'DEMO-G101', wardName: 'General Ward', category: 'general', perDayCharge: 1200, capacity: 2 },
      { roomNumber: 'DEMO-SP201', wardName: 'Semi-Private', category: 'semi_private', perDayCharge: 2500, capacity: 2 },
      { roomNumber: 'DEMO-PR301', wardName: 'Private Suite', category: 'private', perDayCharge: 4500, capacity: 1 },
      { roomNumber: 'DEMO-ICU01', wardName: 'Cardiac ICU', category: 'icu', perDayCharge: 7500, capacity: 1 },
    ]
    rooms = []
    beds = []
    for (const rs of rSpecs) {
      const r = await Room.create({ hospital: hospital._id, ...rs, isActive: true })
      rooms.push(r)
      for (let b = 1; b <= rs.capacity; b += 1) {
        beds.push(await Bed.create({
          hospital: hospital._id,
          room: r._id,
          bedNumber: `${rs.roomNumber}-B${b}`,
          category: rs.category,
          status: 'available',
        }))
      }
    }
    report.createdCounts.rooms = rooms.length
    report.createdCounts.beds = beds.length
  }

  if (await Admission.countDocuments({ hospital: hospital._id }) === 0 && beds.length >= 2) {
    const adm1 = await Admission.create({
      admissionId: await nextIdentifier('ADM'),
      hospital: hospital._id,
      patient: patients[3]._id,
      assignedDoctor: doctors[0]._id,
      room: rooms[3]._id,
      bed: beds[5]._id,
      preferredCategory: 'icu',
      admissionDate: new Date(Date.now() - 86400_000),
      status: 'admitted',
      reason: 'Demo cardiac observation',
    })
    await Bed.updateOne({ _id: beds[5]._id }, { $set: { status: 'occupied', currentAdmission: adm1._id } })

    const adm2 = await Admission.create({
      admissionId: await nextIdentifier('ADM'),
      hospital: hospital._id,
      patient: patients[1]._id,
      assignedDoctor: doctors[0]._id,
      room: rooms[0]._id,
      bed: beds[0]._id,
      preferredCategory: 'general',
      admissionDate: new Date(Date.now() - 86400_000),
      status: 'admitted',
      reason: 'Demo post-evaluation discharge',
    })
    await Bed.updateOne({ _id: beds[0]._id }, { $set: { status: 'occupied', currentAdmission: adm2._id } })

    await DischargeRequest.create({
      dischargeId: await nextIdentifier('DIS'),
      hospital: hospital._id,
      admission: adm2._id,
      patient: patients[1]._id,
      doctor: doctors[0]._id,
      initiatedBy: usersByKey.doctor._id,
      proposedDate: new Date(),
      reason: 'Clinically stable (Demo)',
      status: 'requested',
      clearances: {
        nursing: { status: 'not_applicable', notes: 'Not required by Simple Discharge policy' },
        pharmacy: { status: 'not_applicable', notes: 'Not required by Simple Discharge policy' },
        billing: { status: 'pending' },
        insurance: { status: 'not_applicable', notes: 'Not required by Simple Discharge policy' },
        handover: { status: 'not_applicable', notes: 'Not required by Simple Discharge policy' },
      },
    })

    await InpatientVital.create({
      hospital: hospital._id,
      admission: adm1._id,
      patient: patients[3]._id,
      recordedBy: usersByKey.nurse._id,
      temperatureC: 36.8,
      pulseBpm: 76,
      bloodPressureSystolic: 124,
      bloodPressureDiastolic: 80,
      spo2Percent: 98,
    })
    await NursingCareTask.create({
      hospital: hospital._id,
      admission: adm1._id,
      patient: patients[3]._id,
      title: 'Evening Vitals & ECG Check (Demo)',
      createdBy: usersByKey.doctor._id,
      assignedTo: usersByKey.nurse._id,
      status: 'pending',
    })
    report.createdCounts.admissions = 2
    report.createdCounts.discharges = 1
  }

  // 10. Pharmacy & Inventory + Prescription
  if (await Warehouse.countDocuments({ hospital: hospital._id }) === 0) {
    const wh = await Warehouse.create({ hospital: hospital._id, name: 'Demo Central Store', code: 'WH-DEMO-1', type: 'warehouse', isActive: true })
    const sup = await Supplier.create({ hospital: hospital._id, name: 'Demo MedSupply', contactPerson: 'Demo Vendor', phone: '9000000301', email: 'vendor@careflow.demo', isActive: true })
    const med = await Medicine.create({ hospital: hospital._id, code: 'MED-DEMO-01', name: 'Paracetamol 650mg (Demo)', category: 'General', unit: 'strip', reorderLevel: 20, isActive: true })
    await StockBatch.create({
      hospital: hospital._id,
      medicine: med._id,
      warehouse: wh._id,
      supplier: sup._id,
      batchNumber: 'DEMO-B001',
      expiryDate: new Date(Date.now() + 180 * 86400_000),
      purchaseQuantity: 100,
      availableQuantity: 100,
      purchasePrice: 30,
      sellingPrice: 50,
    })
    const invItem = await InventoryItem.create({ hospital: hospital._id, code: 'INV-DEMO-01', name: 'Sterile Gloves Box (Demo)', type: 'medical_consumable', reorderLevel: 10, isActive: true })
    await InventoryStock.create({ hospital: hospital._id, item: invItem._id, warehouse: wh._id, quantity: 50 })
    await Prescription.create({
      hospital: hospital._id,
      patient: patients[0]._id,
      doctor: doctors[0]._id,
      items: [{ medicine: med._id, medicineName: med.name, dosage: '1 tab', frequency: 'BID', duration: '5 days', quantity: 10 }],
      status: 'active',
      createdBy: usersByKey.doctor._id,
    })
    report.createdCounts.pharmacyAndInventory = 1
  }

  // 11. Accounts Demo Expense + HR Shift & Duty Assignment
  if (await Expense.countDocuments({ hospital: hospital._id }) === 0) {
    await Expense.create({
      hospital: hospital._id,
      category: 'Medical Supplies',
      amountPaise: 250000,
      description: 'Synthetic demo medical supply expense',
      referenceNumber: `EXP-DEMO-${Date.now()}`,
      paymentMethod: 'cash',
      status: 'approved',
      createdBy: usersByKey.accounts._id,
      approvedBy: usersByKey.admin._id,
    })
    report.createdCounts.expenses = 1
  }

  if (await ShiftDefinition.countDocuments({ hospital: hospital._id }) === 0) {
    const shift = await ShiftDefinition.create({ hospital: hospital._id, name: 'Morning Shift', code: 'DEMO-MORN', startTime: '08:00', endTime: '16:00' })
    const dateStr = new Date().toISOString().slice(0, 10)
    const startAt = new Date(`${dateStr}T08:00:00.000Z`)
    const endAt = new Date(`${dateStr}T16:00:00.000Z`)
    await DutyAssignment.create({
      hospital: hospital._id,
      employee: usersByKey.nurse._id,
      shift: shift._id,
      date: dateStr,
      startAt,
      endAt,
      department: departments[0]._id,
      status: 'scheduled',
      createdBy: usersByKey.admin._id,
    })
    report.createdCounts.shifts = 1
  }

  return report
}

if (require.main === module) {
  const apply = process.argv.includes('--apply')
  const allowCloud = process.argv.includes('--allow-cloud')
  const production = process.argv.includes('--production')
  const uri = process.env.HMS_ATLAS_URI || process.env.MONGODB_URI || ''
  if (!uri) {
    console.error('ERROR: Set HMS_ATLAS_URI or MONGODB_URI to the target database.')
    process.exit(1)
  }
  mongoose.connect(uri, { autoIndex: false, autoCreate: false })
    .then(() => runProvisionDemoTenant({ apply, allowCloud, production }))
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error(err?.message || err)
      process.exitCode = 1
    })
    .finally(() => mongoose.disconnect().catch(() => {}))
}

module.exports = { DEMO_HOSPITAL_CODE, DEMO_HOSPITAL_NAME, runProvisionDemoTenant }
