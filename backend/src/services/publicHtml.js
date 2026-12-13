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
        <h1>Careflow HMS — Hospital Operations, Clinical Workflows &amp; Patient Portal</h1>
        <p>Careflow HMS is a multi-hospital management software platform designed to help hospitals manage daily clinical and administrative operations with strict per-hospital data isolation.</p>
        <section>
          <h2>Core Modules</h2>
          <ul>
            <li>Appointments &amp; OPD Queue: Walk-in and scheduled bookings, check-in tokens, and doctor consultation queues.</li>
            <li>Hospital QR Patient Portal: Self-service registration, verified email OTP login, My Care records, and online payments.</li>
            <li>Laboratory &amp; Diagnostics: Catalog-based test orders, sample tracking, report verification, and portal publishing.</li>
            <li>Pharmacy &amp; Inventory: Doctor prescriptions linked to FEFO dispensing, stock requests, and purchase orders.</li>
            <li>Admission, Nursing &amp; Discharge: Ward/bed allocation, vitals, medication administration records, and itemized billing.</li>
            <li>Accounts &amp; Notifications: Server-calculated INR billing, Razorpay checkout integration, and email/Web Push alerts.</li>
          </ul>
        </section>
        <section>
          <h2>Platform Security &amp; Google Gmail API Use</h2>
          <p>Careflow HMS uses the Gmail API (<code>https://www.googleapis.com/auth/gmail.send</code>) solely to send patient one-time passcodes (OTPs) and authorized transactional hospital notifications. Careflow HMS does not read, search, modify, or delete Gmail inbox messages. Read our full <a href="/privacy-policy">Privacy Policy</a> and <a href="/terms-of-service">Terms of Service</a>.</p>
          <p><a href="/login">Staff &amp; Admin Login</a></p>
        </section>
      </main>
      ${FOOTER_HTML}
    `,
  },
  '/privacy-policy': {
    title: 'Privacy Policy — Careflow HMS',
    description: 'Careflow HMS Privacy Policy detailing patient and staff data practices, Gmail API gmail.send Limited Use compliance, security safeguards, retention, and deletion procedures.',
    body: `
      ${NAV_LINKS_HTML}
      <main>
        <h1>Privacy Policy — Careflow HMS</h1>
        <p><strong>Effective Date:</strong> December 2026 | <strong>Platform:</strong> Careflow HMS</p>
        <p><strong>Owner Confirmation Required Before Commercial Publication:</strong> Legal entity name, registered office address, and official privacy/DPO contact email must be confirmed by the platform owner prior to commercial launch.</p>

        <h2>1. Careflow HMS Identity &amp; Purpose</h2>
        <p>Careflow HMS is a multi-tenant hospital management software platform enabling hospitals and clinics to manage appointments, laboratory workflows, pharmacy dispensing, inpatient care, billing, and QR patient portals. Participating hospitals are the primary data controllers of their patient records; Careflow HMS provides the software platform and authorized notification delivery. Careflow HMS does not provide medical advice, diagnosis, or clinical treatment.</p>

        <h2>2. Types of Data Collected</h2>
        <h3>2.1 Patient Registration &amp; Authentication Data</h3>
        <ul>
          <li>Patient full name, mobile number, verified email address, date of birth/age, gender, and hospital-generated Patient ID.</li>
          <li>One-time verification passcodes (OTPs), which are stored strictly as salted cryptographic hashes with short expiration windows and rate limits.</li>
          <li>HTTP-only authentication session cookies used to keep authorized portal sessions active.</li>
        </ul>
        <h3>2.2 Healthcare &amp; Administrative Information</h3>
        <ul>
          <li>Appointments, OPD token queue status, vitals, consultation notes, prescriptions, and recommended diagnostic tests.</li>
          <li>Laboratory test orders, sample tracking identifiers, and verified laboratory reports.</li>
          <li>Admission, ward/bed assignment, nursing observations, medication administration records, and discharge summaries.</li>
          <li>Billing quotes, server-calculated INR invoice totals, payment order/transaction IDs, refunds, and ledger records (Careflow HMS does not store raw card numbers or UPI PINs).</li>
          <li>Hospital employee accounts (employee ID, name, email, department, role/permissions, and salted password hashes) and optional Web Push subscription endpoints.</li>
        </ul>

        <h2>3. Google Gmail API Data Access &amp; Limited Use Disclosure</h2>
        <p><strong>Google API Services User Data Policy:</strong> Careflow HMS&apos;s use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.</p>
        <ul>
          <li><strong>Requested Scope:</strong> <code>https://www.googleapis.com/auth/gmail.send</code> only.</li>
          <li><strong>Exact Purpose:</strong> Used exclusively to send patient verification OTPs and authorized hospital transactional emails (registration welcome and Patient ID, login alerts, appointment confirmations/reschedules/cancellations/reminders, lab booking and report availability notices, payment confirmations/receipts, admission/revisit/discharge notices, and staff activation instructions).</li>
          <li><strong>No Inbox Reading or Modification:</strong> Careflow HMS does <strong>not</strong> read, search, index, modify, or delete any emails, drafts, attachments, or contacts in the sender&apos;s Gmail account.</li>
          <li><strong>No Prohibited Use:</strong> Google user data is never used for advertising, marketing, user profiling, or AI/ML model training, and is never sold or transferred to third parties.</li>
          <li><strong>OAuth Credential Storage &amp; Protection:</strong> OAuth credentials (client ID, client secret, refresh token) are stored exclusively in protected server-side environment variables and are never exposed to client browsers, API responses, or application logs.</li>
        </ul>

        <h2>4. Data Usage, Sharing &amp; Third-Party Service Providers</h2>
        <p>Data is strictly isolated per hospital tenant and accessed only by authorized staff members according to backend-enforced role-based access control (RBAC) permissions. Careflow HMS does not sell personal or medical data. Limited infrastructure providers are used solely to operate the platform:</p>
        <ul>
          <li><strong>MongoDB Atlas:</strong> Encrypted cloud database storage with strict tenant scoping.</li>
          <li><strong>Google Gmail API:</strong> Transactional email and OTP delivery via <code>gmail.send</code>.</li>
          <li><strong>Razorpay:</strong> Online payment checkout and verification when enabled by a participating hospital.</li>
          <li><strong>Cloud Hosting &amp; Web Push:</strong> Application hosting and browser push endpoints for users who explicitly opt in.</li>
        </ul>

        <h2>5. Data Retention, Deletion &amp; Google OAuth Revocation</h2>
        <ul>
          <li><strong>Retention:</strong> Clinical and financial records are preserved by the hospital in accordance with applicable healthcare record-keeping obligations [Owner Confirmation Required: specific jurisdiction retention schedule]. Delivery audit metadata is retained for operational troubleshooting.</li>
          <li><strong>Deletion &amp; Correction Requests:</strong> Patients and staff may request correction or deletion of personal information through their treating hospital&apos;s administrator or our privacy support contact, subject to legal medical/financial record retention rules.</li>
          <li><strong>Google OAuth Revocation:</strong> An authorized account owner may revoke Careflow HMS&apos;s Gmail send permission at any time via Google Account security settings (<code>https://myaccount.google.com/permissions</code>) and by removing the OAuth environment credentials from the server.</li>
        </ul>

        <h2>6. User Privacy Rights &amp; Security Safeguards</h2>
        <p>Users have the right to request access to their records, correction of inaccurate contact details, and opt-out of optional notification channels. Safeguards include TLS encryption in transit, bcrypt password hashing, hashed time-limited OTPs, HTTP-only session cookies, CSRF origin validation, backend RBAC enforcement, PHI/secret redaction in audit logs, and exclusion of authenticated/clinical API responses from PWA offline caches.</p>

        <h2>7. Privacy Support Contact</h2>
        <p>For privacy inquiries, data access/deletion requests, or OAuth revocation support, contact: <strong>[Owner Confirmation Required: Official Privacy / Support Email &amp; Address]</strong>. For medical records or hospital billing queries, please contact your treating hospital directly.</p>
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
        <p><strong>Owner Confirmation Required:</strong> Exact legal entity name and governing jurisdiction must be confirmed before commercial publication.</p>
        <p>Careflow HMS provides hospital management software only and does not provide medical advice, diagnosis, or treatment. Clinical care is delivered independently by participating hospitals and licensed clinicians.</p>
        <p>Read our <a href="/privacy-policy">Privacy Policy</a> and <a href="/refund-policy">Cancellation &amp; Refund Policy</a>.</p>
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
        <p><strong>Owner Confirmation Required:</strong> Standard bank settlement timelines and commercial SaaS refund terms must be confirmed before publication.</p>
        <p>Appointment cancellations and refunds for hospital services are governed by the respective participating hospital&apos;s billing and cancellation policy and processed back to the original payment method through the configured payment gateway.</p>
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
        <p><strong>Owner Confirmation Required:</strong> Official support email, phone number, and registered address must be confirmed before publication.</p>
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
        <p>Hospital patient charges (consultations, diagnostic tests, pharmacy, and ward/bed fees) are set independently by each hospital and shown in INR before payment. Commercial SaaS platform pricing requires owner confirmation before publication.</p>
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

