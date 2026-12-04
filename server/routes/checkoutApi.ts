import { Router } from 'express';
import { desc, eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db } from '../../src/db/index.ts';
import {
  checkoutSessions,
  merchants,
  payments,
  providerTransactions,
} from '../../src/db/schema.ts';
import {
  cancelPaymentIntent,
  GatewayError,
  getPaymentForMerchant,
  verifyAndConfirmPayment,
} from '../core/paymentEngine.ts';

const router = Router();

// GET /api/checkout/:token
router.get('/:token', async (req, res) => {
  try {
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.token, req.params.token))
      .limit(1);

    if (!session) {
      return res.status(404).json({ error: 'Checkout session not found.' });
    }

    const payment = await getPaymentForMerchant(session.paymentId, session.merchantId);
    const [merchant] = await db
      .select({
        id: merchants.id,
        businessName: merchants.businessName,
        enabledPaymentMethods: merchants.enabledPaymentMethods,
      })
      .from(merchants)
      .where(eq(merchants.id, session.merchantId))
      .limit(1);

    const [provTx] = await db
      .select()
      .from(providerTransactions)
      .where(eq(providerTransactions.paymentId, payment.id))
      .orderBy(desc(providerTransactions.createdAt))
      .limit(1);

    const qrPayload =
      typeof provTx?.responsePayloadRedacted?.qrPayload === 'string'
        ? provTx.responsePayloadRedacted.qrPayload
        : null;

    let qrSvg: string | null = null;
    if (qrPayload) {
      qrSvg = await QRCode.toString(qrPayload, {
        type: 'svg',
        margin: 1,
        width: 220,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
    }

    return res.json({
      session: {
        id: session.id,
        token: session.token,
        status: payment.status === 'expired' ? 'expired' : session.status,
        selectedMethod: session.selectedMethod,
        expiresAt: session.expiresAt.toISOString(),
      },
      merchant: {
        id: merchant?.id ?? session.merchantId,
        businessName: merchant?.businessName ?? 'Merchant',
        enabledPaymentMethods: merchant?.enabledPaymentMethods ?? ['banglaqr'],
      },
      payment: {
        id: payment.id,
        merchantOrderRef: payment.merchantOrderRef,
        amount: payment.amountDecimal,
        currency: payment.currency,
        status: payment.status,
        environment: payment.environment,
        isSimulated: payment.isSimulated,
        description: payment.description,
        originDomain: payment.originDomain,
        customerName: payment.customerName,
        returnUrl: payment.returnUrl,
        cancelUrl: payment.cancelUrl,
        paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
      },
      provider: {
        code: payment.providerCode,
        externalRef: provTx?.externalRef ?? null,
        qrPayload,
        qrSvg,
        qrStandardLabel:
          typeof provTx?.responsePayloadRedacted?.qrStandardLabel === 'string'
            ? provTx.responsePayloadRedacted.qrStandardLabel
            : 'SANDBOX SIMULATION — TEST ENVIRONMENT ONLY',
      },
    });
  } catch (err) {
    if (err instanceof GatewayError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Checkout load error:', err);
    return res.status(500).json({ error: 'Unable to load checkout session.' });
  }
});

// POST /api/checkout/:token/pay
router.post('/:token/pay', async (req, res) => {
  try {
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.token, req.params.token))
      .limit(1);

    if (!session) {
      return res.status(404).json({ error: 'Checkout session not found.' });
    }

    const action = req.body?.outcome === 'fail' ? 'fail' : 'approve';
    const updated = await verifyAndConfirmPayment({
      paymentId: session.paymentId,
      actorType: 'checkout_customer',
      actorId: session.id,
      action,
    });

    return res.json({
      paymentId: updated.id,
      status: updated.status,
      isSimulated: updated.isSimulated,
      returnUrl: updated.returnUrl,
      paidAt: updated.paidAt ? updated.paidAt.toISOString() : null,
    });
  } catch (err) {
    if (err instanceof GatewayError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Checkout confirm error:', err);
    return res.status(500).json({ error: 'Unable to confirm payment.' });
  }
});

// POST /api/checkout/:token/cancel
router.post('/:token/cancel', async (req, res) => {
  try {
    const [session] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.token, req.params.token))
      .limit(1);

    if (!session) {
      return res.status(404).json({ error: 'Checkout session not found.' });
    }

    const updated = await cancelPaymentIntent({
      paymentId: session.paymentId,
      merchantId: session.merchantId,
      actorType: 'checkout_customer',
      actorId: session.id,
    });

    return res.json({
      paymentId: updated.id,
      status: updated.status,
      cancelUrl: updated.cancelUrl,
    });
  } catch (err) {
    if (err instanceof GatewayError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Checkout cancel error:', err);
    return res.status(500).json({ error: 'Unable to cancel payment.' });
  }
});

export default router;
