const fs = require('node:fs')
const path = require('node:path')
const PDFDocument = require('pdfkit')
const { computeBillBreakdown } = require('./payments')
const { readHospitalImage } = require('../utils/hospitalBrandingFiles')

const FONT_DIR = path.resolve(__dirname, '../../assets/fonts')
const LATIN_FONT_PATH = path.join(FONT_DIR, 'NotoSans-Regular.ttf')
const DEVA_FONT_PATH = path.join(FONT_DIR, 'NotoSansDevanagari-Regular.ttf')

const VISIT_TYPE_LABELS = {
  opd: 'OPD Consultation',
  ipd: 'IPD Admission',
  emergency: 'Emergency / Casualty',
  daycare: 'Daycare',
  diagnostics: 'Diagnostics',
  general_illness: 'General Illness',
  accident: 'Accident',
  surgery: 'Surgery / Operation',
  routine_checkup: 'Routine Checkup',
  follow_up: 'Follow-up',
  maternity: 'Maternity',
  other: 'General / Other',
}

const ARRIVAL_SOURCE_LABELS = {
  self_walk_in: 'Self / Walk-in',
  doctor_referral: 'Doctor Referral',
  hospital_referral: 'Hospital / Clinic Referral',
  ambulance: 'Ambulance / Emergency',
  other: 'Other',
}

const BILLING_CATEGORY_LABELS = {
  self_pay: 'Self-Pay / Cash',
  health_insurance: 'Health Insurance',
  tpa_cashless: 'TPA / Cashless',
  government_scheme: 'Government Health Scheme',
  corporate_sponsored: 'Corporate Sponsored',
  charity_sponsored: 'Charity / Sponsored',
  other: 'Other',
}

const PAYMENT_MODE_LABELS = {
  cash: 'Cash',
  upi: 'UPI',
  debit_card: 'Debit Card',
  credit_card: 'Credit Card',
  card: 'Card',
  net_banking: 'Net Banking',
  bank_transfer: 'Bank Transfer / NEFT',
  cheque: 'Cheque',
  health_insurance: 'Health Insurance / TPA',
  other: 'Other',
  razorpay: 'Razorpay Online',
  mock: 'Simulated Test',
  simulated_test: 'Simulated Test',
}

const PAYER_CATEGORY_LABELS = {
  patient_attendant: 'Patient / Attendant',
  insurance_tpa: 'Insurance Company / TPA',
  government_scheme: 'Government Health Scheme',
  corporate_employer: 'Corporate / Employer',
  charity_sponsor: 'Charity / Sponsor',
  other_authorized: 'Other Authorized Payer',
}

const CLAIM_STATUS_LABELS = {
  not_submitted: 'Not Submitted',
  pre_auth_pending: 'Pre-Auth Pending',
  pre_auth_approved: 'Pre-Auth Approved',
  submitted: 'Submitted',
  approved: 'Approved',
  partially_approved: 'Partially Approved',
  rejected: 'Rejected',
  settled: 'Settled',
}

const STATUS_LABELS = {
  unpaid: 'Unpaid',
  partially_paid: 'Partially Paid',
  paid: 'Paid',
  void: 'Void',
  captured: 'Captured',
  partially_refunded: 'Partially Refunded',
  refunded: 'Refunded',
  pending: 'Pending',
  failed: 'Failed',
}

function labelFor(map, key, fallback = '—') {
  const k = String(key || '').trim()
  if (!k) return fallback
  return map[k] || k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function formatMoney(paise, currency = 'INR') {
  const val = Number(paise || 0) / 100
  const formatted = val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return currency === 'INR' ? `₹${formatted}` : `${currency} ${formatted}`
}

function formatDate(d) {
  if (!d) return '—'
  const dt = new Date(d)
  if (Number.isNaN(dt.getTime())) return '—'
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

async function resolveLogoBuffer(logoFileOrUrl) {
  try {
    const val = String(logoFileOrUrl || '').trim()
    if (/^[0-9a-f-]{36}\.(png|jpg|jpeg)$/i.test(val)) {
      const img = await readHospitalImage(val)
      return img?.data || null
    }
    return null
  } catch {
    return null
  }
}

function createDoc() {
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true })
  const hasLatin = fs.existsSync(LATIN_FONT_PATH)
  const hasDeva = fs.existsSync(DEVA_FONT_PATH)
  if (hasLatin) {
    doc.registerFont('Body', LATIN_FONT_PATH)
    doc.font('Body')
  }
  if (hasDeva) {
    doc.registerFont('Deva', DEVA_FONT_PATH)
  }
  return { doc, baseFont: hasLatin ? 'Body' : 'Helvetica', boldFont: hasLatin ? 'Body' : 'Helvetica-Bold' }
}

function useFontForText(doc, text, baseFont) {
  const hasDeva = /[\u0900-\u097F]/.test(String(text || ''))
  if (hasDeva && fs.existsSync(DEVA_FONT_PATH)) doc.font('Deva')
  else doc.font(baseFont)
}

function drawHeader(doc, { hospitalName, hospitalAddress, hospitalContact, docTitle, docNumber, docDate, statusLabel, logoBuffer }, baseFont) {
  const pageW = doc.page.width
  const left = 40
  const right = pageW - 40
  const headerH = 82

  doc.save()
  doc.rect(0, 0, pageW, headerH).fill('#0f172a')
  doc.rect(0, headerH - 4, pageW, 4).fill('#0f766e')

  let textX = left
  if (logoBuffer) {
    try {
      doc.image(logoBuffer, left, 14, { fit: [48, 48] })
      textX = left + 58
    } catch {
      textX = left
    }
  }

  useFontForText(doc, hospitalName, baseFont)
  doc.fillColor('#ffffff').fontSize(15).text(hospitalName || 'Careflow HMS', textX, 16, { width: 280, ellipsis: true })
  if (hospitalAddress) {
    useFontForText(doc, hospitalAddress, baseFont)
    doc.fillColor('#cbd5e1').fontSize(8.5).text(hospitalAddress, textX, 36, { width: 280, height: 22, ellipsis: true })
  }
  if (hospitalContact) {
    doc.fillColor('#94a3b8').fontSize(8).text(hospitalContact, textX, 58, { width: 280, ellipsis: true })
  }

  // Right side: document title, number, date, status pill
  doc.font(baseFont).fillColor('#5eead4').fontSize(9.5).text(String(docTitle || '').toUpperCase(), right - 210, 14, { width: 210, align: 'right' })
  doc.fillColor('#ffffff').fontSize(12).text(docNumber || '—', right - 210, 28, { width: 210, align: 'right' })
  doc.fillColor('#cbd5e1').fontSize(8.5).text(`Date: ${docDate}`, right - 210, 45, { width: 210, align: 'right' })
  if (statusLabel) {
    doc.fillColor('#99f6e4').fontSize(8.5).text(`Status: ${statusLabel}`, right - 210, 58, { width: 210, align: 'right' })
  }
  doc.restore()
  return headerH + 16
}

function drawTwoColInfoCard(doc, y, leftTitle, leftRows, rightTitle, rightRows, baseFont) {
  const left = 40
  const colW = 248
  const gap = 19
  const rightX = left + colW + gap

  const measureCol = (rows) => rows.reduce((h, [lbl, val]) => {
    doc.font(baseFont).fontSize(8.5)
    const vh = doc.heightOfString(String(val || '—'), { width: colW - 88 })
    return h + Math.max(14, vh + 3)
  }, 26)

  const boxH = Math.max(measureCol(leftRows), measureCol(rightRows)) + 8
  if (y + boxH > doc.page.height - 65) {
    doc.addPage()
    y = 40
  }

  for (const [bx, title, rows] of [[left, leftTitle, leftRows], [rightX, rightTitle, rightRows]]) {
    doc.save()
    doc.roundedRect(bx, y, colW, boxH, 6).fillAndStroke('#f8fafc', '#e2e8f0')
    doc.font(baseFont).fillColor('#0f766e').fontSize(8).text(title.toUpperCase(), bx + 10, y + 8, { width: colW - 20 })
    let ry = y + 22
    for (const [lbl, val] of rows) {
      doc.font(baseFont).fillColor('#64748b').fontSize(8).text(`${lbl}:`, bx + 10, ry, { width: 72 })
      useFontForText(doc, val, baseFont)
      doc.fillColor('#0f172a').fontSize(8.5).text(String(val || '—'), bx + 84, ry, { width: colW - 94 })
      const vh = doc.heightOfString(String(val || '—'), { width: colW - 94 })
      ry += Math.max(14, vh + 3)
    }
    doc.restore()
  }
  return y + boxH + 14
}

function drawTableSection(doc, y, sectionTitle, columns, rows, baseFont) {
  const left = 40
  const tableW = doc.page.width - 80

  const drawTableHeader = (cy) => {
    if (cy + 78 > doc.page.height - 60) {
      doc.addPage()
      cy = 40
    }
    doc.font(baseFont).fillColor('#0f172a').fontSize(10).text(sectionTitle, left, cy)
    cy += 16
    doc.save()
    doc.rect(left, cy, tableW, 22).fill('#0f766e')
    let cx = left + 8
    for (const col of columns) {
      doc.font(baseFont).fillColor('#ffffff').fontSize(8).text(col.label.toUpperCase(), cx, cy + 7, { width: col.width - 8, align: col.align || 'left' })
      cx += col.width
    }
    doc.restore()
    return cy + 22
  }

  y = drawTableHeader(y)
  rows.forEach((row, idx) => {
    let maxH = 14
    doc.font(baseFont).fontSize(8.5)
    for (let i = 0; i < columns.length; i++) {
      const h = doc.heightOfString(String(row[i] ?? '—'), { width: columns[i].width - 10 })
      if (h > maxH) maxH = h
    }
    const rowH = maxH + 10
    if (y + rowH > doc.page.height - 60) {
      doc.addPage()
      y = drawTableHeader(40)
    }
    doc.save()
    doc.rect(left, y, tableW, rowH).fill(idx % 2 === 0 ? '#ffffff' : '#f8fafc')
    doc.moveTo(left, y + rowH).lineTo(left + tableW, y + rowH).strokeColor('#e2e8f0').lineWidth(0.5).stroke()
    let cx = left + 8
    for (let i = 0; i < columns.length; i++) {
      const val = String(row[i] ?? '—')
      useFontForText(doc, val, baseFont)
      doc.fillColor('#1e293b').fontSize(8.5).text(val, cx, y + 5, { width: columns[i].width - 10, align: columns[i].align || 'left' })
      cx += columns[i].width
    }
    doc.restore()
    y += rowH
  })
  return y + 12
}

function finalizeFooterAndBuffer(doc, baseFont, footerLeft) {
  return new Promise((resolve, reject) => {
    const chunks = []
    doc.on('data', (c) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)

    const range = doc.bufferedPageRange()
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i)
      const prevBottom = doc.page.margins.bottom
      doc.page.margins.bottom = 0
      const fy = doc.page.height - 30
      doc.save()
      doc.moveTo(40, fy - 6).lineTo(doc.page.width - 40, fy - 6).strokeColor('#cbd5e1').lineWidth(0.5).stroke()
      doc.font(baseFont).fillColor('#64748b').fontSize(7.5).text(footerLeft, 40, fy, { width: 340, lineBreak: false })
      doc.text(`Page ${i + 1} of ${range.count}`, doc.page.width - 160, fy, { width: 120, align: 'right', lineBreak: false })
      doc.restore()
      doc.page.margins.bottom = prevBottom
    }
    doc.end()
  })
}

async function generatePatientBillPdf({ bill, hospital, patient, payments = [] }) {
  const { doc, baseFont } = createDoc()
  const b = computeBillBreakdown(bill)
  const currency = hospital?.settings?.currency || 'INR'
  const branding = hospital?.settings?.branding || {}
  const hospName = branding.displayName || hospital?.name || 'Careflow HMS'
  const hospAddr = hospital?.address || ''
  const hospContact = [hospital?.phone, hospital?.email].filter(Boolean).join(' · ')
  const logoBuffer = await resolveLogoBuffer(branding.logoFile || hospital?.logoUrl)

  let y = drawHeader(doc, {
    hospitalName: hospName,
    hospitalAddress: hospAddr,
    hospitalContact: hospContact,
    docTitle: 'Consolidated Patient Bill',
    docNumber: bill.billNumber,
    docDate: formatDate(bill.billDate || bill.createdAt),
    statusLabel: labelFor(STATUS_LABELS, bill.paymentStatus),
    logoBuffer,
  }, baseFont)

  const patRows = [
    ['Name', patient?.fullName || 'N/A'],
    ['Patient ID', patient?.patientId || 'N/A'],
    ['Mobile', patient?.mobile || '—'],
    ['Address', patient?.address || '—'],
  ]
  const encRows = [
    ['Visit Type', labelFor(VISIT_TYPE_LABELS, bill.visitType || 'opd')],
    ['Arrival Source', labelFor(ARRIVAL_SOURCE_LABELS, bill.arrivalSource || 'self_walk_in')],
    ['Billing Category', labelFor(BILLING_CATEGORY_LABELS, bill.billingCategory || 'self_pay')],
    ...(bill.dueDate ? [['Due Date', formatDate(bill.dueDate)]] : []),
    ...(bill.encounterRef ? [['Encounter Ref', bill.encounterRef]] : []),
  ]
  y = drawTwoColInfoCard(doc, y, 'Patient Details', patRows, 'Encounter & Billing Info', encRows, baseFont)

  if (bill.insuranceDetails?.providerName || bill.insuranceDetails?.policyNumber || b.insurerResponsibilityPaise > 0) {
    const ins = bill.insuranceDetails || {}
    y = drawTwoColInfoCard(
      doc,
      y,
      'Insurance / Sponsor Coverage',
      [
        ['Provider', ins.providerName || '—'],
        ['Policy #', ins.policyNumber || '—'],
        ['Member ID', ins.membershipId || '—'],
      ],
      'Authorization & Claim',
      [
        ['Auth Ref', ins.authorizationRef || '—'],
        ['Claim Status', labelFor(CLAIM_STATUS_LABELS, ins.claimStatus || 'not_submitted')],
        ['Approved Share', formatMoney(b.insurerResponsibilityPaise, currency)],
      ],
      baseFont
    )
  }

  // Itemized service table (width = 515)
  const itemCols = [
    { label: 'Service / Treatment Description', width: 275, align: 'left' },
    { label: 'Qty', width: 50, align: 'right' },
    { label: 'Unit Rate', width: 95, align: 'right' },
    { label: 'Amount', width: 95, align: 'right' },
  ]
  const itemRows = (bill.lineItems || []).map((li) => [
    li.description || 'Service',
    String(li.quantity || 1),
    formatMoney(li.unitRatePaise, currency),
    formatMoney(li.amountPaise, currency),
  ])
  y = drawTableSection(doc, y, 'Itemized Charges', itemCols, itemRows, baseFont)

  // Totals & Responsibility Split Card
  const totalRefundedPaise = payments.reduce((s, p) => s + Number(p.refundPaise || 0), 0)
  const summaryRowsLeft = [
    ['Subtotal', formatMoney(bill.subtotalPaise, currency)],
    ...(bill.discountPaise > 0 ? [['Discount', `- ${formatMoney(bill.discountPaise, currency)}`]] : []),
    ...(bill.taxPaise > 0 ? [[`Tax (${bill.taxRatePercent || 0}%)`, formatMoney(bill.taxPaise, currency)]] : []),
    ['Total Medical Bill', formatMoney(b.totalPaise, currency)],
    ['Net Received', formatMoney(b.amountPaidPaise, currency)],
    ...(totalRefundedPaise > 0 ? [['Refunds Issued', formatMoney(totalRefundedPaise, currency)]] : []),
    ['Total Remaining', formatMoney(b.totalBalancePaise, currency)],
  ]
  const summaryRowsRight = [
    ['Patient Share', formatMoney(b.patientResponsibilityPaise, currency)],
    ['Patient Paid', formatMoney(b.patientPaidPaise, currency)],
    ['Patient Due', formatMoney(b.patientBalancePaise, currency)],
    ...(b.insurerResponsibilityPaise > 0 ? [
      ['Insurer Share', formatMoney(b.insurerResponsibilityPaise, currency)],
      ['Insurer Paid', formatMoney(b.insurerPaidPaise, currency)],
      ['Insurer Due', formatMoney(b.insurerBalancePaise, currency)],
    ] : []),
  ]
  y = drawTwoColInfoCard(doc, y, 'Bill Financial Summary', summaryRowsLeft, 'Responsibility Breakdown', summaryRowsRight, baseFont)

  if (payments.length > 0) {
    const payCols = [
      { label: 'Date', width: 70, align: 'left' },
      { label: 'Payer', width: 135, align: 'left' },
      { label: 'Mode', width: 85, align: 'left' },
      { label: 'Transaction Reference', width: 135, align: 'left' },
      { label: 'Net Amount', width: 90, align: 'right' },
    ]
    const payRows = payments.map((p) => {
      const net = Math.max(0, Number(p.amountPaise || 0) - Number(p.refundPaise || 0))
      const payerLbl = labelFor(PAYER_CATEGORY_LABELS, p.payerCategory, 'Recorded Payment')
      const payerText = p.payerName ? `${payerLbl}\n${p.payerName}` : payerLbl
      const ref = p.paymentReference || p.referenceNumber || p.gatewayPaymentId || 'Not recorded (legacy)'
      const amtText = p.refundPaise > 0 ? `${formatMoney(net, currency)}\n(Ref: ${formatMoney(p.refundPaise, currency)})` : formatMoney(net, currency)
      return [
        formatDate(p.transactionDate || p.capturedAt || p.createdAt),
        payerText,
        labelFor(PAYMENT_MODE_LABELS, p.paymentMethod || p.paymentMode),
        ref,
        amtText,
      ]
    })
    y = drawTableSection(doc, y, 'Payment & Settlement History', payCols, payRows, baseFont)
  }

  if (bill.notes) {
    if (y + 42 > doc.page.height - 60) { doc.addPage(); y = 40 }
    doc.font(baseFont).fillColor('#64748b').fontSize(8).text('BILLING NOTES', 40, y)
    useFontForText(doc, bill.notes, baseFont)
    doc.fillColor('#334155').fontSize(8.5).text(bill.notes, 40, y + 12, { width: 515 })
  }

  return finalizeFooterAndBuffer(doc, baseFont, `${hospName} · Consolidated Patient Bill (${bill.billNumber})`)
}

async function generateInvoiceReceiptPdf({ invoice, bill = null }) {
  const { doc, baseFont } = createDoc()
  const currency = invoice.currency || 'INR'
  const hospSnap = invoice.hospitalSnapshot || {}
  const patSnap = invoice.patientSnapshot || {}
  const hospName = hospSnap.name || 'Careflow HMS'
  const hospContact = [hospSnap.phone, hospSnap.email].filter(Boolean).join(' · ')
  const logoBuffer = await resolveLogoBuffer(hospSnap.logoFile || hospSnap.logoUrl)

  let y = drawHeader(doc, {
    hospitalName: hospName,
    hospitalAddress: hospSnap.address || '',
    hospitalContact: hospContact,
    docTitle: 'Payment Receipt / Invoice',
    docNumber: invoice.invoiceNumber,
    docDate: formatDate(invoice.paidAt || invoice.createdAt),
    statusLabel: labelFor(STATUS_LABELS, invoice.status || 'paid'),
    logoBuffer,
  }, baseFont)

  const patRows = [
    ['Name', patSnap.name || 'N/A'],
    ['Patient ID', patSnap.patientId || 'N/A'],
    ['Address', patSnap.address || '—'],
  ]
  const recRows = [
    ['Service', invoice.serviceDescription || labelFor(VISIT_TYPE_LABELS, invoice.serviceType)],
    ...(bill?.billNumber ? [['Linked Bill', bill.billNumber]] : []),
    ['Paid Date', formatDate(invoice.paidAt)],
  ]
  y = drawTwoColInfoCard(doc, y, 'Patient Information', patRows, 'Receipt Information', recRows, baseFont)

  const ref = invoice.paymentReference || invoice.gatewayPaymentId || 'Not recorded (legacy)'
  const payRows = [
    ['Received From', invoice.payerCategory ? labelFor(PAYER_CATEGORY_LABELS, invoice.payerCategory) : 'Not recorded (legacy)'],
    ...(invoice.payerName ? [['Payer Name', invoice.payerName]] : []),
    ['Payment Mode', labelFor(PAYMENT_MODE_LABELS, invoice.paymentMethod || 'other')],
    ['Reference #', ref],
    ['Amount Received', formatMoney(invoice.amountPaise, currency)],
  ]

  const bs = invoice.billSummary?.totalPaise > 0 ? invoice.billSummary : (bill ? computeBillBreakdown(bill) : null)
  const billRows = bs ? [
    ['Total Medical Bill', formatMoney(bs.totalPaise, currency)],
    ['Patient Share', `${formatMoney(bs.patientResponsibilityPaise, currency)} (Due: ${formatMoney(bs.patientBalancePaise, currency)})`],
    ...(bs.insurerResponsibilityPaise > 0 || bs.insurerReceivablePaise > 0 ? [
      ['Insurer Share', `${formatMoney(bs.insurerReceivablePaise ?? bs.insurerResponsibilityPaise, currency)} (Due: ${formatMoney(bs.insurerBalancePaise, currency)})`],
    ] : []),
    ['Total Remaining', formatMoney(bs.totalBalancePaise, currency)],
  ] : [
    ['Receipt Total', formatMoney(invoice.amountPaise, currency)],
    ['Tax', formatMoney(invoice.taxPaise || 0, currency)],
  ]

  y = drawTwoColInfoCard(doc, y, 'Payment Details', payRows, bs ? 'Linked Bill Balances' : 'Amount Summary', billRows, baseFont)

  return finalizeFooterAndBuffer(doc, baseFont, `${hospName} · Official Payment Receipt (${invoice.invoiceNumber})`)
}

module.exports = {
  generatePatientBillPdf,
  generateInvoiceReceiptPdf,
  PAYMENT_MODE_LABELS,
  PAYER_CATEGORY_LABELS,
  BILLING_CATEGORY_LABELS,
  ARRIVAL_SOURCE_LABELS,
  VISIT_TYPE_LABELS,
}
