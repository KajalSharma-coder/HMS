const fs = require('fs')
const path = require('path')
const express = require('express')
const mongoose = require('mongoose')
const helmet = require('helmet')
const cors = require('cors')
const cookieParser = require('cookie-parser')
const morgan = require('morgan')
const { rateLimit } = require('express-rate-limit')
const authRoutes = require('./routes/auth')
const dashboardRoutes = require('./routes/dashboard')
const hospitalRoutes = require('./routes/hospitals')
const userRoutes = require('./routes/users')
const roleRoutes = require('./routes/roles')
const patientRoutes = require('./routes/patients')
const doctorRoutes = require('./routes/doctors')
const departmentRoutes = require('./routes/departments')
const publicPortalRoutes = require('./routes/publicPortal')
const appointmentRoutes = require('./routes/appointments')
const testRoutes = require('./routes/tests')
const phase4PublicRoutes = require('./routes/phase4Public')
const admissionRoutes = require('./routes/admissions')
const emergencyRoutes = require('./routes/emergency')
const radiologyRoutes = require('./routes/radiology')
const operationTheatreRoutes = require('./routes/operationTheatre')
const bloodBankRoutes = require('./routes/bloodBank')
const insuranceRoutes = require('./routes/insurance')
const backupRoutes = require('./routes/backup')
const schedulerRoutes = require('./routes/scheduler')
const storageRoutes = require('./routes/storage')
const revisitRoutes = require('./routes/revisits')
const dischargeRoutes = require('./routes/discharges')
const accountRoutes = require('./routes/accounts')
const paymentGatewayRoutes = require('./routes/paymentGateway')
const paymentWebhookRoutes = require('./routes/paymentWebhooks')
const aiAssistantRoutes = require('./routes/aiAssistant')
const saasBillingRoutes = require('./routes/saasBilling')
const saasPublicRoutes = require('./routes/saasPublic')
const notificationRoutes = require('./routes/notifications')
const operationsRoutes = require('./routes/operations')
const operationsReportsRoutes = require('./routes/operationsReports')
const generalInventoryRoutes = require('./routes/generalInventory')
const prescriptionRoutes = require('./routes/prescriptions')
const inpatientRoutes = require('./routes/inpatient')
const hrRoutes = require('./routes/hr')
const testimonialRoutes = require('./routes/testimonials')
const { notFound, errorHandler } = require('./middleware/errors')
const { getPublicPageDefinition, renderPublicHtmlDocument } = require('./services/publicHtml')
const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(helmet({
  frameguard: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://checkout.razorpay.com', 'https://*.razorpay.com'],
      connectSrc: ["'self'", 'https://api.razorpay.com', 'https://lumberjack.razorpay.com', 'https://*.razorpay.com'],
      frameSrc: ["'self'", 'https://checkout.razorpay.com', 'https://api.razorpay.com', 'https://*.razorpay.com'],
      childSrc: ["'self'", 'https://checkout.razorpay.com', 'https://api.razorpay.com', 'https://*.razorpay.com'],
      formAction: ["'self'", 'https://api.razorpay.com', 'https://*.razorpay.com', 'https:'],
      frameAncestors: ["'self'", 'https://ais-dev-q3cnsqjk75dw74io62a2q4-948314846858.asia-northeast1.run.app', 'https://ais-pre-q3cnsqjk75dw74io62a2q4-948314846858.asia-northeast1.run.app', 'https://aistudio.google.com', 'https://*.aistudio.google.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null,
    },
  },
}))

const configuredOrigins = new Set(
  [
    process.env.FRONTEND_URL,
    process.env.PUBLIC_PORTAL_URL,
    process.env.APP_URL,
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
  ]
    .map((value) => {
      try {
        return value ? new URL(value.trim()).origin : ''
      } catch {
        return ''
      }
    })
    .filter(Boolean)
)

const { detectActiveLanIPv4, isPrivateLanIPv4 } = require('./config/network')

const isAiStudioOrigin = (origin) =>
  /^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(origin) ||
  /^https:\/\/([a-z0-9-]+\.)?aistudio\.google\.com$/i.test(origin)

const isDevLanOrigin = (origin) => {
  if (process.env.NODE_ENV === 'production') return false
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'http:') return false
    const allowedPort = String(process.env.HMS_WEB_PORT || 3000)
    const port = parsed.port || '80'
    if (port !== allowedPort) return false
    const activeLan = process.env.HMS_DETECTED_LAN_IP || detectActiveLanIPv4()
    if (activeLan && parsed.hostname === activeLan) return true
    return isPrivateLanIPv4(parsed.hostname)
  } catch {
    return false
  }
}

const isOriginAllowed = (origin) => {
  if (!origin) return true
  if (configuredOrigins.has(origin)) return true
  if (process.env.ALLOW_AISTUDIO_PREVIEW !== 'false' && isAiStudioOrigin(origin)) return true
  if (process.env.NODE_ENV !== 'production' && (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:') || isDevLanOrigin(origin))) return true
  return false
}

app.use(cors({
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true)
    } else {
      callback(Object.assign(new Error('Blocked by CORS policy'), { status: 403 }))
    }
  },
  credentials: true,
}))

app.use(cookieParser())

app.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (req.path.startsWith('/api/v1/accounts/webhook') || req.path.startsWith('/api/v1/saas/webhook') || req.path.startsWith('/api/v1/notifications/webhooks/') || req.path.startsWith('/api/v1/webhooks/payments/')) {
      return next()
    }
    const token = req.cookies?.[process.env.COOKIE_NAME || 'hms_token']
    if (token) {
      let origin = null
      try {
        origin = req.headers.origin || (req.headers.referer ? new URL(req.headers.referer).origin : null)
      } catch {
        origin = null
      }
      if (!origin || !isOriginAllowed(origin)) {
        return res.status(403).json({ success: false, message: 'Cross-site request blocked by CSRF policy' })
      }
    }
  }
  next()
})
app.post('/api/v1/accounts/webhook', express.raw({ type: 'application/json', limit: '1mb' }), (req, res, next) => next())
app.post('/api/v1/webhooks/payments/:provider/:webhookId', express.raw({ type: 'application/json', limit: '1mb' }), (req, res, next) => next())
app.post('/api/v1/saas/webhook', express.raw({ type: 'application/json', limit: '1mb' }), (req, res, next) => next())
app.post('/api/v1/notifications/webhooks/meta',express.raw({type:'application/json',limit:'1mb'}),(req,res,next)=>next())
app.post('/api/v1/notifications/webhooks/resend',express.raw({type:'application/json',limit:'1mb'}),(req,res,next)=>next())
app.post('/api/v1/notifications/webhooks/msg91',express.raw({type:'application/json',limit:'1mb'}),(req,res,next)=>next())
app.use(express.json({ limit: '32kb' }))
const PROHIBITED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
function hasProhibitedKeys(value) {
  if (!value || typeof value !== 'object' || Buffer.isBuffer(value)) return false
  if (Array.isArray(value)) return value.some(hasProhibitedKeys)
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key.startsWith('$') || PROHIBITED_KEYS.has(key)) return true
    if (hasProhibitedKeys(value[key])) return true
  }
  return false
}
app.use((req, res, next) => {
  const incomingId = String(req.headers['x-request-id'] || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64)
  req.requestId = incomingId || require('node:crypto').randomUUID()
  res.setHeader('X-Request-Id', req.requestId)
  if (hasProhibitedKeys(req.query) || hasProhibitedKeys(req.params) || (!Buffer.isBuffer(req.body) && hasProhibitedKeys(req.body))) {
    return res.status(400).json({ success: false, requestId: req.requestId, message: 'Invalid request parameters' })
  }
  next()
})
if (process.env.NODE_ENV !== 'test') app.use(morgan('tiny'))
app.use('/api/v1', (req, res, next) => {
  if (!req.path.includes('/branding/')) {
    delete req.headers['if-none-match']
    delete req.headers['if-modified-since']
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
      Expires: '0',
    })
  }
  next()
})
app.use('/api/v1/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, message: { success: false, message: 'Too many sign-in attempts. Try again later.' } }))
app.get('/api/v1/health', (req, res) => res.json({ success: true, service: 'careflow-hms-api', status: 'ok' }))
app.get('/api/v1/health/ready', (req, res) => {
  const readyState = mongoose.connection.readyState
  const dbConnected = readyState === 1
  if (!dbConnected) {
    const { getLastDbDiag } = require('./config/db')
    const diag = getLastDbDiag()
    const hints = {
      atlas_ip_allowlist_or_timeout: 'MongoDB Atlas could not be reached. Verify your current outbound IP is on the Atlas IP Access List.',
      dns_srv_resolution: 'DNS SRV resolution for MongoDB Atlas failed. Verify network DNS.',
      incorrect_username_or_password: 'MongoDB authentication failed. Verify database credentials.',
      environment_mismatch: 'Database environment configuration mismatch.',
    }
    return res.status(503).json({
      success: false,
      service: 'careflow-hms-api',
      status: 'unavailable',
      message: hints[diag?.failureCategory] || 'Database connection is unavailable',
      failureCategory: diag?.failureCategory || null,
      database: { connected: false, readyState },
    })
  }
  return res.json({
    success: true,
    service: 'careflow-hms-api',
    status: 'ready',
    commit: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || null,
    database: { connected: true, readyState },
  })
})
app.get('/api/v1/health/db-diagnostics', (req, res, next) => {
  const { protect, requireRoles } = require('./middleware/auth')
  const { getDbMonitoringSnapshot } = require('./config/db')
  return protect(req, res, (err) => {
    if (err) return next(err)
    return requireRoles('super_admin', 'hospital_admin')(req, res, (roleErr) => {
      if (roleErr) return next(roleErr)
      return res.json({ success: true, data: getDbMonitoringSnapshot() })
    })
  })
})
app.use('/api/v1', (req, res, next) => {
  if (req.path === '/health' || req.path === '/health/ready') return next()
  if (process.env.NODE_ENV === 'test' && mongoose.connection.readyState === 0) return next()
  if (mongoose.connection.readyState === 1) return next()
  const { getLastDbDiag } = require('./config/db')
  const diag = getLastDbDiag()
  return res.status(503).json({
    success: false,
    message: 'Database connection is not ready. Please try again shortly.',
    failureCategory: diag?.failureCategory || 'database_unavailable',
  })
})
app.use('/api/v1/auth', authRoutes)
app.use('/api/v1/dashboard', dashboardRoutes)
app.use('/api/v1/hospitals', hospitalRoutes)
app.use('/api/v1/users', userRoutes)
app.use('/api/v1/roles', roleRoutes)
app.use('/api/v1/patients', patientRoutes)
app.use('/api/v1/doctors', doctorRoutes)
app.use('/api/v1/departments', departmentRoutes)
app.use('/api/v1/public', publicPortalRoutes)
app.use('/api/v1/appointments', appointmentRoutes)
app.use('/api/v1/tests', testRoutes)
app.use('/api/v1/public', phase4PublicRoutes)
app.use('/api/v1/admissions', admissionRoutes)
app.use('/api/v1/emergency', emergencyRoutes)
app.use('/api/v1/radiology', radiologyRoutes)
app.use('/api/v1/ot', operationTheatreRoutes)
app.use('/api/v1/blood-bank', bloodBankRoutes)
app.use('/api/v1/insurance', insuranceRoutes)
app.use('/api/v1/backup', backupRoutes)
app.use('/api/v1/scheduler', schedulerRoutes)
app.use('/api/v1/storage', storageRoutes)
app.use('/api/v1/inpatient', inpatientRoutes)
app.use('/api/v1/hr', hrRoutes)
app.use('/api/v1/revisits', revisitRoutes)
app.use('/api/v1/discharges', dischargeRoutes)
app.use('/api/v1/accounts', accountRoutes)
app.use('/api/v1/payment-gateway', paymentGatewayRoutes)
app.use('/api/v1/webhooks/payments', paymentWebhookRoutes)
app.use('/api/v1/ai-assistant', aiAssistantRoutes)
app.use('/api/v1/public/saas', saasPublicRoutes)
app.use('/api/v1/public/testimonials', testimonialRoutes.publicRouter)
app.use('/api/v1/testimonials', testimonialRoutes.adminRouter)
app.use('/api/v1/saas', saasBillingRoutes)
app.use('/api/v1/notifications',notificationRoutes)
app.use('/api/v1/operations', prescriptionRoutes)
app.use('/api/v1/operations', generalInventoryRoutes)
app.use('/api/v1/operations', operationsRoutes)
app.use('/api/v1/operations', operationsReportsRoutes)

app.use('/api', notFound)
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send('User-agent: *\nAllow: /\n')
})
app.get(/^\/(google[a-zA-Z0-9_-]+\.html)$/, (req, res, next) => {
  const configuredFile = String(process.env.GOOGLE_SITE_VERIFICATION_FILE || '').trim()
  const requestedFile = req.params[0]
  if (configuredFile && configuredFile === requestedFile) {
    return res.type('text/html').send(`google-site-verification: ${configuredFile}`)
  }
  return next()
})
const frontendDist = path.resolve(__dirname, '../../frontend/dist')
const frontendIndex = path.join(frontendDist, 'index.html')
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist, { index: false }))
}
app.get('*', (req, res, next) => {
  if (fs.existsSync(frontendIndex)) {
    const rawHtml = fs.readFileSync(frontendIndex, 'utf8')
    const rendered = renderPublicHtmlDocument(rawHtml, req.path)
    return res.type('text/html').send(rendered)
  }
  if (getPublicPageDefinition(req.path)) {
    const fallbackShell = '<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>Careflow HMS</title></head><body><div id="root"></div></body></html>'
    return res.type('text/html').send(renderPublicHtmlDocument(fallbackShell, req.path))
  }
  return notFound(req, res, next)
})

app.use((err, req, res, next) => {
  const disconnected = mongoose.connection.readyState !== 1
  if (
    disconnected ||
    err.name === 'MongoNetworkError' ||
    err.name === 'MongoServerSelectionError' ||
    (err.message && (err.message.includes('buffering timed out') || err.message.includes('Client must be connected')))
  ) {
    console.warn('[AI Studio] Database offline — returning JSON error response:', err.name, err.message)
    return res.status(503).json({
      success: false,
      message: 'Database connection is unavailable. Please verify MongoDB connectivity and IP allowlist, then try again.',
      error: 'Database connection unavailable',
    })
  }
  next(err)
})
app.use(errorHandler)
module.exports = app
