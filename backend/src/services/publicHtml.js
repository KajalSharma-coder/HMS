function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const NAV_LINKS_HTML = `
  <header>
    <nav aria-label="Primary">
      <a href="/">Careflow HMS</a> |
      <a href="/services">Services &amp; Pricing</a> |
      <a href="/about">About</a> |
      <a href="/contact">Contact</a> |
      <a href="/privacy-policy">Privacy Policy</a> |
      <a href="/terms-of-service">Terms of Service</a> |
      <a href="/refund-policy">Cancellation &amp; Refund Policy</a> |
      <a href="/login">Staff &amp; Admin Login</a>
    </nav>
  </header>
`

const FOOTER_HTML = `
  <footer>
    <p>Careflow HMS · <a href="mailto:info@digiskyit.com">info@digiskyit.com</a> · <a href="mailto:support@digiskyit.com">support@digiskyit.com</a> · <a href="tel:+919119115813">+91 9119115813</a></p>
    <p>23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India</p>
    <p>Careflow HMS provides hospital management software; medical services are delivered independently by participating hospitals.</p>
    <p>
      <a href="/privacy-policy">Privacy Policy</a> |
      <a href="/terms-of-service">Terms of Service</a> |
      <a href="/refund-policy">Cancellation &amp; Refund Policy</a> |
      <a href="/contact">Contact &amp; Support</a>
    </p>
  </footer>
`

const PUBLIC_PAGES = {
  '/': {
    title: 'Careflow HMS — Hospital Management System & Patient Portal',
    description: 'Careflow HMS is a multi-hospital management software platform for appointments, laboratory, pharmacy, inpatient nursing, billing, and QR patient portals.',
    body: `
      ${NAV_LINKS_HTML}
      <main>
        <h1>Careflow HMS — Better Care. Smarter Operations.</h1>
        <p>One connected platform for hospital operations, clinical workflows, and patient experiences.</p>
        <section>
          <h2>Core Capabilities</h2>
          <ul>
            <li><strong>Clinical Management:</strong> Patient registration, consultations, inpatient nursing, and longitudinal clinical records.</li>
            <li><strong>Hospital Operations:</strong> Appointments, OPD token queues, laboratory workflows, pharmacy dispensing, and ward bed management.</li>
            <li><strong>Financial Management:</strong> Server-calculated INR billing, itemized discharge settlements, reconciliation, and Razorpay Test Mode checkout.</li>
            <li><strong>Connected Patient Experience:</strong> Hospital QR Patient Portal with email OTP registration, password-based routine login, My Care records, and online payments.</li>
          </ul>
        </section>
        <section>
          <h2>Every Department. One Connected System.</h2>
          <p>Registration, Consultation, Diagnostics &amp; Pharmacy, Inpatient Care, Billing, and the Patient Portal work together across English and Hindi workflows.</p>
        </section>
        <section>
          <h2>Platform Security &amp; Google Gmail API Use</h2>
          <p>Careflow HMS uses the Gmail API (<code>https://www.googleapis.com/auth/gmail.send</code>) solely to send patient registration, password recovery, and Patient ID recovery one-time passcodes (OTPs) and authorized transactional hospital notifications. Careflow HMS does not read, search, modify, or delete Gmail inbox messages. Read our full <a href="/privacy-policy">Privacy Policy</a> and <a href="/terms-of-service">Terms of Service</a>.</p>
          <p><a href="/login">Staff &amp; Admin Login</a> | <a href="/services">Services &amp; Pricing</a> | <a href="/contact">Contact &amp; Support</a></p>
        </section>
      </main>
      ${FOOTER_HTML}
    `,
  },
  '/privacy-policy': {
    title: 'Privacy Policy — Careflow HMS',
    description: 'Careflow HMS Privacy Policy covering staging status, Gmail API gmail.send Limited Use compliance, OAuth token handling, patient/employee/sender rights, cookies, PWA caching, payments, and security safeguards.',
    body: `
      ${NAV_LINKS_HTML}
      <main>
        <h1>Privacy Policy — Careflow HMS</h1>
        <p><strong>Effective Date:</strong> December 17, 2026 | <strong>Platform:</strong> Careflow HMS (<code>https://hms-1ddd.onrender.com/</code>)</p>
        <p><strong>Current Environment Status:</strong> This deployment is currently operating in <strong>staging mode</strong> for hospital workflow testing, Google OAuth verification, and Razorpay Test Mode verification. No live real-money payments are processed in staging.</p>
        <p><strong>Business Ownership:</strong> Careflow HMS is operated as a Sole Proprietorship (Proprietor: Deepak Dixit, GSTIN: <code>08BZHPD6066J1Z4</code>, Correspondence Address: 23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India; exact registered trade name to be confirmed against the GST registration certificate).</p>

        <h2>1. Careflow HMS Identity &amp; Purpose</h2>
        <p>Careflow HMS is a multi-tenant Hospital Management System (HMS) software platform that helps participating hospitals and clinics manage appointments, OPD token queues, laboratory workflows, pharmacy dispensing, inpatient nursing, discharge billing, and QR-based patient portals. Each participating hospital acts as the primary controller of its patient clinical and billing records; Careflow HMS provides the software platform and authorized notification delivery. Careflow HMS does not provide medical advice, diagnosis, or treatment.</p>

        <h2>2. Data Collected &amp; Processed</h2>
        <h3>2.1 Patient Registration &amp; Authentication Data</h3>
        <ul>
          <li>Patient full name, mobile number, verified email address, date of birth/age, gender, and hospital-issued Patient ID.</li>
          <li>Salted bcrypt-hashed passwords for routine Patient ID or registered email login, plus one-time verification passcodes (OTPs) for QR Patient Portal registration, existing-patient password setup, Patient ID recovery, and secure password recovery. OTPs are stored strictly as salted cryptographic hashes with short expiration windows, attempt limits, and resend cooldowns.</li>
        </ul>
        <h3>2.2 Healthcare &amp; Administrative Information</h3>
        <ul>
          <li>Appointments, OPD check-in and queue status, vitals, consultation notes, prescriptions, and recommended diagnostic tests.</li>
          <li>Laboratory test orders, sample identifiers, and verified laboratory reports.</li>
          <li>Admissions, ward/bed assignments, nursing observations, medication administration records (MAR), shift handovers, and discharge summaries.</li>
          <li>Server-calculated INR billing quotes, invoice numbers, payment gateway order/payment IDs, refunds, and ledger records (Careflow HMS does not store raw card numbers or UPI PINs).</li>
          <li>Hospital employee accounts (employee ID, name, email, department, role/permissions, and bcrypt-hashed passwords) and optional Web Push subscription endpoints.</li>
        </ul>

        <h2>3. Google Gmail API Data Access &amp; Limited Use Compliance</h2>
        <p><strong>Google API Services User Data Policy:</strong> Careflow HMS&apos;s use and transfer to any other app of information received from Google APIs will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>
        <ul>
          <li><strong>Patients Do Not Authorize Personal Gmail Accounts:</strong> Patients are <strong>not</strong> asked or required to sign in with Google or grant Gmail access to their personal Gmail accounts. Only the hospital/platform&apos;s configured sender Gmail account authorizes Gmail API access.</li>
          <li><strong>Exact Scope Requested:</strong> <code>https://www.googleapis.com/auth/gmail.send</code> only.</li>
          <li><strong>Exact Purpose:</strong> Used exclusively to send patient registration OTPs, password and Patient ID recovery codes, and authorized hospital transactional emails (registration welcome and Patient ID, login alerts, appointment confirmations/reschedules/cancellations/reminders, lab booking and report availability alerts, payment confirmations/receipts, admission/revisit/discharge notices, and staff activation instructions).</li>
          <li><strong>No Inbox Reading or Modification:</strong> Careflow HMS does <strong>not</strong> read, search, index, list, modify, or delete any emails, drafts, attachments, or contacts in the sender&apos;s Gmail account.</li>
          <li><strong>OAuth Access &amp; Refresh Token Handling:</strong> The OAuth client ID, client secret, and refresh token are stored strictly in protected server-side environment variables and are never exposed to client browsers, API responses, or logs. Short-lived OAuth access tokens are requested via <code>https://oauth2.googleapis.com/token</code>, cached only in server memory until near expiry, and never written to the database or browser storage.</li>
          <li><strong>Gmail Message IDs &amp; Delivery Metadata:</strong> When the Gmail API sends a message, it returns a Gmail message ID (<code>id</code>). Careflow HMS stores the delivery status, provider message ID (<code>providerMessageId</code>), and sanitized error categories (never OTPs, tokens, or credentials) in MongoDB notification records for delivery tracking, duplicate prevention, and bounded retries.</li>
          <li><strong>No Prohibited Use:</strong> Google user data is never used for advertising, marketing, user profiling, or AI/ML model training, and is never sold or transferred to third parties.</li>
        </ul>

        <h2>4. Cookies, Browser Storage &amp; PWA Caching</h2>
        <ul>
          <li><strong>Authentication Cookies:</strong> Staff and administrator sessions use an HTTP-only cookie (<code>hms_token</code>, 24-hour expiry, <code>SameSite=Lax</code>, and <code>Secure</code> in production HTTPS).</li>
          <li><strong>Browser Storage:</strong> <code>localStorage</code> is used only for UI preferences (language, theme/layout preset); <code>sessionStorage</code> stores the active QR Patient Portal session token and Patient ID for the current browser tab.</li>
          <li><strong>PWA Service Worker Caching:</strong> The Progressive Web App service worker caches only non-sensitive static assets (<code>/manifest.webmanifest</code>, app icons, and <code>/assets/*</code>). It explicitly excludes all <code>/api/</code> and <code>/uploads/</code> routes, patient records, reports, OTPs, and payment endpoints.</li>
        </ul>

        <h2>5. Third-Party Service Providers &amp; Data Sharing</h2>
        <p>Hospital data is strictly isolated per hospital tenant and accessed only by authorized staff via backend-enforced role-based access control (RBAC). We do not sell personal or medical data. Infrastructure providers used solely to operate Careflow HMS are:</p>
        <ul>
          <li><strong>MongoDB Atlas:</strong> Cloud database hosting with tenant-scoped collections.</li>
          <li><strong>Resend:</strong> Outbound transactional email and OTP delivery via verified domain <code>notify.digiskyit.com</code> (minimal portal notifications without sensitive diagnoses).</li>
          <li><strong>Google Gmail API:</strong> Optional outbound transactional email and OTP delivery via <code>gmail.send</code>.</li>
          <li><strong>Meta WhatsApp Cloud API:</strong> When explicitly enabled by the hospital and consented to by the recipient, used to deliver approved transactional utility templates, secure expiring Patient Portal document links, or permitted PDF/image documents (recipients may opt out at any time).</li>
          <li><strong>Razorpay:</strong> Payment checkout and server-side signature verification (currently configured in Razorpay Test Mode in staging).</li>
          <li><strong>Render &amp; Web Push (VAPID):</strong> Cloud application hosting and browser push endpoints for users who explicitly opt in.</li>
        </ul>

        <h2>6. Retention, Deletion &amp; Privacy Rights by User Type</h2>
        <h3>6.1 Patients</h3>
        <p>Clinical, diagnostic, and billing records are maintained by the treating hospital in accordance with applicable healthcare and financial record-keeping obligations. Patients may request access to, correction of, or deletion of personal contact data through their treating hospital&apos;s administrator or by emailing <a href="mailto:info@digiskyit.com">info@digiskyit.com</a>, subject to mandatory medical/financial record retention rules. Patients may also manage optional notification channel preferences inside the Patient Portal.</p>
        <h3>6.2 Hospital Employees &amp; Administrators</h3>
        <p>Employee account profiles and audit logs are retained by the employing hospital for operational and clinical/financial accountability. Inactive employees are suspended/deactivated rather than hard-deleted when referenced by clinical or financial records. Employees may request profile corrections through their Hospital Administrator or HR Manager.</p>
        <h3>6.3 Authorized Gmail Sender Account Owners</h3>
        <p>The owner of the configured Gmail sender account may revoke Careflow HMS&apos;s <code>gmail.send</code> access at any time from Google Account permissions (<code>https://myaccount.google.com/permissions</code>) and by removing the OAuth credentials (<code>GMAIL_CLIENT_ID</code>, <code>GMAIL_CLIENT_SECRET</code>, <code>GMAIL_REFRESH_TOKEN</code>) from the server environment, which immediately stops all Gmail API token refreshes and email sending.</p>

        <h2>7. Security Safeguards (Verified Against Implementation)</h2>
        <ul>
          <li>TLS encryption in transit (HTTPS) and Helmet security headers.</li>
          <li>Salted bcrypt password hashing, account lockout after repeated failed logins, and backend-enforced RBAC + hospital tenant scoping on all protected APIs.</li>
          <li>Hashed, time-limited, rate-limited OTPs and CSRF origin validation on state-changing cookie-authenticated requests.</li>
          <li>Server-side INR billing calculations in integer paise and audit logging with redaction of secret/PHI keys.</li>
        </ul>

        <h2>8. Privacy Support Contact</h2>
        <p>For privacy, data access/deletion, or Google OAuth revocation inquiries: <a href="mailto:info@digiskyit.com">info@digiskyit.com</a> | <a href="tel:+919119115813">+91 9119115813</a> | 23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India. For medical records, appointments, or hospital billing, please contact your treating hospital directly.</p>
      </main>
      ${FOOTER_HTML}
    `,
  },
  '/terms-of-service': {
    title: 'Terms and Conditions — Careflow HMS',
    description: 'Terms and Conditions governing use of the Careflow HMS hospital management software platform.',
    body: `
      ${NAV_LINKS_HTML}
      <main>
        <h1>Terms and Conditions — Careflow HMS</h1>
        <p><strong>Operator:</strong> Careflow HMS · Sole Proprietorship (Proprietor: Deepak Dixit) · GSTIN: <code>08BZHPD6066J1Z4</code> · Jaipur, Rajasthan, India. Governed by the laws of India.</p>
        <p><strong>Staging &amp; Test Mode Notice:</strong> This deployment currently runs in Staging mode with Razorpay Test Mode enabled; no real-money transactions are processed.</p>
        <p>Careflow HMS provides hospital management software only and does not provide medical advice, diagnosis, or treatment. Clinical care is delivered independently by participating hospitals and licensed clinicians.</p>
        <p>For support, contact <a href="mailto:support@digiskyit.com">support@digiskyit.com</a> or <a href="tel:+919119115813">+91 9119115813</a>. Read our <a href="/privacy-policy">Privacy Policy</a> and <a href="/refund-policy">Cancellation &amp; Refund Policy</a>.</p>
      </main>
      ${FOOTER_HTML}
    `,
  },
  '/refund-policy': {
    title: 'Cancellation and Refund Policy — Careflow HMS',
    description: 'Cancellation and Refund Policy for hospital services and portal payments on Careflow HMS.',
    body: `
      ${NAV_LINKS_HTML}
      <main>
        <h1>Cancellation and Refund Policy — Careflow HMS</h1>
        <p><strong>Operator:</strong> Careflow HMS · Sole Proprietorship (Proprietor: Deepak Dixit) · Support: <a href="mailto:support@digiskyit.com">support@digiskyit.com</a> · <a href="tel:+919119115813">+91 9119115813</a></p>
        <p><strong>Staging Notice:</strong> This deployment currently operates in Staging and Razorpay Test Mode; no real-money charges or settlements are processed.</p>
        <p>Appointment cancellations and refunds for hospital services are governed by the respective participating hospital&apos;s billing and cancellation policy and processed back to the original payment method through the configured payment gateway, with actual settlement timing subject to the gateway and issuing bank.</p>
      </main>
      ${FOOTER_HTML}
    `,
  },
  '/contact': {
    title: 'Contact and Support — Careflow HMS',
    description: 'Contact and support information for Careflow HMS platform administration and hospital inquiries.',
    body: `
      ${NAV_LINKS_HTML}
      <main>
        <h1>Contact and Support — Careflow HMS</h1>
        <p><strong>Business Structure:</strong> Sole Proprietorship (Proprietor: Deepak Dixit) · GSTIN: <code>08BZHPD6066J1Z4</code></p>
        <p><strong>Official &amp; Privacy Email:</strong> <a href="mailto:info@digiskyit.com">info@digiskyit.com</a></p>
        <p><strong>Customer Support Email:</strong> <a href="mailto:support@digiskyit.com">support@digiskyit.com</a></p>
        <p><strong>Business Phone:</strong> <a href="tel:+919119115813">+91 9119115813</a></p>
        <p><strong>Correspondence Address:</strong> 23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India</p>
        <p>For patient appointments, lab reports, or hospital billing, please contact your treating hospital&apos;s helpdesk directly.</p>
      </main>
      ${FOOTER_HTML}
    `,
  },
  '/about': {
    title: 'About — Careflow HMS',
    description: 'About Careflow HMS multi-hospital clinical and operational management software.',
    body: `
      ${NAV_LINKS_HTML}
      <main>
        <h1>About Careflow HMS</h1>
        <p>Careflow HMS is operated as a Sole Proprietorship by Deepak Dixit (GSTIN: <code>08BZHPD6066J1Z4</code>, Jaipur, Rajasthan, India; exact registered trade name pending confirmation against the GST registration certificate).</p>
        <p>Careflow HMS is built to simplify daily hospital operations across reception, doctors, laboratory, pharmacy, nursing, ward management, accounts, inventory, and HR with strict per-hospital tenant isolation.</p>
      </main>
      ${FOOTER_HTML}
    `,
  },
  '/services': {
    title: 'Services and Pricing — Careflow HMS',
    description: 'Available Careflow HMS modules and transparent billing overview.',
    body: `
      ${NAV_LINKS_HTML}
      <main>
        <h1>Available Services and Applicable Pricing — Careflow HMS</h1>
        <p>Hospital patient charges (consultations, diagnostic tests, pharmacy, and ward/bed fees) are set independently by each hospital and shown in INR before payment. Commercial SaaS licensing plans are not published on this staging deployment; contact <a href="mailto:info@digiskyit.com">info@digiskyit.com</a> for licensing inquiries.</p>
      </main>
      ${FOOTER_HTML}
    `,
  },
}

function getPublicPageDefinition(pathname) {
  const clean = String(pathname || '/').replace(/\/+$/, '') || '/'
  return PUBLIC_PAGES[clean] || null
}

function renderPublicHtmlDocument(baseHtml, pathname, env = process.env) {
  const page = getPublicPageDefinition(pathname)
  const verificationToken = String(env.GOOGLE_SITE_VERIFICATION || '').trim()
  const verificationMeta = verificationToken
    ? `\n    <meta name="google-site-verification" content="${escapeHtml(verificationToken)}" />`
    : ''

  let html = String(baseHtml || '')
  if (verificationMeta && !html.includes('name="google-site-verification"')) {
    html = html.replace('</head>', `${verificationMeta}\n  </head>`)
  }
  if (!page) return html

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(page.title)}</title>`)
  if (!html.includes('name="description"')) {
    html = html.replace('</head>', `    <meta name="description" content="${escapeHtml(page.description)}" />\n  </head>`)
  } else {
    html = html.replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeHtml(page.description)}" />`)
  }
  html = html.replace('<div id="root"></div>', `<div id="root">${page.body}</div>`)
  return html
}

module.exports = {
  PUBLIC_PAGES,
  getPublicPageDefinition,
  renderPublicHtmlDocument,
}

