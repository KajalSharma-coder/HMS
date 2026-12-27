const mongoose = require('mongoose')

const emailQuotaUsageSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    provider: { type: String, default: 'resend', index: true },
    periodType: { type: String, enum: ['daily', 'monthly'], required: true },
    periodKey: { type: String, required: true },
    count: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
)

const EmailQuotaUsage =
  mongoose.models.EmailQuotaUsage || mongoose.model('EmailQuotaUsage', emailQuotaUsageSchema)

function getQuotaConfig(env = process.env) {
  const dailyLimit = Math.max(1, Number(env.RESEND_DAILY_LIMIT) || 100)
  const monthlyLimit = Math.max(dailyLimit, Number(env.RESEND_MONTHLY_LIMIT) || 3000)
  const criticalReserve = Math.min(
    Math.floor(dailyLimit / 2),
    Math.max(0, env.RESEND_CRITICAL_RESERVE !== undefined ? Number(env.RESEND_CRITICAL_RESERVE) : 20)
  )
  return { dailyLimit, monthlyLimit, criticalReserve }
}

function getPeriodKeys(now = new Date()) {
  const iso = now.toISOString()
  return {
    dailyKey: iso.slice(0, 10),
    monthlyKey: iso.slice(0, 7),
  }
}

async function reserveEmailQuota({ provider = 'resend', priority = 'normal', env = process.env, now = new Date() } = {}) {
  if (mongoose.connection.readyState !== 1) {
    return { allowed: true, tracked: false }
  }
  const { dailyLimit, monthlyLimit, criticalReserve } = getQuotaConfig(env)
  const effectiveDailyCap = priority === 'critical' ? dailyLimit : Math.max(0, dailyLimit - criticalReserve)
  const effectiveMonthlyCap = priority === 'critical' ? monthlyLimit : Math.max(0, monthlyLimit - criticalReserve)
  const { dailyKey, monthlyKey } = getPeriodKeys(now)
  const dailyDocKey = `${provider}:daily:${dailyKey}`
  const monthlyDocKey = `${provider}:monthly:${monthlyKey}`

  const dailyDoc = await EmailQuotaUsage.findOneAndUpdate(
    {
      key: dailyDocKey,
      $or: [{ count: { $lt: effectiveDailyCap } }, { count: { $exists: false } }],
    },
    {
      $inc: { count: 1 },
      $setOnInsert: { provider, periodType: 'daily', periodKey: dailyKey },
    },
    { upsert: true, returnDocument: 'after' }
  ).catch((err) => {
    if (err?.code === 11000) return null
    throw err
  })

  if (!dailyDoc || dailyDoc.count > effectiveDailyCap) {
    if (dailyDoc && dailyDoc.count > effectiveDailyCap) {
      await EmailQuotaUsage.updateOne({ _id: dailyDoc._id }, { $inc: { count: -1 } }).catch(() => {})
    }
    return {
      allowed: false,
      tracked: true,
      reason: priority === 'critical'
        ? 'Daily email quota reached'
        : 'Daily non-critical email quota reserved for critical authentication emails',
      period: 'daily',
      dailyLimit,
      monthlyLimit,
      criticalReserve,
    }
  }

  const monthlyDoc = await EmailQuotaUsage.findOneAndUpdate(
    {
      key: monthlyDocKey,
      $or: [{ count: { $lt: effectiveMonthlyCap } }, { count: { $exists: false } }],
    },
    {
      $inc: { count: 1 },
      $setOnInsert: { provider, periodType: 'monthly', periodKey: monthlyKey },
    },
    { upsert: true, returnDocument: 'after' }
  ).catch((err) => {
    if (err?.code === 11000) return null
    throw err
  })

  if (!monthlyDoc || monthlyDoc.count > effectiveMonthlyCap) {
    await EmailQuotaUsage.updateOne({ _id: dailyDoc._id }, { $inc: { count: -1 } }).catch(() => {})
    if (monthlyDoc && monthlyDoc.count > effectiveMonthlyCap) {
      await EmailQuotaUsage.updateOne({ _id: monthlyDoc._id }, { $inc: { count: -1 } }).catch(() => {})
    }
    return {
      allowed: false,
      tracked: true,
      reason: priority === 'critical'
        ? 'Monthly email quota reached'
        : 'Monthly non-critical email quota reserved for critical authentication emails',
      period: 'monthly',
      dailyLimit,
      monthlyLimit,
      criticalReserve,
    }
  }

  return {
    allowed: true,
    tracked: true,
    dailyUsed: dailyDoc.count,
    monthlyUsed: monthlyDoc.count,
    dailyLimit,
    monthlyLimit,
    criticalReserve,
  }
}

async function getEmailQuotaSnapshot({ provider = 'resend', env = process.env, now = new Date() } = {}) {
  const { dailyLimit, monthlyLimit, criticalReserve } = getQuotaConfig(env)
  if (mongoose.connection.readyState !== 1) {
    return { dailyUsed: 0, monthlyUsed: 0, dailyLimit, monthlyLimit, criticalReserve }
  }
  const { dailyKey, monthlyKey } = getPeriodKeys(now)
  const [dailyDoc, monthlyDoc] = await Promise.all([
    EmailQuotaUsage.findOne({ key: `${provider}:daily:${dailyKey}` }).select('count').lean(),
    EmailQuotaUsage.findOne({ key: `${provider}:monthly:${monthlyKey}` }).select('count').lean(),
  ])
  return {
    dailyUsed: dailyDoc?.count || 0,
    monthlyUsed: monthlyDoc?.count || 0,
    dailyLimit,
    monthlyLimit,
    criticalReserve,
  }
}

module.exports = {
  EmailQuotaUsage,
  getQuotaConfig,
  reserveEmailQuota,
  getEmailQuotaSnapshot,
}

