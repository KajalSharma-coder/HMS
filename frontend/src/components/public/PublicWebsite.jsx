import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  BedDouble,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  CreditCard,
  FileText,
  Languages,
  Lock,
  Mail,
  Menu,
  Pill,
  QrCode,
  ShieldCheck,
  Stethoscope,
  X,
} from 'lucide-react'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import './PublicWebsite.css'

const YEAR = new Date().getFullYear()

const NAV_LABELS = {
  en: {
    home: 'Home',
    services: 'Services & Pricing',
    about: 'About',
    contact: 'Contact',
    privacy: 'Privacy Policy',
    terms: 'Terms of Service',
    refund: 'Cancellation & Refund Policy',
    login: 'Staff & Admin Login',
    dashboard: 'Open Dashboard',
  },
  hi: {
    home: 'होम',
    services: 'सेवाएं और मूल्य',
    about: 'हमारे बारे में',
    contact: 'संपर्क',
    privacy: 'गोपनीयता नीति',
    terms: 'सेवा की शर्तें',
    refund: 'रद्दीकरण और रिफंड नीति',
    login: 'स्टाफ और एडमिन लॉगिन',
    dashboard: 'डैशबोर्ड खोलें',
  },
}

const FEATURES = {
  en: [
    {
      icon: CalendarDays,
      title: 'Appointments & OPD Queue',
      desc: 'Walk-in and scheduled bookings, patient check-in tokens, doctor consultation queues, and follow-up scheduling.',
    },
    {
      icon: QrCode,
      title: 'Hospital QR Patient Portal',
      desc: 'Hospital-specific QR entry for email OTP registration, password-based login, secure password recovery, My Care records, and online payments.',
      blue: true,
    },
    {
      icon: ClipboardList,
      title: 'Laboratory & Diagnostics',
      desc: 'Catalog-based test ordering, sample collection tracking, barcode labels, report verification, and patient portal publishing.',
    },
    {
      icon: Pill,
      title: 'Pharmacy & Inventory',
      desc: 'Finalized doctor prescriptions linked to FEFO dispensing, stock requests, purchase orders, and supplier tracking.',
      blue: true,
    },
    {
      icon: BedDouble,
      title: 'Admission, Nursing & Discharge',
      desc: 'Ward and bed allocation, vitals, medication administration records (MAR), shift handovers, and itemized discharge billing.',
    },
    {
      icon: CreditCard,
      title: 'Accounts, Invoices & Notifications',
      desc: 'Server-calculated billing in INR, Razorpay checkout integration, receipts, ledger auditability, and email/Web Push alerts.',
      blue: true,
    },
  ],
  hi: [
    {
      icon: CalendarDays,
      title: 'अपॉइंटमेंट और ओपीडी कतार',
      desc: 'वॉक-इन और शेड्यूल बुकिंग, पेशेंट चेक-इन टोकन, डॉक्टर परामर्श कतार और फॉलो-अप प्रबंधन।',
    },
    {
      icon: QrCode,
      title: 'अस्पताल QR पेशेंट पोर्टल',
      desc: 'ईमेल OTP पंजीकरण, पासवर्ड-आधारित लॉगिन, सुरक्षित पासवर्ड रिकवरी, माय केयर रिकॉर्ड और ऑनलाइन भुगतान के लिए अस्पताल-विशिष्ट QR पोर्टल।',
      blue: true,
    },
    {
      icon: ClipboardList,
      title: 'लैब और डायग्नोस्टिक्स',
      desc: 'कैटलॉग आधारित टेस्ट ऑर्डर, सैंपल कलेक्शन ट्रैकिंग, रिपोर्ट सत्यापन और पेशेंट पोर्टल पर रिपोर्ट प्रकाशन।',
    },
    {
      icon: Pill,
      title: 'फार्मेसी और इन्वेंटरी',
      desc: 'डॉक्टर के फाइनल प्रिस्क्रिप्शन से जुड़ी FEFO डिस्पेंसिंग, स्टॉक अनुरोध, परचेज ऑर्डर और सप्लायर प्रबंधन।',
      blue: true,
    },
    {
      icon: BedDouble,
      title: 'एडमिशन, नर्सिंग और डिस्चार्ज',
      desc: 'वार्ड व बेड आवंटन, वाइटल्स, दवा प्रशासन रिकॉर्ड (MAR), शिफ्ट हैंडओवर और डिस्चार्ज बिलिंग।',
    },
    {
      icon: CreditCard,
      title: 'अकाउंट्स, इनवॉइस और सूचनाएं',
      desc: 'सर्वर-सत्यापित INR बिलिंग, रेज़रपे चेकआउट एकीकरण, रसीदें, लेजर ऑडिट और ईमेल/वेब पुश अलर्ट।',
      blue: true,
    },
  ],
}

export default function PublicWebsite({ page = 'home' }) {
  const { isAuthenticated } = useAuth()
  const { language, setLanguage } = useCustomization()
  const lang = language === 'hi' ? 'hi' : 'en'
  const nav = NAV_LABELS[lang]
  const [menuOpen, setMenuOpen] = useState(false)

  const toggleLanguage = () => setLanguage(lang === 'hi' ? 'en' : 'hi')

  return (
    <div className="pub-shell">
      <header className="pub-header">
        <div className="pub-header-inner">
          <Link to="/" className="pub-brand" onClick={() => setMenuOpen(false)}>
            <span className="pub-brand-badge"><Activity size={19} /></span>
            <span>care<span className="pub-brand-sub">flow</span> HMS</span>
          </Link>

          <nav className={`pub-nav ${menuOpen ? 'open' : ''}`} aria-label="Main navigation">
            <Link to="/" className={page === 'home' ? 'active' : ''} onClick={() => setMenuOpen(false)}>{nav.home}</Link>
            <Link to="/services" className={page === 'services' ? 'active' : ''} onClick={() => setMenuOpen(false)}>{nav.services}</Link>
            <Link to="/about" className={page === 'about' ? 'active' : ''} onClick={() => setMenuOpen(false)}>{nav.about}</Link>
            <Link to="/contact" className={page === 'contact' ? 'active' : ''} onClick={() => setMenuOpen(false)}>{nav.contact}</Link>
            <Link to="/privacy-policy" className={page === 'privacy' ? 'active' : ''} onClick={() => setMenuOpen(false)}>{nav.privacy}</Link>
          </nav>

          <div className="pub-header-actions">
            <button type="button" className="pub-lang-btn" onClick={toggleLanguage} aria-label="Switch language">
              <Languages size={15} />
              <span>{lang === 'hi' ? 'English' : 'हिन्दी'}</span>
            </button>
            <Link to={isAuthenticated ? '/dashboard' : '/login'} className="pub-login-btn">
              <span>{isAuthenticated ? nav.dashboard : nav.login}</span>
              <ChevronRight size={15} />
            </Link>
            <button
              type="button"
              className="pub-menu-toggle"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>
      </header>

      <main className="pub-main">
        {page === 'home' && <HomePage lang={lang} nav={nav} isAuthenticated={isAuthenticated} />}
        {page === 'privacy' && <PrivacyPolicyPage lang={lang} />}
        {page === 'terms' && <TermsOfServicePage lang={lang} />}
        {page === 'refund' && <RefundPolicyPage lang={lang} />}
        {page === 'contact' && <ContactPage lang={lang} />}
        {page === 'about' && <AboutPage lang={lang} />}
        {page === 'services' && <ServicesPage lang={lang} />}
      </main>

      <footer className="pub-footer">
        <div className="pub-footer-inner">
          <div>
            <h4>Careflow HMS</h4>
            <p>
              {lang === 'hi'
                ? 'मल्टी-हॉस्पिटल क्लिनिकल, एडमिनिस्ट्रेटिव और पेशेंट पोर्टल संचालन के लिए सॉफ्टवेयर प्लेटफॉर्म। चिकित्सा सेवाएं संबंधित अस्पतालों द्वारा स्वतंत्र रूप से प्रदान की जाती हैं।'
                : 'Hospital management software platform for multi-hospital clinical operations, administration, and QR patient portals. Medical services are provided independently by participating hospitals.'}
            </p>
          </div>
          <div>
            <h4>{lang === 'hi' ? 'प्लेटफॉर्म' : 'Platform'}</h4>
            <ul className="pub-footer-links">
              <li><Link to="/">{nav.home}</Link></li>
              <li><Link to="/services">{nav.services}</Link></li>
              <li><Link to="/about">{nav.about}</Link></li>
              <li><Link to="/contact">{nav.contact}</Link></li>
              <li><Link to="/login">{nav.login}</Link></li>
            </ul>
          </div>
          <div>
            <h4>{lang === 'hi' ? 'कानूनी और नीतियां' : 'Legal & Policies'}</h4>
            <ul className="pub-footer-links">
              <li><Link to="/privacy-policy">{nav.privacy}</Link></li>
              <li><Link to="/terms-of-service">{nav.terms}</Link></li>
              <li><Link to="/refund-policy">{nav.refund}</Link></li>
            </ul>
          </div>
        </div>
        <div className="pub-footer-bottom">
          <span>© {YEAR} Careflow HMS · Sole Proprietorship (Proprietor: Deepak Dixit) · GSTIN: 08BZHPD6066J1Z4</span>
          <span>
            <a href="mailto:info@digiskyit.com">info@digiskyit.com</a> ·{' '}
            <a href="mailto:support@digiskyit.com">support@digiskyit.com</a> ·{' '}
            <a href="tel:+919119115813">+91 9119115813</a> ·{' '}
            {lang === 'hi'
              ? '23, प्रथम तल, गजानंद क्लॉथ्स मार्केट, श्योपुर रोड, प्रताप नगर, जयपुर, राजस्थान – 302033, भारत'
              : '23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India'}
          </span>
        </div>
      </footer>
    </div>
  )
}

function HomePage({ lang, nav, isAuthenticated }) {
  const cards = FEATURES[lang]
  return (
    <>
      <section className="pub-hero">
        <div className="pub-hero-inner">
          <div>
            <span className="pub-eyebrow">
              <ShieldCheck size={14} />
              {lang === 'hi' ? 'हेल्थकेयर ऑपरेशंस प्लेटफॉर्म' : 'Healthcare Operations Platform'}
            </span>
            <h1>
              {lang === 'hi'
                ? 'अस्पताल संचालन, क्लिनिकल वर्कफ़्लो और पेशेंट सेवाएं — एक सुरक्षित प्लेटफॉर्म पर'
                : 'Hospital operations, clinical workflows, and patient access in one structured platform'}
            </h1>
            <p>
              {lang === 'hi'
                ? 'Careflow HMS अस्पतालों को अपॉइंटमेंट, ओपीडी कतार, लैब, फार्मेसी, इनपेशेंट नर्सिंग, बिलिंग और QR पेशेंट पोर्टल को अलग-अलग हॉस्पिटल-स्कोप्ड वर्कस्पेस में प्रबंधित करने में मदद करता है।'
                : 'Careflow HMS helps hospitals run appointments, OPD queues, laboratory workflows, pharmacy dispensing, inpatient nursing, billing, and QR patient portals with strict per-hospital data isolation.'}
            </p>
            <div className="pub-cta-row">
              <Link to={isAuthenticated ? '/dashboard' : '/login'} className="pub-btn-primary">
                <span>{isAuthenticated ? nav.dashboard : nav.login}</span>
                <ChevronRight size={16} />
              </Link>
              <Link to="/services" className="pub-btn-secondary">
                <span>{nav.services}</span>
              </Link>
            </div>
          </div>

          <aside className="pub-hero-card">
            <h3>{lang === 'hi' ? 'मुख्य सुरक्षा और प्लेटफॉर्म सिद्धांत' : 'Platform Security & Architecture'}</h3>
            <ul className="pub-checklist">
              <li>
                <CheckCircle2 size={17} />
                <span>
                  {lang === 'hi'
                    ? 'प्रत्येक अस्पताल के लिए पृथक डेटा आइसोलेशन और भूमिका-आधारित एक्सेस कंट्रोल (RBAC)।'
                    : 'Strict hospital-scoped tenant isolation and role-based access control (RBAC).'}
                </span>
              </li>
              <li>
                <CheckCircle2 size={17} />
                <span>
                  {lang === 'hi'
                    ? 'रोगी पंजीकरण और पासवर्ड रिकवरी के लिए Gmail API (gmail.send) के माध्यम से हैश्ड ईमेल OTP सत्यापन, तथा नियमित लॉगिन के लिए पासवर्ड सुरक्षा।'
                    : 'Hashed, time-limited email OTP verification for patient registration and password recovery via Gmail API (gmail.send), with password-based routine login.'}
                </span>
              </li>
              <li>
                <CheckCircle2 size={17} />
                <span>
                  {lang === 'hi'
                    ? 'सर्वर-सत्यापित बिलिंग, इनवॉइस रसीदें और अधिकृत भुगतान गेटवे एकीकरण।'
                    : 'Server-verified billing calculations, immutable ledger records, and payment gateway integration.'}
                </span>
              </li>
              <li>
                <CheckCircle2 size={17} />
                <span>
                  {lang === 'hi'
                    ? 'Careflow HMS सॉफ्टवेयर प्रदान करता है; चिकित्सा देखभाल अस्पतालों द्वारा दी जाती है।'
                    : 'Careflow HMS provides software infrastructure; medical care is delivered independently by hospitals.'}
                </span>
              </li>
            </ul>
          </aside>
        </div>
      </section>

      <section className="pub-container">
        <div className="pub-section-head">
          <h2>{lang === 'hi' ? 'अस्पताल विभागों के लिए एकीकृत मॉड्यूल' : 'Integrated Modules for Every Hospital Department'}</h2>
          <p>
            {lang === 'hi'
              ? 'डॉक्टर, रिसेप्शनिस्ट, लैब स्टाफ, फार्मासिस्ट, नर्सिंग टीम, वार्ड मैनेजर, अकाउंटेंट और एचआर के लिए समर्पित डैशबोर्ड।'
              : 'Dedicated role-based workspaces for Doctors, Receptionists, Laboratory, Pharmacy, Nursing, Ward Management, Accounts, Inventory, and HR teams.'}
          </p>
        </div>
        <div className="pub-grid-3">
          {cards.map(({ icon: Icon, title, desc, blue }) => (
            <article className="pub-card" key={title}>
              <div className={`pub-card-icon ${blue ? 'blue' : ''}`}><Icon size={20} /></div>
              <h3>{title}</h3>
              <p>{desc}</p>
            </article>
          ))}
        </div>
      </section>
    </>
  )
}

function PrivacyPolicyPage({ lang }) {
  return (
    <div className="pub-container">
      <article className="pub-doc">
        <h1>{lang === 'hi' ? 'गोपनीयता नीति (Privacy Policy)' : 'Privacy Policy'}</h1>
        <p className="pub-doc-meta">
          {lang === 'hi'
            ? 'Careflow HMS सॉफ्टवेयर प्लेटफॉर्म (https://hms-1ddd.onrender.com/) • प्रभावी तिथि: 17 दिसंबर 2026 • वर्तमान स्थिति: स्टेजिंग (Staging)'
            : 'Careflow HMS software platform (https://hms-1ddd.onrender.com/) • Effective Date: December 17, 2026 • Current Status: Staging'}
        </p>

        <div className="pub-info-box">
          <strong>{lang === 'hi' ? 'स्टेजिंग स्थिति सूचना: ' : 'Staging Environment Notice: '}</strong>
          {lang === 'hi'
            ? 'यह परिनियोजन वर्तमान में अस्पताल वर्कफ़्लो परीक्षण, Google OAuth सत्यापन और Razorpay Test Mode सत्यापन के लिए स्टेजिंग मोड में चल रहा है। स्टेजिंग में वास्तविक धन का कोई भुगतान नहीं होता।'
            : 'This deployment is currently operating in staging mode for hospital workflow testing, Google OAuth verification, and Razorpay Test Mode verification. No live real-money payments are processed in staging.'}
        </div>

        <h2>{lang === 'hi' ? '1. प्लेटफॉर्म स्वामित्व, व्यावसायिक पहचान और भूमिका' : '1. Platform Ownership, Business Identity & Scope'}</h2>
        <p>
          {lang === 'hi'
            ? 'Careflow HMS एक एकल स्वामित्व (Sole Proprietorship) व्यवसाय द्वारा संचालित सॉफ्टवेयर प्लेटफॉर्म है (स्वामी: Deepak Dixit, GSTIN: 08BZHPD6066J1Z4, पता: 23, प्रथम तल, गजानंद क्लॉथ्स मार्केट, श्योपुर रोड, प्रताप नगर, जयपुर, राजस्थान – 302033, भारत; सटीक पंजीकृत व्यापार नाम की पुष्टि GST पंजीकरण प्रमाणपत्र के अनुसार की जानी शेष है)। प्रत्येक सहभागी अस्पताल अपने रोगियों के चिकित्सा और बिलिंग रिकॉर्ड का प्राथमिक नियंत्रक है; Careflow HMS केवल सॉफ्टवेयर संचालन, प्रमाणीकरण और अधिकृत सूचना वितरण प्रदान करता है और चिकित्सा सलाह या उपचार नहीं देता।'
            : 'Careflow HMS is operated as a Sole Proprietorship (Proprietor: Deepak Dixit, GSTIN: 08BZHPD6066J1Z4, Correspondence Address: 23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India; exact registered trade name to be confirmed against the GST registration certificate). Each participating hospital acts as the primary controller of its patient clinical and billing records, while Careflow HMS provides the software platform, authentication, and authorized notification delivery. Careflow HMS does not provide medical advice, diagnosis, or treatment.'}
        </p>

        <h2>{lang === 'hi' ? '2. Google API / Gmail API डेटा उपयोग और Limited Use प्रकटीकरण' : '2. Google API Services & Gmail API User Data Disclosure'}</h2>
        <div className="pub-info-box">
          <strong>{lang === 'hi' ? 'Google API Services User Data Policy अनुपालन: ' : 'Google API Services User Data Policy & Limited Use: '}</strong>
          {lang === 'hi'
            ? 'Google API से प्राप्त जानकारी का Careflow HMS द्वारा उपयोग और अन्य ऐप्स को हस्तांतरण Google API Services User Data Policy (Limited Use आवश्यकताओं सहित) के पूर्णतः अनुरूप है।'
            : 'Careflow HMS’s use and transfer to any other app of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.'}
        </div>
        <ul>
          <li>
            <strong>{lang === 'hi' ? 'रोगियों को व्यक्तिगत Gmail अनुमति नहीं देनी होती: ' : 'Patients Do Not Authorize Personal Gmail Accounts: '}</strong>
            {lang === 'hi'
              ? 'रोगियों को अपने व्यक्तिगत Gmail खाते से साइन इन करने या Gmail अनुमति देने की आवश्यकता नहीं होती। केवल अस्पताल/प्लेटफॉर्म का कॉन्फ़िगर किया गया प्रेषक खाता Gmail API एक्सेस को अधिकृत करता है।'
              : 'Patients are not asked or required to sign in with Google or grant access to their personal Gmail accounts. Only the configured sender account authorizes Gmail API access.'}
          </li>
          <li>
            <strong>{lang === 'hi' ? 'अनुरोधित अनुमति (Scope): ' : 'Requested Scope: '}</strong>
            <code>https://www.googleapis.com/auth/gmail.send</code> {lang === 'hi' ? 'केवल।' : 'only.'}
          </li>
          <li>
            <strong>{lang === 'hi' ? 'उपयोग का उद्देश्य: ' : 'Purpose of Use: '}</strong>
            {lang === 'hi'
              ? 'केवल रोगी पंजीकरण OTP, पासवर्ड रिकवरी व Patient ID रिकवरी कोड, तथा अस्पताल-अनुमोदित लेन-देन संबंधी सूचनाएं (जैसे अपॉइंटमेंट पुष्टि, लैब रिपोर्ट उपलब्धता, भुगतान रसीद लिंक और स्टाफ सक्रियण निर्देश) भेजने के लिए।'
              : 'Used solely to send patient registration OTPs, password recovery and Patient ID recovery codes, and authorized hospital transactional notifications (such as appointment confirmations, lab report availability alerts, payment receipts, and staff activation notices) from the configured sender account.'}
          </li>
          <li>
            <strong>{lang === 'hi' ? 'हम क्या नहीं करते: ' : 'What We Do Not Access or Do: '}</strong>
            {lang === 'hi'
              ? 'Careflow HMS आपके Gmail इनबॉक्स के ईमेल, ड्राफ्ट, संपर्क या अटैचमेंट को पढ़ता, खोजता, संशोधित या हटाता नहीं है। Google डेटा का उपयोग विज्ञापन, प्रोफाइलिंग या AI/ML प्रशिक्षण के लिए नहीं किया जाता है और न ही इसे किसी तीसरे पक्ष को बेचा जाता है।'
              : 'Careflow HMS does not read, search, index, list, modify, or delete any Gmail inbox messages, drafts, attachments, or contacts. Google user data is never used for advertising, profiling, or AI/ML model training, and is never sold or shared with third parties.'}
          </li>
          <li>
            <strong>{lang === 'hi' ? 'OAuth टोकन और संदेश आईडी प्रबंधन: ' : 'OAuth Token Handling & Gmail Message IDs: '}</strong>
            {lang === 'hi'
              ? 'OAuth client ID, client secret और refresh token केवल सुरक्षित सर्वर एनवायरनमेंट वेरिएबल में संग्रहीत होते हैं। अल्पकालिक access token केवल सर्वर मेमोरी में रखे जाते हैं और कभी डेटाबेस, ब्राउज़र या लॉग में नहीं लिखे जाते। ईमेल भेजने पर Gmail API द्वारा लौटाया गया संदेश आईडी (providerMessageId) और वितरण स्थिति केवल डिलीवरी ट्रैकिंग और पुनः प्रयास के लिए MongoDB में सहेजी जाती है।'
              : 'OAuth client ID, client secret, and refresh token are stored strictly in protected server-side environment variables. Short-lived access tokens are held only in server memory and never written to the database, browser storage, or logs. When Gmail API sends a message, the returned Gmail message ID (providerMessageId), delivery status, and sanitized failure category (never OTPs or tokens) are stored in MongoDB for delivery tracking and bounded retries.'}
          </li>
        </ul>

        <h2>{lang === 'hi' ? '3. हम कौन-सा डेटा एकत्र करते हैं' : '3. Information Collected in Hospital Operations'}</h2>
        <ul>
          <li>{lang === 'hi' ? 'रोगी पहचान व संपर्क विवरण (नाम, सत्यापित ईमेल, मोबाइल नंबर, जन्मतिथि/आयु, लिंग, अस्पताल द्वारा जारी Patient ID)।' : 'Patient identity and contact details (name, verified email address, mobile number, date of birth/age, gender, hospital-issued Patient ID).'}</li>
          <li>{lang === 'hi' ? 'क्लिनिकल व परिचालन रिकॉर्ड (अपॉइंटमेंट, वाइटल्स, प्रिस्क्रिप्शन, लैब टेस्ट बुकिंग/रिपोर्ट, एडमिशन/डिस्चार्ज विवरण)।' : 'Clinical and operational records (appointments, vitals, prescriptions, diagnostic test orders and verified reports, admission and discharge records).'}</li>
          <li>{lang === 'hi' ? 'बिलिंग और भुगतान मेटाडेटा (सर्वर-गणित राशि, इनवॉइस नंबर, गेटवे ऑर्डर/पेमेंट आईडी; हम पूरा कार्ड नंबर या UPI पिन संग्रहीत नहीं करते)।' : 'Billing and payment metadata (server-calculated INR amounts, invoice numbers, gateway order/payment IDs; Careflow does not store full card numbers or UPI PINs).'}</li>
          <li>{lang === 'hi' ? 'स्टाफ खाता विवरण (कर्मचारी आईडी, नाम, ईमेल, भूमिका/अनुमतियां, और हैश्ड पासवर्ड)।' : 'Hospital staff account records (employee ID, name, email, role/permissions, and salted cryptographic password hashes).'}</li>
        </ul>

        <h2>{lang === 'hi' ? '4. कुकीज़, ब्राउज़र स्टोरेज और PWA कैशिंग' : '4. Cookies, Browser Storage & PWA Caching'}</h2>
        <ul>
          <li><strong>{lang === 'hi' ? 'प्रमाणीकरण कुकीज़: ' : 'Authentication Cookies: '}</strong>{lang === 'hi' ? 'स्टाफ सत्र HTTP-only कुकी (hms_token, 24 घंटे की अवधि, SameSite=Lax, HTTPS में Secure) का उपयोग करते हैं।' : 'Staff sessions use an HTTP-only cookie (hms_token, 24-hour expiry, SameSite=Lax, and Secure over HTTPS).'}</li>
          <li><strong>{lang === 'hi' ? 'ब्राउज़र स्टोरेज: ' : 'Browser Storage: '}</strong>{lang === 'hi' ? 'localStorage का उपयोग केवल भाषा/थीम वरीयता के लिए किया जाता है; सक्रिय QR पेशेंट पोर्टल सत्र टोकन और रोगी ID वर्तमान ब्राउज़र टैब के लिए sessionStorage में संग्रहीत होते हैं।' : 'localStorage is used only for UI preferences (language, theme/layout); sessionStorage stores the active QR Patient Portal session token and Patient ID for the current browser tab.'}</li>
          <li><strong>{lang === 'hi' ? 'PWA सर्विस वर्कर कैश: ' : 'PWA Service Worker Caching: '}</strong>{lang === 'hi' ? 'सर्विस वर्कर केवल स्थिर ऐप एसेट्स कैश करता है और सभी /api/, /uploads/, रोगी रिकॉर्ड, रिपोर्ट, OTP और भुगतान एंडपॉइंट्स को कैश से बाहर रखता है।' : 'The service worker caches only static assets (/manifest.webmanifest, app icons, /assets/*) and explicitly excludes all /api/ and /uploads/ endpoints, patient records, reports, OTPs, and payments.'}</li>
        </ul>

        <h2>{lang === 'hi' ? '5. तृतीय-पक्ष सेवा प्रदाता और डेटा साझाकरण' : '5. Third-Party Service Providers & Data Sharing'}</h2>
        <p>
          {lang === 'hi'
            ? 'डेटा प्रत्येक अस्पताल के लिए पृथक रहता है और केवल अधिकृत स्टाफ को भूमिका-आधारित अनुमतियों (RBAC) के अनुसार उपलब्ध होता है। हम डेटा बेचते नहीं हैं। प्लेटफॉर्म संचालन के लिए सीमित बुनियादी ढांचा प्रदाताओं का उपयोग किया जाता है:'
            : 'Data is strictly isolated per hospital tenant and accessed only by authorized staff via backend-enforced RBAC permissions. Careflow HMS never sells personal or medical data. Infrastructure providers used solely to operate the platform include:'}
        </p>
        <ul>
          <li><strong>MongoDB Atlas:</strong> {lang === 'hi' ? 'टेनेंट-स्कोप्ड क्लाउड डेटाबेस संग्रहण।' : 'Cloud database storage with strict hospital tenant isolation.'}</li>
          <li><strong>Google Gmail API:</strong> {lang === 'hi' ? 'केवल gmail.send अनुमति के माध्यम से OTP और लेन-देन ईमेल वितरण।' : 'Transactional email and OTP delivery solely via the gmail.send scope.'}</li>
          <li><strong>Razorpay:</strong> {lang === 'hi' ? 'स्टेजिंग में Razorpay Test Mode के तहत भुगतान चेकआउट और सत्यापन।' : 'Online payment checkout and signature verification (configured in Razorpay Test Mode in staging).'}</li>
          <li><strong>{lang === 'hi' ? 'Render और वेब पुश (VAPID):' : 'Render & Web Push (VAPID):'}</strong> {lang === 'hi' ? 'क्लाउड होस्टिंग और ऑप्ट-इन ब्राउज़र पुश सूचनाएं।' : 'Cloud application hosting and browser push endpoints for users who explicitly opt in.'}</li>
        </ul>

        <h2>{lang === 'hi' ? '6. उपयोगकर्ता-वार अधिकार, प्रतिधारण और विलोपन' : '6. Retention, Deletion & Privacy Rights by User Type'}</h2>
        <ul>
          <li><strong>{lang === 'hi' ? 'रोगी (Patients): ' : 'Patients: '}</strong>{lang === 'hi' ? 'क्लिनिकल व बिलिंग रिकॉर्ड संबंधित अस्पताल द्वारा लागू स्वास्थ्य व वित्तीय रिकॉर्ड नियमों के अनुसार सुरक्षित रखे जाते हैं। रोगी अपने अस्पताल व्यवस्थापक या गोपनीयता संपर्क ईमेल info@digiskyit.com के माध्यम से संपर्क विवरण सुधार या विलोपन का अनुरोध कर सकते हैं।' : 'Clinical and billing records are maintained by the treating hospital in accordance with applicable healthcare and financial record-keeping obligations. Patients may request access, correction, or deletion of personal contact data via their treating hospital administrator or by emailing info@digiskyit.com, subject to mandatory medical/financial retention laws.'}</li>
          <li><strong>{lang === 'hi' ? 'अस्पताल कर्मचारी (Hospital Employees): ' : 'Hospital Employees: '}</strong>{lang === 'hi' ? 'कर्मचारी खाते व ऑडिट लॉग अस्पताल द्वारा परिचालन व ऑडिट उत्तरदायित्व के लिए रखे जाते हैं। क्लिनिकल/वित्तीय रिकॉर्ड से जुड़े निष्क्रिय कर्मचारियों को निलंबित किया जाता है, हटाया नहीं जाता।' : 'Employee profiles and audit logs are retained by the employing hospital for operational accountability; inactive staff referenced by clinical or financial records are suspended rather than hard-deleted. Staff may request profile corrections via their Hospital Administrator or HR Manager.'}</li>
          <li><strong>{lang === 'hi' ? 'Gmail प्रेषक खाता स्वामी (Authorized Sender Owner): ' : 'Authorized Gmail Sender Account Owners: '}</strong>{lang === 'hi' ? 'कॉन्फ़िगर किए गए Gmail प्रेषक खाते के स्वामी https://myaccount.google.com/permissions से किसी भी समय gmail.send अनुमति रद्द कर सकते हैं और सर्वर एनवायरनमेंट से OAuth क्रेडेंशियल हटा सकते हैं।' : 'The owner of the configured Gmail sender account may revoke gmail.send permission at any time via https://myaccount.google.com/permissions and remove OAuth environment variables from the server.'}</li>
        </ul>

        <h2>{lang === 'hi' ? '7. सुरक्षा उपाय और गोपनीयता संपर्क' : '7. Security Safeguards & Privacy Support Contact'}</h2>
        <p>
          {lang === 'hi'
            ? 'सुरक्षा उपायों में HTTPS/TLS, Helmet हेडर, bcrypt पासवर्ड हैशिंग, लॉगिन लॉकआउट, हैश्ड व समय-सीमित OTP, HTTP-only कुकीज़, CSRF जांच, सर्वर-साइड INR बिलिंग गणना और ऑडिट लॉग में PHI/सीक्रेट रेडैक्शन शामिल है।'
            : 'Security safeguards include HTTPS/TLS in transit, Helmet headers, bcrypt password hashing, failed-login lockout, hashed time-limited rate-limited OTPs, HTTP-only session cookies, CSRF origin checks, backend RBAC enforcement, server-side INR billing in integer paise, and PHI/secret redaction in audit logs.'}
        </p>
        <p>
          <strong>{lang === 'hi' ? 'गोपनीयता संपर्क: ' : 'Privacy Contact: '}</strong>
          <a href="mailto:info@digiskyit.com">info@digiskyit.com</a> •{' '}
          <a href="tel:+919119115813">+91 9119115813</a> •{' '}
          {lang === 'hi'
            ? '23, प्रथम तल, गजानंद क्लॉथ्स मार्केट, श्योपुर रोड, प्रताप नगर, जयपुर, राजस्थान – 302033, भारत'
            : '23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India'}
        </p>
      </article>
    </div>
  )
}

function TermsOfServicePage({ lang }) {
  return (
    <div className="pub-container">
      <article className="pub-doc">
        <h1>{lang === 'hi' ? 'सेवा की शर्तें (Terms and Conditions)' : 'Terms and Conditions'}</h1>
        <p className="pub-doc-meta">
          {lang === 'hi'
            ? 'Careflow HMS • एकल स्वामित्व (स्वामी: Deepak Dixit) • GSTIN: 08BZHPD6066J1Z4 • जयपुर, राजस्थान, भारत'
            : 'Careflow HMS • Sole Proprietorship (Proprietor: Deepak Dixit) • GSTIN: 08BZHPD6066J1Z4 • Jaipur, Rajasthan, India'}
        </p>

        <div className="pub-info-box">
          <strong>{lang === 'hi' ? 'स्टेजिंग और टेस्ट मोड सूचना: ' : 'Staging & Test Mode Notice: '}</strong>
          {lang === 'hi'
            ? 'यह परिनियोजन वर्तमान में स्टेजिंग मोड और Razorpay Test Mode में संचालित है। वास्तविक धन का कोई लेन-देन संसाधित नहीं किया जाता।'
            : 'This deployment currently operates in Staging mode with Razorpay Test Mode enabled. No live real-money transactions are processed.'}
        </div>

        <h2>{lang === 'hi' ? '1. सॉफ्टवेयर सेवा बनाम चिकित्सा सेवा' : '1. Software Platform vs. Medical Services'}</h2>
        <p>
          {lang === 'hi'
            ? 'Careflow HMS केवल एक अस्पताल प्रबंधन और डिजिटल समन्वय सॉफ्टवेयर प्लेटफॉर्म प्रदान करता है। Careflow HMS चिकित्सा सलाह, निदान या उपचार प्रदान नहीं करता है। सभी क्लिनिकल निर्णय, परामर्श, लैब परीक्षण, दवा वितरण और उपचार संबंधित अस्पतालों और पंजीकृत चिकित्सकों की एकमात्र जिम्मेदारी हैं।'
            : 'Careflow HMS provides hospital management and digital coordination software only. Careflow HMS does not practice medicine or provide medical advice, diagnosis, or treatment. All clinical decisions, consultations, laboratory interpretations, prescriptions, and hospital care are provided independently by participating hospitals and licensed clinicians.'}
        </p>

        <h2>{lang === 'hi' ? '2. अधिकृत उपयोग और खाता सुरक्षा' : '2. Authorized Accounts & Acceptable Use'}</h2>
        <ul>
          <li>{lang === 'hi' ? 'अस्पताल कर्मचारी खाते संबंधित अस्पताल व्यवस्थापक द्वारा भूमिका-आधारित अनुमतियों के साथ जारी किए जाते हैं।' : 'Staff accounts are provisioned by authorized hospital administrators with role-based permissions.'}</li>
          <li>{lang === 'hi' ? 'रोगी QR पोर्टल पंजीकरण में सत्यापित ईमेल OTP और नियमित लॉगिन में पासवर्ड सुरक्षा लागू होती है। उपयोगकर्ताओं को क्रेडेंशियल या OTP साझा नहीं करने चाहिए।' : 'Patient QR Portal registration uses verified email OTP and routine login uses password authentication. Users must keep credentials and OTP codes confidential.'}</li>
          <li>{lang === 'hi' ? 'अनधिकृत एक्सेस प्रयास, डेटा स्क्रैपिंग या अन्य अस्पताल के डेटा तक पहुंचने का प्रयास सख्त वर्जित है।' : 'Unauthorized access attempts, automated scraping, or attempts to bypass tenant isolation are prohibited.'}</li>
        </ul>

        <h2>{lang === 'hi' ? '3. अपॉइंटमेंट बुकिंग, भुगतान और ग्राहक सहायता' : '3. Appointment Booking, Payments & Support'}</h2>
        <p>
          {lang === 'hi'
            ? 'ऑनलाइन रोगी भुगतान अस्पताल द्वारा कॉन्फ़िगर किए गए अधिकृत भुगतान गेटवे (Razorpay — वर्तमान में टेस्ट मोड) के माध्यम से संसाधित होते हैं। शुल्क और कर संबंधित अस्पताल द्वारा निर्धारित किए जाते हैं। प्लेटफॉर्म सहायता के लिए support@digiskyit.com या +91 9119115813 पर संपर्क करें। ये शर्तें भारत के कानूनों के अधीन हैं।'
            : 'Online patient payments are processed via payment gateways configured by the participating hospital (Razorpay, currently in Test Mode in staging). Service fees and applicable charges are determined by the respective hospital. For platform support, contact support@digiskyit.com or +91 9119115813. These terms are governed by the laws of India.'}
        </p>
      </article>
    </div>
  )
}

function RefundPolicyPage({ lang }) {
  return (
    <div className="pub-container">
      <article className="pub-doc">
        <h1>{lang === 'hi' ? 'रद्दीकरण और रिफंड नीति (Cancellation & Refund Policy)' : 'Cancellation and Refund Policy'}</h1>
        <p className="pub-doc-meta">
          {lang === 'hi'
            ? 'Careflow HMS • स्वामी: Deepak Dixit (Sole Proprietorship) • सहायता: support@digiskyit.com'
            : 'Careflow HMS • Proprietor: Deepak Dixit (Sole Proprietorship) • Support: support@digiskyit.com'}
        </p>

        <div className="pub-info-box">
          <strong>{lang === 'hi' ? 'स्टेजिंग सूचना: ' : 'Staging Notice: '}</strong>
          {lang === 'hi'
            ? 'वर्तमान में यह वेबसाइट स्टेजिंग और Razorpay Test Mode में है; कोई वास्तविक भुगतान या रिफंड संसाधित नहीं होता।'
            : 'This deployment currently runs in Staging and Razorpay Test Mode; no real-money charges or settlements are processed.'}
        </div>

        <h2>{lang === 'hi' ? '1. रोगी अपॉइंटमेंट और अस्पताल सेवा रद्दीकरण' : '1. Patient Appointments & Hospital Services'}</h2>
        <p>
          {lang === 'hi'
            ? 'रोगी पोर्टल के माध्यम से बुक किए गए अपॉइंटमेंट अस्पताल द्वारा निर्धारित रद्दीकरण कटऑफ समय के भीतर रद्द किए जा सकते हैं। लैब टेस्ट, फार्मेसी बिल और एडमिशन डिपॉजिट से संबंधित रद्दीकरण व रिफंड पात्रता संबंधित अस्पताल के नियमों के अनुसार निर्धारित होती है।'
            : 'Appointments booked through the Patient Portal may be cancelled within the cancellation window configured by the participating hospital. Eligibility for cancelling laboratory bookings, pharmacy bills, or admission deposits is governed by the respective hospital’s billing rules.'}
        </p>

        <h2>{lang === 'hi' ? '2. रिफंड प्रक्रिया और सहायता' : '2. Refund Processing & Support'}</h2>
        <ul>
          <li>{lang === 'hi' ? 'स्वीकृत रिफंड मूल भुगतान माध्यम (कार्ड/यूपीआई/नेटबैंकिंग) में भुगतान गेटवे के माध्यम से वापस किए जाते हैं।' : 'Approved refunds are credited back to the original payment method through the configured payment gateway.'}</li>
          <li>{lang === 'hi' ? 'डुप्लीकेट भुगतान या गेटवे विसंगतियों की जांच अस्पताल के अकाउंट्स विभाग द्वारा लेजर रिकॉर्ड के आधार पर की जाती है।' : 'Duplicate captures or payment discrepancies are reviewed and reconciled by the hospital’s Accounts department using server-side payment and ledger records.'}</li>
          <li>{lang === 'hi' ? 'बैंक निपटान समय-सीमा भुगतान गेटवे और जारीकर्ता बैंक की प्रक्रिया पर निर्भर करती है। सहायता के लिए support@digiskyit.com या +91 9119115813 पर संपर्क करें।' : 'Actual settlement timing depends on the payment gateway and issuing bank processing. For platform payment support, contact support@digiskyit.com or +91 9119115813.'}</li>
        </ul>
      </article>
    </div>
  )
}

function ContactPage({ lang }) {
  return (
    <div className="pub-container">
      <article className="pub-doc">
        <h1>{lang === 'hi' ? 'संपर्क और सहायता (Contact & Support)' : 'Contact and Support'}</h1>
        <p className="pub-doc-meta">
          {lang === 'hi' ? 'तकनीकी सहायता, गोपनीयता पूछताछ और अस्पताल मार्गदर्शन' : 'Technical support, privacy inquiries, and hospital guidance'}
        </p>

        <div className="pub-grid-2">
          <div className="pub-card">
            <div className="pub-card-icon"><Mail size={20} /></div>
            <h3>{lang === 'hi' ? 'प्लेटफॉर्म तकनीकी व गोपनीयता सहायता' : 'Platform Technical & Privacy Support'}</h3>
            <p>
              <strong>{lang === 'hi' ? 'व्यावसायिक संरचना: ' : 'Business Structure: '}</strong>
              {lang === 'hi' ? 'एकल स्वामित्व (Sole Proprietorship) — Deepak Dixit' : 'Sole Proprietorship — Proprietor: Deepak Dixit'}
              <br />
              <strong>GSTIN: </strong>08BZHPD6066J1Z4
              <br />
              <strong>{lang === 'hi' ? 'आधिकारिक व गोपनीयता ईमेल: ' : 'Official & Privacy Email: '}</strong>
              <a href="mailto:info@digiskyit.com">info@digiskyit.com</a>
              <br />
              <strong>{lang === 'hi' ? 'ग्राहक सहायता ईमेल: ' : 'Customer Support Email: '}</strong>
              <a href="mailto:support@digiskyit.com">support@digiskyit.com</a>
              <br />
              <strong>{lang === 'hi' ? 'फोन: ' : 'Business Phone: '}</strong>
              <a href="tel:+919119115813">+91 9119115813</a>
              <br />
              <strong>{lang === 'hi' ? 'पत्राचार पता: ' : 'Correspondence Address: '}</strong>
              {lang === 'hi'
                ? '23, प्रथम तल, गजानंद क्लॉथ्स मार्केट, श्योपुर रोड, प्रताप नगर, जयपुर, राजस्थान – 302033, भारत'
                : '23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India'}
            </p>
          </div>

          <div className="pub-card">
            <div className="pub-card-icon blue"><Stethoscope size={20} /></div>
            <h3>{lang === 'hi' ? 'रोगी चिकित्सा व बिलिंग सहायता' : 'Patient Medical & Billing Inquiries'}</h3>
            <p>
              {lang === 'hi'
                ? 'अपॉइंटमेंट, लैब रिपोर्ट, प्रिस्क्रिप्शन या अस्पताल बिलिंग के लिए कृपया सीधे अपने संबंधित अस्पताल के हेल्पडेस्क से संपर्क करें (अस्पताल QR पोर्टल पर प्रदर्शित)।'
                : 'For appointments, lab reports, prescriptions, admission deposits, or hospital billing, please contact your treating hospital’s helpdesk directly as shown on your hospital QR portal.'}
            </p>
          </div>
        </div>
      </article>
    </div>
  )
}

function AboutPage({ lang }) {
  return (
    <div className="pub-container">
      <article className="pub-doc">
        <h1>{lang === 'hi' ? 'Careflow HMS के बारे में' : 'About Careflow HMS'}</h1>
        <p className="pub-doc-meta">
          {lang === 'hi' ? 'आधुनिक अस्पतालों के लिए सरल, सुरक्षित और भूमिका-केंद्रित सॉफ्टवेयर' : 'Simple, secure, role-focused software for modern hospitals'}
        </p>

        <h2>{lang === 'hi' ? 'हमारा उद्देश्य और व्यावसायिक विवरण' : 'Our Focus & Business Identity'}</h2>
        <p>
          {lang === 'hi'
            ? 'Careflow HMS एक एकल स्वामित्व (Sole Proprietorship) व्यवसाय के अंतर्गत Deepak Dixit (GSTIN: 08BZHPD6066J1Z4, जयपुर, राजस्थान, भारत) द्वारा संचालित है। सटीक पंजीकृत व्यापार नाम की पुष्टि GST प्रमाणपत्र से की जानी शेष है। Careflow HMS को अस्पताल कर्मचारियों के दैनिक कार्य को सरल बनाने के लिए डिज़ाइन किया गया है — पंजीकरण और टोकन कतार से लेकर डॉक्टर परामर्श, लैब रिपोर्ट, फार्मेसी डिस्पेंसिंग, वार्ड व नर्सिंग देखभाल, डिस्चार्ज और लेखा मिलान तक।'
            : 'Careflow HMS is operated as a Sole Proprietorship by Deepak Dixit (GSTIN: 08BZHPD6066J1Z4, Jaipur, Rajasthan, India; exact registered trade name pending confirmation against the GST registration certificate). Careflow HMS is built to make daily hospital operations clear and reliable for clinical and administrative teams — from patient registration and OPD tokens to doctor consultations, laboratory reporting, pharmacy dispensing, inpatient nursing, discharge, and financial reconciliation.'}
        </p>

        <div className="pub-grid-2" style={{ marginTop: 20 }}>
          <div className="pub-card">
            <div className="pub-card-icon"><Building2 size={20} /></div>
            <h3>{lang === 'hi' ? 'मल्टी-हॉस्पिटल आइसोलेशन' : 'Multi-Hospital Tenant Isolation'}</h3>
            <p>
              {lang === 'hi'
                ? 'प्रत्येक अस्पताल का डेटा, स्टाफ, डॉक्टर, विभाग, ब्रांडिंग और QR पोर्टल पूरी तरह अलग रहता है।'
                : 'Each hospital operates with isolated patient records, staff directories, branding, module settings, and QR portals.'}
            </p>
          </div>
          <div className="pub-card">
            <div className="pub-card-icon blue"><Lock size={20} /></div>
            <h3>{lang === 'hi' ? 'सुरक्षा और ऑडिटेबिलिटी' : 'Security & Auditability'}</h3>
            <p>
              {lang === 'hi'
                ? 'भूमिका-आधारित अनुमतियां, अपरिवर्तनीय वित्तीय लेजर और संवेदनशील डेटा रेडैक्शन के साथ ऑडिट लॉग।'
                : 'Backend-enforced RBAC permissions, append-only financial ledger adjustments, and audit logs with secret/PHI redaction.'}
            </p>
          </div>
        </div>
      </article>
    </div>
  )
}

function ServicesPage({ lang }) {
  const cards = FEATURES[lang]
  return (
    <div className="pub-container">
      <div className="pub-section-head">
        <h1>{lang === 'hi' ? 'उपलब्ध सेवाएं और मूल्य निर्धारण' : 'Available Services and Applicable Pricing'}</h1>
        <p>
          {lang === 'hi'
            ? 'Careflow HMS के सभी मुख्य अस्पताल मॉड्यूल और रोगी/अस्पताल बिलिंग संरचना का पारदर्शी विवरण।'
            : 'Overview of Careflow HMS software modules and how hospital patient charges and platform pricing apply.'}
        </p>
      </div>

      <div className="pub-grid-3" style={{ marginBottom: 28 }}>
        {cards.map(({ icon: Icon, title, desc, blue }) => (
          <article className="pub-card" key={title}>
            <div className={`pub-card-icon ${blue ? 'blue' : ''}`}><Icon size={20} /></div>
            <h3>{title}</h3>
            <p>{desc}</p>
          </article>
        ))}
      </div>

      <div className="pub-grid-2">
        <article className="pub-card">
          <div className="pub-card-icon"><FileText size={20} /></div>
          <h3>{lang === 'hi' ? 'अस्पताल रोगी सेवा शुल्क' : 'Hospital Patient Service Charges'}</h3>
          <p>
            {lang === 'hi'
              ? 'डॉक्टर परामर्श शुल्क, लैब टेस्ट शुल्क, फार्मेसी मूल्य, वार्ड/बेड दैनिक शुल्क और रीविज़िट शुल्क प्रत्येक अस्पताल द्वारा स्वतंत्र रूप से निर्धारित किए जाते हैं और भुगतान से पहले INR में स्पष्ट रूप से दिखाए जाते हैं।'
              : 'Consultation fees, diagnostic test prices, pharmacy bills, ward/bed daily charges, and revisit fees are set independently by each participating hospital and displayed transparently in INR before payment.'}
          </p>
        </article>
        <article className="pub-card">
          <div className="pub-card-icon blue"><Building2 size={20} /></div>
          <h3>{lang === 'hi' ? 'Careflow HMS सॉफ्टवेयर प्लान' : 'Careflow HMS Platform Licensing'}</h3>
          <p>
            {lang === 'hi'
              ? 'अस्पताल ऑनबोर्डिंग और सॉफ्टवेयर लाइसेंसिंग शर्तें वर्तमान में प्रकाशित नहीं की गई हैं। व्यावसायिक पूछताछ के लिए info@digiskyit.com या +91 9119115813 पर संपर्क करें।'
              : 'Commercial hospital onboarding and software licensing plans are not published on this staging deployment. For licensing inquiries, contact info@digiskyit.com or +91 9119115813.'}
          </p>
        </article>
      </div>
    </div>
  )
}

