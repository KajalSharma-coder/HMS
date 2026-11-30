const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { paise, validCheckoutSignature, gatewayConfigured } = require('../src/services/payments')

test('payment amounts use safe integer paise', () => {
  assert.equal(paise(125.5), 12550)
  assert.throws(() => paise(-1), /Invalid service amount/)
  assert.throws(() => paise(Number.MAX_SAFE_INTEGER), /supported range/)
})

test('Razorpay checkout signature uses order and payment ids and rejects tampering', () => {
  const oldSecret = process.env.RAZORPAY_KEY_SECRET
  process.env.RAZORPAY_KEY_SECRET = 'test-only-secret'
  const signature = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update('order_123|pay_456').digest('hex')
  assert.equal(validCheckoutSignature('order_123', 'pay_456', signature), true)
  assert.equal(validCheckoutSignature('order_123', 'pay_wrong', signature), false)
  assert.equal(validCheckoutSignature('order_123', 'pay_456', '00'.repeat(32)), false)
  if (oldSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET
  else process.env.RAZORPAY_KEY_SECRET = oldSecret
})

test('gateway configuration refuses live mode', () => {
  const old = { id: process.env.RAZORPAY_KEY_ID, secret: process.env.RAZORPAY_KEY_SECRET, mode: process.env.RAZORPAY_MODE }
  process.env.RAZORPAY_KEY_ID = 'rzp_test_key'; process.env.RAZORPAY_KEY_SECRET = 'test-secret'; process.env.RAZORPAY_MODE = 'live'
  assert.equal(gatewayConfigured(), false)
  process.env.RAZORPAY_MODE = 'test'
  assert.equal(gatewayConfigured(), true)
  for (const [key, value] of [['RAZORPAY_KEY_ID', old.id], ['RAZORPAY_KEY_SECRET', old.secret], ['RAZORPAY_MODE', old.mode]]) value === undefined ? delete process.env[key] : process.env[key] = value
})
