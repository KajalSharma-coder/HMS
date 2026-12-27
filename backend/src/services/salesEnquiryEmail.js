const { EnterpriseInquiry } = require('../models/SaasCommercial')
const { sendEmailMessage } = require('./notificationProviders')

const LICENSING_LABELS = {
  monthly_subscription: 'Monthly Subscription',
  yearly_subscription: 'Yearly Subscription',
  lifetime_perpetual: 'Lifetime / Perpetual Software License',
  fixed_term: 'Fixed-Term Custom License',
  custom_enterprise: 'Custom Enterprise Agreement',
}

const CYCLE_LABELS = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  one_time: 'One-Time',
  custom: 'Custom',
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatIstDateTime(date = new Date()) {
  try {
    return `${new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(date)} IST`
  } catch {
    return `${new Date(date).toISOString()} (UTC)`
  }
}

function resolveSalesRecipient() {
  return String(process.env.SALES_ENQUIRY_EMAIL || 'info@digiskyit.com').trim().toLowerCase()
}

function buildSalesEnquiryHtml(inquiry) {
  const planDisplay = inquiry.selectedPlan || LICENSING_LABELS[inquiry.preferredLicensingModel] || 'Custom Enterprise'
  const cycleDisplay = CYCLE_LABELS[inquiry.preferredBillingCycle] || inquiry.preferredBillingCycle || 'Not specified'
  const locationDisplay = [inquiry.city, inquiry.state].filter(Boolean).join(', ') || 'Not provided'
  const submittedIst = formatIstDateTime(inquiry.createdAt || new Date())

  const rows = [
    ['Enquiry Reference ID', inquiry.inquiryNumber],
    ['Customer Name', inquiry.contactName],
    ['Hospital / Organization', inquiry.hospitalName],
    ['Email Address', inquiry.email],
    ['Mobile Number', inquiry.phone],
    ['Selected Plan', planDisplay],
    ['Licensing Model', LICENSING_LABELS[inquiry.preferredLicensingModel] || inquiry.preferredLicensingModel],
    ['Preferred Billing Cycle', cycleDisplay],
    ['City / Location', locationDisplay],
    ['Estimated Doctors', String(inquiry.estimatedDoctors ?? 0)],
    ['Estimated Beds', String(inquiry.estimatedBeds ?? 0)],
    ['Source Section', inquiry.sourceSection || 'public_website'],
    ['Submission Date & Time', submittedIst],
  ]

  const rowsHtml = rows
    .map(
      ([label, val]) => `
        <tr>
          <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#475569;font-size:13px;font-weight:600;width:36%;">${escapeHtml(label)}</td>
          <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:14px;">${escapeHtml(val)}</td>
        </tr>`
    )
    .join('')

  return `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
    <div style="background:linear-gradient(135deg,#0b1d33,#0f766e);padding:22px 26px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#99f6e4;font-weight:700;">DIGISKY · Careflow HMS</div>
      <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">New Sales &amp; Quotation Enquiry</h1>
    </div>
    <div style="padding:22px 26px;">
      <table style="width:100%;border-collapse:collapse;">
        ${rowsHtml}
      </table>
      <div style="margin-top:18px;padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <div style="font-size:12px;font-weight:700;color:#475569;text-transform:uppercase;margin-bottom:6px;">Requirements / Message</div>
        <div style="font-size:14px;line-height:1.6;color:#0f172a;white-space:pre-wrap;">${escapeHtml(inquiry.requirements || 'No additional notes provided.')}</div>
      </div>
      <p style="margin:18px 0 0;font-size:12px;color:#64748b;">
        Reply directly to this email to respond to <strong>${escapeHtml(inquiry.contactName)}</strong> (${escapeHtml(inquiry.email)}).
      </p>
    </div>
  </div>
</body>
</html>`
}

function buildSalesEnquiryText(inquiry) {
  const planDisplay = inquiry.selectedPlan || LICENSING_LABELS[inquiry.preferredLicensingModel] || 'Custom Enterprise'
  const cycleDisplay = CYCLE_LABELS[inquiry.preferredBillingCycle] || inquiry.preferredBillingCycle || 'Not specified'
  const locationDisplay = [inquiry.city, inquiry.state].filter(Boolean).join(', ') || 'Not provided'
  return [
    `New Careflow HMS Sales Enquiry (${inquiry.inquiryNumber})`,
    `Customer Name: ${inquiry.contactName}`,
    `Hospital / Organization: ${inquiry.hospitalName}`,
    `Email: ${inquiry.email}`,
    `Mobile: ${inquiry.phone}`,
    `Selected Plan: ${planDisplay}`,
    `Licensing Model: ${LICENSING_LABELS[inquiry.preferredLicensingModel] || inquiry.preferredLicensingModel}`,
    `Preferred Billing Cycle: ${cycleDisplay}`,
    `City / Location: ${locationDisplay}`,
    `Estimated Doctors: ${inquiry.estimatedDoctors ?? 0}`,
    `Estimated Beds: ${inquiry.estimatedBeds ?? 0}`,
    `Source Section: ${inquiry.sourceSection || 'public_website'}`,
    `Submitted At: ${formatIstDateTime(inquiry.createdAt || new Date())}`,
    `Requirements: ${inquiry.requirements || 'None'}`,
  ].join('\n')
}

function buildCustomerAckEmail(inquiry) {
  const planDisplay = inquiry.selectedPlan || LICENSING_LABELS[inquiry.preferredLicensingModel] || 'Careflow HMS'
  const hi = inquiry.language === 'hi'
  const subject = hi
    ? `Careflow HMS पूछताछ प्राप्त हुई (${inquiry.inquiryNumber})`
    : `We received your Careflow HMS enquiry (${inquiry.inquiryNumber})`
  const text = hi
    ? `नमस्ते ${inquiry.contactName},\n\n${inquiry.hospitalName} के लिए आपकी Careflow HMS (${planDisplay}) पूछताछ प्राप्त हो गई है। संदर्भ संख्या: ${inquiry.inquiryNumber}।\nहमारी DIGISKY कमर्शियल टीम शीघ्र ही आपसे संपर्क करेगी।\n\nसादर,\nDIGISKY — Careflow HMS`
    : `Hello ${inquiry.contactName},\n\nThank you for contacting DIGISKY regarding Careflow HMS (${planDisplay}) for ${inquiry.hospitalName}.\nYour enquiry reference ID is ${inquiry.inquiryNumber}. Our commercial team will review your requirements and reach out shortly.\n\nRegards,\nDIGISKY — Careflow HMS`
  const html = `<!doctype html>
<html>
<body style="margin:0;padding:24px;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
    <div style="background:linear-gradient(135deg,#0b1d33,#0f766e);padding:20px 24px;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#99f6e4;font-weight:700;">Careflow HMS · DIGISKY</div>
      <h2 style="margin:6px 0 0;font-size:18px;">${hi ? 'आपकी पूछताछ प्राप्त हो गई है' : 'Enquiry Confirmation'}</h2>
    </div>
    <div style="padding:22px 24px;font-size:14px;line-height:1.65;color:#1e293b;">
      <p>${hi ? `नमस्ते <strong>${escapeHtml(inquiry.contactName)}</strong>,` : `Hello <strong>${escapeHtml(inquiry.contactName)}</strong>,`}</p>
      <p>${hi
        ? `<strong>${escapeHtml(inquiry.hospitalName)}</strong> के लिए आपकी Careflow HMS (<strong>${escapeHtml(planDisplay)}</strong>) पूछताछ सफलतापूर्वक प्राप्त हो गई है।`
        : `Thank you for contacting DIGISKY regarding <strong>Careflow HMS (${escapeHtml(planDisplay)})</strong> for <strong>${escapeHtml(inquiry.hospitalName)}</strong>.`}</p>
      <p style="padding:10px 14px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:8px;">
        <strong>${hi ? 'संदर्भ संख्या' : 'Reference ID'}:</strong> ${escapeHtml(inquiry.inquiryNumber)}
      </p>
      <p>${hi ? 'हमारी सेल्स टीम शीघ्र ही आपसे संपर्क करेगी। किसी भी प्रश्न के लिए info@digiskyit.com पर लिखें।' : 'Our commercial team will review your requirements and get back to you shortly.'}</p>
      <p style="margin-top:20px;color:#475569;">${hi ? 'सादर,' : 'Regards,'}<br/><strong>DIGISKY — Careflow HMS</strong></p>
    </div>
  </div>
</body>
</html>`
  return { subject, text, html }
}

async function deliverSalesEnquiryEmails(inquiryOrId, options = {}) {
  const inquiry = typeof inquiryOrId === 'string' || !inquiryOrId?._id
    ? await EnterpriseInquiry.findById(inquiryOrId)
    : inquiryOrId
  if (!inquiry) return null

  const sendFn = options.sendEmailFn || sendEmailMessage
  const recipient = resolveSalesRecipient()
  const planDisplay = inquiry.selectedPlan || LICENSING_LABELS[inquiry.preferredLicensingModel] || 'Enterprise'
  const subject = `New Careflow HMS Sales Enquiry | ${planDisplay} | ${inquiry.hospitalName}`
  const attemptAt = new Date()

  let salesResult = null
  let salesError = ''
  if (inquiry.emailDelivery?.salesStatus !== 'sent') {
    try {
      salesResult = await sendFn({
        to: recipient,
        replyTo: inquiry.email,
        subject,
        text: buildSalesEnquiryText(inquiry),
        html: buildSalesEnquiryHtml(inquiry),
        idempotencyKey: `sales-enquiry:${inquiry._id}:sales:${(inquiry.emailDelivery?.salesAttempts || 0) + 1}`,
        priority: 'critical',
      })
    } catch (err) {
      salesError = String(err?.message || 'Sales email delivery failed').slice(0, 300)
    }
  }

  let ackResult = null
  let ackError = ''
  if (inquiry.emailDelivery?.ackStatus !== 'sent') {
    try {
      const ack = buildCustomerAckEmail(inquiry)
      ackResult = await sendFn({
        to: inquiry.email,
        replyTo: recipient,
        subject: ack.subject,
        text: ack.text,
        html: ack.html,
        idempotencyKey: `sales-enquiry:${inquiry._id}:ack:${(inquiry.emailDelivery?.ackAttempts || 0) + 1}`,
        priority: 'standard',
      })
    } catch (err) {
      ackError = String(err?.message || 'Customer acknowledgement email failed').slice(0, 300)
    }
  }

  const nextUpdate = { 'emailDelivery.lastAttemptAt': attemptAt }
  if (inquiry.emailDelivery?.salesStatus !== 'sent') {
    const ok = Boolean(salesResult && salesResult.accepted !== false)
    nextUpdate['emailDelivery.salesAttempts'] = (inquiry.emailDelivery?.salesAttempts || 0) + 1
    nextUpdate['emailDelivery.salesProvider'] = salesResult?.provider || ''
    nextUpdate['emailDelivery.salesMessageId'] = salesResult?.messageId || ''
    nextUpdate['emailDelivery.salesStatus'] = ok ? 'sent' : 'failed'
    nextUpdate['emailDelivery.salesError'] = ok ? '' : (salesError || salesResult?.reason || 'Email delivery rejected')
    if (ok) nextUpdate['emailDelivery.salesSentAt'] = attemptAt
  }
  if (inquiry.emailDelivery?.ackStatus !== 'sent') {
    const ok = Boolean(ackResult && ackResult.accepted !== false)
    nextUpdate['emailDelivery.ackAttempts'] = (inquiry.emailDelivery?.ackAttempts || 0) + 1
    nextUpdate['emailDelivery.ackMessageId'] = ackResult?.messageId || ''
    nextUpdate['emailDelivery.ackStatus'] = ok ? 'sent' : 'failed'
    nextUpdate['emailDelivery.ackError'] = ok ? '' : (ackError || ackResult?.reason || 'Acknowledgement delivery rejected')
    if (ok) nextUpdate['emailDelivery.ackSentAt'] = attemptAt
  }

  return EnterpriseInquiry.findByIdAndUpdate(inquiry._id, { $set: nextUpdate }, { returnDocument: 'after' })
}

async function retryFailedSalesEnquiryEmails(inquiryId, options = {}) {
  return deliverSalesEnquiryEmails(inquiryId, options)
}

module.exports = {
  resolveSalesRecipient,
  buildSalesEnquiryHtml,
  buildSalesEnquiryText,
  buildCustomerAckEmail,
  deliverSalesEnquiryEmails,
  retryFailedSalesEnquiryEmails,
}

