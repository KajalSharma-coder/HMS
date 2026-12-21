const express = require('express')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const { protect, requirePermission, requireAnyPermission } = require('../middleware/auth')
const { resolveHospital, hospitalFilter } = require('../services/tenant')
const { recordAudit } = require('../utils/audit')
const { Medicine, Prescription, Dispensing, DispensingEvent, StockBatch, StockMovement } = require('../models/Operations')
const LedgerEntry = require('../models/LedgerEntry')
const Patient = require('../models/Patient')
const Appointment = require('../models/Appointment')
const Admission = require('../models/Admission')
const { createTextPdf } = require('../utils/pdf')

const router = express.Router()
router.use(protect)
const error = (res, status, message) => res.status(status).json({ success: false, message })
async function hospitalFor(req, res) {
  const value = await resolveHospital(req, req.query.hospital || req.body.hospital)
  if (value.error) { error(res, value.status, value.error); return null }
  return value.hospitalId
}
async function inTransaction(fn) {
  const session = await mongoose.startSession()
  try { let value; await session.withTransaction(async () => { value = await fn(session) }); return value }
  finally { await session.endSession() }
}
function validId(value) { return mongoose.isValidObjectId(value) }

async function issuedFor(hospital, prescription, session) {
  const [events, legacy] = await Promise.all([
    DispensingEvent.find({ hospital, prescription }).session(session).lean(),
    Dispensing.find({ hospital, prescription }).session(session).lean(),
  ])
  const quantities = new Map()
  for (const dispense of [...events, ...legacy]) for (const item of dispense.items || []) {
    const key = String(item.medicine)
    quantities.set(key, (quantities.get(key) || 0) + item.quantity)
  }
  return quantities
}

async function populateRemaining(hospital, prescriptions) {
  const ids = prescriptions.map(item => item._id)
  if (!ids.length) return []
  const medIds = [...new Set(prescriptions.flatMap(p => (p.items || []).map(l => String(l.medicine))))]
  const [events, legacy, stockAgg] = await Promise.all([
    DispensingEvent.find({ hospital, prescription: { $in: ids } }).lean(),
    Dispensing.find({ hospital, prescription: { $in: ids } }).lean(),
    medIds.length ? StockBatch.aggregate([
      { $match: { hospital: new mongoose.Types.ObjectId(String(hospital)), medicine: { $in: medIds.map(id => new mongoose.Types.ObjectId(id)) }, availableQuantity: { $gt: 0 }, expiryDate: { $gt: new Date() }, recalled: false } },
      { $group: { _id: '$medicine', qty: { $sum: '$availableQuantity' } } },
    ]) : Promise.resolve([]),
  ])
  const totals = new Map()
  for (const dispense of [...events, ...legacy]) for (const line of dispense.items || []) {
    const key = `${dispense.prescription}:${line.medicine}`
    totals.set(key, (totals.get(key) || 0) + line.quantity)
  }
  const stockMap = new Map(stockAgg.map(s => [String(s._id), s.qty]))
  return prescriptions.map(p => ({ ...p, items: p.items.map(line => ({ ...line, availableStock: stockMap.get(String(line.medicine)) || 0, dispensedQuantity: totals.get(`${p._id}:${line.medicine}`) || 0, remainingQuantity: Math.max(0, line.quantity - (totals.get(`${p._id}:${line.medicine}`) || 0)) })) }))
}

async function normalizedItems(hospital, rawItems) {
  if (!Array.isArray(rawItems) || !rawItems.length || rawItems.length > 30) throw Object.assign(new Error('Add between one and 30 prescribed medicines'), { status: 400 })
  const ids = rawItems.map(item => item.medicine)
  if (ids.some(id => !validId(id))) throw Object.assign(new Error('Invalid medicine reference'), { status: 400 })
  const medicines = await Medicine.find({ _id: { $in: ids }, hospital, isActive: true }).select('_id name strength').lean()
  if (medicines.length !== new Set(ids.map(String)).size) throw Object.assign(new Error('Prescription contains an unavailable medicine'), { status: 400 })
  return rawItems.map(item => {
    if (!String(item.dosage || '').trim() || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000) throw Object.assign(new Error('Each medicine requires dosage and a valid quantity'), { status: 400 })
    const medicine = medicines.find(row => String(row._id) === String(item.medicine))
    return {
      medicine: medicine._id,
      medicineName: medicine.name,
      strength: String(item.strength || medicine.strength || '').trim().slice(0, 80),
      dosage: String(item.dosage).trim(),
      frequency: String(item.frequency || '').trim().slice(0, 80),
      route: String(item.route || '').trim().slice(0, 80),
      duration: String(item.duration || '').trim().slice(0, 80),
      quantity: item.quantity,
      instructions: String(item.instructions || '').slice(0, 500),
    }
  })
}

router.post('/prescriptions', requireAnyPermission('pharmacy:create', 'pharmacy:manage'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    if (req.user.role !== 'doctor' || !req.user.doctorProfileId) return error(res, 403, 'An authorized doctor account is required')
    const patient = await Patient.findOne({ _id: req.body.patient, hospital, isActive: true }).select('_id patientId fullName')
    if (!patient) return error(res, 400, 'Patient was not found in this hospital')
    let appointmentId = null
    if (req.body.appointment) {
      if (!validId(req.body.appointment)) return error(res, 400, 'Invalid appointment reference')
      const appt = await Appointment.findOne({ _id: req.body.appointment, hospital }).select('_id doctor patient bookingStatus').lean()
      if (!appt) return error(res, 404, 'Appointment not found in this hospital')
      if (String(appt.doctor) !== String(req.user.doctorProfileId)) return error(res, 403, 'You can only prescribe for your own assigned appointments')
      if (String(appt.patient) !== String(patient._id)) return error(res, 400, 'Selected appointment does not match this patient')
      if (appt.bookingStatus === 'cancelled') return error(res, 409, 'Cannot create a prescription for a cancelled appointment')
      appointmentId = appt._id
    }
    let admissionId = null
    if (req.body.admission) {
      if (!validId(req.body.admission)) return error(res, 400, 'Invalid admission reference')
      const Admission = require('../models/Admission')
      const adm = await Admission.findOne({ _id: req.body.admission, hospital, patient: patient._id, status: { $in: ['approved', 'admitted'] } }).select('_id assignedDoctor').lean()
      if (!adm) return error(res, 404, 'Active admission not found for this patient')
      admissionId = adm._id
    }
    const items = await normalizedItems(hospital, req.body.items)
    const status = req.body.status === 'draft' ? 'draft' : 'active'
    const prescription = await Prescription.create({
      hospital,
      patient: patient._id,
      doctor: req.user.doctorProfileId,
      appointment: appointmentId,
      admission: admissionId,
      consultationReference: String(req.body.consultationReference || '').trim().slice(0, 60),
      status,
      finalizedAt: status === 'active' ? new Date() : null,
      createdBy: req.user._id,
      items,
    })
    await recordAudit(req, { action: status === 'draft' ? 'pharmacy.prescription.draft' : 'pharmacy.prescription.created', hospital, resource: 'Prescription', resourceId: prescription._id })
    if (status === 'active') {
      const { notifyStaff } = require('../services/staffNotifications')
      void notifyStaff({ hospitalId: hospital, targetRoles: ['pharmacist'], requiredPermission: 'pharmacy:dispense', serviceType: 'pharmacy', referenceId: String(prescription._id), title: `New prescription (${patient.patientId})`, message: `Finalized prescription for ${patient.fullName} (${items.length} item${items.length === 1 ? '' : 's'})`, patientName: patient.fullName, patientId: patient.patientId, nextAction: 'Dispense prescribed medicines', targetNav: 'Pharmacy & Inventory', targetTab: 'Dispensing' })
    }
    return res.status(201).json({ success: true, item: prescription })
  } catch (cause) { if (cause.status) return error(res, cause.status, cause.message); return next(cause) }
})

router.post('/prescriptions/:id/finalize', requireAnyPermission('pharmacy:create', 'pharmacy:manage'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    if (req.user.role !== 'doctor' || !req.user.doctorProfileId) return error(res, 403, 'Only the prescribing doctor can finalize this prescription')
    const prescription = await Prescription.findOneAndUpdate(
      { _id: req.params.id, hospital, doctor: req.user.doctorProfileId, createdBy: req.user._id, status: 'draft' },
      { $set: { status: 'active', finalizedAt: new Date() } },
      { returnDocument: 'after' },
    ).populate('patient', 'patientId fullName')
    if (!prescription) return error(res, 404, 'Draft prescription not found')
    await recordAudit(req, { action: 'pharmacy.prescription.finalized', hospital, resource: 'Prescription', resourceId: prescription._id })
    const { notifyStaff } = require('../services/staffNotifications')
    const { releaseDocumentForWhatsApp } = require('../services/whatsappDocumentService')
    void notifyStaff({ hospitalId: hospital, targetRoles: ['pharmacist'], requiredPermission: 'pharmacy:dispense', serviceType: 'pharmacy', referenceId: String(prescription._id), title: `New prescription (${prescription.patient?.patientId || ''})`, message: `Finalized prescription for ${prescription.patient?.fullName || 'Patient'}`, patientName: prescription.patient?.fullName || '', patientId: prescription.patient?.patientId || '', nextAction: 'Dispense prescribed medicines', targetNav: 'Pharmacy & Inventory', targetTab: 'Dispensing' })
    if (prescription.patient?._id || prescription.patient) {
      void releaseDocumentForWhatsApp({
        hospitalId: hospital,
        patientId: prescription.patient?._id || prescription.patient,
        documentType: 'prescription',
        documentId: String(prescription._id),
        documentVersion: prescription.version || 1,
        releaseStatus: 'finalized',
        uploaderId: req.user._id,
        uploaderRole: req.user.role,
        uploaderPermissions: req.user.effectivePermissions || [],
        title: 'Finalized Prescription',
        variables: { doctorName: req.user.name || 'Doctor' },
      })
    }
    return res.json({ success: true, item: prescription })
  } catch (cause) { return next(cause) }
})

router.post('/prescriptions/:id/amend', requireAnyPermission('pharmacy:create', 'pharmacy:manage'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    if (req.user.role !== 'doctor' || !req.user.doctorProfileId) return error(res, 403, 'Only the prescribing doctor can amend this prescription')
    const reason = String(req.body.reason || '').trim()
    if (!reason) return error(res, 400, 'An amendment reason is required')
    const prescription = await Prescription.findOne({ _id: req.params.id, hospital, doctor: req.user.doctorProfileId, createdBy: req.user._id, status: { $in: ['draft', 'active'] } }).populate('patient', 'patientId fullName')
    if (!prescription) return error(res, 404, 'Prescription not found')
    const fulfilled = await issuedFor(hospital, prescription._id)
    const nextItems = await normalizedItems(hospital, req.body.items)
    for (const [medId, qty] of fulfilled.entries()) {
      const match = nextItems.find(it => String(it.medicine) === medId)
      if (!match || match.quantity < qty) {
        return error(res, 409, 'Amended quantity cannot be less than already dispensed quantity')
      }
    }
    const previousItems = (prescription.items || []).map(it => ({ medicine: it.medicine, medicineName: it.medicineName, dosage: it.dosage, frequency: it.frequency, duration: it.duration, quantity: it.quantity }))
    prescription.items = nextItems
    prescription.revisionNumber = (prescription.revisionNumber || 1) + 1
    prescription.amendments.push({ revisionNumber: prescription.revisionNumber, amendedBy: req.user._id, reason: reason.slice(0, 500), previousItems, amendedAt: new Date() })
    await prescription.save()
    await recordAudit(req, { action: 'pharmacy.prescription.amended', hospital, resource: 'Prescription', resourceId: prescription._id, metadata: { revisionNumber: prescription.revisionNumber, reason } })
    if (prescription.status === 'active') {
      const { notifyStaff } = require('../services/staffNotifications')
      void notifyStaff({ hospitalId: hospital, targetRoles: ['pharmacist'], requiredPermission: 'pharmacy:dispense', serviceType: 'pharmacy', referenceId: String(prescription._id), title: `Prescription amended (${prescription.patient?.patientId || ''})`, message: `Rev ${prescription.revisionNumber}: ${reason.slice(0, 120)}`, patientName: prescription.patient?.fullName || '', patientId: prescription.patient?.patientId || '', nextAction: 'Review updated prescription', targetNav: 'Pharmacy & Inventory', targetTab: 'Dispensing' })
    }
    return res.json({ success: true, item: prescription })
  } catch (cause) { if (cause.status) return error(res, cause.status, cause.message); return next(cause) }
})

router.patch('/prescriptions/:id', requirePermission('pharmacy:manage'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    if (req.user.role !== 'doctor' || !req.user.doctorProfileId) return error(res, 403, 'Only the prescribing doctor can modify this prescription')
    const prescription = await Prescription.findOne({ _id: req.params.id, hospital, doctor: req.user.doctorProfileId, createdBy: req.user._id, status: { $in: ['draft', 'active'] } })
    if (!prescription) return error(res, 404, 'Prescription not found')
    const hasDispensing = await Promise.all([
      DispensingEvent.exists({ hospital, prescription: prescription._id }),
      Dispensing.exists({ hospital, prescription: prescription._id }),
    ])
    if (hasDispensing.some(Boolean)) return error(res, 409, 'A prescription cannot be changed after dispensing begins')
    prescription.items = await normalizedItems(hospital, req.body.items)
    await prescription.save()
    await recordAudit(req, { action: 'pharmacy.prescription.updated', hospital, resource: 'Prescription', resourceId: prescription._id })
    return res.json({ success: true, item: prescription })
  } catch (cause) { if (cause.status) return error(res, cause.status, cause.message); return next(cause) }
})

router.get('/prescriptions', requirePermission('pharmacy:view'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    const includeDrafts = req.query.includeDrafts === 'true' && req.user.role === 'doctor'
    const filter = { ...hospitalFilter(req, hospital), status: includeDrafts ? { $in: ['draft', 'active'] } : 'active' }
    if (req.user.role === 'doctor') filter.doctor = req.user.doctorProfileId
    if (req.user.role === 'nursing_staff') {
      const { assignedPatientIdsForNurse } = require('../services/nursingScope')
      filter.patient = { $in: await assignedPatientIdsForNurse(hospital, req.user) }
    }
    const prescriptions = await Prescription.find(filter).populate('patient', 'patientId fullName').populate('doctor', 'fullName').sort({ createdAt: -1 }).limit(100).lean()
    const items = (await populateRemaining(hospital, prescriptions)).filter(p => includeDrafts || p.items.some(line => line.remainingQuantity > 0))
    return res.json({ success: true, items })
  } catch (cause) { return next(cause) }
})

router.post('/dispensings', requirePermission('pharmacy:dispense'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    const key = String(req.get('idempotency-key') || req.body.idempotencyKey || '').trim()
    const { prescriptionId } = req.body
    if (!key) return error(res, 400, 'Idempotency-Key is required')
    if (!validId(prescriptionId)) return error(res, 400, 'Invalid prescription')
    const result = await inTransaction(async session => {
      const duplicate = await DispensingEvent.findOne({ hospital, idempotencyKey: key }).session(session)
      if (duplicate) return { item: duplicate, duplicate: true }
      const p = await Prescription.findOneAndUpdate({ _id: prescriptionId, hospital, status: 'active' }, { $inc: { dispensingRevision: 1 } }, { returnDocument: 'after', session })
      if (!p) throw Object.assign(new Error('Active prescription not found'), { status: 404 })
      const fulfilled = await issuedFor(hospital, p._id, session)
      let requested
      if (req.body.items === undefined) {
        requested = p.items.map(line => ({ medicine: line.medicine, quantity: Math.max(0, line.quantity - (fulfilled.get(String(line.medicine)) || 0)) })).filter(line => line.quantity)
      } else {
        if (!Array.isArray(req.body.items) || !req.body.items.length || req.body.items.length > 30) throw Object.assign(new Error('Select at least one prescribed medicine'), { status: 400 })
        requested = req.body.items.map(line => ({ medicine: line.medicine, quantity: line.quantity }))
      }
      const unique = new Set()
      const dItems = []
      let total = 0
      for (const selection of requested) {
        if (!validId(selection.medicine) || !Number.isInteger(selection.quantity) || selection.quantity < 1 || unique.has(String(selection.medicine))) throw Object.assign(new Error('Invalid or repeated medicine quantity'), { status: 400 })
        unique.add(String(selection.medicine))
        const prescribed = p.items.find(line => String(line.medicine) === String(selection.medicine))
        if (!prescribed) throw Object.assign(new Error('Medicine is not on this prescription'), { status: 400 })
        const remaining = prescribed.quantity - (fulfilled.get(String(prescribed.medicine)) || 0)
        if (selection.quantity > remaining) throw Object.assign(new Error('Requested quantity exceeds the remaining prescribed quantity'), { status: 409 })
        let left = selection.quantity
        const batches = await StockBatch.find({ hospital, medicine: prescribed.medicine, availableQuantity: { $gt: 0 }, expiryDate: { $gt: new Date() }, recalled: false }).sort({ expiryDate: 1, createdAt: 1 }).session(session)
        const allocations = []
        for (const batch of batches) {
          if (!left) break
          const take = Math.min(left, batch.availableQuantity)
          const claimed = await StockBatch.findOneAndUpdate(
            { _id: batch._id, hospital, availableQuantity: { $gte: take }, expiryDate: { $gt: new Date() }, recalled: false },
            { $inc: { availableQuantity: -take } },
            { returnDocument: 'after', session }
          )
          if (!claimed) continue
          allocations.push({ batch: batch._id, batchNumber: batch.batchNumber, expiryDate: batch.expiryDate, quantity: take })
          left -= take
          await StockMovement.create([{ hospital, medicine: batch.medicine, batch: batch._id, warehouse: batch.warehouse, kind: 'dispense', quantityDelta: -take, reason: 'Prescription dispensing', actor: req.user._id, reference: String(p._id), idempotencyKey: `${key}:${prescribed.medicine}:${batch._id}` }], { session })
        }
        if (left) throw Object.assign(new Error(`Insufficient unexpired stock for ${prescribed.medicineName}`), { status: 409 })
        const medicine = await Medicine.findOne({ _id: prescribed.medicine, hospital }).select('sellingPrice taxRate name').session(session)
        const unitPrice = Number(medicine.sellingPrice || 0)
        const lineSubtotal = Math.round(unitPrice * 100) * selection.quantity
        const lineTax = medicine.taxRate ? Math.round(lineSubtotal * Number(medicine.taxRate) / 100) : 0
        total += (lineSubtotal + lineTax) / 100
        dItems.push({ medicine: prescribed.medicine, medicineName: medicine.name || prescribed.medicineName, quantity: selection.quantity, batchAllocations: allocations, unitPrice })
      }
      if (!dItems.length) throw Object.assign(new Error('This prescription is already fully dispensed'), { status: 409 })
      const subtotalPaise = dItems.reduce((sum, line) => sum + Math.round(line.unitPrice * 100) * line.quantity, 0)
      const totalPaise = Math.round(total * 100)
      const taxPaise = Math.max(0, totalPaise - subtotalPaise)
      let admissionId = null
      if (req.body.admissionId !== undefined && req.body.admissionId !== null && req.body.admissionId !== '') {
        if (!validId(req.body.admissionId)) throw Object.assign(new Error('Invalid admission id'), { status: 400 })
        const admission = await Admission.findOne({ _id: req.body.admissionId, hospital, patient: p.patient, status: { $in: ['approved', 'admitted'] } }).select('_id').session(session)
        if (!admission) throw Object.assign(new Error('Active hospital admission not found for this patient'), { status: 404 })
        admissionId = admission._id
      }
      const item = (await DispensingEvent.create([{ hospital, prescription: p._id, patient: p.patient, admission: admissionId, dispensedBy: req.user._id, items: dItems, subtotalPaise, taxPaise, totalPaise, totalAmount: totalPaise / 100, paymentStatus: totalPaise === 0 ? 'paid' : 'pending', isEmergencyDispense: Boolean(req.body.isEmergencyDispense), receiptNumber: `DSP-${Date.now()}-${randomUUID().slice(0, 8)}`, idempotencyKey: key }], { session }))[0]
      return { item, duplicate: false }
    })
    if (!result.duplicate) {
      await recordAudit(req, { action: 'pharmacy.dispensing.created', hospital, resource: 'DispensingEvent', resourceId: result.item._id })
      if (result.item?.patient) {
        const { notifyEvent } = require('../services/notifications')
        void notifyEvent({
          hospitalId: hospital,
          patientId: result.item.patient,
          eventType: 'prescription_fulfilled',
          referenceId: result.item.receiptNumber || String(result.item._id),
          idempotencyKey: `dispensing:${result.item._id}:fulfilled`,
          variables: { status: result.item.dispensingStatus || 'Dispensed' },
        })
      }
    }
    return res.status(result.duplicate ? 200 : 201).json({ success: true, item: result.item, duplicate: result.duplicate })
  } catch (cause) {
    if (cause.status) return error(res, cause.status, cause.message)
    if (cause.code === 11000) return error(res, 409, 'Dispensing request already processed')
    return next(cause)
  }
})

router.get('/dispensings', requirePermission('pharmacy:view'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    const filter = hospitalFilter(req, hospital)
    const [events, legacy] = await Promise.all([
      DispensingEvent.find(filter).populate('patient', 'patientId').populate('dispensedBy', 'name').sort({ occurredAt: -1 }).limit(100).lean(),
      Dispensing.find(filter).populate('patient', 'patientId').populate('dispensedBy', 'name').sort({ createdAt: -1 }).limit(100).lean(),
    ])
    return res.json({ success: true, items: [...events, ...legacy].sort((a, b) => new Date(b.occurredAt || b.createdAt) - new Date(a.occurredAt || a.createdAt)).slice(0, 100) })
  } catch (cause) { return next(cause) }
})

router.get('/dispensings/:id/receipt', requirePermission('pharmacy:view'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    if (!validId(req.params.id)) return error(res, 400, 'Invalid dispensing')
    const fields = query => query.populate('patient', 'patientId').populate('dispensedBy', 'name').lean()
    const item = await fields(DispensingEvent.findOne({ _id: req.params.id, hospital })) || await fields(Dispensing.findOne({ _id: req.params.id, hospital }))
    if (!item) return error(res, 404, 'Dispensing record not found')
    const lines = [`Receipt: ${item.receiptNumber}`, `Patient: ${item.patient?.patientId || '—'}`, `Dispensed by: ${item.dispensedBy?.name || '—'}`, `Date: ${new Date(item.occurredAt || item.createdAt).toISOString()}`, ...item.items.map(line => `${line.quantity} x ${line.medicine} at ${line.unitPrice} each`), `Total: INR ${item.totalAmount}`]
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${item.receiptNumber}.pdf"`)
    return res.send(createTextPdf('Pharmacy Dispensing Receipt', lines))
  } catch (cause) { return next(cause) }
})

router.post('/dispensings/:id/returns', requirePermission('pharmacy:approve'), async (req, res, next) => {
  try {
    const hospital = await hospitalFor(req, res)
    if (!hospital) return
    const key = String(req.get('idempotency-key') || req.body.idempotencyKey || '').trim()
    const { medicine, quantity, reason } = req.body
    if (!key || !validId(medicine) || !Number.isInteger(quantity) || quantity < 1 || !String(reason || '').trim()) return error(res, 400, 'Idempotency key, medicine, positive quantity, and reason are required')
    const movement = await inTransaction(async session => {
      const duplicate = await StockMovement.findOne({ hospital, idempotencyKey: key }).session(session)
      if (duplicate) return duplicate
      const dispense = await DispensingEvent.findOne({ _id: req.params.id, hospital }).session(session) || await Dispensing.findOne({ _id: req.params.id, hospital }).session(session)
      if (!dispense) throw Object.assign(new Error('Dispensing record not found'), { status: 404 })
      const line = dispense.items.find(entry => String(entry.medicine) === String(medicine))
      if (!line) throw Object.assign(new Error('Medicine was not part of this dispensing'), { status: 400 })
      const ref = `${dispense._id}:${medicine}`
      const returned = await StockMovement.aggregate([{ $match: { hospital: new mongoose.Types.ObjectId(String(hospital)), reference: ref, kind: 'return' } }, { $group: { _id: null, quantity: { $sum: '$quantityDelta' } } }]).session(session)
      if ((returned[0]?.quantity || 0) + quantity > line.quantity) throw Object.assign(new Error('Return exceeds dispensed quantity'), { status: 409 })
      const original = line.batchAllocations[0] && await StockBatch.findOne({ _id: line.batchAllocations[0].batch, hospital }).session(session)
      if (!original) throw Object.assign(new Error('Original batch reference is unavailable'), { status: 409 })
      const quarantine = (await StockBatch.create([{ hospital, medicine, warehouse: original.warehouse, batchNumber: `RET-${String(dispense._id).slice(-8)}-${Date.now()}`, expiryDate: original.expiryDate, purchaseQuantity: quantity, availableQuantity: quantity, purchasePrice: original.purchasePrice, sellingPrice: original.sellingPrice, recalled: true }], { session }))[0]
      const mv = (await StockMovement.create([{ hospital, medicine, batch: quarantine._id, warehouse: quarantine.warehouse, kind: 'return', quantityDelta: quantity, unitPrice: line.unitPrice, reason: String(reason).trim(), actor: req.user._id, reference: ref, idempotencyKey: key }], { session }))[0]
      if (dispense.receiptNumber) {
        const returnSubPaise = Math.round(Number(line.unitPrice || 0) * 100) * quantity
        const returnTaxPaise = dispense.subtotalPaise > 0 ? Math.round(returnSubPaise * Number(dispense.taxPaise || 0) / dispense.subtotalPaise) : 0
        const totalP = dispense.totalPaise > 0 ? dispense.totalPaise : Math.round(Number(dispense.totalAmount || 0) * 100)
        const prevReturned = Number(dispense.returnedPaise || 0)
        const returnPaise = Math.min(Math.max(0, totalP - prevReturned), returnSubPaise + returnTaxPaise)
        const prevEffective = Math.max(0, totalP - prevReturned)
        dispense.returnedQuantity = Number(dispense.returnedQuantity || 0) + quantity
        dispense.returnedPaise = prevReturned + returnPaise
        const effectiveTotal = Math.max(0, totalP - dispense.returnedPaise)
        dispense.netPayablePaise = effectiveTotal
        const paidP = Number(dispense.amountPaidPaise || 0)
        dispense.paymentStatus = effectiveTotal === 0 ? 'refunded' : paidP >= effectiveTotal ? 'paid' : paidP > 0 ? 'partially_paid' : 'pending'
        await dispense.save({ session })
        if (paidP > effectiveTotal) {
          const prevOverpaid = Math.max(0, paidP - prevEffective)
          const creditDelta = Math.max(0, (paidP - effectiveTotal) - prevOverpaid)
          if (creditDelta > 0) {
            await LedgerEntry.create([{ hospital, entryId: `LED-${randomUUID()}`, entryType: 'adjustment', referenceId: mv._id, patient: dispense.patient, serviceType: 'pharmacy_sale', serviceReference: String(dispense._id), debitPaise: creditDelta, amountPaise: creditDelta, currency: 'INR', description: `Pharmacy return credit ${dispense.receiptNumber}: ${String(reason).trim()}`, createdBy: req.user._id }], { session })
          }
        }
        if (dispense.admission) {
          const DischargeRequest = require('../models/DischargeRequest')
          const openDischarge = await DischargeRequest.findOne({ hospital, admission: dispense.admission, status: { $in: ['requested', 'approved'] } }).session(session)
          if (openDischarge) {
            const openPharmacy = await DispensingEvent.find({ hospital, admission: dispense.admission, settledByDischarge: null, paymentStatus: { $in: ['pending', 'partially_paid'] } }).select('totalAmount totalPaise returnedPaise amountPaidPaise').session(session).lean()
            const pharmacyPaise = openPharmacy.reduce((sum, d) => {
              const tp = d.totalPaise > 0 ? d.totalPaise : Math.round(Number(d.totalAmount || 0) * 100)
              return sum + Math.max(0, tp - Number(d.returnedPaise || 0) - Number(d.amountPaidPaise || 0))
            }, 0)
            const b = openDischarge.billing
            b.pharmacyCharges = Math.round(pharmacyPaise) / 100
            b.totalAmount = Math.max(0, Number(b.roomCharges || 0) + Number(b.testCharges || 0) + Number(b.consultationCharges || 0) + Number(b.pharmacyCharges || 0) + Number(b.otherCharges || 0) - Number(b.discounts || 0))
            b.pendingAmount = Math.max(0, b.totalAmount - Number(b.amountPaid || 0))
            b.paymentStatus = Number(b.amountPaid || 0) === 0 ? (b.pendingAmount === 0 ? 'paid' : 'pending') : b.pendingAmount === 0 ? 'paid' : 'partially_paid'
            await openDischarge.save({ session })
          }
        }
      }
      return mv
    })
    await recordAudit(req, { action: 'pharmacy.dispensing.returned', hospital, resource: 'StockMovement', resourceId: movement._id })
    return res.status(201).json({ success: true, item: movement, quarantined: true })
  } catch (cause) { if (cause.status) return error(res, cause.status, cause.message); if (cause.code === 11000) return error(res, 409, 'Return was already recorded'); return next(cause) }
})

module.exports = router
