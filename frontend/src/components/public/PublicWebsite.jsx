import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import CareflowAiAssistant from '../common/CareflowAiAssistant'
import {
  Activity,
  ArrowRight,
  BedDouble,
  Briefcase,
  Building2,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CreditCard,
  FileText,
  Languages,
  Lock,
  Mail,
  Menu,
  Package,
  Pause,
  Pill,
  Play,
  QrCode,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  Users,
  X,
} from 'lucide-react'
import api from '../../services/api'
import { useAuth } from '../../hooks/useAuth'
import { useCustomization } from '../../customization/useCustomization'
import './PublicWebsite.css'

const HospitalOnboardingWizard = lazy(() => import('./HospitalOnboardingWizard'))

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

const DEFAULT_INQUIRY_FORM = {
  hospitalName: '',
  contactName: '',
  email: '',
  phone: '',
  city: '',
  estimatedDoctors: 15,
  estimatedBeds: 50,
  selectedPlan: 'Custom Enterprise',
  preferredBillingCycle: 'monthly',
  preferredLicensingModel: 'custom_enterprise',
  sourceSection: 'website',
  requirements: '',
  website: '',
}

export default function PublicWebsite({ page = 'home' }) {
  const { isAuthenticated } = useAuth()
  const { config, setLanguage } = useCustomization()
  const lang = config?.language === 'hi' ? 'hi' : 'en'
  const nav = NAV_LABELS[lang]
  const [menuOpen, setMenuOpen] = useState(false)
  const [inquiryOpen, setInquiryOpen] = useState(false)
  const [inquirySent, setInquirySent] = useState('')
  const [inquiryError, setInquiryError] = useState('')
  const [inquiryBusy, setInquiryBusy] = useState(false)
  const [inquiryForm, setInquiryForm] = useState(DEFAULT_INQUIRY_FORM)

  const openSalesEnquiry = (preset = {}) => {
    setInquirySent('')
    setInquiryError('')
    setInquiryForm({
      ...DEFAULT_INQUIRY_FORM,
      ...preset,
      website: '',
    })
    setInquiryOpen(true)
  }

  const submitInquiry = async (e) => {
    e.preventDefault()
    if (inquiryBusy) return
    setInquiryBusy(true)
    setInquiryError('')
    try {
      const res = await api.post('/public/saas/inquiries', {
        ...inquiryForm,
        language: lang,
      })
      setInquirySent(res.data?.data?.inquiryNumber || 'Submitted')
    } catch (err) {
      setInquirySent('')
      setInquiryError(
        err?.response?.data?.message ||
          (lang === 'hi'
            ? 'पूछताछ सबमिट नहीं हो सकी। कृपया सभी आवश्यक विवरण जांचें।'
            : 'Could not submit enquiry. Please check all required fields and try again.'),
      )
    } finally {
      setInquiryBusy(false)
    }
  }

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
            <Link to={isAuthenticated ? '/dashboard' : '/login'} className="pub-nav-login" onClick={() => setMenuOpen(false)}>
              {isAuthenticated ? nav.dashboard : nav.login}
            </Link>
          </nav>

          <div className="pub-header-actions">
            <button type="button" className="pub-lang-btn" onClick={toggleLanguage} title="Switch language">
              <Languages size={14} />
              <span>{lang === 'hi' ? 'EN' : 'हिन्दी'}</span>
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
        {page === 'home' && <HomePage lang={lang} nav={nav} isAuthenticated={isAuthenticated} onOpenEnquiry={openSalesEnquiry} />}
        {page === 'privacy' && <PrivacyPolicyPage lang={lang} />}
        {page === 'terms' && <TermsOfServicePage lang={lang} />}
        {page === 'refund' && <RefundPolicyPage lang={lang} />}
        {page === 'contact' && <ContactPage lang={lang} onOpenEnquiry={openSalesEnquiry} />}
        {page === 'about' && <AboutPage lang={lang} />}
        {page === 'services' && <ServicesPage lang={lang} onOpenEnquiry={openSalesEnquiry} />}
        {page === 'onboarding' && (
          <Suspense fallback={<div className="pub-container" style={{ padding: '48px 20px' }}>Loading registration wizard...</div>}>
            <HospitalOnboardingWizard />
          </Suspense>
        )}
      </main>

      <footer className="pub-footer">
        <div className="pub-footer-inner">
          <div className="pub-footer-brand">
            <Link to="/" className="pub-brand">
              <span className="pub-brand-badge"><Activity size={18} /></span>
              <span>care<span className="pub-brand-sub">flow</span> HMS</span>
            </Link>
            <p>
              {lang === 'hi'
                ? 'अस्पताल संचालन, क्लिनिकल वर्कफ़्लो और QR पेशेंट पोर्टल के लिए सॉफ्टवेयर प्लेटफॉर्म। चिकित्सा सेवाएं सहभागी अस्पतालों द्वारा स्वतंत्र रूप से प्रदान की जाती हैं।'
                : 'Hospital management software for clinical operations and QR patient portals. Medical services are delivered independently by participating hospitals.'}
            </p>
          </div>
          <div>
            <h3>{lang === 'hi' ? 'प्लेटफॉर्म' : 'Platform'}</h3>
            <ul className="pub-footer-links">
              <li><Link to="/">{nav.home}</Link></li>
              <li><Link to="/services">{nav.services}</Link></li>
              <li><Link to="/about">{nav.about}</Link></li>
              <li><Link to="/contact">{nav.contact}</Link></li>
            </ul>
          </div>
          <div>
            <h3>{lang === 'hi' ? 'पहुंच और सहायता' : 'Access & Support'}</h3>
            <ul className="pub-footer-links">
              <li><Link to="/login">{nav.login}</Link></li>
              <li><Link to="/#portal-access">{lang === 'hi' ? 'QR पेशेंट पोर्टल' : 'QR Patient Portal'}</Link></li>
              <li><a href="mailto:support@digiskyit.com">support@digiskyit.com</a></li>
              <li><a href="tel:+919119115813">+91 9119115813</a></li>
            </ul>
          </div>
          <div>
            <h3>{lang === 'hi' ? 'कानूनी और नीतियां' : 'Legal & Identity'}</h3>
            <ul className="pub-footer-links">
              <li><Link to="/privacy-policy">{nav.privacy}</Link></li>
              <li><Link to="/terms-of-service">{nav.terms}</Link></li>
              <li><Link to="/refund-policy">{nav.refund}</Link></li>
              <li><a href="mailto:info@digiskyit.com">info@digiskyit.com</a></li>
            </ul>
          </div>
        </div>
        <div className="pub-footer-bottom">
          <span>© {YEAR} Careflow HMS</span>
          <span>
            {lang === 'hi'
              ? '23, प्रथम तल, गजानंद क्लॉथ्स मार्केट, श्योपुर रोड, प्रताप नगर, जयपुर, राजस्थान – 302033, भारत'
              : '23, First Floor, Gajanand Clothes Market, Sheopur Road, Pratap Nagar, Jaipur, Rajasthan – 302033, India'}
          </span>
        </div>
      </footer>
      {inquiryOpen && (
        <div className="pub-inquiry-backdrop" role="dialog" aria-modal="true" aria-label={lang === 'hi' ? 'बिक्री और कोटेशन पूछताछ' : 'Request Quotation / Contact Sales'}>
          <div className="pub-inquiry-modal">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>{lang === 'hi' ? 'बिक्री टीम से संपर्क / कोटेशन अनुरोध' : 'Request Quotation / Contact Sales'}</h3>
              <button type="button" className="pub-btn-secondary" style={{ padding: '6px 10px' }} onClick={() => setInquiryOpen(false)} aria-label="Close"><X size={16} /></button>
            </div>
            {inquirySent ? (
              <div style={{ padding: '16px 0' }}>
                <p><strong>{lang === 'hi' ? `पूछताछ सफलतापूर्वक प्राप्त हुई (${inquirySent})` : `Enquiry Received (${inquirySent})`}</strong></p>
                <p>
                  {lang === 'hi'
                    ? 'DIGISKY की कमर्शियल टीम जल्द ही आपसे संपर्क करेगी। आपके ईमेल पर एक पुष्टिकरण संदेश भेजा गया है।'
                    : 'Our commercial team at DIGISKY has received your enquiry and will respond shortly. An acknowledgement email has been sent to your email address.'}
                </p>
                <button type="button" className="pub-btn-primary" onClick={() => setInquiryOpen(false)}>{lang === 'hi' ? 'पूर्ण' : 'Done'}</button>
              </div>
            ) : (
              <form onSubmit={submitInquiry} style={{ display: 'grid', gap: 12 }}>
                <div style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, overflow: 'hidden' }} aria-hidden="true">
                  <label>Website
                    <input tabIndex={-1} autoComplete="off" value={inquiryForm.website} onChange={(e) => setInquiryForm({ ...inquiryForm, website: e.target.value })} />
                  </label>
                </div>
                <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'अस्पताल / संगठन का नाम *' : 'Hospital / Organization Name *'}
                  <input className="onb-input" required value={inquiryForm.hospitalName} onChange={(e) => setInquiryForm({ ...inquiryForm, hospitalName: e.target.value })} />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'संपर्क व्यक्ति *' : 'Contact Person *'}
                    <input className="onb-input" required value={inquiryForm.contactName} onChange={(e) => setInquiryForm({ ...inquiryForm, contactName: e.target.value })} />
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'शहर / स्थान' : 'City / Location'}
                    <input className="onb-input" value={inquiryForm.city} onChange={(e) => setInquiryForm({ ...inquiryForm, city: e.target.value })} placeholder={lang === 'hi' ? 'जैसे जयपुर' : 'e.g., Jaipur'} />
                  </label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'ईमेल पता *' : 'Email *'}
                    <input className="onb-input" type="email" required value={inquiryForm.email} onChange={(e) => setInquiryForm({ ...inquiryForm, email: e.target.value })} />
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'मोबाइल / फोन *' : 'Mobile / Phone *'}
                    <input className="onb-input" required value={inquiryForm.phone} onChange={(e) => setInquiryForm({ ...inquiryForm, phone: e.target.value })} />
                  </label>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'चयनित प्लान' : 'Selected Plan'}
                    <input className="onb-input" value={inquiryForm.selectedPlan} onChange={(e) => setInquiryForm({ ...inquiryForm, selectedPlan: e.target.value })} />
                  </label>
                  <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'पसंदीदा बिलिंग चक्र' : 'Preferred Billing Cycle'}
                    <select className="onb-select" value={inquiryForm.preferredBillingCycle} onChange={(e) => setInquiryForm({ ...inquiryForm, preferredBillingCycle: e.target.value })}>
                      <option value="monthly">{lang === 'hi' ? 'मासिक (Monthly)' : 'Monthly'}</option>
                      <option value="quarterly">{lang === 'hi' ? 'त्रैमासिक (Quarterly)' : 'Quarterly'}</option>
                      <option value="yearly">{lang === 'hi' ? 'वार्षिक (Yearly)' : 'Yearly'}</option>
                      <option value="one_time">{lang === 'hi' ? 'एकमुश्त / लाइफटाइम' : 'One-Time / Lifetime'}</option>
                      <option value="custom">{lang === 'hi' ? 'कस्टम एंटरप्राइज' : 'Custom Enterprise'}</option>
                    </select>
                  </label>
                </div>
                <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'लाइसेंसिंग मॉडल' : 'Preferred Licensing Model'}
                  <select className="onb-select" value={inquiryForm.preferredLicensingModel} onChange={(e) => setInquiryForm({ ...inquiryForm, preferredLicensingModel: e.target.value })}>
                    <option value="lifetime_perpetual">Lifetime / Perpetual Software License</option>
                    <option value="custom_enterprise">Custom Enterprise Agreement</option>
                    <option value="fixed_term">Fixed-Term Custom License</option>
                    <option value="yearly_subscription">Yearly Subscription</option>
                    <option value="monthly_subscription">Monthly Subscription</option>
                  </select>
                </label>
                <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>{lang === 'hi' ? 'आवश्यकताएं / संदेश' : 'Requirements / Message'}
                  <input className="onb-input" value={inquiryForm.requirements} onChange={(e) => setInquiryForm({ ...inquiryForm, requirements: e.target.value })} placeholder={lang === 'hi' ? 'डॉक्टर, बेड, मॉड्यूल, होस्टिंग या AMC आवश्यकता...' : 'Doctors, beds, modules, hosting or AMC preference...'} />
                </label>
                {inquiryError && <p style={{ color: '#b91c1c', margin: 0, fontSize: 13 }}>{inquiryError}</p>}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                  <button type="button" className="pub-btn-secondary" onClick={() => setInquiryOpen(false)}>{lang === 'hi' ? 'रद्द करें' : 'Cancel'}</button>
                  <button type="submit" className="pub-btn-primary" disabled={inquiryBusy}>{inquiryBusy ? (lang === 'hi' ? 'भेजा जा रहा है...' : 'Submitting...') : (lang === 'hi' ? 'पूछताछ भेजें' : 'Submit Enquiry')}</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
      <CareflowAiAssistant language={lang} />
    </div>
  )
}

const HOME_MODULES = {
  en: [
    { icon: Users, title: 'Patient Management', desc: 'Unique hospital-scoped Patient IDs, search, demographics, and longitudinal clinical history.' },
    { icon: CalendarDays, title: 'Appointments', desc: 'Walk-in and scheduled bookings, OPD token queues, check-in, and revisit scheduling.', blue: true },
    { icon: ClipboardList, title: 'Laboratory', desc: 'Catalog test orders, sample tracking, barcode labels, verification, and PDF report publishing.' },
    { icon: BedDouble, title: 'Admissions & Discharge', desc: 'Ward and bed allocation, clinical clearances, progress tracking, and itemized discharge billing.', blue: true },
    { icon: Pill, title: 'Pharmacy', desc: 'Finalized doctor prescriptions linked to FEFO dispensing, returns, and pharmacy billing.' },
    { icon: Package, title: 'Inventory', desc: 'Medicine and general stock batches, low-stock alerts, suppliers, stock requests, and purchase orders.', blue: true },
    { icon: CreditCard, title: 'Accounts & Billing', desc: 'Server-calculated INR billing, invoices, Razorpay Test Mode checkout, and ledger auditability.' },
    { icon: UserCheck, title: 'HR & Duty Roster', desc: 'Employee onboarding, department staffing, weekly shift rosters, attendance, and leave approvals.', blue: true },
    { icon: Briefcase, title: 'My Workspace', desc: 'Staff check-in/out, personal shift schedule, attendance logs, leave requests, and assigned tasks.' },
    { icon: QrCode, title: 'Patient Portal', desc: 'Hospital QR entry for email OTP registration, password login, My Care records, and online payments.', blue: true },
  ],
  hi: [
    { icon: Users, title: 'रोगी प्रबंधन', desc: 'अद्वितीय अस्पताल-आधारित रोगी ID, खोज, विवरण और संपूर्ण क्लिनिकल इतिहास।' },
    { icon: CalendarDays, title: 'अपॉइंटमेंट और कतार', desc: 'वॉक-इन व शेड्यूल बुकिंग, OPD टोकन कतार, चेक-इन और रीविज़िट प्रबंधन।', blue: true },
    { icon: ClipboardList, title: 'प्रयोगशाला (लैब)', desc: 'कैटलॉग टेस्ट ऑर्डर, सैंपल ट्रैकिंग, रिपोर्ट सत्यापन और PDF रिपोर्ट प्रकाशन।' },
    { icon: BedDouble, title: 'भर्ती और डिस्चार्ज', desc: 'वार्ड व बेड आवंटन, क्लिनिकल स्वीकृति, प्रगति ट्रैकिंग और आइटमाइज्ड डिस्चार्ज बिलिंग।', blue: true },
    { icon: Pill, title: 'फार्मेसी', desc: 'डॉक्टर के फाइनल प्रिस्क्रिप्शन से जुड़ी FEFO डिस्पेंसिंग, रिटर्न और बिलिंग।' },
    { icon: Package, title: 'इन्वेंटरी', desc: 'दवा व सामान्य स्टॉक बैच, कम स्टॉक अलर्ट, सप्लायर और परचेज ऑर्डर।', blue: true },
    { icon: CreditCard, title: 'अकाउंट्स और बिलिंग', desc: 'सर्वर-सत्यापित INR बिलिंग, इनवॉइस, भुगतान गेटवे और लेजर ऑडिट।' },
    { icon: UserCheck, title: 'HR और ड्यूटी रोस्टर', desc: 'स्टाफ ऑनबोर्डिंग, विभाग आवंटन, साप्ताहिक शिफ्ट रोस्टर, उपस्थिति और अवकाश।' },
    { icon: Briefcase, title: 'माय वर्कस्पेस', desc: 'कर्मचारी चेक-इन/आउट, व्यक्तिगत शिफ्ट, उपस्थिति इतिहास और सौंपे गए कार्य।' },
    { icon: QrCode, title: 'पेशेंट पोर्टल', desc: 'ईमेल OTP पंजीकरण, पासवर्ड लॉगिन, माय केयर और ऑनलाइन भुगतान के लिए QR पोर्टल।', blue: true },
  ],
}

const PILLARS = {
  en: [
    {
      icon: Stethoscope,
      title: 'Clinical Management',
      desc: 'Patient profiles, structured OPD consultations, diagnostic lab orders, and inpatient nursing care.',
      wide: true,
    },
    {
      icon: Building2,
      title: 'Hospital Operations',
      desc: 'Appointments, token queues, FEFO pharmacy dispensing, inventory, HR duty rosters, and My Workspace.',
    },
    {
      icon: CreditCard,
      title: 'Financial Management',
      desc: 'Server-calculated INR billing, itemized discharge invoices, Razorpay Test Mode, and audit ledgers.',
    },
    {
      icon: QrCode,
      title: 'Connected Patient Experience',
      desc: 'Hospital QR entry with email OTP registration, password login, My Care reports, and online payments.',
      wide: true,
    },
  ],
  hi: [
    {
      icon: Stethoscope,
      title: 'क्लिनिकल प्रबंधन',
      desc: 'रोगी रिकॉर्ड, संरचित OPD परामर्श, लैब टेस्ट ऑर्डर और इनपेशेंट नर्सिंग देखभाल।',
      wide: true,
    },
    {
      icon: Building2,
      title: 'अस्पताल संचालन',
      desc: 'अपॉइंटमेंट, टोकन कतार, FEFO फार्मेसी, इन्वेंटरी, HR ड्यूटी रोस्टर और माय वर्कस्पेस।',
    },
    {
      icon: CreditCard,
      title: 'वित्तीय प्रबंधन',
      desc: 'सर्वर-सत्यापित INR बिलिंग, डिस्चार्ज चालान, भुगतान गेटवे और ऑडिट लेजर।',
    },
    {
      icon: QrCode,
      title: 'कनेक्टेड पेशेंट अनुभव',
      desc: 'ईमेल OTP पंजीकरण, पासवर्ड लॉगिन, माय केयर रिपोर्ट और ऑनलाइन भुगतान के साथ QR पोर्टल।',
      wide: true,
    },
  ],
}

const CONNECTED_FLOW = {
  en: ['Registration', 'Consultation', 'Diagnostics & Pharmacy', 'Inpatient Care', 'Billing', 'Patient Portal'],
  hi: ['पंजीकरण', 'परामर्श', 'लैब व फार्मेसी', 'इनपेशेंट देखभाल', 'बिलिंग', 'पेशेंट पोर्टल'],
}

function HeroArtwork() {
  return (
    <div className="pub-hero-art" aria-hidden="true">
      <svg viewBox="0 0 480 400" fill="none" xmlns="http://www.w3.org/2000/svg" className="pub-art-svg">
        <defs>
          <radialGradient id="careGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#087F8C" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#DCECE8" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="ringGrad" x1="60" y1="40" x2="420" y2="360" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#087F8C" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#142D38" stopOpacity="0.2" />
          </linearGradient>
        </defs>
        <circle cx="240" cy="200" r="180" fill="url(#careGlow)" />
        <circle cx="240" cy="200" r="154" stroke="url(#ringGrad)" strokeWidth="1.2" strokeDasharray="5 6" />
        <circle cx="240" cy="200" r="108" stroke="#087F8C" strokeOpacity="0.3" strokeWidth="1.2" />
        <circle cx="240" cy="200" r="62" fill="#0B1525" />
        <path d="M214 200H228L235 182L245 218L252 200H266" stroke="#DCECE8" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        <line x1="240" y1="92" x2="240" y2="138" stroke="#087F8C" strokeOpacity="0.45" strokeWidth="1.5" />
        <line x1="240" y1="262" x2="240" y2="308" stroke="#087F8C" strokeOpacity="0.45" strokeWidth="1.5" />
        <line x1="132" y1="200" x2="178" y2="200" stroke="#087F8C" strokeOpacity="0.45" strokeWidth="1.5" />
        <line x1="302" y1="200" x2="348" y2="200" stroke="#087F8C" strokeOpacity="0.45" strokeWidth="1.5" />
        <rect x="206" y="64" width="68" height="28" rx="14" fill="#FFFFFF" stroke="#DCECE8" strokeWidth="1.5" />
        <circle cx="222" cy="78" r="5" fill="#087F8C" />
        <rect x="232" y="75" width="28" height="6" rx="3" fill="#142D38" fillOpacity="0.7" />
        <rect x="206" y="308" width="68" height="28" rx="14" fill="#FFFFFF" stroke="#DCECE8" strokeWidth="1.5" />
        <circle cx="222" cy="322" r="5" fill="#142D38" />
        <rect x="232" y="319" width="28" height="6" rx="3" fill="#087F8C" fillOpacity="0.75" />
        <rect x="64" y="186" width="68" height="28" rx="14" fill="#FFFFFF" stroke="#DCECE8" strokeWidth="1.5" />
        <circle cx="80" cy="200" r="5" fill="#087F8C" />
        <rect x="90" y="197" width="28" height="6" rx="3" fill="#142D38" fillOpacity="0.7" />
        <rect x="348" y="186" width="68" height="28" rx="14" fill="#FFFFFF" stroke="#DCECE8" strokeWidth="1.5" />
        <circle cx="364" cy="200" r="5" fill="#142D38" />
        <rect x="374" y="197" width="28" height="6" rx="3" fill="#087F8C" fillOpacity="0.75" />
      </svg>
    </div>
  )
}

const HERO_SLIDES = {
  en: [
    {
      image: '/slider/slide-1-hospital-management.webp',
      objectPosition: '62% 24%',
      alt: 'Hospital administrators reviewing live appointments, patient visits, and bed occupancy on the Careflow HMS Hospital Dashboard',
      title: 'Smart Hospital Management',
      desc: 'Monitor daily appointments, patient visits, bed occupancy, and department operations from one unified hospital dashboard.',
      primaryTo: null, // uses auth-aware login/dashboard
      secondaryLabel: 'Explore Plans',
      secondaryTo: '/services',
    },
    {
      image: '/slider/slide-2-patient-management.webp',
      objectPosition: '66% 24%',
      alt: 'Patient scanning the reception Patient QR stand to register and log in to the mobile Careflow Patient Portal',
      title: 'Digital Patient Management',
      desc: 'Enable instant reception QR check-in, mobile Patient Portal registration, digital prescriptions, and real-time visit tracking.',
      primaryTo: null,
      secondaryLabel: 'View Services',
      secondaryTo: '/services',
    },
    {
      image: '/slider/slide-3-clinical-management.webp',
      objectPosition: '64% 22%',
      alt: 'Doctor and nurse reviewing digital clinical records, diagnosis, prescriptions, and lab results with a patient',
      title: 'Complete Clinical Management',
      desc: 'Connect doctor consultations, digital clinical records, e-prescriptions, and verified lab reports in one synchronized EMR workflow.',
      primaryTo: null,
      secondaryLabel: 'About Careflow',
      secondaryTo: '/about',
    },
    {
      image: '/slider/slide-4-hospital-billing.webp',
      objectPosition: '66% 22%',
      alt: 'Hospital billing desk processing an itemized patient bill with patient and insurer split payment settlement',
      title: 'Simplified Hospital Billing',
      desc: 'Automate itemized patient bills, patient and insurer split settlements, card/UPI payments, and instant printed receipts.',
      primaryLabel: 'View Pricing & Plans',
      primaryTo: '/services',
      secondaryLabel: 'Contact Sales',
      secondaryTo: '/contact',
    },
  ],
  hi: [
    {
      image: '/slider/slide-1-hospital-management.webp',
      objectPosition: '62% 24%',
      alt: 'केयरफ्लो एचएमएस हॉस्पिटल डैशबोर्ड पर अपॉइंटमेंट, रोगी विज़िट और बेड ऑक्यूपेंसी की समीक्षा करते अस्पताल प्रशासक',
      title: 'स्मार्ट अस्पताल प्रबंधन',
      desc: 'एक एकीकृत हॉस्पिटल डैशबोर्ड से दैनिक अपॉइंटमेंट, रोगी विज़िट, बेड ऑक्यूपेंसी और सभी विभागों का संचालन प्रबंधित करें।',
      primaryTo: null,
      secondaryLabel: 'प्लान देखें',
      secondaryTo: '/services',
    },
    {
      image: '/slider/slide-2-patient-management.webp',
      objectPosition: '66% 24%',
      alt: 'रिसेप्शन पर Patient QR स्टैंड स्कैन करके मोबाइल पेशेंट पोर्टल पर पंजीकरण और लॉगिन करते मरीज़',
      title: 'डिजिटल रोगी प्रबंधन',
      desc: 'रिसेप्शन पर त्वरित QR स्कैनिंग, मोबाइल पेशेंट पोर्टल पंजीकरण, डिजिटल प्रिस्क्रिप्शन और रीयल-टाइम देखभाल ट्रैकिंग सक्षम करें।',
      primaryTo: null,
      secondaryLabel: 'सेवाएं देखें',
      secondaryTo: '/services',
    },
    {
      image: '/slider/slide-3-clinical-management.webp',
      objectPosition: '64% 22%',
      alt: 'मरीज़ के साथ डिजिटल क्लिनिकल रिकॉर्ड, निदान, प्रिस्क्रिप्शन और लैब परिणाम की समीक्षा करते डॉक्टर और नर्स',
      title: 'संपूर्ण क्लिनिकल प्रबंधन',
      desc: 'डॉक्टर परामर्श, डिजिटल क्लिनिकल रिकॉर्ड, ई-प्रिस्क्रिप्शन और सत्यापित लैब रिपोर्ट को एक समन्वित ईएमआर वर्कफ़्लो में जोड़ें।',
      primaryTo: null,
      secondaryLabel: 'हमारे बारे में',
      secondaryTo: '/about',
    },
    {
      image: '/slider/slide-4-hospital-billing.webp',
      objectPosition: '66% 22%',
      alt: 'आइटमाइज़्ड रोगी बिल, मरीज़ व बीमा विभाजन भुगतान और रसीद प्रक्रिया संभालती अस्पताल बिलिंग टीम',
      title: 'सरल अस्पताल बिलिंग',
      desc: 'आइटमाइज़्ड रोगी बिल, मरीज़ व बीमा विभाजन भुगतान, कार्ड/यूपीआई संग्रह और त्वरित भुगतान रसीदें स्वचालित करें।',
      primaryLabel: 'प्लान और मूल्य देखें',
      primaryTo: '/services',
      secondaryLabel: 'संपर्क करें',
      secondaryTo: '/contact',
    },
  ],
}

function HeroSlider({ lang, nav, isAuthenticated }) {
  const slides = HERO_SLIDES[lang] || HERO_SLIDES.en
  const [active, setActive] = useState(0)
  const [loadedIndices, setLoadedIndices] = useState(() => new Set([0, 1]))
  const [paused, setPaused] = useState(false)
  const touchStartX = useRef(null)

  const goTo = (index) => {
    const next = (index + slides.length) % slides.length
    setActive(next)
  }

  useEffect(() => {
    const preloadNext = (active + 1) % slides.length
    // oxlint-disable-next-line react/set-state-in-effect
    setLoadedIndices((prev) => {
      if (prev.has(active) && prev.has(preloadNext)) return prev
      const copy = new Set(prev)
      copy.add(active)
      copy.add(preloadNext)
      return copy
    })
  }, [active, slides.length])

  useEffect(() => {
    if (paused) return undefined
    const timer = setInterval(() => {
      setActive((prev) => (prev + 1) % slides.length)
    }, 5000)
    return () => clearInterval(timer)
  }, [paused, slides.length])

  const handleTouchStart = (e) => {
    touchStartX.current = e.touches?.[0]?.clientX ?? null
  }

  const handleTouchEnd = (e) => {
    if (touchStartX.current == null) return
    const endX = e.changedTouches?.[0]?.clientX ?? touchStartX.current
    const delta = endX - touchStartX.current
    touchStartX.current = null
    if (Math.abs(delta) > 45) {
      goTo(delta < 0 ? active + 1 : active - 1)
    }
  }

  return (
    <section
      className="pub-hero-slider"
      aria-roledescription="carousel"
      aria-label={lang === 'hi' ? 'केयरफ्लो एचएमएस मुख्य विशेषताएं' : 'Careflow HMS Highlights'}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      data-testid="hero-slider"
    >
      <div className="pub-slider-track">
        {slides.map((slide, idx) => {
          const isCurrent = idx === active
          const shouldLoad = idx === 0 || loadedIndices.has(idx)
          return (
            <div
              key={slide.image}
              className={`pub-slide ${isCurrent ? 'active' : ''}`}
              aria-hidden={!isCurrent}
              data-testid={`hero-slide-${idx + 1}`}
            >
              {shouldLoad && (
                <img
                  src={slide.image}
                  alt={slide.alt || slide.title}
                  className={`pub-slide-img pub-slide-pos-${idx + 1}`}
                  style={{ '--slide-focus': slide.objectPosition || '64% 24%' }}
                  loading={idx === 0 ? 'eager' : 'lazy'}
                  fetchPriority={idx === 0 ? 'high' : 'auto'}
                  decoding="async"
                />
              )}
              <div className="pub-slide-overlay" />
              <div className="pub-slide-content-wrap">
                <div className="pub-slide-copy">
                  {isCurrent ? <h1>{slide.title}</h1> : <h2 className="pub-slide-h1">{slide.title}</h2>}
                  <p>{slide.desc}</p>
                  <div className="pub-cta-row">
                    <Link
                      to={slide.primaryTo || (isAuthenticated ? '/dashboard' : '/login')}
                      className="pub-btn-primary pub-slider-primary-btn"
                      tabIndex={isCurrent ? 0 : -1}
                    >
                      <span>{slide.primaryLabel || (isAuthenticated ? nav.dashboard : nav.login)}</span>
                      <ChevronRight size={16} />
                    </Link>
                    {slide.secondaryTo && (
                      <Link
                        to={slide.secondaryTo}
                        className="pub-btn-secondary pub-slider-secondary-btn"
                        tabIndex={isCurrent ? 0 : -1}
                      >
                        <span>{slide.secondaryLabel}</span>
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <button
        type="button"
        className="pub-slider-arrow prev"
        onClick={() => goTo(active - 1)}
        aria-label={lang === 'hi' ? 'पिछली स्लाइड' : 'Previous slide'}
        data-testid="slider-prev-btn"
      >
        <ChevronLeft size={20} />
      </button>
      <button
        type="button"
        className="pub-slider-arrow next"
        onClick={() => goTo(active + 1)}
        aria-label={lang === 'hi' ? 'अगली स्लाइड' : 'Next slide'}
        data-testid="slider-next-btn"
      >
        <ChevronRight size={20} />
      </button>

      <div className="pub-slider-controls">
        <div className="pub-slider-dots" role="tablist" aria-label={lang === 'hi' ? 'स्लाइड चुनें' : 'Select slide'}>
          {slides.map((s, idx) => (
            <button
              key={s.image}
              type="button"
              role="tab"
              aria-selected={idx === active}
              aria-label={`${lang === 'hi' ? 'स्लाइड' : 'Slide'} ${idx + 1}: ${s.title}`}
              className={`pub-slider-dot ${idx === active ? 'active' : ''}`}
              onClick={() => goTo(idx)}
              data-testid={`slider-dot-${idx + 1}`}
            />
          ))}
        </div>
        <button
          type="button"
          className="pub-slider-pause"
          onClick={() => setPaused((p) => !p)}
          aria-label={paused ? (lang === 'hi' ? 'स्लाइडशो चलाएं' : 'Play slideshow') : (lang === 'hi' ? 'स्लाइडशो रोकें' : 'Pause slideshow')}
          data-testid="slider-pause-btn"
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
        </button>
      </div>
    </section>
  )
}

function HomePage({ lang, nav, isAuthenticated, onOpenEnquiry }) {
  const pillars = PILLARS[lang]
  const flow = CONNECTED_FLOW[lang]

  return (
    <>
      <HeroSlider lang={lang} nav={nav} isAuthenticated={isAuthenticated} />

      <section className="pub-section pub-section-light">
        <div className="pub-container">
          <div className="pub-section-head">
            <span className="pub-kicker">{lang === 'hi' ? 'मुख्य क्षमताएं' : 'Platform Architecture'}</span>
            <h2>{lang === 'hi' ? 'चार स्तंभ। एक एकीकृत सिस्टम।' : 'Four Pillars. One Platform.'}</h2>
            <p>
              {lang === 'hi'
                ? 'हर अस्पताल विभाग और रोगी सेवा को सरल, सुरक्षित और सुसंगत बनाने के लिए डिज़ाइन किया गया।'
                : 'Designed to unify clinical care, daily operations, billing accuracy, and patient access.'}
            </p>
          </div>
          <div className="pub-bento-grid">
            {pillars.map(({ icon: Icon, title, desc, wide }) => (
              <article className={`pub-bento-card ${wide ? 'wide' : ''}`} key={title}>
                <div className="pub-bento-icon"><Icon size={20} /></div>
                <h3>{title}</h3>
                <p>{desc}</p>
              </article>
            ))}
          </div>
          <div className="pub-section-link">
            <Link to="/services" className="pub-text-arrow">
              <span>{lang === 'hi' ? 'सभी मॉड्यूल और विवरण देखें' : 'Explore All Features'}</span>
              <ArrowRight size={16} />
            </Link>
          </div>
        </div>
      </section>

      <section className="pub-signature">
        <div className="pub-container">
          <div className="pub-signature-top">
            <div className="pub-signature-head">
              <span className="pub-kicker dark">{lang === 'hi' ? 'अंतःसंबद्ध कार्यप्रवाह' : 'Connected Care Ecosystem'}</span>
              <h2>{lang === 'hi' ? 'हर विभाग। एक जुड़ा हुआ सिस्टम।' : 'Every Department. One Connected System.'}</h2>
              <p>
                {lang === 'hi'
                  ? 'अस्पताल-आधारित डेटा अलगाव और भूमिका-आधारित नियंत्रण के साथ प्रत्येक चरण स्वचालित रूप से समन्वित रहता है।'
                  : 'Each clinical and administrative handoff stays synchronized under strict per-hospital tenant isolation.'}
              </p>
            </div>
            <div className="pub-signature-visual">
              <div className="pub-signature-glow" aria-hidden="true" />
              <img
                src="/images/careflow-connected-care-doctor.webp"
                alt={lang === 'hi' ? 'केयरफ्लो एचएमएस कनेक्टेड केयर चिकित्सक' : 'Careflow HMS Connected Care Physician'}
                width={1000}
                height={750}
                loading="lazy"
                decoding="async"
                className="pub-signature-doctor-img"
              />
            </div>
          </div>
          <div className="pub-signature-rail">
            {flow.map((label, idx) => (
              <div className="pub-signature-node" key={label}>
                <span className="pub-node-index">{String(idx + 1).padStart(2, '0')}</span>
                <strong>{label}</strong>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="pub-section pub-section-ivory">
        <div className="pub-container">
          <div className="pub-section-head">
            <span className="pub-kicker">{lang === 'hi' ? 'मानव-केंद्रित अनुभव' : 'Built for Every Role'}</span>
            <h2>{lang === 'hi' ? 'प्रशासकों, चिकित्सकों और रोगियों के लिए सहज' : 'Effortless for Teams. Clear for Patients.'}</h2>
          </div>
          <div className="pub-grid-3">
            <article className="pub-editorial-card">
              <h3>{lang === 'hi' ? 'अस्पताल प्रशासक' : 'Hospital Administrators'}</h3>
              <p>
                {lang === 'hi'
                  ? 'विभाग, डॉक्टर, वार्ड शुल्क, स्टाफ अनुमतियां और दैनिक संग्रह एक स्पष्ट दृश्य में प्रबंधित करें।'
                  : 'Govern departments, staff permissions, ward tariffs, and daily collections with real-time operational clarity.'}
              </p>
            </article>
            <article className="pub-editorial-card">
              <h3>{lang === 'hi' ? 'डॉक्टर और क्लिनिकल स्टाफ' : 'Doctors & Healthcare Staff'}</h3>
              <p>
                {lang === 'hi'
                  ? 'संरचित परामर्श नोट्स, लैब ऑर्डर, डिजिटल प्रिस्क्रिप्शन और नर्सिंग देखभाल बिना अनावश्यक क्लिक के।'
                  : 'Record vitals, finalize consultations, order lab tests, and coordinate pharmacy and nursing workflows seamlessly.'}
              </p>
            </article>
            <article className="pub-editorial-card">
              <h3>{lang === 'hi' ? 'रोगी (QR पोर्टल)' : 'Patients'}</h3>
              <p>
                {lang === 'hi'
                  ? 'अस्पताल QR स्कैन से ईमेल OTP पंजीकरण, पासवर्ड लॉगिन, अपॉइंटमेंट, लैब रिपोर्ट और सुरक्षित रसीदें।'
                  : 'Access the QR Patient Portal with password login, book visits, view medical records, and download verified lab reports.'}
              </p>
            </article>
          </div>
        </div>
      </section>

      <section id="portal-access" className="pub-section pub-section-closing">
        <div className="pub-container pub-closing-inner">
          <div>
            <h2>{lang === 'hi' ? 'शांत, व्यवस्थित अस्पताल संचालन के लिए तैयार।' : 'Calm, connected operations for modern hospitals.'}</h2>
            <p>
              {lang === 'hi'
                ? 'अस्पताल कर्मचारी सीधे लॉगिन करें, या रोगी अपने संबंधित अस्पताल के QR पोर्टल लिंक से प्रवेश करें।'
                : 'Staff sign in to their hospital workspace; patients access care through their treating hospital’s QR link.'}
            </p>
          </div>
          <div className="pub-cta-row">
            <Link to={isAuthenticated ? '/dashboard' : '/login'} className="pub-btn-primary">
              <span>{isAuthenticated ? nav.dashboard : nav.login}</span>
              <ChevronRight size={16} />
            </Link>
            <Link to="/services" className="pub-btn-secondary">
              <span>{nav.services}</span>
            </Link>
            <button
              type="button"
              className="pub-btn-secondary"
              onClick={() => onOpenEnquiry({
                selectedPlan: 'General Enquiry',
                preferredBillingCycle: 'custom',
                preferredLicensingModel: 'custom_enterprise',
                sourceSection: 'homepage_contact_sales',
              })}
            >
              <span>{lang === 'hi' ? 'बिक्री से संपर्क करें' : 'Contact Sales'}</span>
            </button>
            <Link to="/contact" className="pub-btn-ghost">
              <span>{nav.contact}</span>
            </Link>
          </div>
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
          <li><strong>Resend:</strong> {lang === 'hi' ? 'सत्यापित डोमेन (notify.digiskyit.com) के माध्यम से OTP, पासवर्ड रिकवरी और लेन-देन संबंधी अस्पताल ईमेल वितरण (कोई मार्केटिंग ईमेल नहीं)।' : 'Transactional email delivery (OTPs, password recovery, and minimal hospital portal alerts without sensitive diagnoses) via verified domain notify.digiskyit.com.'}</li>
          <li><strong>Google Gmail API:</strong> {lang === 'hi' ? 'केवल gmail.send अनुमति के माध्यम से वैकल्पिक OTP और लेन-देन ईमेल वितरण।' : 'Optional transactional email and OTP delivery solely via the gmail.send scope.'}</li>
          <li><strong>Meta WhatsApp Cloud API:</strong> {lang === 'hi' ? 'जब अस्पताल और प्राप्तकर्ता द्वारा स्पष्ट रूप से सहमति दी जाती है, तो स्वीकृत यूटिलिटी टेम्पलेट्स, सुरक्षित पोर्टल लिंक और अधिकृत दस्तावेज़ सूचनाएं भेजने के लिए (रोगी या कर्मचारी किसी भी समय ऑप्ट-आउट कर सकते हैं)।' : 'When explicitly enabled by the hospital and consented to by the recipient, used to deliver approved transactional utility templates, secure expiring Patient Portal document links, or permitted PDF/image documents (recipients may opt out at any time).'}</li>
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

function ContactPage({ lang, onOpenEnquiry }) {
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
            <div style={{ marginTop: 14 }}>
              <button
                type="button"
                className="pub-btn-primary"
                onClick={() => onOpenEnquiry({
                  selectedPlan: 'General Enquiry',
                  preferredBillingCycle: 'custom',
                  preferredLicensingModel: 'custom_enterprise',
                  sourceSection: 'contact_page',
                })}
              >
                {lang === 'hi' ? 'बिक्री / कोटेशन अनुरोध भेजें' : 'Contact Sales / Request Quotation'}
              </button>
            </div>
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

function formatPublicInr(paise) {
  return `₹${(Number(paise || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
}

const CORE_CAPABILITIES = [
  'Patient Management',
  'OPD & Appointments',
  'IPD & Admission Management',
  'Laboratory Management',
  'Radiology & Imaging',
  'Emergency & Casualty',
  'Operation Theatre',
  'Blood Bank',
  'Pharmacy',
  'Billing & Accounts',
  'Insurance & TPA',
  'HR & Duty Management',
  'Patient Portal',
  'Reports & Analytics',
  'Backup & Data Management',
]

const OPTIONAL_INTEGRATIONS = [
  'WhatsApp Business Cloud API (requires hospital WABA credentials)',
  'Transactional Email via Resend (requires verified domain)',
  'Private S3 / R2 Cloud Storage (requires bucket configuration)',
  'Razorpay Patient & SaaS Checkout (requires authorized merchant keys)',
]

function ServicesPage({ lang, onOpenEnquiry }) {
  const cards = HOME_MODULES[lang]
  const [plans, setPlans] = useState([])
  const [plansLoading, setPlansLoading] = useState(true)
  const [plansError, setPlansError] = useState('')
  const [cycle, setCycle] = useState('monthly')
  const [tutorialOpen, setTutorialOpen] = useState(false)
  const [tutorialLang, setTutorialLang] = useState(lang === 'hi' ? 'hi' : 'en')
  const tutorialVideoRef = useRef(null)
  const openTutorial = () => {
    setTutorialLang(lang === 'hi' ? 'hi' : 'en')
    setTutorialOpen(true)
  }
  const closeTutorial = () => {
    if (tutorialVideoRef.current) tutorialVideoRef.current.pause()
    setTutorialOpen(false)
  }
  const switchTutorialLang = (nextLang) => {
    if (tutorialVideoRef.current) tutorialVideoRef.current.pause()
    setTutorialLang(nextLang)
  }
  useEffect(() => {
    if (!tutorialOpen) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') closeTutorial()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tutorialOpen])
  const loadPlans = () => {
    setPlansLoading(true)
    setPlansError('')
    api.get('/public/saas/plans')
      .then((res) => setPlans(res.data?.data?.plans || []))
      .catch(() => setPlansError('Unable to load live pricing plans right now.'))
      .finally(() => setPlansLoading(false))
  }

  useEffect(() => {
    loadPlans()
  }, [])

  return (
    <>
      <section className="pub-pricing-section" id="pricing">
        <div className="pub-container">
          <div className="pub-pricing-head-row">
            <div className="pub-section-head">
              <span className="pub-kicker dark">Commercial Licensing &amp; Subscriptions</span>
              <h1>Transparent Software Pricing for Modern Hospitals</h1>
              <p>
                Choose a monthly or yearly subscription, or request a custom quotation for a lifetime perpetual license or enterprise deployment.
              </p>
            </div>
            <button
              type="button"
              className="pub-how-to-btn"
              onClick={openTutorial}
              data-testid="how-to-use-btn"
            >
              <Play size={14} fill="currentColor" aria-hidden="true" />
              <span>{lang === 'hi' ? 'उपयोग कैसे करें' : 'How to Use'}</span>
            </button>
          </div>

          <div className="pub-cycle-toggle" role="group" aria-label="Billing cycle toggle">
            <button type="button" className={`pub-cycle-btn ${cycle === 'monthly' ? 'active' : ''}`} onClick={() => setCycle('monthly')}>
              Monthly Billing
            </button>
            <button type="button" className={`pub-cycle-btn ${cycle === 'quarterly' ? 'active' : ''}`} onClick={() => setCycle('quarterly')}>
              Quarterly Billing (3 Months)
            </button>
            <button type="button" className={`pub-cycle-btn ${cycle === 'yearly' ? 'active' : ''}`} onClick={() => setCycle('yearly')}>
              Yearly Billing (Best Value)
            </button>
          </div>

          {plansLoading ? (
            <div className="pub-pricing-grid">
              {[1, 2, 3].map((k) => (
                <div key={k} className="pub-price-card" style={{ minHeight: 280, opacity: 0.65 }}>
                  <strong>Loading plan...</strong>
                </div>
              ))}
            </div>
          ) : plansError ? (
            <div className="pub-price-card">
              <p className="pub-price-desc">{plansError}</p>
              <button type="button" className="pub-btn-primary" onClick={loadPlans}>Retry Loading Plans</button>
            </div>
          ) : plans.length === 0 ? (
            <div className="pub-enterprise-banner" style={{ marginTop: 0 }}>
              <div>
                <h3>Custom Hospital Licensing &amp; Quotations</h3>
                <p>
                  Self-service public plans are not currently listed on this deployment. Contact DIGISKY at info@digiskyit.com or +91 9119115813 for tailored SaaS subscriptions, lifetime licenses, or enterprise onboarding.
                </p>
              </div>
              <button
                type="button"
                className="pub-btn-primary"
                onClick={() => onOpenEnquiry({
                  selectedPlan: 'Custom Enterprise',
                  preferredBillingCycle: 'custom',
                  preferredLicensingModel: 'custom_enterprise',
                  sourceSection: 'pricing_custom_fallback',
                })}
              >
                Request Quotation
              </button>
            </div>
          ) : (
            <div className="pub-pricing-grid">
              {plans.map((p) => {
                const isOneTime = p.licensingModel === 'lifetime_perpetual' || (!p.pricing?.monthlyPaise && !p.pricing?.quarterlyPaise && !p.pricing?.yearlyPaise && p.pricing?.oneTimePaise > 0)
                const activePaise = isOneTime
                  ? p.pricing?.oneTimePaise
                  : cycle === 'yearly'
                    ? p.pricing?.yearlyPaise
                    : cycle === 'quarterly'
                      ? p.pricing?.quarterlyPaise
                      : p.pricing?.monthlyPaise
                const activeCycle = isOneTime ? 'one_time' : cycle
                const gstRate = p.pricing?.gstRatePercent ?? 18
                const renewalWithGstPaise = Math.round(Number(activePaise || 0) * (1 + gstRate / 100))
                return (
                  <article key={p.id} className={`pub-price-card ${p.isRecommended ? 'recommended' : ''}`}>
                    {p.isRecommended && <span className="pub-price-badge">Recommended</span>}
                    {!p.isRecommended && p.targetCategory && <span className="pub-price-badge">{p.targetCategory}</span>}
                    <h3>{p.name}</h3>
                    <p className="pub-price-desc">{p.shortDescription || 'Complete multi-department hospital management suite.'}</p>
                    <div className="pub-price-amount">
                      <strong>{formatPublicInr(activePaise)}</strong>
                      <span>
                        {isOneTime ? 'one-time license' : cycle === 'yearly' ? '/ year' : cycle === 'quarterly' ? '/ quarter' : '/ month'}
                        {!isOneTime && cycle === 'yearly' && p.pricing?.annualSavingsPercent > 0 ? ` · Save ${p.pricing.annualSavingsPercent}%` : ''}
                        {!isOneTime && cycle === 'quarterly' && p.pricing?.quarterlySavingsPercent > 0 ? ` · Save ${p.pricing.quarterlySavingsPercent}%` : ''}
                      </span>
                    </div>
                    <div className="pub-price-meta">
                      {isOneTime ? (
                        <>
                          <span>+{gstRate}% GST ({formatPublicInr(Math.round(Number(activePaise || 0) * (gstRate / 100)))}) · Total {formatPublicInr(renewalWithGstPaise)}</span>
                          <span>Additional Setup Fee: ₹0 · Perpetual License</span>
                        </>
                      ) : (
                        <>
                          <span>+{gstRate}% GST applicable {p.pricing?.setupFeePaise > 0 ? `· One-time Setup: ${formatPublicInr(p.pricing.setupFeePaise)}` : ''}</span>
                          {activePaise > 0 && (
                            <span>Renewal total: {formatPublicInr(renewalWithGstPaise)} incl. {gstRate}% GST</span>
                          )}
                        </>
                      )}
                      <span>Limits: {p.limits?.maxDoctors} Doctors · {p.limits?.maxUsers} Staff · {p.limits?.maxBeds > 0 ? `${p.limits.maxBeds} Beds` : 'Unlimited Beds'}</span>
                      {!isOneTime && p.trialDays > 0 && <span>Includes {p.trialDays}-day free trial</span>}
                    </div>
                    <ul className="pub-price-features" style={{ flex: 1 }}>
                      {(p.publicFeatures?.length ? p.publicFeatures : p.enabledModules?.slice(0, 6) || []).map((feat) => (
                        <li key={feat}><Check size={15} color="#14b8a6" /> <span style={{ textTransform: 'capitalize' }}>{String(feat).replace(/_/g, ' ')}</span></li>
                      ))}
                    </ul>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 8 }}>
                      {p.allowDirectPurchase && (
                        <Link to={`/get-started?planId=${p.id}&cycle=${activeCycle}`} className="pub-btn-primary" style={{ flex: 1, justifyContent: 'center' }}>
                          {isOneTime ? 'Purchase License' : 'Subscribe Now'}
                        </Link>
                      )}
                      {(p.allowContactSales || isOneTime) && (
                        <button
                          type="button"
                          className={p.allowDirectPurchase ? 'pub-btn-secondary' : 'pub-btn-primary'}
                          style={{ flex: p.allowDirectPurchase ? undefined : 1, justifyContent: 'center' }}
                          onClick={() => onOpenEnquiry({
                            selectedPlan: p.name,
                            preferredBillingCycle: activeCycle,
                            preferredLicensingModel: isOneTime
                              ? 'lifetime_perpetual'
                              : activeCycle === 'yearly'
                                ? 'yearly_subscription'
                                : 'monthly_subscription',
                            sourceSection: `pricing_${String(p.planCode || p.name).toLowerCase()}`,
                          })}
                        >
                          {isOneTime ? 'Request Quotation' : 'Contact Sales'}
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
              {!plans.some((p) => p.licensingModel === 'lifetime_perpetual' || p.planCode === 'LIFETIME') && (
                <article className="pub-price-card">
                  <span className="pub-price-badge">Perpetual Enterprise License</span>
                  <h3>Lifetime Software License</h3>
                  <p className="pub-price-desc">One-time perpetual Careflow HMS license with all modules. AMC &amp; hosting billed separately.</p>
                  <div className="pub-price-amount">
                    <strong>₹1,50,000</strong>
                    <span>one-time license</span>
                  </div>
                  <div className="pub-price-meta">
                    <span>+18% GST (₹27,000) · Total ₹1,77,000</span>
                    <span>Additional Setup Fee: ₹0 · Perpetual License</span>
                    <span>All existing HMS modules included</span>
                  </div>
                  <ul className="pub-price-features" style={{ flex: 1 }}>
                    <li><Check size={15} color="#14b8a6" /> <span>Perpetual Software License</span></li>
                    <li><Check size={15} color="#14b8a6" /> <span>All Existing HMS Modules</span></li>
                    <li><Check size={15} color="#14b8a6" /> <span>No Recurring Software Fee</span></li>
                    <li><Check size={15} color="#14b8a6" /> <span>Optional AMC &amp; Cloud Hosting</span></li>
                  </ul>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 8 }}>
                    <button
                      type="button"
                      className="pub-btn-primary"
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => onOpenEnquiry({
                        selectedPlan: 'Lifetime Software License',
                        preferredBillingCycle: 'one_time',
                        preferredLicensingModel: 'lifetime_perpetual',
                        sourceSection: 'pricing_lifetime',
                      })}
                    >
                      Request Quotation
                    </button>
                  </div>
                </article>
              )}
            </div>
          )}

          <div className="pub-enterprise-banner">
            <div>
              <h3>Custom Enterprise Agreements &amp; Managed Services</h3>
              <p>
                Need a fixed-term agreement, custom multi-hospital deployment, installment schedule, or optional Annual Maintenance Contract (AMC) &amp; managed cloud hosting? Request a tailored commercial quotation.
              </p>
            </div>
            <button
              type="button"
              className="pub-btn-primary"
              onClick={() => onOpenEnquiry({
                selectedPlan: 'Custom Enterprise',
                preferredBillingCycle: 'custom',
                preferredLicensingModel: 'custom_enterprise',
                sourceSection: 'enterprise_banner',
              })}
            >
              Request Quotation / Contact Sales
            </button>
          </div>
        </div>
      </section>

      <section className="pub-section pub-section-ivory">
        <div className="pub-container">
          <div className="pub-section-head">
            <span className="pub-kicker">{lang === 'hi' ? 'प्लेटफॉर्म मॉड्यूल और सेवाएं' : 'Complete Hospital Capabilities'}</span>
            <h2>{lang === 'hi' ? 'उपलब्ध सेवाएं और मॉड्यूल' : 'Core HMS Modules & Optional Integrations'}</h2>
            <p>
              Core clinical and administrative modules are built directly into Careflow HMS. External messaging, email, and cloud storage integrations require hospital or deployment credentials.
            </p>
          </div>

          <div className="pub-grid-2" style={{ marginBottom: 32 }}>
            {cards.map(({ icon: Icon, title, desc, blue }) => (
              <article className="pub-card" key={title}>
                <div className={`pub-card-icon ${blue ? 'blue' : ''}`}><Icon size={20} /></div>
                <h3>{title}</h3>
                <p>{desc}</p>
              </article>
            ))}
          </div>

          <div className="pub-grid-2" style={{ marginBottom: 32 }}>
            <article className="pub-card">
              <div className="pub-card-icon"><ShieldCheck size={20} /></div>
              <h3>All 15 Core Platform Capabilities</h3>
              <p>{CORE_CAPABILITIES.join(' · ')}</p>
            </article>
            <article className="pub-card">
              <div className="pub-card-icon blue"><FileText size={20} /></div>
              <h3>Optional Externally-Dependent Integrations</h3>
              <p>{OPTIONAL_INTEGRATIONS.join(' · ')}</p>
            </article>
          </div>

          {plans.length > 0 && (
            <div className="pub-compare-wrap">
              <table className="pub-compare-table">
                <thead>
                  <tr>
                    <th>Plan Comparison</th>
                    {plans.map((p) => <th key={p.id}>{p.name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>Licensing Model</strong></td>
                    {plans.map((p) => <td key={p.id} style={{ textTransform: 'capitalize' }}>{p.licensingModel.replace(/_/g, ' ')}</td>)}
                  </tr>
                  <tr>
                    <td><strong>Doctor / Staff / Bed Limits</strong></td>
                    {plans.map((p) => <td key={p.id}>{p.limits?.maxDoctors} Docs · {p.limits?.maxUsers} Staff · {p.limits?.maxBeds} Beds</td>)}
                  </tr>
                  <tr>
                    <td><strong>Support Level</strong></td>
                    {plans.map((p) => <td key={p.id}>{p.supportLevel}</td>)}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {tutorialOpen && (
        <div
          className="pub-tutorial-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Subscription Tutorial"
          onClick={(e) => { if (e.target === e.currentTarget) closeTutorial() }}
          data-testid="subscription-tutorial-modal"
        >
          <div className="pub-tutorial-modal">
            <div className="pub-tutorial-header">
              <div>
                <span className="pub-kicker dark" style={{ marginBottom: 4, display: 'inline-block' }}>Careflow HMS</span>
                <h2>Subscription Tutorial</h2>
              </div>
              <div className="pub-tutorial-controls">
                <div className="pub-tutorial-lang-switch" role="group" aria-label="Tutorial language">
                  <button
                    type="button"
                    className={`pub-tutorial-lang-btn ${tutorialLang === 'hi' ? 'active' : ''}`}
                    onClick={() => switchTutorialLang('hi')}
                    data-testid="tutorial-lang-hi"
                  >
                    हिंदी (Hindi)
                  </button>
                  <button
                    type="button"
                    className={`pub-tutorial-lang-btn ${tutorialLang === 'en' ? 'active' : ''}`}
                    onClick={() => switchTutorialLang('en')}
                    data-testid="tutorial-lang-en"
                  >
                    English
                  </button>
                </div>
                <button
                  type="button"
                  className="pub-tutorial-close"
                  onClick={closeTutorial}
                  aria-label="Close"
                  data-testid="tutorial-close-btn"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="pub-tutorial-video-wrap">
              <video
                ref={tutorialVideoRef}
                key={tutorialLang}
                className="pub-tutorial-video"
                controls
                playsInline
                preload="metadata"
                src={tutorialLang === 'hi' ? '/tutorials/careflow-subscription-hi.mp4' : '/tutorials/careflow-subscription-en.mp4'}
                data-testid="tutorial-video-player"
              />
            </div>
          </div>
        </div>
      )}
    </>
  )
}

