const razorpayAdapter = require('./razorpayAdapter')

const ADAPTERS = {
  razorpay: razorpayAdapter,
}

function getGatewayAdapter(provider = 'razorpay') {
  const key = String(provider || 'razorpay').toLowerCase()
  const adapter = ADAPTERS[key]
  if (!adapter) {
    throw Object.assign(new Error(`Payment gateway provider "${provider}" is not supported`), {
      status: 400,
      code: 'UNSUPPORTED_PAYMENT_GATEWAY',
    })
  }
  return adapter
}

function listSupportedProviders() {
  return Object.values(ADAPTERS).map((a) => ({
    id: a.provider,
    name: a.displayName,
    supported: true,
    modes: ['test', 'live'],
  }))
}

module.exports = {
  getGatewayAdapter,
  listSupportedProviders,
}

