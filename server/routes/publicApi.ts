import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import { merchants, paymentProviders, payments, paymentTransactions } from '../../src/db/schema.ts';
import {
  AuthenticatedRequest,
  requireMerchantApiKey,
  requirePermission,
} from '../middleware/auth.ts';
import { rateLimitMiddleware } from '../middleware/rateLimit.ts';
import {
  cancelPaymentIntent,
  createPaymentIntent,
  createRefundForPayment,
  GatewayError,
  getPaymentForMerchant,
} from '../core/paymentEngine.ts';
import { BANGLAQR_REGULATORY_CONTRACT } from '../providers/banglaqr/BanglaQRContract.ts';

const router = Router();

router.use(rateLimitMiddleware);
router.use(requireMerchantApiKey);

function handleGatewayError(res: any, err: unknown) {
  if (err instanceof GatewayError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message },
    });
  }
  console.error('Public API error:', err);
  return res.status(500).json({
    error: { code: 'internal_error', message: 'An unexpected payment gateway error occurred.' },
  });
}

// POST /v1/payments
router.post('/payments', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const idempotencyKey =
      typeof req.headers['idempotency-key'] === 'string'
        ? req.headers['idempotency-key'].trim()
        : undefined;

    const result = await createPaymentIntent({
      merchantId: auth.merchantId,
      environment: auth.environment,
      idempotencyKey,
      body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
      actorRole: 'api_key',
      ipAddress: req.ip || null,
    });

    if (result.replayed) {
      res.setHeader('X-Idempotent-Replay', 'true');
    }
    return res.status(result.status).json(result.data);
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

// GET /v1/payments/:id
router.get('/payments/:id', requirePermission('payments:read'), async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const payment = await getPaymentForMerchant(req.params.id, auth.merchantId, auth.environment);
    return res.json({
      id: payment.id,
      merchantId: payment.merchantId,
      environment: payment.environment,
      merchantOrderRef: payment.merchantOrderRef,
      amount: payment.amountDecimal,
      refundedAmount: payment.refundedDecimal,
      currency: payment.currency,
      status: payment.status,
      paymentMethod: payment.paymentMethod,
      providerCode: payment.providerCode,
      customer: {
        name: payment.customerName,
        email: payment.customerEmail,
        phone: payment.customerPhone,
      },
      description: payment.description,
      isSimulated: payment.isSimulated,
      returnUrl: payment.returnUrl,
      cancelUrl: payment.cancelUrl,
      expiresAt: payment.expiresAt.toISOString(),
      paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
      createdAt: payment.createdAt.toISOString(),
    });
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

// GET /v1/payments/:id/status
router.get(
  '/payments/:id/status',
  requirePermission('payments:read'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const auth = req.merchantAuth!;
      const payment = await getPaymentForMerchant(req.params.id, auth.merchantId, auth.environment);
      return res.json({
        id: payment.id,
        merchantOrderRef: payment.merchantOrderRef,
        status: payment.status,
        amount: payment.amountDecimal,
        refundedAmount: payment.refundedDecimal,
        currency: payment.currency,
        isSimulated: payment.isSimulated,
        paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
        expiresAt: payment.expiresAt.toISOString(),
      });
    } catch (err) {
      return handleGatewayError(res, err);
    }
  }
);

// POST /v1/payments/:id/cancel
router.post(
  '/payments/:id/cancel',
  requirePermission('payments:write'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const auth = req.merchantAuth!;
      await getPaymentForMerchant(req.params.id, auth.merchantId, auth.environment);
      const updated = await cancelPaymentIntent({
        paymentId: req.params.id,
        merchantId: auth.merchantId,
        actorType: 'api_key',
        actorId: auth.apiKeyId,
      });
      return res.json({
        id: updated.id,
        status: updated.status,
        merchantOrderRef: updated.merchantOrderRef,
      });
    } catch (err) {
      return handleGatewayError(res, err);
    }
  }
);

// POST /v1/payments/:id/refund
router.post(
  '/payments/:id/refund',
  requirePermission('refunds:write'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const auth = req.merchantAuth!;
      await getPaymentForMerchant(req.params.id, auth.merchantId, auth.environment);
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 200)
          : 'Merchant API refund request';

      const refund = await createRefundForPayment({
        paymentId: req.params.id,
        merchantId: auth.merchantId,
        amount: req.body?.amount,
        reason,
        actorRole: 'api_key',
      });

      return res.status(201).json({
        id: refund.id,
        paymentId: refund.paymentId,
        amount: refund.amountDecimal,
        currency: refund.currency,
        reason: refund.reason,
        status: refund.status,
        providerRefundRef: refund.providerRefundRef,
        isSimulated: refund.isSimulated,
        createdAt: refund.createdAt.toISOString(),
      });
    } catch (err) {
      return handleGatewayError(res, err);
    }
  }
);

// GET /v1/transactions
router.get(
  '/transactions',
  requirePermission('transactions:read'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const auth = req.merchantAuth!;
      const rows = await db
        .select({
          id: paymentTransactions.id,
          paymentId: paymentTransactions.paymentId,
          type: paymentTransactions.type,
          amount: paymentTransactions.amountDecimal,
          currency: paymentTransactions.currency,
          status: paymentTransactions.status,
          actorType: paymentTransactions.actorType,
          notes: paymentTransactions.notes,
          createdAt: paymentTransactions.createdAt,
        })
        .from(paymentTransactions)
        .innerJoin(payments, eq(paymentTransactions.paymentId, payments.id))
        .where(and(eq(payments.merchantId, auth.merchantId), eq(payments.environment, auth.environment)))
        .orderBy(desc(paymentTransactions.createdAt))
        .limit(100);

      return res.json({ data: rows });
    } catch (err) {
      return handleGatewayError(res, err);
    }
  }
);

// GET /v1/providers
router.get('/providers', async (_req: AuthenticatedRequest, res) => {
  try {
    const providers = await db.select().from(paymentProviders);
    return res.json({
      data: providers.map((p) => ({
        code: p.code,
        name: p.name,
        category: p.category,
        isEnabled: p.isEnabled,
        sandboxSupported: p.sandboxSupported,
        liveSupported: p.liveSupported,
        regulatoryStatus: p.regulatoryStatus,
        contract: p.code === 'banglaqr' ? BANGLAQR_REGULATORY_CONTRACT : undefined,
      })),
    });
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

// GET /v1/account
router.get('/account', async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const [merchant] = await db
      .select({
        id: merchants.id,
        businessName: merchants.businessName,
        status: merchants.status,
        defaultCurrency: merchants.defaultCurrency,
        liveProcessingEnabled: merchants.liveProcessingEnabled,
        enabledPaymentMethods: merchants.enabledPaymentMethods,
        createdAt: merchants.createdAt,
      })
      .from(merchants)
      .where(eq(merchants.id, auth.merchantId))
      .limit(1);

    return res.json({
      account: merchant,
      environment: auth.environment,
      permissions: auth.permissions,
    });
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

export default router;
