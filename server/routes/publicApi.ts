import { Router } from 'express';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import {
  apiRequestLogs,
  merchants,
  paymentMethodConfigs,
  paymentProviders,
  payments,
  paymentSubmissions,
  paymentTransactions,
  providerConfigurations,
  receivingAccounts,
  webhookEndpoints,
} from '../../src/db/schema.ts';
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
import {
  processAuthenticatedProviderCallback,
  submitCustomerTransactionReference,
  VerificationError,
} from '../core/verificationEngine.ts';
import {
  decryptSensitivePayload,
  encryptSensitivePayload,
  generateId,
  generateWebhookSigningSecret,
} from '../core/crypto.ts';
import { recordAuditLog } from '../core/audit.ts';
import {
  SUPPORTED_WEBHOOK_EVENTS,
  validateWebhookTargetUrl,
} from '../modules/webhooks/webhookService.ts';
import { BANGLAQR_REGULATORY_CONTRACT } from '../providers/banglaqr/BanglaQRContract.ts';

function handleGatewayError(res: any, err: unknown) {
  const correlationId = typeof res?.locals?.correlationId === 'string' ? res.locals.correlationId : undefined;
  if (err instanceof GatewayError || err instanceof VerificationError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, correlationId },
    });
  }
  console.error('Public API error:', err);
  return res.status(500).json({
    error: {
      code: 'internal_error',
      message: 'An unexpected payment gateway error occurred.',
      correlationId,
    },
  });
}

// Separate router for authenticated provider-to-gateway callbacks (no merchant API key)
export const callbackRouter = Router();

callbackRouter.post('/:provider', async (req: any, res) => {
  try {
    const providerCode = String(req.params.provider || '').trim().toLowerCase();
    const signatureHeader = String(req.headers['x-provider-signature'] || '');
    const environment = req.headers['x-provider-env'] === 'test' ? 'test' : 'live';

    let callbackSecret = process.env[`PROVIDER_CALLBACK_SECRET_${providerCode.toUpperCase()}`] || '';
    if (!callbackSecret) {
      const [prov] = await db
        .select()
        .from(paymentProviders)
        .where(eq(paymentProviders.code, providerCode))
        .limit(1);
      if (prov) {
        const [cfg] = await db
          .select()
          .from(providerConfigurations)
          .where(
            and(
              eq(providerConfigurations.providerId, prov.id),
              eq(providerConfigurations.environment, environment)
            )
          )
          .orderBy(desc(providerConfigurations.createdAt))
          .limit(1);
        if (cfg) {
          try {
            const parsed = JSON.parse(
              decryptSensitivePayload(cfg.encryptedCredentials, cfg.credentialsIv, cfg.credentialsTag)
            );
            if (typeof parsed.callbackSecret === 'string') {
              callbackSecret = parsed.callbackSecret;
            }
          } catch {
            // Ignore malformed secret metadata
          }
        }
      }
    }

    const rawBody = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
    const result = await processAuthenticatedProviderCallback({
      providerCode,
      signatureHeader,
      callbackSecret,
      rawBody,
      payload: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
    });

    return res.json(result);
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

const router = Router();

// Attach request correlation ID + structured API request log (never stores credentials/PII)
router.use((req: AuthenticatedRequest, res, next) => {
  const startedAt = Date.now();
  const incomingId =
    typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()
      ? req.headers['x-request-id'].trim().slice(0, 64)
      : generateId('cor', 8);

  res.locals.correlationId = incomingId;
  res.setHeader('X-Request-Id', incomingId);
  res.setHeader('X-Correlation-Id', incomingId);
  res.setHeader('X-BanglaXpress-API-Version', '2026-12-01');

  res.on('finish', () => {
    const latencyMs = Date.now() - startedAt;
    db.insert(apiRequestLogs)
      .values({
        id: generateId('req', 8),
        correlationId: incomingId,
        merchantId: req.merchantAuth?.merchantId ?? null,
        apiKeyId: req.merchantAuth?.apiKeyId ?? null,
        environment: req.merchantAuth?.environment ?? null,
        method: req.method,
        path: req.path.slice(0, 180),
        statusCode: res.statusCode,
        latencyMs,
        ipAddress: req.ip ? req.ip.slice(0, 64) : null,
      })
      .catch(() => {
        // Non-blocking telemetry
      });
  });

  next();
});

router.use(rateLimitMiddleware);
router.use(requireMerchantApiKey);

// GET /v1/payments (with pagination and filtering)
router.get('/payments', requirePermission('payments:read'), async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const methodFilter = typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod.trim() : '';
    const orderRefFilter =
      typeof req.query.merchantOrderRef === 'string' ? req.query.merchantOrderRef.trim() : '';
    const fromFilter = typeof req.query.from === 'string' ? new Date(req.query.from) : null;
    const toFilter = typeof req.query.to === 'string' ? new Date(req.query.to) : null;

    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const offset = (page - 1) * limit;

    const conditions = [eq(payments.merchantId, auth.merchantId), eq(payments.environment, auth.environment)];
    if (statusFilter) conditions.push(eq(payments.status, statusFilter));
    if (methodFilter) conditions.push(eq(payments.paymentMethod, methodFilter));
    if (orderRefFilter) conditions.push(eq(payments.merchantOrderRef, orderRefFilter));
    if (fromFilter && !Number.isNaN(fromFilter.getTime())) conditions.push(gte(payments.createdAt, fromFilter));
    if (toFilter && !Number.isNaN(toFilter.getTime())) conditions.push(lte(payments.createdAt, toFilter));

    const [rows, countRows] = await Promise.all([
      db
        .select()
        .from(payments)
        .where(and(...conditions))
        .orderBy(desc(payments.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(payments)
        .where(and(...conditions)),
    ]);

    const total = countRows[0]?.total ?? rows.length;

    return res.json({
      data: rows.map((p) => ({
        id: p.id,
        merchantId: p.merchantId,
        environment: p.environment,
        merchantOrderRef: p.merchantOrderRef,
        amount: p.amountDecimal,
        refundedAmount: p.refundedDecimal,
        currency: p.currency,
        status: p.status,
        verificationStatus: p.verificationStatus,
        verificationMethod: p.verificationMethod,
        submittedTrxId: p.submittedTrxId,
        receivingAccountId: p.receivingAccountId,
        paymentMethod: p.paymentMethod,
        providerCode: p.providerCode,
        isSimulated: p.isSimulated,
        expiresAt: p.expiresAt.toISOString(),
        paidAt: p.paidAt ? p.paidAt.toISOString() : null,
        createdAt: p.createdAt.toISOString(),
      })),
      pagination: {
        page,
        limit,
        total,
        hasMore: offset + rows.length < total,
      },
    });
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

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

// POST /v1/payments/:id/submit
router.post('/payments/:id/submit', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const payment = await getPaymentForMerchant(req.params.id, auth.merchantId, auth.environment);

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const result = await submitCustomerTransactionReference({
      paymentId: payment.id,
      merchantId: auth.merchantId,
      trxId: typeof body.trxId === 'string' ? body.trxId : '',
      senderPhone: typeof body.senderPhone === 'string' ? body.senderPhone : null,
      submittedAmount: (body.submittedAmount as string | number) ?? payment.amountDecimal,
      transactionAt: typeof body.transactionAt === 'string' ? body.transactionAt : new Date(),
      receiptNote: typeof body.receiptNote === 'string' ? body.receiptNote : null,
      receiptDataUrl: typeof body.receiptDataUrl === 'string' ? body.receiptDataUrl : null,
      ipAddress: req.ip || null,
    });

    return res.status(201).json({
      submissionId: result.submission.id,
      paymentId: result.updatedPayment.id,
      status: result.updatedPayment.status,
      verificationStatus: result.updatedPayment.verificationStatus,
      trxId: result.submission.trxId,
      submittedAmount: result.submission.submittedAmountDecimal,
      currency: result.submission.currency,
      createdAt: result.submission.createdAt.toISOString(),
    });
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

// GET /v1/payments/:id
router.get('/payments/:id', requirePermission('payments:read'), async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const payment = await getPaymentForMerchant(req.params.id, auth.merchantId, auth.environment);

    const [rcv] = payment.receivingAccountId
      ? await db
          .select({
            id: receivingAccounts.id,
            displayName: receivingAccounts.displayName,
            accountNumber: receivingAccounts.accountNumberOrIdentifier,
            accountNumberMasked: receivingAccounts.accountNumberMasked,
            accountType: receivingAccounts.accountType,
          })
          .from(receivingAccounts)
          .where(eq(receivingAccounts.id, payment.receivingAccountId))
          .limit(1)
      : [];

    const submissions = await db
      .select({
        id: paymentSubmissions.id,
        trxId: paymentSubmissions.trxId,
        senderPhone: paymentSubmissions.senderPhone,
        submittedAmount: paymentSubmissions.submittedAmountDecimal,
        status: paymentSubmissions.status,
        transactionAt: paymentSubmissions.transactionAt,
        createdAt: paymentSubmissions.createdAt,
      })
      .from(paymentSubmissions)
      .where(eq(paymentSubmissions.paymentId, payment.id))
      .orderBy(desc(paymentSubmissions.createdAt));

    return res.json({
      id: payment.id,
      merchantId: payment.merchantId,
      environment: payment.environment,
      merchantOrderRef: payment.merchantOrderRef,
      amount: payment.amountDecimal,
      refundedAmount: payment.refundedDecimal,
      currency: payment.currency,
      status: payment.status,
      verificationStatus: payment.verificationStatus,
      verificationMethod: payment.verificationMethod,
      submittedTrxId: payment.submittedTrxId,
      paymentMethod: payment.paymentMethod,
      providerCode: payment.providerCode,
      receivingAccount: rcv ?? null,
      submissions,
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
        verificationStatus: payment.verificationStatus,
        verificationMethod: payment.verificationMethod,
        submittedTrxId: payment.submittedTrxId,
        receivingAccountId: payment.receivingAccountId,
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

// GET /v1/payment-methods
router.get('/payment-methods', async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const methodConfigs = await db
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.isEnabled, true));

    const accounts = await db
      .select({
        paymentMethodCode: receivingAccounts.paymentMethodCode,
        environment: receivingAccounts.environment,
        isEnabled: receivingAccounts.isEnabled,
      })
      .from(receivingAccounts)
      .where(eq(receivingAccounts.environment, auth.environment));

    return res.json({
      environment: auth.environment,
      data: methodConfigs.map((m) => {
        const hasActiveReceiver = accounts.some(
          (a) => a.paymentMethodCode === m.code && a.isEnabled
        );
        return {
          code: m.code,
          displayName: m.displayName,
          category: m.category,
          isEnabled: m.isEnabled,
          sandboxSupported: m.sandboxSupported,
          liveApiSupported: m.liveApiSupported,
          automaticVerificationAvailable: m.automaticVerificationAvailable,
          hasActiveReceivingAccount: hasActiveReceiver,
          verificationMode: m.automaticVerificationAvailable ? 'automatic_api' : 'manual_officer_or_sandbox',
          defaultInstructions: m.defaultInstructions,
        };
      }),
    });
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

// GET /v1/webhooks
router.get('/webhooks', requirePermission('payments:read'), async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const endpoints = await db
      .select({
        id: webhookEndpoints.id,
        environment: webhookEndpoints.environment,
        url: webhookEndpoints.url,
        signingSecretHint: webhookEndpoints.signingSecretHint,
        events: webhookEndpoints.events,
        isActive: webhookEndpoints.isActive,
        maxRetries: webhookEndpoints.maxRetries,
        rotatedAt: webhookEndpoints.rotatedAt,
        createdAt: webhookEndpoints.createdAt,
      })
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.merchantId, auth.merchantId),
          eq(webhookEndpoints.environment, auth.environment)
        )
      )
      .orderBy(desc(webhookEndpoints.createdAt));

    return res.json({ data: endpoints });
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

// POST /v1/webhooks
router.post('/webhooks', requirePermission('payments:write'), async (req: AuthenticatedRequest, res) => {
  try {
    const auth = req.merchantAuth!;
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const urlCheck = await validateWebhookTargetUrl(url);
    if (!urlCheck.valid) {
      return res.status(400).json({ error: { code: 'invalid_webhook_url', message: urlCheck.reason } });
    }

    const requestedEvents =
      Array.isArray(req.body?.events) && req.body.events.length > 0
        ? req.body.events.filter((e: unknown) => typeof e === 'string')
        : [...SUPPORTED_WEBHOOK_EVENTS];

    const maxRetries = Math.min(Math.max(Number(req.body?.maxRetries || 5), 1), 10);
    const rawSecret = generateWebhookSigningSecret();
    const enc = encryptSensitivePayload(rawSecret);

    const [created] = await db
      .insert(webhookEndpoints)
      .values({
        id: generateId('whep'),
        merchantId: auth.merchantId,
        environment: auth.environment,
        url,
        signingSecretEncrypted: enc.ciphertext,
        signingSecretIv: enc.iv,
        signingSecretTag: enc.tag,
        signingSecretHint: rawSecret.slice(-4),
        events: requestedEvents,
        isActive: true,
        maxRetries,
      })
      .returning({
        id: webhookEndpoints.id,
        environment: webhookEndpoints.environment,
        url: webhookEndpoints.url,
        signingSecretHint: webhookEndpoints.signingSecretHint,
        events: webhookEndpoints.events,
        isActive: webhookEndpoints.isActive,
        maxRetries: webhookEndpoints.maxRetries,
        createdAt: webhookEndpoints.createdAt,
      });

    await recordAuditLog({
      actorRole: 'api_key',
      merchantId: auth.merchantId,
      action: 'webhook_endpoint.registered_via_api',
      resourceType: 'webhook_endpoint',
      resourceId: created.id,
      environment: auth.environment,
    });

    return res.status(201).json({ endpoint: created, oneTimeSigningSecret: rawSecret });
  } catch (err) {
    return handleGatewayError(res, err);
  }
});

// DELETE /v1/webhooks/:webhookId
router.delete(
  '/webhooks/:webhookId',
  requirePermission('payments:write'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const auth = req.merchantAuth!;
      const [deleted] = await db
        .delete(webhookEndpoints)
        .where(
          and(
            eq(webhookEndpoints.id, req.params.webhookId),
            eq(webhookEndpoints.merchantId, auth.merchantId),
            eq(webhookEndpoints.environment, auth.environment)
          )
        )
        .returning({ id: webhookEndpoints.id });

      if (!deleted) {
        return res.status(404).json({
          error: { code: 'webhook_not_found', message: 'Webhook endpoint not found for merchant.' },
        });
      }

      await recordAuditLog({
        actorRole: 'api_key',
        merchantId: auth.merchantId,
        action: 'webhook_endpoint.deleted_via_api',
        resourceType: 'webhook_endpoint',
        resourceId: deleted.id,
        environment: auth.environment,
      });

      return res.json({ deleted: true, id: deleted.id });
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
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
      const page = Math.max(Number(req.query.page) || 1, 1);
      const offset = (page - 1) * limit;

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
        .limit(limit)
        .offset(offset);

      return res.json({ data: rows, pagination: { page, limit } });
    } catch (err) {
      return handleGatewayError(res, err);
    }
  }
);

// GET /v1/providers
router.get('/providers', async (_req: AuthenticatedRequest, res) => {
  try {
    const [providers, methodConfigs] = await Promise.all([
      db.select().from(paymentProviders),
      db.select().from(paymentMethodConfigs),
    ]);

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
      paymentMethods: methodConfigs.map((m) => ({
        code: m.code,
        displayName: m.displayName,
        category: m.category,
        isEnabled: m.isEnabled,
        sandboxSupported: m.sandboxSupported,
        liveApiSupported: m.liveApiSupported,
        automaticVerificationAvailable: m.automaticVerificationAvailable,
        defaultInstructions: m.defaultInstructions,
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
