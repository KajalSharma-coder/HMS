const Hospital = require('../../models/Hospital')
const Department = require('../../models/Department')
const Doctor = require('../../models/Doctor')
const MedicalTest = require('../../models/MedicalTest')
const Appointment = require('../../models/Appointment')

async function listAvailableHospitals(limit = 15) {
  const rows = await Hospital.find({ isActive: true })
    .select('name code publicSlug address phone email settings.branding.displayName')
    .sort({ name: 1 })
    .limit(limit)
    .lean()

  return rows.map((h) => ({
    id: String(h._id),
    name: h.settings?.branding?.displayName || h.name,
    code: h.code,
    publicSlug: h.publicSlug || '',
    address: h.address || '',
    phone: h.phone || '',
    email: h.email || '',
  }))
}

async function resolvePublicHospital({ slug = '', hospitalId = '' } = {}) {
  if (slug) {
    return Hospital.findOne({ publicSlug: String(slug).trim(), isActive: true })
      .select('name code publicSlug address phone email settings.branding settings.timezone settings.modules settings.payment.enabled')
      .lean()
  }
  if (hospitalId && /^[a-f0-9]{24}$/i.test(String(hospitalId))) {
    return Hospital.findOne({ _id: hospitalId, isActive: true })
      .select('name code publicSlug address phone email settings.branding settings.timezone settings.modules settings.payment.enabled')
      .lean()
  }
  return null
}

async function getHospitalDepartments(hospitalId) {
  const rows = await Department.find({ hospital: hospitalId, isActive: true })
    .select('name description')
    .sort({ name: 1 })
    .limit(25)
    .lean()
  return rows.map((d) => ({ name: d.name, description: d.description || '' }))
}

async function searchHospitalDoctors(hospitalId, query = '') {
  const filter = { hospital: hospitalId, isActive: true }
  const clean = String(query || '').trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (clean) {
    const tokens = clean.split(/\s+/).filter((t) => t.length >= 3).slice(0, 4)
    if (tokens.length) {
      const rx = new RegExp(tokens.join('|'), 'i')
      filter.$or = [{ fullName: rx }, { specialization: rx }, { qualification: rx }]
    }
  }
  let rows = await Doctor.find(filter)
    .populate('department', 'name')
    .select('doctorId fullName specialization qualification experience consultationFees availableDays department')
    .sort({ fullName: 1 })
    .limit(10)
    .lean()

  if (!rows.length && filter.$or) {
    delete filter.$or
    rows = await Doctor.find(filter)
      .populate('department', 'name')
      .select('doctorId fullName specialization qualification experience consultationFees availableDays department')
      .sort({ fullName: 1 })
      .limit(10)
      .lean()
  }

  return rows.map((d) => ({
    doctorId: d.doctorId,
    name: d.fullName,
    specialization: d.specialization,
    qualification: d.qualification,
    department: d.department?.name || '',
    consultationFeeInr: Number(d.consultationFees || 0),
    experienceYears: Number(d.experience || 0),
    availableDays: Array.isArray(d.availableDays) ? d.availableDays : [],
  }))
}

async function searchHospitalMedicalTests(hospitalId, query = '') {
  const filter = { hospital: hospitalId, isActive: true }
  const clean = String(query || '').trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (clean) {
    const tokens = clean.split(/\s+/).filter((t) => t.length >= 3).slice(0, 4)
    if (tokens.length) {
      const rx = new RegExp(tokens.join('|'), 'i')
      filter.$or = [{ name: rx }, { category: rx }, { code: rx }]
    }
  }
  let rows = await MedicalTest.find(filter)
    .select('code name category price isFree sampleType preparationInstructions')
    .sort({ name: 1 })
    .limit(12)
    .lean()

  if (!rows.length && filter.$or) {
    delete filter.$or
    rows = await MedicalTest.find(filter)
      .select('code name category price isFree sampleType preparationInstructions')
      .sort({ name: 1 })
      .limit(12)
      .lean()
  }

  return rows.map((t) => ({
    code: t.code,
    name: t.name,
    category: t.category,
    priceInr: t.isFree ? 0 : Number(t.price || 0),
    sampleType: t.sampleType || '',
    preparation: t.preparationInstructions || '',
  }))
}

async function getHospitalSlotSummary(hospitalId, dateStr = '') {
  const tzDate = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? dateStr
    : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

  const [doctors, booked] = await Promise.all([
    Doctor.find({ hospital: hospitalId, isActive: true })
      .select('fullName specialization availableSlots consultationFees')
      .limit(5)
      .lean(),
    Appointment.find({
      hospital: hospitalId,
      bookingStatus: { $ne: 'cancelled' },
      appointmentDate: {
        $gte: new Date(`${tzDate}T00:00:00.000Z`),
        $lte: new Date(`${tzDate}T23:59:59.999Z`),
      },
    })
      .select('doctor slotStart')
      .lean(),
  ])

  const bookedSet = new Set(booked.map((b) => `${String(b.doctor)}:${b.slotStart}`))
  return doctors.map((d) => {
    const slots = Array.isArray(d.availableSlots) && d.availableSlots.length
      ? d.availableSlots
      : ['09:00', '09:30', '10:00', '10:30', '11:00', '16:00', '16:30', '17:00']
    const open = slots.filter((s) => !bookedSet.has(`${String(d._id)}:${s}`)).slice(0, 6)
    return {
      doctor: d.fullName,
      specialization: d.specialization,
      date: tzDate,
      openSlots: open,
    }
  })
}

module.exports = {
  listAvailableHospitals,
  resolvePublicHospital,
  getHospitalDepartments,
  searchHospitalDoctors,
  searchHospitalMedicalTests,
  getHospitalSlotSummary,
}

