const express = require('express')
const crypto = require('node:crypto')
const Payment = require('../models/Payment')
const Refund = require('../models/Refund')
const WebhookEvent = require('../models/PaymentWebhookEvent')
const { capture, finalizeRefund } = require('../services/payments')
const { verifyHospitalWebhookSignature } = require('../services/paymentGateways/gatewayManager')
const { notifyEvent } = require('../services/notifications')

const router = express.Router()

router.post('/:provider/:webhookId', async (req, res) => {
  const { provider, webhookId } = req.params
  const raw = req.body
  if (!Buffer.isBuffer(raw)) {
    return res.status(400).json({ success: false, message: 'Raw request body is required for webhook verification' })
  }

  const signature = req.get('x-razorpay-signature') || ''
  let verified
  try {
    verified = await verifyHospitalWebhookSignature({
      webhookId,
      provider,
      rawBody: raw,
      signature,
    })
  } catch (err) {
    console.warn('[gateway-webhook] verification_error', JSON.stringify({ provider, webhookId, error: err.message }))
    return res.status(400).json({ success: false, message: 'Webhook verification failed' })
  }

  if (!verified.matched) {
    const status = verified.reason === 'unknown_webhook_id' ? 404 : 400
    return res.status(status).json({
      success: false,
      message: verified.reason === 'unknown_webhook_id' ? 'Unknown webhook endpoint' : 'Invalid webhook signature',
    })
  }

  let event
  try {
    event = JSON.parse(raw.toString('utf8'))
  } catch {
    return res.status(400).json({ success: false, message: 'Invalid webhook payload' })
  }

  const eventId = req.get('x-razorpay-event-id')
  if (!eventId) {
    return res.status(400).json({ success: false, message: 'Missing webhook event identifier' })
  }

  try {
    const exists = await WebhookEvent.findOne({ eventId })
    if (exists) {
      return res.json({ success: true, duplicate: true })
    }

    const hospitalId = verified.hospitalId
    const matchedMode = verified.mode
    let resolvedPaymentId = ''
    let resolvedMerchant = verified.gatewayDoc?.merchantAccountId || ''

    // Mark webhook endpoint as verified on first valid signed delivery
    await verified.gatewayDoc.updateOne({
      $set: { webhookStatus: 'verified', lastWebhookAt: new Date() },
    })

    if (event.event === 'payment.captured') {
      const entity = event.payload?.payment?.entity
      const payment =
        entity &&
        (await Payment.findOne({
          hospital: hospitalId,
          gatewayOrderId: entity.order_id,
          gatewayMode: matchedMode,
        }))
      if (payment && entity.amount === payment.amountPaise && entity.currency === payment.currency) {
        resolvedPaymentId = payment.paymentId
        resolvedMerchant = payment.merchantAccountId || resolvedMerchant
        await capture(payment, entity.id, entity.method, 'tenant_webhook', {
          gatewayFeePaise: Number(entity.fee || 0),
          gatewayTaxPaise: Number(entity.tax || 0),
        })
      }
    }

    if (event.event === 'order.paid') {
      const orderEntity = event.payload?.order?.entity
      const payEntity = event.payload?.payment?.entity
      const orderId = orderEntity?.id || payEntity?.order_id
      const payment =
        orderId &&
        (await Payment.findOne({
          hospital: hospitalId,
          gatewayOrderId: orderId,
          gatewayMode: matchedMode,
        }))
      if (
        payment &&
        (orderEntity?.amount ?? payEntity?.amount) === payment.amountPaise &&
        (orderEntity?.currency ?? payEntity?.currency) === payment.currency
      ) {
        resolvedPaymentId = payment.paymentId
        resolvedMerchant = payment.merchantAccountId || resolvedMerchant
        if (payEntity?.id && !['captured', 'partially_refunded', 'refunded'].includes(payment.status)) {
          await capture(payment, payEntity.id, payEntity.method || 'order_paid', 'tenant_webhook_order_paid', {
            gatewayFeePaise: Number(payEntity.fee || 0),
            gatewayTaxPaise: Number(payEntity.tax || 0),
          })
        }
      }
    }

    if (event.event === 'payment.failed') {
      const entity = event.payload?.payment?.entity
      const payment =
        entity &&
        (await Payment.findOne({
          hospital: hospitalId,
          gatewayOrderId: entity.order_id,
          gatewayMode: matchedMode,
          status: { $nin: ['captured', 'partially_refunded', 'refunded'] },
        }))
      const eventAt = entity?.created_at ? new Date(entity.created_at * 1000) : new Date()
      if (
        payment &&
        entity.amount === payment.amountPaise &&
        entity.currency === payment.currency &&
        (!payment.gatewayStatusAt || eventAt >= payment.gatewayStatusAt)
      ) {
        resolvedPaymentId = payment.paymentId
        payment.status = 'failed'
        payment.gatewayStatusAt = eventAt
        payment.gatewayPaymentId = entity.id || payment.gatewayPaymentId
        payment.activeServiceKey = undefined
        payment.timeline.push({ status: 'failed', source: 'tenant_webhook' })
        await payment.save()
        void notifyEvent({
          hospitalId: payment.hospital,
          patientId: payment.patient,
          eventType: 'payment_failed',
          idempotencyKey: `payment:${payment._id}:failed:${eventId}`,
          variables: { amount: `INR ${(payment.amountPaise / 100).toFixed(2)}` },
        })
      }
    }

    if (event.event === 'payment.authorized') {
      const entity = event.payload?.payment?.entity
      const payment =
        entity &&
        (await Payment.findOne({
          hospital: hospitalId,
          gatewayOrderId: entity.order_id,
          gatewayMode: matchedMode,
          status: { $nin: ['captured', 'partially_refunded', 'refunded'] },
        }))
      const eventAt = entity?.created_at ? new Date(entity.created_at * 1000) : new Date()
      if (
        payment &&
        entity.amount === payment.amountPaise &&
        entity.currency === payment.currency &&
        (!payment.gatewayStatusAt || eventAt >= payment.gatewayStatusAt)
      ) {
        resolvedPaymentId = payment.paymentId
        payment.status = 'authorized'
        payment.gatewayStatusAt = eventAt
        payment.gatewayPaymentId = entity.id
        payment.timeline.push({ status: 'authorized', source: 'tenant_webhook' })
        await payment.save()
      }
    }

    if (['refund.created', 'refund.processed', 'refund.failed'].includes(event.event)) {
      const entity = event.payload?.refund?.entity
      let refund =
        entity &&
        (await Refund.findOne({
          hospital: hospitalId,
          $or: [
            { gatewayRefundId: entity.id },
            ...(entity.notes?.refundId ? [{ refundId: entity.notes.refundId }] : []),
          ],
        }))
      let refundPayment = refund
        ? await Payment.findOne({ _id: refund.payment, hospital: hospitalId })
        : entity?.payment_id
          ? await Payment.findOne({ hospital: hospitalId, gatewayPaymentId: entity.payment_id })
          : null

      if (refundPayment && (refundPayment.gatewayMode || 'test') !== matchedMode) {
        refundPayment = null
      }

      if (
        !refund &&
        refundPayment &&
        entity?.id &&
        Number.isSafeInteger(entity.amount) &&
        entity.amount > 0 &&
        ['refund.created', 'refund.processed'].includes(event.event)
      ) {
        const remainingRefundable = Math.max(
          0,
          Number(refundPayment.amountPaise || 0) - Number(refundPayment.refundPaise || 0)
        )
        if (entity.amount <= remainingRefundable) {
          refund = await Refund.findOneAndUpdate(
            { hospital: hospitalId, gatewayRefundId: entity.id },
            {
              $setOnInsert: {
                refundId: `RFD-${crypto.randomUUID()}`,
                hospital: hospitalId,
                payment: refundPayment._id,
                amountPaise: entity.amount,
                reason: String(entity.notes?.reason || 'Initiated via Razorpay Dashboard').slice(0, 500),
                status: 'processing',
                gatewayRefundId: entity.id,
                timeline: [{ status: 'processing', source: 'tenant_webhook_external' }],
              },
            },
            { upsert: true, returnDocument: 'after' }
          )
        }
      }

      if (refund && refundPayment) {
        resolvedPaymentId = refundPayment.paymentId
        if (
          event.event === 'refund.created' &&
          refundPayment.gatewayPaymentId === entity.payment_id &&
          entity.amount === refund.amountPaise
        ) {
          refund.gatewayRefundId = refund.gatewayRefundId || entity.id
          if (['requested', 'approved'].includes(refund.status)) refund.status = 'processing'
          if (refund.status === 'processing') {
            refund.timeline.push({ status: 'processing', source: 'tenant_webhook_refund_created' })
            await refund.save()
          }
        }
        if (
          event.event === 'refund.processed' &&
          refundPayment.gatewayPaymentId === entity.payment_id &&
          entity.amount === refund.amountPaise
        ) {
          await finalizeRefund(refund, entity.id, 'tenant_webhook_refund_processed')
        }
        if (event.event === 'refund.failed' && ['processing', 'approved'].includes(refund.status)) {
          refund.status = 'failed'
          refund.timeline.push({
            status: 'failed',
            source: 'tenant_webhook',
            note: String(entity?.failure_reason || '').slice(0, 200),
          })
          await refund.save()
        }
      }
    }

    const isFinancialEvent = [
      'payment.captured',
      'order.paid',
      'payment.failed',
      'payment.authorized',
      'refund.created',
      'refund.processed',
      'refund.failed',
    ].includes(event.event)

    if (isFinancialEvent && !resolvedPaymentId) {
      return res.status(200).json({
        success: true,
        reconciled: false,
        unmatched: true,
        gatewayMode: matchedMode,
        message: 'No matching hospital payment found for webhook event',
      })
    }

    await WebhookEvent.create({
      eventId,
      eventType: event.event,
      gatewayMode: matchedMode,
      hospital: hospitalId,
      merchantAccountId: resolvedMerchant,
      paymentId: resolvedPaymentId,
      replayChecked: true,
    })

    return res.json({ success: true, reconciled: true, gatewayMode: matchedMode })
  } catch (error) {
    if (error.code === 11000) return res.json({ success: true, duplicate: true })
    console.error('[gateway-webhook] processing_failed', error.message)
    return res.status(500).json({ success: false, message: 'Webhook processing failed' })
  }
})

module.exports = router

