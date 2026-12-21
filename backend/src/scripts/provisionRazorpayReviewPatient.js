#!/usr/bin/env node
/**
 * Careflow HMS — Phase 43: Razorpay Website Verification Test Account Utility
 *
 * Safely provisions (or revokes) a dedicated, isolated, synthetic Patient Portal
 * review account ("Razorpay Review Patient") with an unpaid ₹100 synthetic test
 * booking for Razorpay Checkout verification.
 *
 * Usage:
 *   node backend/src/scripts/provisionRazorpayReviewPatient.js --dry-run --allow-cloud
 *   node backend/src/scripts/provisionRazorpayReviewPatient.js --apply --allow-cloud
 *   node backend/src/scripts/provisionRazorpayReviewPatient.js --revoke --allow-cloud
 */
const crypto = require('node:crypto')
const bcrypt = require('bcryptjs')
const mongoose = require('mongoose')

const Hospital = require('../models/Hospital')
const Patient = require('../models/Patient')
const MedicalTest = require('../models/MedicalTest')
const TestBooking = require('../models/TestBooking')

const REVIEW_PATIENT_ID = 'HMS-RZP-REVIEW-001'
const REVIEW_PATIENT_EMAIL = 'razorpay.review@careflow-demo.example'
const REVIEW_BOOKING_ID = 'LAB-RZP-REVIEW-100'
const REVIEW_TEST_CODE = 'RZP-REV-100'
const DEFAULT_STAGING_SLUG = 'e_iwARA86ISr2eX4ab4_gWn7'

function parseArgs(argv) {
  const args = new Set(argv.slice(2))
  const getVal = (prefix) => {
    const found = argv.find((a) => a.startsWith(`${prefix}=`))
    return found ? found.slice(prefix.length + 1) : ''
  }
  return {
    apply: args.has('--apply'),
    revoke: args.has('--revoke'),
    dryRun: !args.has('--apply') && !args.has('--revoke'),
    allowCloud: args.has('--allow-cloud'),
    enableDemoPayment: args.has('--enable-demo-payment'),
    slug: getVal('--slug') || DEFAULT_STAGING_SLUG,
  }
}

async function run() {
  const opts = parseArgs(process.argv)
  const uri = String(process.env.MONGODB_URI || process.env.HMS_ATLAS_URI || '').trim()
  if (!uri) {
    console.error('ERROR: Set MONGODB_URI (or HMS_ATLAS_URI) in your shell session first.')
    process.exit(1)
  }
  if (process.env.HMS_DEPLOY_ENV === 'production' || /careflow_hms_prod/i.test(uri)) {
    console.error('SAFETY ABORT: Refusing to run Razorpay review account script against production.')
    process.exit(1)
  }
  if (/mongodb\+srv:/i.test(uri) && !opts.allowCloud) {
    console.error('SAFETY ABORT: Pass --allow-cloud explicitly to target staging Atlas.')
    process.exit(1)
  }

  await mongoose.connect(uri, { autoIndex: false })
  try {
    const dbName = mongoose.connection.db.databaseName
    if (dbName === 'careflow_hms_prod') {
      throw new Error('SAFETY ABORT: Connected database is careflow_hms_prod')
    }

    const hospital = await Hospital.findOne({ publicSlug: opts.slug, isActive: true })
    if (!hospital) {
      throw new Error(`Target demo hospital with slug '${opts.slug}' not found or inactive.`)
    }

    const existingPatient = await Patient.findOne({ hospital: hospital._id, patientId: REVIEW_PATIENT_ID })
    const existingBooking = await TestBooking.findOne({ hospital: hospital._id, bookingId: REVIEW_BOOKING_ID })

    if (opts.dryRun) {
      console.log(JSON.stringify({
        mode: 'dry-run',
        database: dbName,
        hospitalCode: hospital.code,
        hospitalSlug: hospital.publicSlug,
        paymentEnabled: Boolean(hospital.settings?.payment?.enabled),
        existingReviewPatient: Boolean(existingPatient),
        existingReviewBooking: Boolean(existingBooking),
        portalUrl: `https://hms-1ddd.onrender.com/portal/${hospital.publicSlug}`,
      }, null, 2))
      return
    }

    if (opts.revoke) {
      if (existingPatient) {
        await Patient.updateOne(
          { _id: existingPatient._id },
          {
            $set: { isActive: false, passwordHash: '', emailVerified: false },
            $inc: { portalAuthVersion: 1 },
          }
        )
      }
      if (existingBooking) {
        await TestBooking.updateOne(
          { _id: existingBooking._id },
          { $set: { bookingStatus: 'cancelled', slotReserved: false } }
        )
      }
      console.log(JSON.stringify({
        mode: 'revoke',
        database: dbName,
        revokedPatient: Boolean(existingPatient),
        cancelledBooking: Boolean(existingBooking),
      }, null, 2))
      return
    }

    // --apply: Idempotently create or refresh the isolated synthetic review patient & ₹100 unpaid booking
    if (opts.enableDemoPayment) {
      if (hospital.code !== 'CAREFLOW-DEMO' && hospital.publicSlug !== opts.slug) {
        throw new Error('SAFETY ABORT: --enable-demo-payment may only target CAREFLOW-DEMO.')
      }
      hospital.settings = hospital.settings || {}
      hospital.settings.payment = {
        ...(hospital.settings.payment?.toObject?.() || hospital.settings.payment || {}),
        enabled: true,
        mode: 'test',
        currency: 'INR',
      }
      await hospital.save()
    }

    const generatedPassword = `RzpRev!${crypto.randomBytes(9).toString('base64url')}9`
    const passwordHash = await bcrypt.hash(generatedPassword, 12)

    let patient = existingPatient
    if (!patient) {
      patient = await Patient.create({
        hospital: hospital._id,
        patientId: REVIEW_PATIENT_ID,
        fullName: 'Razorpay Review Patient',
        age: 32,
        gender: 'other',
        mobile: '9000000100',
        email: REVIEW_PATIENT_EMAIL,
        emailVerified: true,
        passwordHash,
        passwordSetAt: new Date(),
        portalAuthVersion: 1,
        address: 'Synthetic Verification Address, Jaipur',
        visitType: 'routine_checkup',
        reasonForVisit: 'Razorpay Checkout Verification (Synthetic)',
        isActive: true,
      })
    } else {
      patient.fullName = 'Razorpay Review Patient'
      patient.email = REVIEW_PATIENT_EMAIL
      patient.emailVerified = true
      patient.passwordHash = passwordHash
      patient.passwordSetAt = new Date()
      patient.portalAuthVersion = (patient.portalAuthVersion || 0) + 1
      patient.failedPortalLoginAttempts = 0
      patient.portalLockUntil = null
      patient.isActive = true
      await patient.save()
    }

    let testDoc = await MedicalTest.findOne({ hospital: hospital._id, code: REVIEW_TEST_CODE })
    if (!testDoc) {
      testDoc = await MedicalTest.create({
        hospital: hospital._id,
        code: REVIEW_TEST_CODE,
        name: 'Razorpay Verification Wellness Panel',
        category: 'Blood Tests',
        price: 100,
        requiresSample: false,
        isActive: true,
      })
    }

    let booking = existingBooking
    const preferredDate = new Date(Date.now() + 2 * 86400_000)
    if (!booking) {
      booking = await TestBooking.create({
        bookingId: REVIEW_BOOKING_ID,
        hospital: hospital._id,
        patient: patient._id,
        items: [{
          test: testDoc._id,
          name: testDoc.name,
          category: testDoc.category,
          price: 100,
          requiresSample: false,
        }],
        orderSource: 'portal',
        totalAmount: 100,
        paymentStatus: 'pending',
        amountPaid: 0,
        preferredDate,
        slotStart: '10:00',
        slotNumber: 1,
        slotReserved: false,
        assignedLab: 'REVIEW-SYNTHETIC',
        bookingStatus: 'pending',
      })
    } else {
      booking.paymentStatus = 'pending'
      booking.amountPaid = 0
      booking.totalAmount = 100
      booking.bookingStatus = 'pending'
      booking.preferredDate = preferredDate
      await booking.save()
    }

    console.log(JSON.stringify({
      mode: 'apply',
      database: dbName,
      hospitalCode: hospital.code,
      portalUrl: `https://hms-1ddd.onrender.com/portal/${hospital.publicSlug}`,
      credentials: {
        patientId: REVIEW_PATIENT_ID,
        email: REVIEW_PATIENT_EMAIL,
        oneTimeGeneratedPassword: generatedPassword,
      },
      unpaidInvoiceAmountInr: 100,
      bookingId: booking.bookingId,
      paymentEnabled: Boolean(hospital.settings?.payment?.enabled),
      note: 'Store this generated password securely for Razorpay review; run with --revoke once verification completes.',
    }, null, 2))
  } finally {
    await mongoose.disconnect()
  }
}

run().catch((err) => {
  console.error(err.message || err)
  process.exit(1)
})
