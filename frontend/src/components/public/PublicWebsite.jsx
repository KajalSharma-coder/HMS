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
      desc: 'Hospital-specific QR entry for patient registration, OTP login via verified email, My Care records, and online payments.',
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
      desc: 'पेशेंट पंजीकरण, सत्यापित ईमेल ओटीपी लॉगिन, माय केयर रिकॉर्ड और ऑनलाइन भुगतान के लिए अस्पताल-विशिष्ट QR पोर्टल।',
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
          <span>© {YEAR} Careflow HMS. {lang === 'hi' ? 'सर्वाधिकार सुरक्षित।' : 'All rights reserved.'}</span>
          <span>
            {lang === 'hi'
              ? 'नोट: प्रकाशन से पहले कानूनी इकाई और संपर्क विवरण की पुष्टि आवश्यक है।'
              : 'Notice: Legal entity registration and official contact details require owner confirmation before commercial publication.'}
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
                    ? 'पेशेंट पोर्टल के लिए हैश्ड ईमेल OTP सत्यापन (Gmail API gmail.send के माध्यम से)।'
                    : 'Hashed, time-limited email OTP verification for Patient Portal access via Gmail API (gmail.send).'}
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

function OwnerConfirmationBanner({ lang, items }) {
  return (
    <div className="pub-notice" role="note">
      <strong>{lang === 'hi' ? 'प्रकाशन से पहले स्वामी पुष्टि आवश्यक (Owner Confirmation Required): ' : 'Owner Confirmation Required Before Publication: '}</strong>
      {items}
    </div>
  )
}

function PrivacyPolicyPage({ lang }) {
  return (
    <div className="pub-container">
      <article className="pub-doc">
        <h1>{lang === 'hi' ? 'गोपनीयता नीति (Privacy Policy)' : 'Privacy Policy'}</h1>
        <p className="pub-doc-meta">
          {lang === 'hi'
            ? 'Careflow HMS सॉफ्टवेयर प्लेटफॉर्म पर लागू • प्रभावी तिथि: दिसंबर 2026'
            : 'Applies to Careflow HMS software platform • Effective Date: December 2026'}
        </p>

        <OwnerConfirmationBanner
          lang={lang}
          items={
            lang === 'hi'
              ? 'कानूनी इकाई का नाम, पंजीकृत कार्यालय का पता, आधिकारिक गोपनीयता/सपोर्ट ईमेल और डेटा प्रतिधारण अवधि को व्यावसायिक प्रकाशन से पहले प्लेटफॉर्म स्वामी द्वारा भरा जाना चाहिए।'
              : 'Legal entity name, registered office address, official privacy/DPO email, and jurisdiction-specific retention periods must be confirmed by the platform owner prior to commercial launch.'
          }
        />

        <h2>{lang === 'hi' ? '1. प्लेटफॉर्म और डेटा भूमिकाएं' : '1. Platform Role & Scope'}</h2>
        <p>
          {lang === 'hi'
            ? 'Careflow HMS अस्पतालों और क्लिनिकों के लिए एक मल्टी-टेनेंट हॉस्पिटल मैनेजमेंट सॉफ्टवेयर प्लेटफॉर्म है। प्रत्येक सहभागी अस्पताल अपने रोगियों के चिकित्सा और बिलिंग रिकॉर्ड का प्राथमिक डेटा नियंत्रक है, जबकि Careflow HMS अधिकृत सॉफ्टवेयर संचालन, प्रमाणीकरण और सूचना वितरण प्रदान करता है।'
            : 'Careflow HMS is a multi-tenant hospital management software platform. Each participating hospital acts as the primary controller of its patient clinical and billing records, while Careflow HMS provides the software infrastructure, authentication, and authorized notification delivery.'}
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
            <strong>{lang === 'hi' ? 'अनुरोधित अनुमति (Scope): ' : 'Requested Scope: '}</strong>
            <code>https://www.googleapis.com/auth/gmail.send</code> {lang === 'hi' ? 'केवल।' : 'only.'}
          </li>
          <li>
            <strong>{lang === 'hi' ? 'उपयोग का उद्देश्य: ' : 'Purpose of Use: '}</strong>
            {lang === 'hi'
              ? 'अधिकृत रोगी पोर्टल लॉगिन/पंजीकरण OTP और अस्पताल-अनुमोदित लेन-देन संबंधी सूचनाएं (जैसे अपॉइंटमेंट पुष्टि, लैब रिपोर्ट उपलब्धता, भुगतान रसीद लिंक और स्टाफ सक्रियण निर्देश) भेजने के लिए।'
              : 'Used solely to send patient verification one-time passcodes (OTPs) and authorized hospital transactional notifications (such as appointment confirmations, lab report availability alerts, payment receipts, and staff activation notices) from the configured sender account.'}
          </li>
          <li>
            <strong>{lang === 'hi' ? 'हम क्या नहीं करते: ' : 'What We Do Not Access or Do: '}</strong>
            {lang === 'hi'
              ? 'Careflow HMS आपके Gmail इनबॉक्स के ईमेल, ड्राफ्ट, संपर्क या अटैचमेंट को पढ़ता, खोजता, संशोधित या हटाता नहीं है। Google डेटा का उपयोग विज्ञापन, प्रोफाइलिंग या AI/ML प्रशिक्षण के लिए नहीं किया जाता है और न ही इसे किसी तीसरे पक्ष को बेचा जाता है।'
              : 'Careflow HMS does not read, search, index, modify, or delete any Gmail inbox messages, drafts, or contacts. Google user data is never used for advertising, profiling, or AI/ML model training, and is never sold or shared with third parties except as strictly required for Google API transport.'}
          </li>
          <li>
            <strong>{lang === 'hi' ? 'भंडारण और निरस्तीकरण (Storage & Deletion): ' : 'Storage, Revocation & Deletion: '}</strong>
            {lang === 'hi'
              ? 'OAuth क्रेडेंशियल (client ID, client secret, refresh token) केवल एन्क्रिप्टेड सर्वर एनवायरनमेंट वेरिएबल में संग्रहीत होते हैं और ब्राउज़र या लॉग में कभी उजागर नहीं होते। आप अपने Google खाते की सुरक्षा सेटिंग्स से कभी भी एक्सेस रद्द कर सकते हैं।'
              : 'OAuth credentials (client ID, client secret, refresh token) are stored strictly in protected server-side environment configuration and are never exposed to client browsers or diagnostic logs. Access may be revoked at any time from Google Account permissions and by removing server credentials.'}
          </li>
        </ul>

        <h2>{lang === 'hi' ? '3. हम कौन-सा डेटा एकत्र करते हैं' : '3. Information Collected in Hospital Operations'}</h2>
        <ul>
          <li>{lang === 'hi' ? 'रोगी पहचान व संपर्क विवरण (नाम, सत्यापित ईमेल, मोबाइल नंबर, जन्मतिथि/आयु, लिंग, अस्पताल द्वारा जारी Patient ID)।' : 'Patient identity and contact details (name, verified email address, mobile number, date of birth/age, gender, hospital-issued Patient ID).'}</li>
          <li>{lang === 'hi' ? 'क्लिनिकल व परिचालन रिकॉर्ड (अपॉइंटमेंट, वाइटल्स, प्रिस्क्रिप्शन, लैब टेस्ट बुकिंग/रिपोर्ट, एडमिशन/डिस्चार्ज विवरण)।' : 'Clinical and operational records (appointments, vitals, prescriptions, diagnostic test orders and verified reports, admission and discharge records).'}</li>
          <li>{lang === 'hi' ? 'बिलिंग और भुगतान मेटाडेटा (सर्वर-गणित राशि, इनवॉइस नंबर, गेटवे ऑर्डर/पेमेंट आईडी; हम पूरा कार्ड नंबर या UPI पिन संग्रहीत नहीं करते)।' : 'Billing and payment metadata (server-calculated INR amounts, invoice numbers, gateway order/payment IDs; Careflow does not store full card numbers or UPI PINs).'}</li>
          <li>{lang === 'hi' ? 'स्टाफ खाता विवरण (कर्मचारी आईडी, नाम, ईमेल, भूमिका/अनुमतियां, और हैश्ड पासवर्ड)।' : 'Hospital staff account records (employee ID, name, email, role/permissions, and salted cryptographic password hashes).'}</li>
        </ul>

        <h2>{lang === 'hi' ? '4. तृतीय-पक्ष सेवा प्रदाता (Third-Party Service Providers)' : '4. Third-Party Service Providers & Data Sharing'}</h2>
        <p>
          {lang === 'hi'
            ? 'डेटा प्रत्येक अस्पताल के लिए पृथक रहता है और केवल अधिकृत स्टाफ को भूमिका-आधारित अनुमतियों (RBAC) के अनुसार उपलब्ध होता है। हम डेटा बेचते नहीं हैं। प्लेटफॉर्म संचालन के लिए सीमित बुनियादी ढांचा प्रदाताओं का उपयोग किया जाता है:'
            : 'Data is strictly isolated per hospital tenant and accessed only by authorized staff via backend-enforced RBAC permissions. Careflow HMS never sells personal or medical data. Infrastructure providers used solely to operate the platform include:'}
        </p>
        <ul>
          <li><strong>MongoDB Atlas:</strong> {lang === 'hi' ? 'टेनेंट-स्कोप्ड एन्क्रिप्टेड क्लाउड डेटाबेस संग्रहण।' : 'Encrypted cloud database storage with strict hospital tenant isolation.'}</li>
          <li><strong>Google Gmail API:</strong> {lang === 'hi' ? 'केवल gmail.send अनुमति के माध्यम से OTP और लेन-देन ईमेल वितरण।' : 'Transactional email and OTP delivery solely via the gmail.send scope.'}</li>
          <li><strong>Razorpay:</strong> {lang === 'hi' ? 'अस्पताल द्वारा सक्षम होने पर ऑनलाइन भुगतान चेकआउट और सत्यापन।' : 'Online payment checkout and signature verification when enabled by a hospital.'}</li>
          <li><strong>{lang === 'hi' ? 'क्लाउड होस्टिंग व वेब पुश:' : 'Cloud Hosting & Web Push:'}</strong> {lang === 'hi' ? 'एप्लिकेशन होस्टिंग और वैकल्पिक ब्राउज़र पुश सूचनाएं।' : 'Application hosting and browser push endpoints for users who explicitly opt in.'}</li>
        </ul>

        <h2>{lang === 'hi' ? '5. प्रतिधारण, विलोपन, अधिकार और OAuth निरस्तीकरण' : '5. Retention, Deletion, Privacy Rights & OAuth Revocation'}</h2>
        <ul>
          <li>{lang === 'hi' ? 'प्रतिधारण: क्लिनिकल व वित्तीय रिकॉर्ड अस्पताल और लागू कानून के अनुसार सुरक्षित रखे जाते हैं [स्वामी पुष्टि आवश्यक: सटीक अवधि]।' : 'Retention: Clinical and financial records are retained per hospital policy and applicable healthcare record laws [Owner Confirmation Required: specific jurisdiction schedule].'}</li>
          <li>{lang === 'hi' ? 'अधिकार और विलोपन: उपयोगकर्ता अपने संबंधित अस्पताल प्रशासन या आधिकारिक गोपनीयता संपर्क के माध्यम से रिकॉर्ड देखने, सुधारने या हटाने का अनुरोध कर सकते हैं।' : 'User Privacy Rights & Deletion: Users may request access, correction, or deletion of personal information via their treating hospital administrator or our privacy support contact.'}</li>
          <li>{lang === 'hi' ? 'Google OAuth निरस्तीकरण: खाता स्वामी https://myaccount.google.com/permissions से किसी भी समय Gmail भेजने की अनुमति रद्द कर सकते हैं और सर्वर क्रेडेंशियल हटा सकते हैं।' : 'Google OAuth Revocation: An authorized account owner can revoke Gmail send access at any time via https://myaccount.google.com/permissions and remove server credentials.'}</li>
        </ul>

        <h2>{lang === 'hi' ? '6. सुरक्षा उपाय और गोपनीयता संपर्क' : '6. Security Safeguards & Privacy Support Contact'}</h2>
        <p>
          {lang === 'hi'
            ? 'सुरक्षा उपायों में TLS एन्क्रिप्शन, bcrypt पासवर्ड हैशिंग, हैश्ड व समय-सीमित OTP, HTTP-only सत्र कुकीज़, CSRF जांच, ऑडिट लॉग रेडैक्शन और संवेदनशील API डेटा को कैश न करने वाला PWA सर्विस वर्कर शामिल है। गोपनीयता सहायता संपर्क: [स्वामी पुष्टि आवश्यक: आधिकारिक गोपनीयता ईमेल और पता]।'
            : 'Security safeguards include TLS in transit, bcrypt password hashing, hashed time-limited rate-limited OTPs, HTTP-only session cookies, CSRF origin validation, backend RBAC enforcement, PHI/secret redaction in audit logs, and exclusion of authenticated/clinical API responses from PWA offline caches. Privacy support contact: [Owner Confirmation Required: Official Privacy / Support Email & Address].'}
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
          {lang === 'hi' ? 'Careflow HMS प्लेटफॉर्म उपयोग की शर्तें' : 'Terms governing use of the Careflow HMS platform'}
        </p>

        <OwnerConfirmationBanner
          lang={lang}
          items={
            lang === 'hi'
              ? 'सटीक कानूनी इकाई का नाम और लागू न्यायालय क्षेत्राधिकार प्रकाशन से पहले स्वामी द्वारा पुष्ट किया जाना चाहिए।'
              : 'Exact legal entity name and governing law jurisdiction must be confirmed by the owner before commercial publication.'
          }
        />

        <h2>{lang === 'hi' ? '1. सॉफ्टवेयर सेवा बनाम चिकित्सा सेवा' : '1. Software Platform vs. Medical Services'}</h2>
        <p>
          {lang === 'hi'
            ? 'Careflow HMS केवल एक अस्पताल प्रबंधन और डिजिटल समन्वय सॉफ्टवेयर प्लेटफॉर्म प्रदान करता है। Careflow HMS चिकित्सा सलाह, निदान या उपचार प्रदान नहीं करता है। सभी क्लिनिकल निर्णय, परामर्श, लैब परीक्षण, दवा वितरण और उपचार संबंधित अस्पतालों और पंजीकृत चिकित्सकों की एकमात्र जिम्मेदारी हैं।'
            : 'Careflow HMS provides hospital management and digital coordination software only. Careflow HMS does not practice medicine or provide medical advice, diagnosis, or treatment. All clinical decisions, consultations, laboratory interpretations, prescriptions, and hospital care are provided independently by participating hospitals and licensed clinicians.'}
        </p>

        <h2>{lang === 'hi' ? '2. अधिकृत उपयोग और खाता सुरक्षा' : '2. Authorized Accounts & Acceptable Use'}</h2>
        <ul>
          <li>{lang === 'hi' ? 'अस्पताल कर्मचारी खाते संबंधित अस्पताल व्यवस्थापक द्वारा भूमिका-आधारित अनुमतियों के साथ जारी किए जाते हैं।' : 'Staff accounts are provisioned by authorized hospital administrators with role-based permissions.'}</li>
          <li>{lang === 'hi' ? 'रोगी QR पोर्टल एक्सेस के लिए सत्यापित ईमेल OTP आवश्यक है। उपयोगकर्ताओं को क्रेडेंशियल या OTP साझा नहीं करने चाहिए।' : 'Patient QR Portal access requires verified email OTP authentication. Users must keep credentials and OTP codes confidential.'}</li>
          <li>{lang === 'hi' ? 'अनधिकृत एक्सेस प्रयास, डेटा स्क्रैपिंग या अन्य अस्पताल के डेटा तक पहुंचने का प्रयास सख्त वर्जित है।' : 'Unauthorized access attempts, automated scraping, or attempts to bypass tenant isolation are prohibited.'}</li>
        </ul>

        <h2>{lang === 'hi' ? '3. भुगतान और तृतीय-पक्ष सेवाएं' : '3. Payments & Third-Party Gateways'}</h2>
        <p>
          {lang === 'hi'
            ? 'ऑनलाइन रोगी भुगतान अस्पताल द्वारा कॉन्फ़िगर किए गए अधिकृत भुगतान गेटवे (जैसे Razorpay) के माध्यम से संसाधित होते हैं। शुल्क और कर संबंधित अस्पताल द्वारा निर्धारित किए जाते हैं।'
            : 'Online patient payments are processed via payment gateways configured by the participating hospital (such as Razorpay). Service fees and applicable charges are determined by the respective hospital.'}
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
          {lang === 'hi' ? 'अस्पताल सेवा भुगतान और प्लेटफॉर्म शर्तें' : 'Applies to hospital service payments processed via the portal'}
        </p>

        <OwnerConfirmationBanner
          lang={lang}
          items={
            lang === 'hi'
              ? 'मानक रिफंड प्रोसेसिंग समय-सीमा (जैसे 5–7 कार्यदिवस), गैर-वापसी योग्य शुल्क नियम और किसी भी SaaS सदस्यता रिफंड नियम की पुष्टि प्रकाशन से पहले स्वामी द्वारा की जानी चाहिए।'
              : 'Standard bank/gateway refund settlement timelines, any non-refundable fee rules, and commercial SaaS subscription refund terms must be confirmed by the owner before publication.'
          }
        />

        <h2>{lang === 'hi' ? '1. रोगी अपॉइंटमेंट और अस्पताल सेवा रद्दीकरण' : '1. Patient Appointments & Hospital Services'}</h2>
        <p>
          {lang === 'hi'
            ? 'रोगी पोर्टल के माध्यम से बुक किए गए अपॉइंटमेंट अस्पताल द्वारा निर्धारित रद्दीकरण कटऑफ समय के भीतर रद्द किए जा सकते हैं। लैब टेस्ट, फार्मेसी बिल और एडमिशन डिपॉजिट से संबंधित रद्दीकरण व रिफंड पात्रता संबंधित अस्पताल के नियमों के अनुसार निर्धारित होती है।'
            : 'Appointments booked through the Patient Portal may be cancelled within the cancellation window configured by the participating hospital. Eligibility for cancelling laboratory bookings, pharmacy bills, or admission deposits is governed by the respective hospital’s billing rules.'}
        </p>

        <h2>{lang === 'hi' ? '2. रिफंड प्रक्रिया और समय-सीमा' : '2. Refund Processing'}</h2>
        <ul>
          <li>{lang === 'hi' ? 'स्वीकृत रिफंड मूल भुगतान माध्यम (कार्ड/यूपीआई/नेटबैंकिंग) में भुगतान गेटवे के माध्यम से वापस किए जाते हैं।' : 'Approved refunds are credited back to the original payment method through the configured payment gateway.'}</li>
          <li>{lang === 'hi' ? 'डुप्लीकेट भुगतान या गेटवे विसंगतियों की जांच अस्पताल के अकाउंट्स विभाग द्वारा लेजर रिकॉर्ड के आधार पर की जाती है।' : 'Duplicate captures or payment discrepancies are reviewed and reconciled by the hospital’s Accounts department using server-side payment and ledger records.'}</li>
          <li>{lang === 'hi' ? 'बैंक निपटान समय-सीमा: [स्वामी पुष्टि आवश्यक — सामान्यतः भुगतान गेटवे और जारीकर्ता बैंक पर निर्भर]।' : 'Settlement timeline: [Owner Confirmation Required — subject to payment gateway and issuing bank processing].'}</li>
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

        <OwnerConfirmationBanner
          lang={lang}
          items={
            lang === 'hi'
              ? 'लाइव प्रकाशन से पहले वास्तविक आधिकारिक सपोर्ट ईमेल, फोन नंबर, पंजीकृत व्यावसायिक पता और कार्य समय यहां अपडेट करें।'
              : 'Replace the bracketed owner-confirmation placeholders below with your verified official support email, phone number, registered address, and support hours before publishing.'
          }
        />

        <div className="pub-grid-2">
          <div className="pub-card">
            <div className="pub-card-icon"><Mail size={20} /></div>
            <h3>{lang === 'hi' ? 'प्लेटफॉर्म तकनीकी व गोपनीयता सहायता' : 'Platform Technical & Privacy Support'}</h3>
            <p>
              <strong>{lang === 'hi' ? 'आधिकारिक ईमेल: ' : 'Official Support Email: '}</strong>
              [Owner Confirmation Required]
              <br />
              <strong>{lang === 'hi' ? 'सपोर्ट फोन: ' : 'Support Phone: '}</strong>
              [Owner Confirmation Required]
              <br />
              <strong>{lang === 'hi' ? 'पंजीकृत पता: ' : 'Registered Address: '}</strong>
              [Owner Confirmation Required]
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

        <OwnerConfirmationBanner
          lang={lang}
          items={
            lang === 'hi'
              ? 'कंपनी पंजीकरण विवरण (जैसे CIN/MSME/GSTIN यदि लागू हो) और संस्थापक विवरण स्वामी द्वारा पुष्ट किए जाने चाहिए।'
              : 'Business registration details (such as legal entity registration or tax identifiers, if applicable) require owner confirmation before commercial publication.'
          }
        />

        <h2>{lang === 'hi' ? 'हमारा उद्देश्य' : 'Our Focus'}</h2>
        <p>
          {lang === 'hi'
            ? 'Careflow HMS को अस्पताल कर्मचारियों के दैनिक कार्य को सरल बनाने के लिए डिज़ाइन किया गया है — पंजीकरण और टोकन कतार से लेकर डॉक्टर परामर्श, लैब रिपोर्ट, फार्मेसी डिस्पेंसिंग, वार्ड व नर्सिंग देखभाल, डिस्चार्ज और लेखा मिलान तक।'
            : 'Careflow HMS is built to make daily hospital operations clear and reliable for clinical and administrative teams — from patient registration and OPD tokens to doctor consultations, laboratory reporting, pharmacy dispensing, inpatient nursing, discharge, and financial reconciliation.'}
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

      <OwnerConfirmationBanner
        lang={lang}
        items={
          lang === 'hi'
            ? 'यदि Careflow HMS अस्पताल ग्राहकों से वाणिज्यिक SaaS शुल्क लेता है, तो प्रकाशन से पहले स्वीकृत प्लान मूल्य और कर विवरण यहां जोड़ें।'
            : 'Published SaaS subscription plans, onboarding fees, and applicable tax details for hospital customers must be confirmed by the owner before commercial publication.'
        }
      />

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
              ? 'अस्पताल ऑनबोर्डिंग और सॉफ्टवेयर लाइसेंसिंग शर्तें: [स्वामी पुष्टि आवश्यक — वाणिज्यिक मूल्य निर्धारण अभी प्रकाशित नहीं किया गया है]।'
              : 'Hospital onboarding and software licensing terms: [Owner Confirmation Required — commercial subscription tiers and pricing are not yet published].'}
          </p>
        </article>
      </div>
    </div>
  )
}

