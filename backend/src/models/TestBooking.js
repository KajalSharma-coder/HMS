const mongoose = require('mongoose')
const resultSchema = new mongoose.Schema({
  test: { type: mongoose.Schema.Types.ObjectId, ref: 'MedicalTest', required: true }, testName: { type: String, required: true },
  value: { type: String, trim: true, maxlength: 500, default: '' }, unit: { type: String, trim: true, maxlength: 60, default: '' },
  referenceRange: { type: String, trim: true, maxlength: 120, default: '' }, remarks: { type: String, trim: true, maxlength: 1000, default: '' },
  isAbnormal: { type: Boolean, default: false }, abnormalFlag: { type: String, enum: ['', 'low', 'high', 'abnormal', 'critical'], default: '' },
  isCritical: { type: Boolean, default: false }, enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reportDate: { type: Date, default: null }, verificationStatus: { type: String, enum: ['pending','verified'], default: 'pending' },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, verifiedAt: { type: Date, default: null },
}, { _id: false })
const schema = new mongoose.Schema({
  bookingId: { type: String, required: true, unique: true, index: true, immutable: true },
  requestKey: { type: String, trim: true, maxlength: 36, default: '' },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  items: [{ test: { type: mongoose.Schema.Types.ObjectId, ref: 'MedicalTest', required: true }, name: { type: String, required: true }, category: { type: String, required: true }, price: { type: Number, required: true, min: 0 }, requiresSample: { type: Boolean, default: true } }],
  results: { type: [resultSchema], default: [] },
  resultRevisions: [{ version: { type: Number, required: true }, reason: { type: String, trim: true, maxlength: 500, default: '' }, results: { type: [resultSchema], default: [] }, savedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, savedAt: { type: Date, default: Date.now } }],
  reportRevisions: [{ version: { type: Number, required: true }, fileName: { type: String, required: true }, contentType: { type: String, enum: ['application/pdf'], required: true }, file: { type: Buffer, required: true }, size: { type: Number, required: true }, sha256: { type: String, required: true }, status: { type: String, enum: ['pending','verified'], default: 'pending' }, uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, uploadedAt: { type: Date, default: Date.now }, verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, verifiedAt: { type: Date, default: null } }],
  orderSource: { type: String, enum: ['doctor', 'receptionist', 'portal', 'inpatient'], default: 'receptionist' },
  referringDoctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', default: null },
  sourceAppointment: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
  sourceAdmission: { type: mongoose.Schema.Types.ObjectId, ref: 'Admission', default: null },
  sampleType: { type: String, trim: true, maxlength: 60, default: '' },
  sampleId: { type: String, default: undefined, unique: true, sparse: true, index: true }, sampleCollectedAt: { type: Date, default: null }, sampleCollectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, statusReason: { type: String, trim: true, maxlength: 500, default: '' },
  sampleHistory: [{ sampleId: { type: String, required: true }, collectedAt: { type: Date, default: null }, collectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, status: { type: String, default: 'rejected' }, reason: { type: String, default: '' }, rejectedAt: { type: Date, default: null }, rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null } }],
  doctorReviewedAt: { type: Date, default: null }, doctorReviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, doctorReviewNote: { type: String, trim: true, maxlength: 500, default: '' },
  totalAmount: { type: Number, required: true, min: 0 },
  paymentStatus: { type: String, enum: ['pending','partially_paid','paid'], default: 'pending' }, amountPaid: { type: Number, default: 0, min: 0 },
  bookingDate: { type: Date, default: Date.now }, preferredDate: { type: Date, required: true },
  slotStart: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ }, slotNumber: { type: Number, default: 1, min: 1 }, slotReserved: { type: Boolean, default: true }, assignedLab: { type: String, trim: true, maxlength: 100, default: '' },
  bookingStatus: { type: String, enum: ['pending','confirmed','sample_collected','processing','completed','cancelled','rejected'], default: 'pending', index: true },
}, { timestamps: true })
schema.index({ hospital: 1, patient: 1, preferredDate: -1 })
schema.index({ hospital: 1, patient: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: 'string', $gt: '' } } })
schema.index({ hospital: 1, assignedLab: 1, preferredDate: 1, slotStart: 1, slotNumber: 1 }, { unique: true, partialFilterExpression: { slotReserved: true } })
schema.index({ hospital: 1, bookingStatus: 1, preferredDate: 1 })
module.exports = mongoose.models.TestBooking || mongoose.model('TestBooking', schema)
