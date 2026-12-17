const fs = require('node:fs')
const path = require('node:path')
const dns = require('node:dns')
const crypto = require('node:crypto')
const mongoose = require('mongoose')
const sharp = require('sharp')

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
  PurchaseOrder,
  StockMovement,
  Prescription,
  DispensingEvent,
  StockRequest,
} = require('../models/Operations')
const Payment = require('../models/Payment')
const Invoice = require('../models/Invoice')
const LedgerEntry = require('../models/LedgerEntry')
const Expense = require('../models/Expense')
const {
  ShiftDefinition,
  DutyAssignment,
  AttendanceRecord,
  LeaveRequest,
  InternalTask,
} = require('../models/HrOperations')
const {
  InpatientVital,
  InpatientNote,
  TreatmentOrder,
  MedicationAdministration,
  NursingCareTask,
  NursingHandover,
} = require('../models/InpatientCare')
const Notification = require('../models/Notification')
const StaffNotification = require('../models/StaffNotification')
const Announcement = require('../models/Announcement')
const AuditLog = require('../models/AuditLog')
const BrandingAsset = require('../models/BrandingAsset')
const { nextIdentifier, nextCounter } = require('../services/sequence')
const { storeDurableImage } = require('../utils/hospitalBrandingFiles')

const TARGET_DB = 'careflow_hms_staging'
const TARGET_HOSPITAL_ID = '6b1e8eaa92076e6a27d8dbfb'
const TARGET_HOSPITAL_CODE = 'CAREFLOW-DEMO'
const TARGET_ADMIN_EMAIL = 'admin@careflow.demo'
const MANIFEST_DIR = path.resolve(process.cwd(), '.demo-staging-manifests')

const MODEL_MAP = {
  BrandingAsset,
  Department,
  User,
  Doctor,
  Patient,
  MedicalTest,
  Room,
  Bed,
  Appointment,
  TestBooking,
  Admission,
  DischargeRequest,
  InpatientVital,
  InpatientNote,
  TreatmentOrder,
  MedicationAdministration,
  NursingCareTask,
  NursingHandover,
  Warehouse,
  Supplier,
  Medicine,
  StockBatch,
  InventoryItem,
  InventoryStock,
  PurchaseOrder,
  StockRequest,
  StockMovement,
  Prescription,
  DispensingEvent,
  Payment,
  Invoice,
  LedgerEntry,
  Expense,
  ShiftDefinition,
  DutyAssignment,
  AttendanceRecord,
  LeaveRequest,
  InternalTask,
  Announcement,
  StaffNotification,
  Notification,
  AuditLog,
}

const SLOTS = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00']
const PAYMENT_MODES = ['cash', 'upi', 'debit_card', 'credit_card', 'net_banking', 'bank_transfer', 'cheque', 'health_insurance', 'other']
const GENDERS = ['male', 'female', 'other']
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
const VISIT_TYPES = ['general_illness', 'accident', 'emergency', 'surgery', 'routine_checkup', 'follow_up', 'maternity', 'other']
const ALLERGY_STATES = ['unknown', 'none_known', 'confirmed']

const FIRST_NAMES = ['Aarav', 'Vivaan', 'Aditya', 'Vihaan', 'Arjun', 'Sai', 'Reyansh', 'Ayaan', 'Krishna', 'Ishaan', 'Ananya', 'Diya', 'Saanvi', 'Aadhya', 'Pari', 'Myra', 'Riya', 'Kavya', 'Neha', 'Pooja', 'Rohan', 'Karan', 'Siddharth', 'Nikhil', 'Rahul', 'Sneha', 'Meera', 'Priya', 'Anjali', 'Divya']
const LAST_NAMES = ['Sharma', 'Verma', 'Gupta', 'Patel', 'Singh', 'Kumar', 'Joshi', 'Nair', 'Kulkarni', 'Deshmukh', 'Mehta', 'Shah', 'Rao', 'Reddy', 'Chauhan', 'Malhotra', 'Kapoor', 'Bansal', 'Agarwal', 'Iyer']

const DIAGNOSES_BY_VISIT = {
  general_illness: ['Acute viral upper respiratory infection', 'Acute gastroenteritis', 'Community-acquired bronchitis', 'Seasonal allergic rhinitis'],
  accident: ['Closed distal radius fracture', 'Soft tissue contusion right knee', 'Minor scalp laceration', 'Ankle sprain grade II'],
  emergency: ['Acute hypertensive urgency', 'Unstable angina evaluation', 'Acute severe bronchial asthma', 'Renal colic'],
  surgery: ['Acute calculous cholecystitis', 'Inguinal hernia repair', 'Acute appendicitis', 'Umbilical hernia'],
  routine_checkup: ['Annual preventive health checkup', 'Pre-employment medical screening', 'Well-adult metabolic checkup'],
  follow_up: ['Post-operative wound review', 'Type 2 diabetes glycemic follow-up', 'Hypertension medication review'],
  maternity: ['Routine third-trimester antenatal checkup', 'Gestational diabetes monitoring', 'Postnatal recovery checkup'],
  other: ['Vitamin D deficiency', 'Tension-type headache', 'Iron-deficiency anemia'],
}

function pick(arr, idx) { return arr[idx % arr.length] }
function daysOffset(days, hour = 10, min = 0) {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + days)
  d.setUTCHours(hour, min, 0, 0)
  return d
}
function dateStr(d) { return d.toISOString().slice(0, 10) }

async function connectStaging() {
  if (process.env.HMS_DEPLOY_ENV === 'production') {
    throw new Error('Refusing to run against production environment')
  }
  const baseUri = process.env.HMS_ATLAS_URI || process.env.MONGODB_URI
  if (!baseUri) throw new Error('HMS_ATLAS_URI is required in .env')
  dns.setServers((process.env.HMS_DNS_SERVERS || '8.8.8.8,8.8.4.4').split(',').map((s) => s.trim()).filter(Boolean))
  const u = new URL(baseUri)
  u.pathname = `/${TARGET_DB}`
  await mongoose.connect(u.toString(), { serverSelectionTimeoutMS: 12000, autoIndex: false })
  if (mongoose.connection.name !== TARGET_DB) {
    throw new Error(`Connected to unexpected database "${mongoose.connection.name}". Expected "${TARGET_DB}".`)
  }
}

async function verifyTargetTenant() {
  const admin = await User.findOne({ email: TARGET_ADMIN_EMAIL }).lean()
  if (!admin || admin.role !== 'hospital_admin') {
    throw new Error(`Target admin ${TARGET_ADMIN_EMAIL} not found or not hospital_admin`)
  }
  const hospital = await Hospital.findById(admin.hospital)
  if (!hospital || String(hospital._id) !== TARGET_HOSPITAL_ID || hospital.code !== TARGET_HOSPITAL_CODE) {
    throw new Error(`Hospital verification failed. Expected ${TARGET_HOSPITAL_ID}/${TARGET_HOSPITAL_CODE}`)
  }
  return { admin, hospital }
}

async function makePng(r, g, b, size = 96) {
  return sharp({ create: { width: size, height: size, channels: 3, background: { r, g, b } } }).png().toBuffer()
}

function recordIds(manifest, key, docs) {
  if (!manifest.created[key]) manifest.created[key] = []
  for (const d of docs) {
    if (d?._id) manifest.created[key].push(String(d._id))
  }
}

async function runRollback(batchId) {
  const manifestPath = path.join(MANIFEST_DIR, `${batchId}.json`)
  if (!fs.existsSync(manifestPath)) throw new Error(`Manifest not found: ${manifestPath}`)
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const hid = new mongoose.Types.ObjectId(manifest.hospitalId)

  const deleteOrder = [
    'AuditLog', 'Notification', 'StaffNotification', 'Announcement',
    'NursingHandover', 'NursingCareTask', 'MedicationAdministration', 'TreatmentOrder', 'InpatientNote', 'InpatientVital',
    'DischargeRequest', 'Admission', 'Bed', 'Room',
    'LedgerEntry', 'Invoice', 'Payment', 'Expense',
    'DispensingEvent', 'Prescription', 'StockMovement', 'StockRequest', 'PurchaseOrder', 'StockBatch', 'Medicine', 'InventoryStock', 'InventoryItem', 'Supplier', 'Warehouse',
    'TestBooking', 'MedicalTest', 'Appointment',
    'DutyAssignment', 'AttendanceRecord', 'LeaveRequest', 'InternalTask', 'ShiftDefinition',
    'Patient', 'Doctor', 'User', 'Department', 'BrandingAsset',
  ]

  const deletedCounts = {}
  for (const modelKey of deleteOrder) {
    const ids = manifest.created[modelKey] || []
    if (!ids.length) continue
    const Model = MODEL_MAP[modelKey]
    if (!Model) continue
    const objIds = ids.map((id) => new mongoose.Types.ObjectId(id))
    const filter = Model.schema.paths.hospital ? { _id: { $in: objIds }, hospital: hid } : { _id: { $in: objIds } }
    const res = await Model.deleteMany(filter)
    deletedCounts[modelKey] = res.deletedCount || 0
  }

  if (manifest.hospitalSnapshot) {
    await Hospital.updateOne({ _id: hid }, { $set: manifest.hospitalSnapshot })
  }

  fs.unlinkSync(manifestPath)
  console.log('[rollback] Completed targeted rollback for batch:', batchId)
  console.log(JSON.stringify(deletedCounts, null, 2))
}

async function runVerify(hospital) {
  const hid = hospital._id
  const [
    depts, docs, staff, pats, appts, consultations, tests, bookings,
    rooms, beds, admissions, discharges, meds, rxs, suppliers, pos, reqs,
    payments, invoices, ledger, expenses, duties, att, tasks, leaves, anns,
  ] = await Promise.all([
    Department.countDocuments({ hospital: hid }),
    Doctor.countDocuments({ hospital: hid }),
    User.countDocuments({ hospital: hid }),
    Patient.countDocuments({ hospital: hid }),
    Appointment.countDocuments({ hospital: hid }),
    Appointment.countDocuments({ hospital: hid, clinicalStatus: 'finalized' }),
    MedicalTest.countDocuments({ hospital: hid }),
    TestBooking.countDocuments({ hospital: hid }),
    Room.countDocuments({ hospital: hid }),
    Bed.countDocuments({ hospital: hid }),
    Admission.countDocuments({ hospital: hid }),
    DischargeRequest.countDocuments({ hospital: hid, status: 'completed' }),
    Medicine.countDocuments({ hospital: hid }),
    Prescription.countDocuments({ hospital: hid }),
    Supplier.countDocuments({ hospital: hid }),
    PurchaseOrder.countDocuments({ hospital: hid }),
    StockRequest.countDocuments({ hospital: hid }),
    Payment.countDocuments({ hospital: hid }),
    Invoice.countDocuments({ hospital: hid }),
    LedgerEntry.countDocuments({ hospital: hid }),
    Expense.countDocuments({ hospital: hid }),
    DutyAssignment.countDocuments({ hospital: hid }),
    AttendanceRecord.countDocuments({ hospital: hid }),
    InternalTask.countDocuments({ hospital: hid }),
    LeaveRequest.countDocuments({ hospital: hid }),
    Announcement.countDocuments({ hospital: hid }),
  ])

  const occupiedBedIds = await Admission.distinct('bed', { hospital: hid, status: 'admitted', bed: { $ne: null } })
  const occupiedBeds = await Bed.countDocuments({ hospital: hid, status: 'occupied' })
  const negativeBatches = await StockBatch.countDocuments({ hospital: hid, availableQuantity: { $lt: 0 } })
  const demoPatient = await Patient.findOne({ hospital: hid, fullName: 'Careflow Demo Patient' }).select('patientId email emailVerified').lean()

  const summary = {
    hospital: { id: String(hid), code: hospital.code, name: hospital.name },
    counts: {
      departments: depts, doctors: docs, employees: staff, patients: pats,
      appointments: appts, consultations, labTests: tests, labBookings: bookings,
      wards: rooms, beds, admissions, completedDischarges: discharges,
      medicines: meds, prescriptions: rxs, suppliers, purchaseOrders: pos, stockRequests: reqs,
      payments, invoices, ledgerEntries: ledger, expenses,
      dutyAssignments: duties, attendanceRecords: att, tasks, leaves, announcements: anns,
    },
    integrity: {
      occupiedBedIdsInAdmitted: occupiedBedIds.length,
      bedsMarkedOccupied: occupiedBeds,
      negativeStockBatches: negativeBatches,
      demoPatient,
    },
  }
  console.log(JSON.stringify(summary, null, 2))
}

async function main() {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const execute = args.includes('--execute')
  const verifyOnly = args.includes('--verify')
  const rollback = args.includes('--rollback')
  const batchArg = args.find((a) => a.startsWith('--batch='))?.split('=')[1]

  if (!dryRun && !execute && !verifyOnly && !rollback) {
    console.error('Specify one mode: --dry-run | --execute | --verify | --rollback --batch=<id>')
    process.exit(1)
  }

  await connectStaging()
  try {
    const { admin, hospital } = await verifyTargetTenant()
    console.log(`[staging] Verified target: ${hospital.name} (${hospital.code}) | admin=${admin.email}`)

    if (verifyOnly) {
      await runVerify(hospital)
      return
    }
    if (rollback) {
      if (!batchArg) throw new Error('--batch=<id> is required for --rollback')
      await runRollback(batchArg)
      return
    }

    fs.mkdirSync(MANIFEST_DIR, { recursive: true })
    const existingManifests = fs.readdirSync(MANIFEST_DIR).filter((f) => f.endsWith('.json'))
    if (execute && existingManifests.length > 0 && !args.includes('--force')) {
      console.log(`[staging] Existing manifest found (${existingManifests[0]}). Idempotent skip — pass --rollback --batch=... first to reset.`)
      await runVerify(hospital)
      return
    }

    if (dryRun) {
      const existingDepts = await Department.countDocuments({ hospital: hospital._id })
      const existingDocs = await Doctor.countDocuments({ hospital: hospital._id })
      const existingTests = await MedicalTest.countDocuments({ hospital: hospital._id })
      const existingPats = await Patient.countDocuments({ hospital: hospital._id })
      console.log(JSON.stringify({
        mode: 'dry-run',
        targetDb: mongoose.connection.name,
        hospital: { id: String(hospital._id), name: hospital.name, code: hospital.code, publicSlug: hospital.publicSlug },
        existingCounts: { departments: existingDepts, doctors: existingDocs, medicalTests: existingTests, patients: existingPats },
        plannedAdditions: {
          departments: Math.max(0, 10 - existingDepts) + 2,
          doctors: Math.max(0, 20 - existingDocs),
          employees: 60,
          patients: 200,
          dedicatedDemoPatient: 'Careflow Demo Patient (auto Patient ID)',
          appointments: 350,
          consultations: 200,
          medicalTests: Math.max(0, 40 - existingTests),
          testBookings: 150,
          wards: 8,
          beds: 80,
          admissions: 50,
          completedDischarges: 35,
          nursingRecords: 150,
          medicines: 100,
          prescriptions: 120,
          suppliers: 15,
          purchaseOrders: 40,
          stockRequests: 50,
          goodsReceipts: 30,
          payments: 300,
          expenses: 50,
          dutyAssignments: 150,
          attendanceRecords: 500,
          tasks: 100,
          announcements: 15,
          leaves: 25,
        },
        externalNotificationsDisabled: true,
      }, null, 2))
      return
    }

    const batchId = batchArg || `demo-batch-${Date.now()}`
    const manifest = {
      batchId,
      createdAt: new Date().toISOString(),
      database: TARGET_DB,
      hospitalId: String(hospital._id),
      hospitalCode: hospital.code,
      hospitalSnapshot: {
        email: hospital.email || '',
        address: hospital.address || '',
        logoUrl: hospital.logoUrl || '',
        'settings.portal.welcomeMessage': hospital.settings?.portal?.welcomeMessage || '',
        'settings.wardCategories': hospital.settings?.wardCategories || [],
      },
      created: {},
    }

    const ephemeralSecret = process.env.DEMO_POPULATE_PASSWORD || crypto.randomBytes(18).toString('base64url')
    const sharedHash = await User.hashPassword(ephemeralSecret)

    try {
      // 1. Hospital Branding & Ward Categories
    const logoPng = await makePng(13, 148, 136, 128)
    const logoStored = await storeDurableImage({ buffer: logoPng, claimedMime: 'image/png', hospitalId: hospital._id, kind: 'hospital_logo' })
    const logoAsset = await BrandingAsset.findOne({ filename: logoStored.filename }).lean()
    if (logoAsset) recordIds(manifest, 'BrandingAsset', [logoAsset])

    hospital.email = hospital.email || 'contact@careflow-demo.example'
    hospital.address = hospital.address || '100 Healthcare Avenue, Jaipur 302017'
    hospital.logoUrl = hospital.logoUrl || `/api/v1/public/hospitals/${hospital.publicSlug}/branding/${logoStored.filename}`
    hospital.settings = hospital.settings || {}
    hospital.settings.portal = hospital.settings.portal || {}
    hospital.settings.portal.welcomeMessage = hospital.settings.portal.welcomeMessage || 'Welcome to Careflow Demo Hospital — Book appointments, lab tests, and view your clinical records.'
    hospital.settings.wardCategories = [
      { key: 'general_ward', label: 'General Ward', labelHi: 'सामान्य वार्ड', defaultDailyCharge: 1200, requiresClinicalApproval: false, isActive: true },
      { key: 'semi_private', label: 'Semi-Private Ward', labelHi: 'अर्ध-निजी वार्ड', defaultDailyCharge: 2400, requiresClinicalApproval: false, isActive: true },
      { key: 'private_room', label: 'Private Room', labelHi: 'निजी कमरा', defaultDailyCharge: 4200, requiresClinicalApproval: false, isActive: true },
      { key: 'icu', label: 'Intensive Care Unit (ICU)', labelHi: 'आईसीयू', defaultDailyCharge: 8500, requiresClinicalApproval: true, isActive: true },
      { key: 'emergency_ward', label: 'Emergency Ward', labelHi: 'आपातकालीन वार्ड', defaultDailyCharge: 3000, requiresClinicalApproval: false, isActive: true },
      { key: 'surgical_ward', label: 'Surgical Ward', labelHi: 'सर्जिकल वार्ड', defaultDailyCharge: 3500, requiresClinicalApproval: false, isActive: true },
      { key: 'maternity_ward', label: 'Maternity Ward', labelHi: 'प्रसूति वार्ड', defaultDailyCharge: 3200, requiresClinicalApproval: false, isActive: true },
      { key: 'pediatric_ward', label: 'Pediatric Ward', labelHi: 'बाल रोग वार्ड', defaultDailyCharge: 2600, requiresClinicalApproval: false, isActive: true },
    ]
    await hospital.save()

    // 2. Departments (ensure all requested 10+ exist)
    const desiredDepts = [
      { name: 'General Medicine', slug: 'general-medicine', description: 'Primary adult internal medicine and chronic disease care' },
      { name: 'Cardiology', slug: 'cardiology', description: 'Heart, vascular, and interventional cardiac care' },
      { name: 'Orthopedics', slug: 'orthopedics', description: 'Bone, joint, trauma, and sports injury care' },
      { name: 'Neurology', slug: 'neurology', description: 'Brain, spine, and neurological disorders' },
      { name: 'Pediatrics', slug: 'pediatrics', description: 'Infant, child, and adolescent healthcare' },
      { name: 'Gynecology', slug: 'gynecology', description: 'Women health and maternity services' },
      { name: 'Dermatology', slug: 'dermatology', description: 'Skin, hair, and allergy treatments' },
      { name: 'ENT', slug: 'ent', description: 'Ear, nose, throat, and sinus specialists' },
      { name: 'Emergency', slug: 'emergency', description: '24x7 trauma and acute emergency care' },
      { name: 'General Surgery', slug: 'general-surgery', description: 'Laparoscopic and general surgical procedures' },
    ]
    const existingDepts = await Department.find({ hospital: hospital._id })
    const deptByName = new Map(existingDepts.map((d) => [d.name.toLowerCase(), d]))
    const createdDepts = []
    for (const d of desiredDepts) {
      if (!deptByName.has(d.name.toLowerCase())) {
        const created = await Department.create({ hospital: hospital._id, name: d.name, slug: d.slug, description: d.description, isActive: true })
        deptByName.set(d.name.toLowerCase(), created)
        createdDepts.push(created)
      }
    }
    recordIds(manifest, 'Department', createdDepts)
    const allDepts = [...deptByName.values()]

    // 3. Doctors (19 new + 1 existing = 20) & Employees (60 new across all roles)
    const existingDoctors = await Doctor.find({ hospital: hospital._id })
    const createdUsers = []
    const createdDoctors = []
    const createdAssets = []
    const doctorSpecs = [
      ['Dr. Aarav Deshmukh', 'Cardiology', 'DM, MD, MBBS', 'Interventional Cardiology', 14, 900],
      ['Dr. Meera Krishnan', 'General Medicine', 'MD, MBBS', 'Internal Medicine', 11, 500],
      ['Dr. Vikramaditya Sen', 'Orthopedics', 'MS Ortho, MBBS', 'Joint Replacement & Trauma', 13, 750],
      ['Dr. Ananya Kulkarni', 'Pediatrics', 'MD Pediatrics', 'Neonatology & Pediatrics', 9, 550],
      ['Dr. Priya Nair', 'Gynecology', 'MS OBG, MBBS', 'High-Risk Obstetrics', 12, 700],
      ['Dr. Siddharth Rao', 'Neurology', 'DM Neurology, MD', 'Stroke & Epilepsy', 15, 950],
      ['Dr. Kavya Iyer', 'Dermatology', 'MD Dermatology', 'Clinical Dermatology', 8, 600],
      ['Dr. Rohan Malhotra', 'ENT', 'MS ENT, MBBS', 'Microscopic Ear Surgery', 10, 600],
      ['Dr. Arjun Chauhan', 'Emergency', 'MD Emergency Med', 'Acute Trauma & Triage', 9, 650],
      ['Dr. Neha Kapoor', 'General Surgery', 'MS Surgery, FMAS', 'Laparoscopic Surgery', 12, 800],
      ['Dr. Aditya Verma', 'General Medicine', 'MD, MBBS', 'Diabetology', 7, 500],
      ['Dr. Diya Patel', 'Cardiology', 'DM Cardiology', 'Non-Invasive Cardiology', 10, 850],
      ['Dr. Nikhil Bansal', 'Orthopedics', 'MS Ortho', 'Spine & Arthroscopy', 11, 750],
      ['Dr. Riya Agarwal', 'Pediatrics', 'DCH, MD', 'Pediatric Pulmonology', 7, 550],
      ['Dr. Sneha Joshi', 'Gynecology', 'DGO, MS OBG', 'Laparoscopic Gynecology', 9, 700],
      ['Dr. Karan Mehta', 'Neurology', 'DM Neurology', 'Movement Disorders', 11, 900],
      ['Dr. Pooja Gupta', 'Dermatology', 'DVD, MD', 'Pediatric Dermatology', 6, 550],
      ['Dr. Vivaan Reddy', 'ENT', 'DLO, MS ENT', 'Head & Neck Surgery', 8, 600],
      ['Dr. Ishaan Shah', 'General Surgery', 'MS Surgery', 'GI & Hepatobiliary Surgery', 10, 800],
    ]
    const toAddDocs = Math.max(0, 20 - existingDoctors.length)
    for (let i = 0; i < toAddDocs && i < doctorSpecs.length; i += 1) {
      const [fullName, deptName, qual, spec, exp, fee] = doctorSpecs[i]
      const dept = deptByName.get(deptName.toLowerCase()) || pick(allDepts, i)
      const docId = await nextIdentifier('DOC')
      const empId = await nextIdentifier('EMP')
      const email = `doctor.${i + 2}.${batchId.slice(-6)}@careflow-demo.example`
      const u = await User.create({
        name: fullName,
        email,
        password: sharedHash,
        role: 'doctor',
        hospital: hospital._id,
        department: dept._id,
        employeeId: empId,
        jobTitle: spec,
        qualifications: qual,
        mobile: `90001${String(10000 + i).slice(-5)}`,
        isActive: true,
      })
      const png = await makePng(15 + (i * 10) % 180, 118, 110 + (i * 7) % 120, 96)
      const stored = await storeDurableImage({ buffer: png, claimedMime: 'image/png', hospitalId: hospital._id, kind: 'doctor_photo' })
      const asset = await BrandingAsset.findOne({ filename: stored.filename }).lean()
      if (asset) createdAssets.push(asset)
      const doc = await Doctor.create({
        doctorId: docId,
        hospital: hospital._id,
        user: u._id,
        department: dept._id,
        fullName,
        qualification: qual,
        specialization: spec,
        experience: exp,
        mobile: u.mobile,
        email,
        publicEmailApproved: true,
        consultationFees: fee,
        profilePhoto: `/api/v1/public/hospitals/${hospital.publicSlug}/doctors/${docId}/photo/${stored.filename}`,
        availableDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        availableFrom: '09:00',
        availableTo: '18:00',
        appointmentDurationMinutes: 30,
        isActive: true,
      })
      createdUsers.push(u)
      createdDoctors.push(doc)
    }

    const staffRolesPlan = [
      ...Array(8).fill('receptionist'),
      ...Array(14).fill('nursing_staff'),
      ...Array(6).fill('lab_staff'),
      ...Array(6).fill('pharmacist'),
      ...Array(3).fill('ward_manager'),
      ...Array(2).fill('inventory_manager'),
      ...Array(1).fill('accountant'),
      ...Array(1).fill('hr_manager'),
    ]
    for (let i = 0; i < staffRolesPlan.length; i += 1) {
      const role = staffRolesPlan[i]
      const dept = pick(allDepts, i)
      const empId = await nextIdentifier('EMP')
      const name = `${pick(FIRST_NAMES, i + 3)} ${pick(LAST_NAMES, i + 7)}`
      const u = await User.create({
        name,
        email: `${role}.${i + 1}.${batchId.slice(-6)}@careflow-demo.example`,
        password: sharedHash,
        role,
        hospital: hospital._id,
        department: dept._id,
        employeeId: empId,
        jobTitle: role.replace(/_/g, ' '),
        mobile: `90002${String(10000 + i).slice(-5)}`,
        isActive: true,
      })
      createdUsers.push(u)
    }
    recordIds(manifest, 'User', createdUsers)
    recordIds(manifest, 'Doctor', createdDoctors)
    recordIds(manifest, 'BrandingAsset', createdAssets)

    const allDoctors = [...existingDoctors, ...createdDoctors]
    const allStaffUsers = await User.find({ hospital: hospital._id, isActive: true })
    const byRole = (r) => allStaffUsers.filter((u) => u.role === r)
    const nurses = byRole('nursing_staff')
    const labTechs = byRole('lab_staff')
    const pharmacists = byRole('pharmacist')
    const accountants = byRole('accountant')
    const hrManagers = byRole('hr_manager')
    const inventoryStaff = byRole('inventory_manager')
    const wardManagers = byRole('ward_manager')
    const primaryActor = accountants[0] || admin

    // 4. Patients: 199 synthetic + 1 dedicated "Careflow Demo Patient" = 200
    const createdPatients = []
    const demoPatId = await nextIdentifier('HMS')
    const demoPatient = await Patient.create({
      patientId: demoPatId,
      hospital: hospital._id,
      fullName: 'Careflow Demo Patient',
      dateOfBirth: new Date('1992-05-14T00:00:00.000Z'),
      age: 34,
      gender: 'female',
      bloodGroup: 'O+',
      mobile: '9000990009',
      email: `careflow.demo.patient.${batchId.slice(-6)}@careflow-demo.example`,
      emailVerified: true,
      passwordHash: sharedHash,
      passwordSetAt: new Date(),
      address: '24 Demo Wellness Lane, Jaipur',
      reasonForVisit: 'Comprehensive follow-up and preventive care',
      visitType: 'follow_up',
      medicalCondition: 'Mild essential hypertension & post-orthopedic recovery',
      previousMedicalHistory: 'Right wrist fracture (2025, healed); Laparoscopic appendectomy (2024).',
      allergyStatus: 'confirmed',
      allergies: ['Penicillin'],
      chronicConditions: ['Mild Hypertension'],
      registrationDate: daysOffset(-175),
      isActive: true,
    })
    createdPatients.push(demoPatient)

    for (let i = 0; i < 199; i += 1) {
      const pid = await nextIdentifier('HMS')
      const vt = pick(VISIT_TYPES, i)
      const allergyState = pick(ALLERGY_STATES, i)
      const regDays = -1 * (1 + ((i * 3) % 175))
      const p = await Patient.create({
        patientId: pid,
        hospital: hospital._id,
        fullName: `${pick(FIRST_NAMES, i)} ${pick(LAST_NAMES, i * 3 + 1)}`,
        age: 6 + ((i * 7) % 72),
        gender: pick(GENDERS, i),
        bloodGroup: pick(BLOOD_GROUPS, i),
        mobile: `90003${String(10000 + i).slice(-5)}`,
        email: `patient.${i + 1}.${batchId.slice(-6)}@careflow-demo.example`,
        emailVerified: true,
        visitType: vt,
        medicalCondition: pick(DIAGNOSES_BY_VISIT[vt], i),
        reasonForVisit: `Demo clinical presentation: ${vt.replace(/_/g, ' ')}`,
        previousMedicalHistory: i % 3 === 0 ? 'Synthetic demo history: Controlled Type 2 Diabetes' : '',
        allergyStatus: allergyState,
        allergies: allergyState === 'confirmed' ? ['Sulfa drugs'] : [],
        chronicConditions: i % 4 === 0 ? ['Hypertension'] : [],
        registrationDate: daysOffset(regDays),
        isActive: true,
      })
      createdPatients.push(p)
    }
    recordIds(manifest, 'Patient', createdPatients)

    // 5. Medical Tests (40 total) & Wards/Beds (8 rooms, 80 beds)
    const existingTests = await MedicalTest.find({ hospital: hospital._id })
    const testCodes = new Set(existingTests.map((t) => t.code))
    const extraTests = [
      ['HBA1C', 'HbA1c (Glycated Hemoglobin)', 'Blood Tests', 550],
      ['TSH', 'Thyroid Stimulating Hormone', 'Hormone Tests', 450],
      ['FT3', 'Free T3', 'Hormone Tests', 400],
      ['FT4', 'Free T4', 'Hormone Tests', 400],
      ['VITD', 'Vitamin D (25-OH)', 'Blood Tests', 1100],
      ['VITB12', 'Vitamin B12', 'Blood Tests', 900],
      ['CRP', 'C-Reactive Protein (CRP)', 'Blood Tests', 500],
      ['ESR', 'ESR (Erythrocyte Sedimentation Rate)', 'Blood Tests', 200],
      ['FERR', 'Serum Ferritin', 'Blood Tests', 750],
      ['ELEC', 'Serum Electrolytes (Na, K, Cl)', 'Blood Tests', 480],
      ['URIC', 'Serum Uric Acid', 'Blood Tests', 300],
      ['AMYL', 'Serum Amylase', 'Blood Tests', 600],
      ['PTINR', 'Coagulation Profile (PT/INR)', 'Blood Tests', 550],
      ['DENGUE', 'Dengue NS1 & IgM', 'Blood Tests', 950],
      ['MALAR', 'Malaria Antigen Rapid', 'Blood Tests', 400],
      ['URINE-CS', 'Urine Culture & Sensitivity', 'Urine Tests', 700],
      ['MICROALB', 'Urine Microalbumin', 'Urine Tests', 600],
      ['ECHO-2D', '2D Echocardiography', 'Heart Tests', 1800],
      ['TMT', 'Treadmill Stress Test (TMT)', 'Heart Tests', 2200],
      ['XRAY-CHEST', 'Digital X-Ray Chest PA', 'Imaging Tests', 500],
      ['USG-ABD', 'Ultrasound Whole Abdomen', 'Imaging Tests', 1400],
      ['CT-BRAIN', 'CT Scan Brain (Plain)', 'Imaging Tests', 3200],
      ['MRI-KNEE', 'MRI Knee Joint', 'Imaging Tests', 5500],
    ]
    const createdTests = []
    for (const [code, name, category, price] of extraTests) {
      if (!testCodes.has(code)) {
        const t = await MedicalTest.create({
          hospital: hospital._id,
          code,
          name,
          category,
          price,
          requiresSample: category !== 'Imaging Tests' && category !== 'Heart Tests',
          isActive: true,
        })
        createdTests.push(t)
        testCodes.add(code)
      }
    }
    recordIds(manifest, 'MedicalTest', createdTests)
    const allTests = [...existingTests, ...createdTests]

    const wardDefs = [
      ['GW-101', '1', 'general_ward', 14, 1200],
      ['GW-102', '1', 'general_ward', 12, 1200],
      ['SP-201', '2', 'semi_private', 10, 2400],
      ['PV-202', '2', 'private_room', 8, 4200],
      ['ICU-301', '3', 'icu', 10, 8500],
      ['ER-001', 'G', 'emergency_ward', 10, 3000],
      ['SUR-302', '3', 'surgical_ward', 8, 3500],
      ['MAT-203', '2', 'maternity_ward', 8, 3200],
    ]
    const createdRooms = []
    const createdBeds = []
    for (const [roomNumber, floor, category, capacity, perDayCharge] of wardDefs) {
      const room = await Room.create({ hospital: hospital._id, roomNumber, floor, category, capacity, perDayCharge, isActive: true })
      createdRooms.push(room)
      for (let b = 1; b <= capacity; b += 1) {
        const bed = await Bed.create({
          hospital: hospital._id,
          room: room._id,
          bedNumber: `${roomNumber}-B${String(b).padStart(2, '0')}`,
          category,
          status: 'available',
          isActive: true,
        })
        createdBeds.push(bed)
      }
    }
    recordIds(manifest, 'Room', createdRooms)
    recordIds(manifest, 'Bed', createdBeds)

    // 6. Appointments (350 total, including Careflow Demo Patient's 12 appointments)
    const usedSlots = new Set()
    function nextFreeSlot(doc, dayOffset) {
      for (let s = 0; s < SLOTS.length; s += 1) {
        const d = daysOffset(dayOffset, 0, 0)
        const key = `${String(doc._id)}:${dateStr(d)}:${SLOTS[s]}`
        if (!usedSlots.has(key)) {
          usedSlots.add(key)
          return { appointmentDate: d, slotStart: SLOTS[s], tokenNumber: s + 1 }
        }
      }
      return null
    }

    const createdAppointments = []
    const demoApptSpecs = [
      ...Array.from({ length: 8 }, (_, idx) => ({ days: -150 + idx * 18, status: 'completed', clinical: idx < 5 })),
      { days: 4, status: 'confirmed', clinical: false },
      { days: 12, status: 'confirmed', clinical: false },
      { days: 7, status: 'confirmed', clinical: false, rescheduled: true },
      { days: -10, status: 'cancelled', clinical: false },
    ]
    for (let i = 0; i < demoApptSpecs.length; i += 1) {
      const spec = demoApptSpecs[i]
      const doc = pick(allDoctors, i)
      const slot = nextFreeSlot(doc, spec.days) || { appointmentDate: daysOffset(spec.days, 0, 0), slotStart: '17:30', tokenNumber: 20 + i }
      const vt = i === 1 ? 'accident' : i === 2 ? 'surgery' : 'follow_up'
      const aptId = await nextIdentifier('APT')
      const apt = await Appointment.create({
        appointmentId: aptId,
        hospital: hospital._id,
        patient: demoPatient._id,
        doctor: doc._id,
        department: doc.department,
        appointmentDate: slot.appointmentDate,
        slotStart: slot.slotStart,
        tokenNumber: slot.tokenNumber,
        consultationFee: doc.consultationFees,
        bookingStatus: spec.status,
        queueStatus: spec.status === 'completed' ? 'completed' : spec.status === 'cancelled' ? 'cancelled' : 'waiting',
        paymentStatus: spec.status === 'cancelled' ? 'not_required' : (i === 9 ? 'pending' : 'paid'),
        rescheduleCount: spec.rescheduled ? 1 : 0,
        visitType: vt,
        medicalCondition: pick(DIAGNOSES_BY_VISIT[vt], i),
        chiefComplaints: i === 1 ? 'Right wrist pain after minor fall (Demo)' : i === 2 ? 'Post-appendectomy surgical review (Demo)' : 'Routine blood pressure review (Demo)',
        allergyStatus: 'confirmed',
        conditionalDetails: vt === 'accident' ? { accidentDate: dateStr(daysOffset(-132)), injuryType: 'Closed distal radius fracture' } : vt === 'surgery' ? { procedureName: 'Laparoscopic appendectomy review', anesthesiaType: 'General' } : {},
        ...(spec.clinical ? {
          vitals: { bloodPressure: '124/80', pulseRate: 76, temperatureC: 36.8, spo2: 98, weightKg: 62 },
          examinationFindings: 'Alert, oriented, vitals stable (Demo clinical record).',
          diagnosis: pick(DIAGNOSES_BY_VISIT[vt], i),
          treatmentDetails: 'Conservative management, lifestyle modification & follow-up.',
          clinicalNotes: 'Synthetic demonstration consultation record.',
          clinicalStatus: 'finalized',
          clinicalFinalizedAt: slot.appointmentDate,
          followUpDate: daysOffset(spec.days + 14),
          followUpInstructions: 'Continue prescribed medications and bring lab report on next visit.',
        } : {}),
      })
      createdAppointments.push(apt)
    }

    // Remaining 338 appointments across 200 patients & 20 doctors
    let finalizedCount = createdAppointments.filter((a) => a.clinicalStatus === 'finalized').length
    for (let i = 0; i < 338; i += 1) {
      const doc = pick(allDoctors, i)
      const pat = pick(createdPatients.slice(1), i * 3 + 1)
      let dayOffset = -170 + ((i * 7) % 195) // spans -170 to +24 days
      if (i < 24) dayOffset = 0 // ensure 24 appointments today for rich live dashboard!
      const slot = nextFreeSlot(doc, dayOffset) || nextFreeSlot(doc, dayOffset + 1) || { appointmentDate: daysOffset(dayOffset + 2, 0, 0), slotStart: '17:45', tokenNumber: 30 + (i % 10) }
      const isPast = dayOffset < 0
      const isToday = dayOffset === 0
      let bookingStatus = 'confirmed'
      let queueStatus = 'waiting'
      if (isPast) {
        bookingStatus = i % 9 === 0 ? 'cancelled' : 'completed'
        queueStatus = bookingStatus === 'cancelled' ? 'cancelled' : 'completed'
      } else if (isToday) {
        bookingStatus = i % 6 === 0 ? 'pending' : 'confirmed'
        queueStatus = pick(['waiting', 'called', 'in_consultation', 'completed'], i)
      }
      const shouldFinalize = (bookingStatus === 'completed' && finalizedCount < 200)
      if (shouldFinalize) finalizedCount += 1
      const vt = pat.visitType || pick(VISIT_TYPES, i)
      const aptId = await nextIdentifier('APT')
      const apt = await Appointment.create({
        appointmentId: aptId,
        hospital: hospital._id,
        patient: pat._id,
        doctor: doc._id,
        department: doc.department,
        appointmentDate: slot.appointmentDate,
        slotStart: slot.slotStart,
        tokenNumber: slot.tokenNumber,
        consultationFee: doc.consultationFees,
        bookingStatus,
        queueStatus,
        paymentStatus: bookingStatus === 'cancelled' ? 'not_required' : (i % 7 === 0 ? 'pending' : 'paid'),
        rescheduleCount: i % 15 === 0 ? 1 : 0,
        visitType: vt,
        medicalCondition: pick(DIAGNOSES_BY_VISIT[vt], i),
        chiefComplaints: `Demo complaint (${vt.replace(/_/g, ' ')})`,
        allergyStatus: pat.allergyStatus || 'none_known',
        ...(shouldFinalize ? {
          vitals: { bloodPressure: `${115 + (i % 25)}/${75 + (i % 15)}`, pulseRate: 70 + (i % 22), temperatureC: 36.7, spo2: 97 + (i % 3), weightKg: 58 + (i % 25) },
          diagnosis: pick(DIAGNOSES_BY_VISIT[vt], i),
          treatmentDetails: 'Demo evidence-based outpatient regimen.',
          clinicalNotes: 'Synthetic demonstration clinical note.',
          clinicalStatus: 'finalized',
          clinicalFinalizedAt: slot.appointmentDate,
        } : {}),
      })
      createdAppointments.push(apt)
    }
    recordIds(manifest, 'Appointment', createdAppointments)

    // 7. Laboratory Bookings (150 total, first 5 for Careflow Demo Patient with published reports)
    const createdBookings = []
    const usedLabSlots = new Set()
    const labStatuses = ['completed', 'completed', 'completed', 'processing', 'sample_collected', 'confirmed', 'pending', 'rejected', 'cancelled']
    for (let i = 0; i < 150; i += 1) {
      const isDemoPat = i < 5
      const pat = isDemoPat ? demoPatient : pick(createdPatients.slice(1), i * 2)
      const doc = pick(allDoctors, i)
      const t1 = pick(allTests, i)
      const t2 = pick(allTests, i + 3)
      const items = [t1, ...(i % 3 === 0 && t2._id !== t1._id ? [t2] : [])].map((t) => ({
        test: t._id, code: t.code, name: t.name, category: t.category, price: t.price, requiresSample: t.requiresSample !== false,
      }))
      const totalAmount = items.reduce((s, it) => s + it.price, 0)
      const status = isDemoPat ? 'completed' : pick(labStatuses, i)
      let dayOff = isDemoPat ? -90 + i * 16 : -140 + ((i * 5) % 150)
      let labSlot = pick(SLOTS, i)
      while (usedLabSlots.has(`${dateStr(daysOffset(dayOff, 0, 0))}:${labSlot}`)) {
        dayOff += 1
      }
      const prefDate = daysOffset(dayOff, 0, 0)
      usedLabSlots.add(`${dateStr(prefDate)}:${labSlot}`)
      const bookingId = await nextIdentifier('LAB')
      const verifier = pick(labTechs.length ? labTechs : allStaffUsers, i)
      const hasResults = ['completed', 'processing'].includes(status)
      const isPublished = status === 'completed'
      const tb = await TestBooking.create({
        bookingId,
        hospital: hospital._id,
        patient: pat._id,
        referringDoctor: doc._id,
        orderSource: i % 4 === 0 ? 'doctor' : i % 4 === 1 ? 'portal' : 'receptionist',
        items,
        totalAmount,
        preferredDate: prefDate,
        preferredTime: labSlot,
        slotStart: labSlot,
        bookingStatus: status,
        paymentStatus: status === 'cancelled' ? 'pending' : (i % 6 === 0 && !isDemoPat ? 'pending' : 'paid'),
        ...(['sample_collected', 'processing', 'completed', 'rejected'].includes(status) ? { sampleId: `SMP-${batchId.slice(-6)}-${String(i + 1).padStart(5, '0')}` } : {}),
        ...(hasResults ? {
          results: items.map((it) => ({
            test: it.test,
            testName: it.name,
            value: it.category === 'Blood Tests' ? '13.8' : 'Normal',
            unit: it.category === 'Blood Tests' ? 'g/dL' : '',
            referenceRange: it.category === 'Blood Tests' ? '12.0 - 16.0' : 'Within normal limits',
            remarks: 'Synthetic demonstration lab result',
            verificationStatus: isPublished ? 'verified' : 'pending',
            verifiedBy: isPublished ? verifier._id : null,
            verifiedAt: isPublished ? daysOffset(dayOff + 1) : null,
          })),
        } : {}),
        reportStatus: isPublished ? 'published' : 'none',
        reportPublishedAt: isPublished ? daysOffset(dayOff + 1) : null,
      })
      createdBookings.push(tb)
    }
    recordIds(manifest, 'TestBooking', createdBookings)

    // 8. Admissions (50), Discharges (35), and Nursing Care Records (150)
    const createdAdmissions = []
    const createdDischarges = []
    const createdVitals = []
    const createdNotes = []
    const createdOrders = []
    const createdMars = []
    const createdCareTasks = []
    const createdHandovers = []

    const availableBedsPool = [...createdBeds]
    for (let i = 0; i < 50; i += 1) {
      const isDemoPat = i === 0
      const pat = isDemoPat ? demoPatient : pick(createdPatients.slice(1), i * 3)
      const doc = pick(allDoctors, i)
      const isDischarged = isDemoPat || i <= 34 // 35 completed discharges!
      const isAdmitted = !isDischarged && i <= 44 // 10 active admitted patients occupying distinct beds
      const bed = availableBedsPool[i]
      const admDate = daysOffset(isDemoPat ? -65 : isDischarged ? (-150 + i * 3) : (-5 + (i % 4)))
      const disDate = isDischarged ? daysOffset((isDemoPat ? -61 : -146 + i * 3)) : null
      const admId = await nextIdentifier('ADM')
      const adm = await Admission.create({
        admissionId: admId,
        hospital: hospital._id,
        patient: pat._id,
        assignedDoctor: doc._id,
        preferredCategory: bed.category,
        room: bed.room,
        bed: bed._id,
        reason: isDemoPat ? 'Post-operative laparoscopic observation (Demo)' : `Inpatient care: ${pick(DIAGNOSES_BY_VISIT.surgery, i)}`,
        diagnosis: pick(DIAGNOSES_BY_VISIT.surgery, i),
        visitType: isDemoPat ? 'surgery' : pick(['surgery', 'emergency', 'maternity', 'general_illness'], i),
        allergyStatus: pat.allergyStatus || 'none_known',
        status: isDischarged ? 'discharged' : isAdmitted ? 'admitted' : pick(['requested', 'approved'], i),
        admittedAt: (isDischarged || isAdmitted) ? admDate : null,
        dischargedAt: disDate,
        depositAmount: 5000,
      })
      createdAdmissions.push(adm)

      if (isAdmitted) {
        await Bed.updateOne({ _id: bed._id }, { $set: { status: 'occupied', currentAdmission: adm._id } })
      }

      if (isDischarged) {
        const disId = await nextIdentifier('DIS')
        const dReq = await DischargeRequest.create({
          dischargeId: disId,
          hospital: hospital._id,
          admission: adm._id,
          patient: pat._id,
          doctor: doc._id,
          proposedDate: disDate,
          reason: 'Clinical recovery complete; stable for home care (Demo)',
          notes: 'Synthetic demonstration discharge summary.',
          initiatedBy: (wardManagers[0] || admin)._id,
          doctorApproval: 'approved',
          doctorApprovedAt: disDate,
          clinicalSummary: 'Patient tolerated procedure well and recovered uneventfully. Oral medications and follow-up advised.',
          billing: { totalAmount: 14500, paidAmount: 14500, paymentStatus: 'paid' },
          status: 'completed',
          completedAt: disDate,
        })
        createdDischarges.push(dReq)
      }

      // Nursing records for the first 30 admissions -> 150 total nursing records (vitals, notes, orders, MAR, tasks)
      if (i < 30) {
        const nurse = pick(nurses.length ? nurses : allStaffUsers, i)
        createdVitals.push(await InpatientVital.create({
          hospital: hospital._id, admission: adm._id, patient: pat._id, recordedBy: nurse._id,
          bloodPressure: '122/78', pulseRate: 76, temperature: { value: 36.8, unit: 'C' }, spo2: 98, respiratoryRate: 16,
        }))
        createdNotes.push(await InpatientNote.create({
          hospital: hospital._id, admission: adm._id, patient: pat._id, author: nurse._id,
          authorRole: 'nursing_staff', noteType: 'nursing_observation', content: 'Patient comfortable, vitals within normal limits (Demo).',
        }))
        const ord = await TreatmentOrder.create({
          hospital: hospital._id, admission: adm._id, patient: pat._id, doctor: doc._id, createdBy: doc.user || admin._id,
          orderType: 'medication', medicationName: 'Paracetamol 650mg', dosage: '1 tab', frequency: 'TID', status: 'active',
        })
        createdOrders.push(ord)
        createdMars.push(await MedicationAdministration.create({
          hospital: hospital._id, admission: adm._id, patient: pat._id, order: ord._id, medicationName: 'Paracetamol 650mg',
          scheduledFor: admDate, scheduledSlot: '09:00', status: 'given', administeredBy: nurse._id, administeredAt: admDate,
        }))
        createdCareTasks.push(await NursingCareTask.create({
          hospital: hospital._id, admission: adm._id, patient: pat._id, title: 'Monitor vital signs & fluid chart',
          category: 'vitals', status: isDischarged ? 'completed' : 'pending', createdBy: nurse._id,
        }))
      }
    }
    for (let h = 0; h < 6; h += 1) {
      const nOut = pick(nurses.length ? nurses : allStaffUsers, h)
      const nIn = pick(nurses.length ? nurses : allStaffUsers, h + 1)
      createdHandovers.push(await NursingHandover.create({
        hospital: hospital._id, shiftLabel: pick(['Morning', 'Evening', 'Night'], h),
        outgoingNurse: nOut._id, incomingNurse: nIn._id,
        handoverNotes: `All ward beds stable, pending meds handed over (Demo #${h + 1}).`,
        status: h < 4 ? 'acknowledged' : 'submitted',
      }))
    }
    recordIds(manifest, 'Admission', createdAdmissions)
    recordIds(manifest, 'DischargeRequest', createdDischarges)
    recordIds(manifest, 'InpatientVital', createdVitals)
    recordIds(manifest, 'InpatientNote', createdNotes)
    recordIds(manifest, 'TreatmentOrder', createdOrders)
    recordIds(manifest, 'MedicationAdministration', createdMars)
    recordIds(manifest, 'NursingCareTask', createdCareTasks)
    recordIds(manifest, 'NursingHandover', createdHandovers)

    // 9. Pharmacy & Inventory (2 Warehouses, 15 Suppliers, 100 Medicines + Batches, 40 POs, 50 StockRequests, 120 Prescriptions + Dispensing)
    const mainWh = await Warehouse.create({ hospital: hospital._id, name: 'Central Medical Store', code: `WH-MAIN-${batchId.slice(-4)}`, type: 'warehouse', isActive: true })
    const pharmWh = await Warehouse.create({ hospital: hospital._id, name: 'Outpatient Pharmacy Store', code: `WH-PHARM-${batchId.slice(-4)}`, type: 'store', isActive: true })
    recordIds(manifest, 'Warehouse', [mainWh, pharmWh])

    const createdSuppliers = []
    for (let i = 0; i < 15; i += 1) {
      createdSuppliers.push(await Supplier.create({
        hospital: hospital._id,
        name: `MedSupply Demo Corp ${i + 1}`,
        contactPerson: `${pick(FIRST_NAMES, i)} ${pick(LAST_NAMES, i)}`,
        phone: `90004${String(10000 + i).slice(-5)}`,
        email: `supplier.${i + 1}.${batchId.slice(-6)}@careflow-demo.example`,
        isActive: true,
      }))
    }
    recordIds(manifest, 'Supplier', createdSuppliers)

    const medNames = ['Paracetamol 650mg', 'Amoxicillin 500mg', 'Azithromycin 500mg', 'Pantoprazole 40mg', 'Metformin 500mg', 'Amlodipine 5mg', 'Atorvastatin 10mg', 'Cetirizine 10mg', 'Ibuprofen 400mg', 'Cefixime 200mg', 'Omeprazole 20mg', 'Losartan 50mg', 'Montelukast 10mg', 'Ondansetron 4mg', 'Diclofenac 50mg', 'Ciprofloxacin 500mg', 'Doxycycline 100mg', 'Aspirin 75mg', 'Clopidogrel 75mg', 'Salbutamol Inhaler']
    const createdMeds = []
    const createdBatches = []
    for (let i = 0; i < 100; i += 1) {
      const m = await Medicine.create({
        hospital: hospital._id,
        code: `MED-D-${String(i + 1).padStart(4, '0')}`,
        name: `${pick(medNames, i)} (${i + 1})`,
        category: i % 3 === 0 ? 'Antibiotics' : i % 3 === 1 ? 'Cardiology' : 'General',
        unit: 'strip',
        reorderLevel: 25,
        isActive: true,
      })
      createdMeds.push(m)
      // Create varied stock: normal, low stock (<25), out of stock (0), near-expiry (+15d), expired (-10d)
      const isExpired = i >= 95
      const isNearExpiry = i >= 85 && i < 95
      const isOutOfStock = i >= 78 && i < 85
      const isLowStock = i >= 65 && i < 78
      const qty = isOutOfStock ? 0 : isLowStock ? 8 : 120 + (i % 80)
      const expDate = isExpired ? daysOffset(-10) : isNearExpiry ? daysOffset(18) : daysOffset(180 + (i % 180))
      createdBatches.push(await StockBatch.create({
        hospital: hospital._id,
        medicine: m._id,
        warehouse: pharmWh._id,
        supplier: pick(createdSuppliers, i)._id,
        batchNumber: `B-${batchId.slice(-4)}-${String(i + 1).padStart(3, '0')}`,
        expiryDate: expDate,
        purchaseQuantity: Math.max(qty, 20),
        availableQuantity: qty,
        purchasePrice: 40 + (i % 60),
        sellingPrice: 65 + (i % 80),
      }))
    }
    recordIds(manifest, 'Medicine', createdMeds)
    recordIds(manifest, 'StockBatch', createdBatches)

    // 15 General Inventory Items + Stock
    const createdInvItems = []
    const createdInvStock = []
    for (let i = 0; i < 15; i += 1) {
      const item = await InventoryItem.create({
        hospital: hospital._id,
        code: `INV-D-${String(i + 1).padStart(3, '0')}`,
        name: `Demo Surgical Supply ${i + 1}`,
        type: pick(['medical_consumable', 'laboratory_supply', 'general_supply'], i),
        reorderLevel: 20,
        isActive: true,
      })
      createdInvItems.push(item)
      createdInvStock.push(await InventoryStock.create({
        hospital: hospital._id, item: item._id, warehouse: mainWh._id, quantity: 80 + i * 5,
      }))
    }
    recordIds(manifest, 'InventoryItem', createdInvItems)
    recordIds(manifest, 'InventoryStock', createdInvStock)

    // 40 PurchaseOrders (30 received/partially_received -> 30 goods receipts) + 50 StockRequests
    const createdPOs = []
    const createdStockReqs = []
    const invActor = inventoryStaff[0] || admin
    for (let i = 0; i < 40; i += 1) {
      const status = i < 24 ? 'received' : i < 30 ? 'partially_received' : i < 35 ? 'submitted' : i < 38 ? 'draft' : 'cancelled'
      const med = pick(createdMeds, i)
      createdPOs.push(await PurchaseOrder.create({
        hospital: hospital._id,
        orderNumber: `PO-DEMO-${String(i + 1).padStart(4, '0')}`,
        supplier: pick(createdSuppliers, i)._id,
        warehouse: mainWh._id,
        status,
        items: [{ medicine: med._id, quantity: 100, receivedQuantity: status === 'received' ? 100 : status === 'partially_received' ? 50 : 0, purchasePrice: 45, sellingPrice: 65 }],
        createdBy: invActor._id,
        receivedAt: ['received', 'partially_received'].includes(status) ? daysOffset(-1 * (i % 60)) : null,
      }))
    }
    for (let i = 0; i < 50; i += 1) {
      const med = pick(createdMeds, i + 10)
      createdStockReqs.push(await StockRequest.create({
        hospital: hospital._id,
        requestNumber: `SR-DEMO-${String(i + 1).padStart(4, '0')}`,
        medicine: med._id,
        requestedQuantity: 30,
        status: pick(['requested', 'approved', 'ordered', 'received'], i),
        requestedBy: (pharmacists[0] || admin)._id,
      }))
    }
    recordIds(manifest, 'PurchaseOrder', createdPOs)
    recordIds(manifest, 'StockRequest', createdStockReqs)

    // 120 Prescriptions + DispensingEvents (linked to finalized consultations, first 3 for Careflow Demo Patient!)
    const finalizedApts = createdAppointments.filter((a) => a.clinicalStatus === 'finalized')
    const demoFinalizedApts = finalizedApts.filter((a) => String(a.patient) === String(demoPatient._id))
    const otherFinalizedApts = finalizedApts.filter((a) => String(a.patient) !== String(demoPatient._id))
    const rxPool = [...demoFinalizedApts.slice(0, 3), ...otherFinalizedApts].slice(0, 120)
    const createdRxs = []
    const createdDisp = []
    const createdMovements = []
    const usableBatches = createdBatches.filter((b) => b.availableQuantity > 10 && b.expiryDate > new Date())
    for (let i = 0; i < rxPool.length; i += 1) {
      const apt = rxPool[i]
      const med = pick(createdMeds, i % 60)
      const batch = pick(usableBatches, i)
      const rx = await Prescription.create({
        hospital: hospital._id,
        patient: apt.patient,
        doctor: apt.doctor,
        appointment: apt._id,
        createdBy: admin._id,
        status: 'active',
        items: [{ medicine: med._id, medicineName: med.name, dosage: '1 tab', frequency: 'BID', durationDays: 5, quantity: 2 }],
        notes: 'Synthetic demonstration prescription',
      })
      createdRxs.push(rx)
      if (i < 90 && batch.availableQuantity >= 2) {
        batch.availableQuantity -= 2
        await batch.save()
        const disp = await DispensingEvent.create({
          hospital: hospital._id,
          prescription: rx._id,
          patient: apt.patient,
          dispensedBy: (pharmacists[0] || admin)._id,
          totalAmount: 2 * batch.sellingPrice,
          receiptNumber: `RXR-DEMO-${String(i + 1).padStart(5, '0')}`,
          idempotencyKey: `disp-${batchId}-${i}`,
          paymentStatus: i % 5 === 0 ? 'pending' : 'paid',
          items: [{ medicine: med._id, batch: batch._id, quantity: 2, unitPrice: batch.sellingPrice }],
        })
        createdDisp.push(disp)
        createdMovements.push(await StockMovement.create({
          hospital: hospital._id, warehouse: pharmWh._id, medicine: med._id, batch: batch._id,
          kind: 'dispense', quantityDelta: -2, reason: 'Demo dispensing', actor: (pharmacists[0] || admin)._id,
          reference: disp.receiptNumber, idempotencyKey: `mov-${batchId}-${i}`,
        }))
      }
    }
    recordIds(manifest, 'Prescription', createdRxs)
    recordIds(manifest, 'DispensingEvent', createdDisp)
    recordIds(manifest, 'StockMovement', createdMovements)

    // 10. Accounts: 300 Payments across all 9 modes + Invoices + LedgerEntries + 50 Expenses
    const createdPayments = []
    const createdInvoices = []
    const createdLedger = []
    const createdExpenses = []
    const serviceCycle = ['appointment', 'test_booking', 'admission', 'discharge', 'pharmacy_sale', 'revisit']

    for (let i = 0; i < 300; i += 1) {
      const isDemoPat = i < 6
      const pat = isDemoPat ? demoPatient : pick(createdPatients.slice(1), i)
      const mode = pick(PAYMENT_MODES, i)
      const svc = pick(serviceCycle, i)
      const refDoc = svc === 'test_booking'
        ? pick(createdBookings, i)
        : svc === 'admission'
          ? pick(createdAdmissions, i)
          : svc === 'discharge'
            ? pick(createdDischarges, i)
            : svc === 'pharmacy_sale'
              ? pick(createdDisp, i)
              : pick(createdAppointments, i)
      const status = isDemoPat ? (i === 5 ? 'pending' : 'captured') : (i % 12 === 0 ? 'pending' : i % 19 === 0 ? 'failed' : 'captured')
      const amountPaise = (300 + (i % 15) * 150) * 100
      const txDate = daysOffset(isDemoPat ? (-140 + i * 20) : (-175 + (i % 176)), 11, 30)
      const payId = await nextIdentifier('PAY')
      const pay = await Payment.create({
        paymentId: payId,
        hospital: hospital._id,
        patient: pat._id,
        serviceType: svc,
        serviceReference: refDoc._id,
        amountPaise,
        currency: 'INR',
        description: `Demo ${svc.replace(/_/g, ' ')} payment`,
        paymentMode: mode,
        paymentMethod: mode,
        referenceNumber: `DEMO-${mode.toUpperCase()}-${String(i + 1).padStart(5, '0')}`,
        evidenceNote: `Synthetic demonstration offline ${mode} fixture`,
        status,
        capturedAt: status === 'captured' ? txDate : null,
        createdAt: txDate,
      })
      createdPayments.push(pay)

      if (status === 'captured') {
        const invNum = await nextIdentifier('INV')
        const inv = await Invoice.create({
          hospital: hospital._id,
          patient: pat._id,
          payment: pay._id,
          invoiceNumber: invNum,
          financialYear: '2026-27',
          currency: 'INR',
          amountPaise,
          serviceType: svc,
          serviceReference: pay.serviceReference,
          serviceDescription: pay.description,
          paidAt: txDate,
          status: 'paid',
        })
        createdInvoices.push(inv)
        const entId = await nextIdentifier('LED')
        createdLedger.push(await LedgerEntry.create({
          hospital: hospital._id,
          entryId: entId,
          entryType: 'payment_received',
          referenceId: pay._id,
          amountPaise,
          description: `${pay.description} (${mode})`,
          createdAt: txDate,
        }))
      }
    }

    const expCats = ['Medical Supplies', 'Utilities', 'Equipment Maintenance', 'Housekeeping', 'Pharmacy Procurement']
    for (let i = 0; i < 50; i += 1) {
      const status = i < 38 ? 'approved' : i < 46 ? 'requested' : 'rejected'
      const amountPaise = (2500 + (i % 10) * 1200) * 100
      const exp = await Expense.create({
        hospital: hospital._id,
        category: pick(expCats, i),
        amountPaise,
        description: `Synthetic demo hospital expense #${i + 1}`,
        referenceNumber: `EXP-${batchId.slice(-4)}-${String(i + 1).padStart(4, '0')}`,
        paymentMethod: pick(['cash', 'bank_transfer', 'card', 'upi'], i),
        status,
        createdBy: primaryActor._id,
        approvedBy: status === 'approved' ? admin._id : null,
      })
      createdExpenses.push(exp)
      recordIds(manifest, 'Expense', [exp])
      if (status === 'approved') {
        const entId = await nextIdentifier('LED')
        createdLedger.push(await LedgerEntry.create({
          hospital: hospital._id,
          entryId: entId,
          entryType: 'expense_recorded',
          referenceId: exp._id,
          amountPaise,
          description: `Expense: ${exp.category}`,
        }))
      }
    }
    recordIds(manifest, 'Payment', createdPayments)
    recordIds(manifest, 'Invoice', createdInvoices)
    recordIds(manifest, 'LedgerEntry', createdLedger)
    recordIds(manifest, 'Expense', createdExpenses)

    // 11. HR: Shifts, 150 DutyAssignments, 500 AttendanceRecords, 100 Tasks, 25 Leaves, 15 Announcements, In-app Notifications, AuditLogs
    const shifts = [
      await ShiftDefinition.create({ hospital: hospital._id, name: 'Morning Shift', code: `MORN-${batchId.slice(-4)}`, startTime: '07:00', endTime: '15:00' }),
      await ShiftDefinition.create({ hospital: hospital._id, name: 'Evening Shift', code: `EVE-${batchId.slice(-4)}`, startTime: '15:00', endTime: '23:00' }),
      await ShiftDefinition.create({ hospital: hospital._id, name: 'Night Shift', code: `NIGHT-${batchId.slice(-4)}`, startTime: '23:00', endTime: '07:00', crossesMidnight: true }),
    ]
    recordIds(manifest, 'ShiftDefinition', shifts)

    const hrActor = hrManagers[0] || admin
    const createdDuties = []
    const dutyKeys = new Set()
    for (let i = 0; i < 150; i += 1) {
      const emp = pick(allStaffUsers, i)
      const dayOff = -10 + Math.floor(i / allStaffUsers.length)
      const d = dateStr(daysOffset(dayOff))
      const sh = pick(shifts, i)
      const dk = `${String(emp._id)}:${d}`
      if (dutyKeys.has(dk)) continue
      dutyKeys.add(dk)
      const startAt = new Date(`${d}T${sh.startTime}:00.000Z`)
      const endAt = new Date(startAt.getTime() + 8 * 3600 * 1000)
      createdDuties.push(await DutyAssignment.create({
        hospital: hospital._id,
        employee: emp._id,
        shift: sh._id,
        department: emp.department || allDepts[0]._id,
        date: d,
        startAt,
        endAt,
        status: dayOff < 0 ? 'completed' : 'scheduled',
        createdBy: hrActor._id,
      }))
    }
    recordIds(manifest, 'DutyAssignment', createdDuties)

    const createdAtt = []
    const attKeys = new Set()
    for (let i = 0; i < 500; i += 1) {
      const emp = pick(allStaffUsers, i)
      const dayOff = -1 - Math.floor(i / allStaffUsers.length)
      const d = dateStr(daysOffset(dayOff))
      const ak = `${String(emp._id)}:${d}`
      if (attKeys.has(ak)) continue
      attKeys.add(ak)
      createdAtt.push(await AttendanceRecord.create({
        hospital: hospital._id,
        employee: emp._id,
        date: d,
        status: i % 15 === 0 ? 'late' : i % 25 === 0 ? 'absent' : 'present',
        checkInAt: new Date(`${d}T09:05:00.000Z`),
        checkOutAt: new Date(`${d}T17:10:00.000Z`),
      }))
    }
    recordIds(manifest, 'AttendanceRecord', createdAtt)

    const createdTasks = []
    for (let i = 0; i < 100; i += 1) {
      const emp = pick(allStaffUsers, i)
      createdTasks.push(await InternalTask.create({
        hospital: hospital._id,
        title: `Demo operational task #${i + 1}`,
        description: 'Synthetic demonstration staff task',
        assignedTo: emp._id,
        priority: pick(['low', 'medium', 'high'], i),
        status: pick(['pending', 'in_progress', 'completed'], i),
        dueAt: daysOffset(i % 14),
        createdBy: hrActor._id,
      }))
    }
    recordIds(manifest, 'InternalTask', createdTasks)

    const createdLeaves = []
    for (let i = 0; i < 25; i += 1) {
      const emp = pick(allStaffUsers, i + 2)
      const startD = dateStr(daysOffset(2 + i))
      const endD = dateStr(daysOffset(3 + i))
      createdLeaves.push(await LeaveRequest.create({
        hospital: hospital._id,
        employee: emp._id,
        leaveType: pick(['casual', 'sick', 'earned'], i),
        startDate: startD,
        endDate: endD,
        reason: 'Synthetic demonstration leave request',
        status: pick(['pending', 'approved', 'rejected'], i),
      }))
    }
    recordIds(manifest, 'LeaveRequest', createdLeaves)

    const createdAnns = []
    const createdStaffNotifs = []
    for (let i = 0; i < 15; i += 1) {
      const title = `Demo Hospital Notice #${i + 1}: ${pick(['Duty Roster Update', 'Infection Control Briefing', 'Inventory Audit', 'Clinical Meeting', 'Holiday Schedule'], i)}`
      const message = 'Synthetic demonstration announcement (external delivery disabled).'
      const ann = await Announcement.create({
        hospital: hospital._id,
        title,
        message,
        priority: pick(['normal', 'high', 'low'], i),
        targetType: 'all',
        channels: { inApp: true, email: false, whatsapp: false },
        status: 'sent',
        recipientCount: allStaffUsers.length,
        deliverySummary: { inApp: { sent: allStaffUsers.length, failed: 0 }, email: { sent: 0, failed: 0, skipped: 0 }, whatsapp: { sent: 0, failed: 0, skipped: 0, notConfigured: false, note: '' } },
        createdBy: hrActor._id,
      })
      createdAnns.push(ann)
      createdStaffNotifs.push(await StaffNotification.create({
        hospital: hospital._id,
        serviceType: 'announcement',
        isAnnouncement: true,
        referenceId: `ANN-${ann._id}`,
        title,
        message,
        nextAction: 'Acknowledge announcement',
        targetNav: 'My Workspace',
        read: i < 8,
      }))
    }
    recordIds(manifest, 'Announcement', createdAnns)
    recordIds(manifest, 'StaffNotification', createdStaffNotifs)

    // In-app Notification records for Careflow Demo Patient (suppressed external delivery: isTest=true)
    const createdNotifs = []
    const patEvents = ['appointment.confirmed', 'lab.report_ready', 'payment.captured', 'admission.approved', 'discharge.completed']
    for (let i = 0; i < patEvents.length; i += 1) {
      createdNotifs.push(await Notification.create({
        hospital: hospital._id,
        patient: demoPatient._id,
        channel: 'push',
        eventType: patEvents[i],
        category: i === 2 ? 'billing' : 'appointments',
        renderedText: `Careflow Demo Hospital update: ${patEvents[i]}`,
        idempotencyKey: `demo-notif-${batchId}-${i}`,
        status: 'delivered',
        provider: 'mock',
        isTest: true,
        sentAt: daysOffset(-10 + i * 2),
      }))
    }
    recordIds(manifest, 'Notification', createdNotifs)

    // Meaningful operational AuditLogs for Previous History across dashboards
    const auditActions = [
      ['patient.create', 'Patient', demoPatient.patientId],
      ['appointment.create', 'Appointment', createdAppointments[0].appointmentId],
      ['lab.report.publish', 'TestBooking', createdBookings[0].bookingId],
      ['payment.record', 'Payment', createdPayments[0].paymentId],
      ['admission.admit', 'Admission', createdAdmissions[0].admissionId],
      ['discharge.complete', 'DischargeRequest', createdDischarges[0].dischargeId],
      ['pharmacy.dispensing.created', 'Prescription', createdDisp[0]?.receiptNumber || 'RX-DEMO'],
    ]
    const createdAudits = []
    for (const [action, resource, resourceId] of auditActions) {
      createdAudits.push(await AuditLog.create({ actor: admin._id, hospital: hospital._id, action, resource, resourceId }))
    }
    recordIds(manifest, 'AuditLog', createdAudits)

    const manifestPath = path.join(MANIFEST_DIR, `${batchId}.json`)
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    console.log(`[staging] Population complete! Batch=${batchId}, Manifest=${manifestPath}`)
    console.log(`[staging] New Dedicated Demo Patient ID: ${demoPatient.patientId} (${demoPatient.fullName})`)
    console.log(`[staging] Public Portal URL: https://hms-1ddd.onrender.com/portal/${hospital.publicSlug}`)
    await runVerify(hospital)
    } catch (execErr) {
      console.error('[staging] Mid-run error, rolling back partial batch:', execErr.message)
      const manifestPath = path.join(MANIFEST_DIR, `${batchId}.json`)
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
      await runRollback(batchId).catch(() => {})
      throw execErr
    }
  } finally {
    await mongoose.disconnect()
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[populateStagingDemo] ERROR:', err.stack || err.message)
    process.exit(1)
  })
}
