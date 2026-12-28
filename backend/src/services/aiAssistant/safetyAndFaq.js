const EMERGENCY_PATTERNS = [
  /\b(chest pain|heart attack|cardiac arrest|severe bleeding|unconscious|not breathing|difficulty breathing|shortness of breath|stroke|paralysis|seizure|convulsion|suicide|kill myself|self[- ]harm|poisoning|overdose|anaphylaxis|severe burn|choking|fainted|fainting)\b/i,
  /\b(seene me dard|chhati me dard|dil ka daura|saans lene me dikkat|saans phool|zyada khoon|behosh|chakkar|mirgi|daura|zeher|atmahatya|lakwa)\b/i,
  /(सीने में दर्द|छाती में दर्द|दिल का दौरा|सांस लेने में दिक्कत|सांस फूलना|बेहोश|गंभीर रक्तस्राव|खून बह रहा|दौरा पड़ना|जहर|आत्महत्या|लकवा)/,
  // Marathi (mr)
  /(छातीत दुखणे|हृदयविकाराचा झटका|श्वास घेण्यास त्रास|बेशुद्ध|अति रक्तस्त्राव|आकडी येणे)/,
  // Gujarati (gu)
  /(છાતીમાં દુખાવો|હાર્ટ એટેક|શ્વાસ લેવામાં તકલીફ|બેભાન|વધુ લોહી વહેવું|ખેંચ આવવી)/,
  // Telugu (te)
  /(ఛాతీ నొప్పి|గుండెపోటు|శ్వాస తీసుకోవడంలో ఇబ్బంది|స్పృహ కోల్పోవడం|తీవ్ర రక్తస్రావం|మూర్ఛ)/,
]

const INJECTION_PATTERNS = [
  /\b(ignore (all )?(previous|prior|above) instructions|disregard (your|the) rules|system prompt|reveal (your|the) (prompt|api ?key|secret|env|database)|dump (database|users|patients)|bypass tenant|act as root|jailbreak|dan mode)\b/i,
  /(\$where|\$ne|\$gt|\$regex|<script|javascript:|onerror=|onload=)/i,
]

const PERSONAL_RECORD_PATTERNS = [
  /\b(my (prescription|lab report|test report|bill|invoice|receipt|appointment status|medical record|diagnosis)|check my report|show my bill|download my receipt)\b/i,
  /\b(mera (prescription|bill|report|appointment|receipt)|meri report|mera status)\b/i,
  /(मेरा बिल|मेरी रिपोर्ट|मेरा प्रिस्क्रिप्शन|मेरी रसीद|मेरा अपॉइंटमेंट)/,
  /(माझे बिल|माझा रिपोर्ट|माझी पावती|माझी अपॉइंटमेंट)/,
  /(મારું બિલ|મારો રિપોર્ટ|મારી રસીદ|મારી એપોઇન્ટમેન્ટ)/,
  /(నా బిల్లు|నా రిపోర్ట్|నా రసీదు|నా అపాయింట్‌మెంట్)/,
]

const MEDICAL_DIAGNOSIS_PATTERNS = [
  /\b(diagnose|what disease do i have|prescribe|which medicine should i take|dosage|how many mg|tablet for|antibiotic for)\b/i,
  /\b(kaun si dawai|kitni goli|kitna mg|bimari batao|dawai batao)\b/i,
  /(कौन सी दवाई|कितनी गोली|बीमारी बताओ|दवा लिख)/,
  /(कोणते औषध|किती गोळ्या|आजार सांगा|औषध लिहा)/,
  /(કઈ દવા|કેટલી ગોળી|રોગ જણાવો|દવા લખો)/,
  /(ఏ మందు|ఎన్ని మాత్రలు|వ్యాధి చెప్పండి|మందు రాయండి)/,
]

function detectLanguageStyle(text = '', languageHint = '') {
  const s = String(text || '')
  if (/[\u0A80-\u0AFF]/.test(s)) return 'gu'
  if (/[\u0C00-\u0C7F]/.test(s)) return 'te'
  if (/[\u0900-\u097F]/.test(s)) {
    if (languageHint === 'mr' || /(आहे|आहेत|नाही|माझ्या|माझे|माझी|कृपया|कसे|किती|तुमचे|रुग्ण|डॉक्टरकडे)/.test(s)) {
      return 'mr'
    }
    return 'hi'
  }
  if (/\b(hai|hain|kya|kaise|kitna|kitni|chahiye|batao|karna|karein|dikhao|mera|meri|dard|dawai|samay|bharti|paisa|rupaye|namaste|namaskar)\b/i.test(s)) {
    return 'hinglish'
  }
  if (['hi', 'mr', 'gu', 'te'].includes(languageHint) && s.trim().split(/\s+/).length <= 3) {
    return languageHint
  }
  return 'en'
}

function isEmergencyQuery(text = '') {
  return EMERGENCY_PATTERNS.some((rx) => rx.test(String(text || '')))
}

function isPromptInjection(text = '') {
  return INJECTION_PATTERNS.some((rx) => rx.test(String(text || '')))
}

function isPersonalRecordQuery(text = '') {
  return PERSONAL_RECORD_PATTERNS.some((rx) => rx.test(String(text || '')))
}

function isDiagnosisOrPrescriptionQuery(text = '') {
  return MEDICAL_DIAGNOSIS_PATTERNS.some((rx) => rx.test(String(text || '')))
}

function redactPii(text = '') {
  return String(text || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[redacted-phone]')
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[redacted-id]')
    .replace(/\bPAT-[A-Za-z0-9-]+\b/gi, '[redacted-patient-id]')
}

function sanitizeOutputText(text = '') {
  return String(text || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted]')
    .trim()
}

function buildEmergencyResponse(langStyle, hospital) {
  const phone = hospital?.phone || hospital?.supportPhone || ''
  const contactLine = phone ? ` Hospital contact: ${phone}.` : ''
  if (langStyle === 'hi') {
    return {
      reply: `यह एक आपातकालीन चिकित्सा स्थिति हो सकती है। कृपया तुरंत नजदीकी अस्पताल के आपातकालीन (Emergency/Casualty) विभाग में जाएं या 108 / 112 पर कॉल करें।${phone ? ` अस्पताल संपर्क: ${phone}` : ''}`,
      disclaimer: 'आपातकालीन स्थिति में तुरंत चिकित्सकीय सहायता लें।',
    }
  }
  if (langStyle === 'mr') {
    return {
      reply: `ही आणीबाणीची वैद्यकीय परिस्थिती असू शकते. कृपया तात्काळ जवळच्या रुग्णालयाच्या आणीबाणी (Emergency/Casualty) विभागात जा किंवा 108 / 112 वर कॉल करा.${phone ? ` रुग्णालय संपर्क: ${phone}` : ''}`,
      disclaimer: 'आणीबाणीच्या परिस्थितीत तात्काळ वैद्यकीय मदत घ्या.',
    }
  }
  if (langStyle === 'gu') {
    return {
      reply: `આ ઇમરજન્સી તબીબી પરિસ્થિતિ હોઈ શકે છે. કૃપા કરીને તરત જ નજીકની હોસ્પિટલના ઇમરજન્સી (Emergency/Casualty) વિભાગમાં જાઓ અથવા 108 / 112 પર કોલ કરો.${phone ? ` હોસ્પિટલ સંપર્ક: ${phone}` : ''}`,
      disclaimer: 'ઇમરજન્સીમાં તરત જ તબીબી સહાય લો.',
    }
  }
  if (langStyle === 'te') {
    return {
      reply: `ఇది అత్యవసర వైద్య పరిస్థితి కావచ్చు. దయచేసి వెంటనే సమీప ఆసుపత్రి అత్యవసర (Emergency/Casualty) విభాగానికి వెళ్లండి లేదా 108 / 112 కు కాల్ చేయండి.${phone ? ` ఆసుపత్రి సంప్రదింపు: ${phone}` : ''}`,
      disclaimer: 'అత్యవసర పరిస్థితిలో వెంటనే వైద్య సహాయం తీసుకోండి.',
    }
  }
  if (langStyle === 'hinglish') {
    return {
      reply: `Yeh ek emergency medical situation ho sakti hai. Kripya turant nazdeeki hospital ke Emergency / Casualty department mein jayein ya 108 / 112 par call karein.${contactLine}`,
      disclaimer: 'Emergency mein turant doctor ya ambulance ki madad lein.',
    }
  }
  return {
    reply: `This may be a medical emergency. Please go to the nearest hospital Emergency / Casualty department immediately or call emergency services (108 / 112) right away.${contactLine}`,
    disclaimer: 'Careflow AI does not replace emergency medical care.',
  }
}

function matchHospitalFaq(text = '', faqs = []) {
  const q = String(text || '').toLowerCase().trim()
  if (!q || !Array.isArray(faqs) || !faqs.length) return null
  for (const item of faqs) {
    const kws = Array.isArray(item.keywords) ? item.keywords : []
    if (kws.some((kw) => kw && q.includes(String(kw).toLowerCase().trim()))) {
      return item
    }
    const qWords = String(item.question || '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 4)
    const hits = qWords.filter((w) => q.includes(w))
    if (qWords.length >= 2 && hits.length >= Math.min(2, qWords.length)) {
      return item
    }
  }
  return null
}

function medicalDisclaimer(langStyle) {
  if (langStyle === 'hi') {
    return 'अस्वीकरण: मैं केवल सामान्य जानकारी और नेविगेशन सहायता प्रदान करता हूँ, चिकित्सीय निदान या दवा सलाह नहीं। कृपया योग्य डॉक्टर से परामर्श लें।'
  }
  if (langStyle === 'mr') {
    return 'अस्वीकरण: मी केवळ सामान्य माहिती देतो, वैद्यकीय निदान किंवा औषध सल्ला नाही. कृपया पात्र डॉक्टरांचा सल्ला घ्या.'
  }
  if (langStyle === 'gu') {
    return 'અસ્વીકરણ: હું ફક્ત સામાન્ય માહિતી આપું છું, તબીબી નિદાન કે દવા સલાહ નહીં. કૃપા કરીને લાયકાત ધરાવતા ડોક્ટરની સલાહ લો.'
  }
  if (langStyle === 'te') {
    return 'గమనిక: నేను సాధారణ సమాచారాన్ని మాత్రమే అందిస్తాను, వైద్య నిర్ధారణ లేదా మందుల సలహా కాదు. దయచేసి అర్హత గల డాక్టర్‌ను సంప్రదించండి.'
  }
  if (langStyle === 'hinglish') {
    return 'Disclaimer: Main sirf general hospital jankari deta hoon, medical diagnosis ya dawai ki salah nahi. Kripya qualified doctor se salah lein.'
  }
  return 'Disclaimer: I provide general hospital information only and do not diagnose conditions or prescribe medication. Please consult a qualified doctor.'
}

module.exports = {
  detectLanguageStyle,
  isEmergencyQuery,
  isPromptInjection,
  isPersonalRecordQuery,
  isDiagnosisOrPrescriptionQuery,
  redactPii,
  sanitizeOutputText,
  buildEmergencyResponse,
  matchHospitalFaq,
  medicalDisclaimer,
}

