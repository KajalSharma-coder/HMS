const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  dischargeId: { type: String, required: true, unique: true, index: true, immutable: true },
  hospital: { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true, index: true },
  admission: { type: mongoose.Schema.Types.ObjectId, ref: 'Admission', required: true, unique: true },
  patient: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
  doctor: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true }, proposedDate: { type: Date, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 1000 }, notes: { type: String, trim: true, maxlength: 3000, default: '' },
  doctorApproval: { type: String, enum: ['pending','approved','rejected'], default: 'pending', index: true }, doctorApprovedAt: { type: Date, default: null },
  doctorNotes: { type: String, trim: true, maxlength: 2000, default: '' }, dischargeInstructions: { type: String, trim: true, maxlength: 3000, default: '' },
  treatmentsSummary: { type: String, trim: true, maxlength: 3000, default: '' }, medicationInstructions: { type: String, trim: true, maxlength: 3000, default: '' },
  procedures: { type: String, trim: true, maxlength: 2000, default: '' },
  conditionAtDischarge: { type: String, trim: true, maxlength: 500, default: '' },
  dischargeMedications: [{ name: { type: String, trim: true, maxlength: 120 }, dose: { type: String, trim: true, maxlength: 120 }, frequency: { type: String, trim: true, maxlength: 120 }, duration: { type: String, trim: true, maxlength: 120 }, instructions: { type: String, trim: true, maxlength: 300 } }],
  clinicalPrecautions: { type: String, trim: true, maxlength: 2000, default: '' },
  isFinalizedSummary: { type: Boolean, default: false },
  summaryAmendments: [{ amendedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, reason: { type: String, trim: true, maxlength: 500 }, previousSummary: { type: String, trim: true, maxlength: 3000 }, amendedAt: { type: Date, default: Date.now } }],
  followUpRecommendations: { type: String, trim: true, maxlength: 2000, default: '' }, documentsComplete: { type: Boolean, default: false },
  billing: {
    roomCharges: { type: Number, default: 0, min: 0 }, occupiedDays: { type: Number, default: 0, min: 0 },
    testCharges: { type: Number, default: 0, min: 0 }, consultationCharges: { type: Number, default: 0, min: 0 },
    pharmacyCharges: { type: Number, default: 0, min: 0 },
    otherCharges: { type: Number, default: 0, min: 0 }, discounts: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, default: 0, min: 0 }, amountPaid: { type: Number, default: 0, min: 0 }, pendingAmount: { type: Number, default: 0, min: 0 },
    paymentStatus: { type: String, enum: ['pending','partially_paid','paid'], default: 'pending' },
    billingOverrideReason: { type: String, trim: true, maxlength: 500, default: '' }, billingOverrideBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, billingOverrideAt: { type: Date, default: null },
  },
  status: { type: String, enum: ['requested','approved','rejected','completed'], default: 'requested', index: true },
  initiatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }, completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, dischargedAt: { type: Date, default: null },
}, { timestamps: true })
schema.index({ hospital: 1, status: 1, createdAt: -1 })
module.exports = mongoose.models.DischargeRequest || mongoose.model('DischargeRequest', schema)
