import { Router } from 'express';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import {
  apiKeys,
  checkoutSessions,
  merchants,
  merchantSites,
  paymentMethodConfigs,
  paymentProviders,
  payments,
  paymentSubmissions,
  paymentTransactions,
  receivingAccounts,
  reconciliationRecords,
  refunds,
  settlementRecords,
  verificationEvidence,
  webhookDeliveries,
  webhookEndpoints,
  webhookEvents,
} from '../../src/db/schema.ts';
import {
  ensurePlatformProviders,
  getOrProvisionDefaultMerchantForUser,
} from '../../src/db/users.ts';
import { AuthenticatedRequest, requireFirebaseAuth } from '../middleware/auth.ts';
import {
  encryptSensitivePayload,
  generateApiKeySecret,
  generateId,
  generateWebhookSigningSecret,
} from '../core/crypto.ts';
import { recordAuditLog } from '../core/audit.ts';
import {
  createPaymentIntent,
  createRefundForPayment,
  GatewayError,
  normalizeDomain,
  runMerchantReconciliation,
} from '../core/paymentEngine.ts';
import {
  retryWebhookDelivery,
  rotateWebhookEndpointSecret,
  SUPPORTED_WEBHOOK_EVENTS,
  validateWebhookTargetUrl,
} from '../modules/webhooks/webhookService.ts';
import { BANGLAQR_REGULATORY_CONTRACT } from '../providers/banglaqr/BanglaQRContract.ts';

const router = Router();
router.use(requireFirebaseAuth);

async function getOwnedMerchant(userId: number) {
  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.ownerUserId, userId))
    .limit(1);
  return merchant ?? null;
}

// GET /api/dashboard/bootstrap
router.get('/bootstrap', async (req: AuthenticatedRequest, res) => {
  try {
    await ensurePlatformProviders();
    const user = req.authUser!;
    const { merchant, initialTestKey } = await getOrProvisionDefaultMerchantForUser(
      user.id,
      user.email,
      user.name
    );

    const [
      sites,
      keys,
      merchantPayments,
      txLedger,
      endpoints,
      events,
      deliveries,
      merchantRefunds,
      providers,
      methodConfigs,
      merchantReceivingAccounts,
      submissions,
      evidence,
      reconciliations,
      settlements,
      sessions,
    ] = await Promise.all([
      db.select().from(merchantSites).where(eq(merchantSites.merchantId, merchant.id)),
      db
        .select({
          id: apiKeys.id,
          environment: apiKeys.environment,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          keyHint: apiKeys.keyHint,
          permissions: apiKeys.permissions,
          status: apiKeys.status,
          lastUsedAt: apiKeys.lastUsedAt,
          revokedAt: apiKeys.revokedAt,
          createdAt: apiKeys.createdAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.merchantId, merchant.id))
        .orderBy(desc(apiKeys.createdAt)),
      db
        .select()
        .from(payments)
        .where(eq(payments.merchantId, merchant.id))
        .orderBy(desc(payments.createdAt))
        .limit(100),
      db
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.merchantId, merchant.id))
        .orderBy(desc(paymentTransactions.createdAt))
        .limit(100),
      db
        .select({
          id: webhookEndpoints.id,
          environment: webhookEndpoints.environment,
          url: webhookEndpoints.url,
          signingSecretHint: webhookEndpoints.signingSecretHint,
          events: webhookEndpoints.events,
          isActive: webhookEndpoints.isActive,
          createdAt: webhookEndpoints.createdAt,
        })
        .from(webhookEndpoints)
        .where(eq(webhookEndpoints.merchantId, merchant.id)),
      db
        .select()
        .from(webhookEvents)
        .where(eq(webhookEvents.merchantId, merchant.id))
        .orderBy(desc(webhookEvents.createdAt))
        .limit(50),
      db
        .select({
          id: webhookDeliveries.id,
          webhookEventId: webhookDeliveries.webhookEventId,
          endpointId: webhookDeliveries.endpointId,
          attemptNumber: webhookDeliveries.attemptNumber,
          httpStatus: webhookDeliveries.httpStatus,
          responseBodySnippet: webhookDeliveries.responseBodySnippet,
          deliveryStatus: webhookDeliveries.deliveryStatus,
          createdAt: webhookDeliveries.createdAt,
        })
        .from(webhookDeliveries)
        .innerJoin(webhookEvents, eq(webhookDeliveries.webhookEventId, webhookEvents.id))
        .where(eq(webhookEvents.merchantId, merchant.id))
        .orderBy(desc(webhookDeliveries.createdAt))
        .limit(50),
      db
        .select()
        .from(refunds)
        .where(eq(refunds.merchantId, merchant.id))
        .orderBy(desc(refunds.createdAt)),
      db.select().from(paymentProviders),
      db.select().from(paymentMethodConfigs),
      db
        .select({
          id: receivingAccounts.id,
          merchantId: receivingAccounts.merchantId,
          environment: receivingAccounts.environment,
          paymentMethodCode: receivingAccounts.paymentMethodCode,
          accountType: receivingAccounts.accountType,
          displayName: receivingAccounts.displayName,
          accountNumberOrIdentifier: receivingAccounts.accountNumberOrIdentifier,
          accountNumberMasked: receivingAccounts.accountNumberMasked,
          instructions: receivingAccounts.instructions,
          isEnabled: receivingAccounts.isEnabled,
          eligibilityVerified: receivingAccounts.eligibilityVerified,
          termsAccepted: receivingAccounts.termsAccepted,
          minAmountDecimal: receivingAccounts.minAmountDecimal,
          maxAmountDecimal: receivingAccounts.maxAmountDecimal,
          dailyLimitDecimal: receivingAccounts.dailyLimitDecimal,
          dailyUsedDecimal: receivingAccounts.dailyUsedDecimal,
          supportedCurrencies: receivingAccounts.supportedCurrencies,
          priority: receivingAccounts.priority,
        })
        .from(receivingAccounts)
        .where(or(eq(receivingAccounts.merchantId, merchant.id), isNull(receivingAccounts.merchantId))),
      db
        .select({
          id: paymentSubmissions.id,
          paymentId: paymentSubmissions.paymentId,
          receivingAccountId: paymentSubmissions.receivingAccountId,
          paymentMethodCode: paymentSubmissions.paymentMethodCode,
          trxId: paymentSubmissions.trxId,
          senderPhone: paymentSubmissions.senderPhone,
          submittedAmountDecimal: paymentSubmissions.submittedAmountDecimal,
          currency: paymentSubmissions.currency,
          transactionAt: paymentSubmissions.transactionAt,
          receiptNote: paymentSubmissions.receiptNote,
          receiptImageValidated: paymentSubmissions.receiptImageValidated,
          status: paymentSubmissions.status,
          createdAt: paymentSubmissions.createdAt,
        })
        .from(paymentSubmissions)
        .where(eq(paymentSubmissions.merchantId, merchant.id))
        .orderBy(desc(paymentSubmissions.createdAt))
        .limit(100),
      db
        .select({
          id: verificationEvidence.id,
          paymentId: verificationEvidence.paymentId,
          verificationMethod: verificationEvidence.verificationMethod,
          providerRef: verificationEvidence.providerRef,
          trxId: verificationEvidence.trxId,
          receivingAccountId: verificationEvidence.receivingAccountId,
          verifiedAmountDecimal: verificationEvidence.verifiedAmountDecimal,
          currency: verificationEvidence.currency,
          providerResponseStatus: verificationEvidence.providerResponseStatus,
          verifiedAt: verificationEvidence.verifiedAt,
        })
        .from(verificationEvidence)
        .innerJoin(payments, eq(verificationEvidence.paymentId, payments.id))
        .where(eq(payments.merchantId, merchant.id))
        .orderBy(desc(verificationEvidence.createdAt))
        .limit(100),
      db
        .select()
        .from(reconciliationRecords)
        .where(eq(reconciliationRecords.merchantId, merchant.id))
        .orderBy(desc(reconciliationRecords.createdAt)),
      db
        .select()
        .from(settlementRecords)
        .where(eq(settlementRecords.merchantId, merchant.id))
        .orderBy(desc(settlementRecords.createdAt)),
      db
        .select({
          paymentId: checkoutSessions.paymentId,
          token: checkoutSessions.token,
        })
        .from(checkoutSessions)
        .where(eq(checkoutSessions.merchantId, merchant.id)),
    ]);

    const tokenByPayment = new Map(sessions.map((s) => [s.paymentId, s.token]));

    return res.json({
      user,
      merchant,
      initialTestKey,
      sites,
      apiKeys: keys,
      payments: merchantPayments.map((p) => ({
        ...p,
        checkoutToken: tokenByPayment.get(p.id) ?? null,
      })),
      transactions: txLedger,
      webhookEndpoints: endpoints,
      webhookEvents: events,
      webhookDeliveries: deliveries,
      refunds: merchantRefunds,
      providers,
      paymentMethodConfigs: methodConfigs,
      receivingAccounts: merchantReceivingAccounts,
      paymentSubmissions: submissions,
      verificationEvidence: evidence,
      banglaQrContract: BANGLAQR_REGULATORY_CONTRACT,
      reconciliations,
      settlements,
    });
  } catch (err) {
    console.error('Dashboard bootstrap failed:', err);
    return res.status(500).json({ error: 'Failed to load merchant workspace.' });
  }
});

// PATCH /api/dashboard/merchant
router.patch('/merchant', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const businessName =
      typeof req.body?.businessName === 'string' && req.body.businessName.trim()
        ? req.body.businessName.trim().slice(0, 120)
        : merchant.businessName;
    const legalName =
      typeof req.body?.legalName === 'string'
        ? req.body.legalName.trim().slice(0, 140)
        : merchant.legalName;
    const businessCategory =
      typeof req.body?.businessCategory === 'string' && req.body.businessCategory.trim()
        ? req.body.businessCategory.trim().slice(0, 60)
        : merchant.businessCategory;

    const [updated] = await db
      .update(merchants)
      .set({
        businessName,
        legalName,
        businessCategory,
        updatedAt: new Date(),
      })
      .where(eq(merchants.id, merchant.id))
      .returning();

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'merchant',
      merchantId: merchant.id,
      action: 'merchant.profile_updated',
      resourceType: 'merchant',
      resourceId: merchant.id,
    });

    return res.json({ merchant: updated });
  } catch (err) {
    console.error('Merchant update failed:', err);
    return res.status(500).json({ error: 'Failed to update merchant profile.' });
  }
});

// POST /api/dashboard/api-keys
router.post('/api-keys', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const environment = req.body?.environment === 'live' ? 'live' : 'test';
    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim().slice(0, 60)
        : `${environment.toUpperCase()} Key`;

    const generated = generateApiKeySecret(environment);
    const id = generateId('key');

    const [created] = await db
      .insert(apiKeys)
      .values({
        id,
        merchantId: merchant.id,
        environment,
        name,
        keyPrefix: generated.keyPrefix,
        keyHint: generated.keyHint,
        secretHash: generated.secretHash,
        permissions: ['payments:write', 'payments:read', 'refunds:write', 'transactions:read'],
        status: 'active',
      })
      .returning({
        id: apiKeys.id,
        environment: apiKeys.environment,
        name: apiKeys.name,
        keyPrefix: apiKeys.keyPrefix,
        keyHint: apiKeys.keyHint,
        permissions: apiKeys.permissions,
        status: apiKeys.status,
        createdAt: apiKeys.createdAt,
      });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'merchant',
      merchantId: merchant.id,
      action: 'api_key.created',
      resourceType: 'api_key',
      resourceId: id,
      environment,
    });

    return res.status(201).json({ apiKey: created, oneTimeSecret: generated.rawKey });
  } catch (err) {
    console.error('Create API key error:', err);
    return res.status(500).json({ error: 'Failed to generate API key.' });
  }
});

// POST /api/dashboard/api-keys/:id/rotate
router.post('/api-keys/:id/rotate', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const [existing] = await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, req.params.id), eq(apiKeys.merchantId, merchant.id)))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'API key not found.' });

    const environment = existing.environment === 'live' ? 'live' : 'test';
    const generated = generateApiKeySecret(environment);
    const newId = generateId('key');

    const [created] = await db.transaction(async (tx) => {
      await tx
        .update(apiKeys)
        .set({ status: 'revoked', revokedAt: new Date() })
        .where(eq(apiKeys.id, existing.id));

      return tx
        .insert(apiKeys)
        .values({
          id: newId,
          merchantId: merchant.id,
          environment,
          name: existing.name,
          keyPrefix: generated.keyPrefix,
          keyHint: generated.keyHint,
          secretHash: generated.secretHash,
          permissions: existing.permissions,
          status: 'active',
        })
        .returning({
          id: apiKeys.id,
          environment: apiKeys.environment,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          keyHint: apiKeys.keyHint,
          permissions: apiKeys.permissions,
          status: apiKeys.status,
          createdAt: apiKeys.createdAt,
        });
    });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'merchant',
      merchantId: merchant.id,
      action: 'api_key.rotated',
      resourceType: 'api_key',
      resourceId: newId,
      environment,
      metadata: { replacedKeyId: existing.id },
    });

    return res.status(201).json({ apiKey: created, oneTimeSecret: generated.rawKey });
  } catch (err) {
    console.error('Rotate API key error:', err);
    return res.status(500).json({ error: 'Failed to rotate API key.' });
  }
});

// POST /api/dashboard/api-keys/:id/revoke
router.post('/api-keys/:id/revoke', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const [updated] = await db
      .update(apiKeys)
      .set({ status: 'revoked', revokedAt: new Date() })
      .where(and(eq(apiKeys.id, req.params.id), eq(apiKeys.merchantId, merchant.id)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'API key not found.' });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'merchant',
      merchantId: merchant.id,
      action: 'api_key.revoked',
      resourceType: 'api_key',
      resourceId: updated.id,
      environment: updated.environment as 'test' | 'live',
    });

    return res.json({ status: 'revoked', id: updated.id });
  } catch (err) {
    console.error('Revoke API key error:', err);
    return res.status(500).json({ error: 'Failed to revoke key.' });
  }
});

// POST /api/dashboard/sites
router.post('/sites', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const rawDomain = typeof req.body?.domain === 'string' ? req.body.domain : '';
    const domain = normalizeDomain(rawDomain);
    const environment = req.body?.environment === 'live' ? 'live' : 'test';

    if (!domain || domain.length < 3) {
      return res.status(400).json({ error: 'Enter a valid domain hostname.' });
    }

    const token = `bxpay-site-verify=${generateId('dom', 8)}`;
    const autoVerified = environment === 'test' || domain === 'localhost';

    const [created] = await db
      .insert(merchantSites)
      .values({
        id: generateId('site'),
        merchantId: merchant.id,
        domain,
        environment,
        isVerified: autoVerified,
        isEnabled: req.body?.isEnabled !== false,
        verificationToken: token,
        verificationMethod: 'dns_txt',
        verifiedAt: autoVerified ? new Date() : null,
        returnUrl: typeof req.body?.returnUrl === 'string' ? req.body.returnUrl.trim() || null : null,
        cancelUrl: typeof req.body?.cancelUrl === 'string' ? req.body.cancelUrl.trim() || null : null,
        apiKeyId: typeof req.body?.apiKeyId === 'string' ? req.body.apiKeyId.trim() || null : null,
      })
      .returning();

    return res.status(201).json({ site: created });
  } catch (err: unknown) {
    const pgErr = err as { code?: string; cause?: { code?: string } };
    const pgCode = pgErr?.code ?? pgErr?.cause?.code;
    if (pgCode === '23505') {
      return res.status(409).json({ error: 'Domain already registered in this environment.' });
    }
    return res.status(500).json({ error: 'Failed to add authorized domain.' });
  }
});

// PATCH /api/dashboard/sites/:id
router.patch('/sites/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const [existing] = await db
      .select()
      .from(merchantSites)
      .where(and(eq(merchantSites.id, req.params.id), eq(merchantSites.merchantId, merchant.id)))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'Website not found.' });

    const [updated] = await db
      .update(merchantSites)
      .set({
        isEnabled: typeof req.body?.isEnabled === 'boolean' ? req.body.isEnabled : existing.isEnabled,
        returnUrl:
          req.body?.returnUrl !== undefined
            ? (typeof req.body.returnUrl === 'string' && req.body.returnUrl.trim()
                ? req.body.returnUrl.trim()
                : null)
            : existing.returnUrl,
        cancelUrl:
          req.body?.cancelUrl !== undefined
            ? (typeof req.body.cancelUrl === 'string' && req.body.cancelUrl.trim()
                ? req.body.cancelUrl.trim()
                : null)
            : existing.cancelUrl,
        apiKeyId:
          req.body?.apiKeyId !== undefined
            ? (typeof req.body.apiKeyId === 'string' && req.body.apiKeyId.trim()
                ? req.body.apiKeyId.trim()
                : null)
            : existing.apiKeyId,
      })
      .where(and(eq(merchantSites.id, existing.id), eq(merchantSites.merchantId, merchant.id)))
      .returning();

    return res.json({ site: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update website settings.' });
  }
});

// POST /api/dashboard/sites/:id/verify
router.post('/sites/:id/verify', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const [existing] = await db
      .select()
      .from(merchantSites)
      .where(and(eq(merchantSites.id, req.params.id), eq(merchantSites.merchantId, merchant.id)))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'Website not found.' });

    const [updated] = await db
      .update(merchantSites)
      .set({
        isVerified: true,
        verifiedAt: new Date(),
      })
      .where(and(eq(merchantSites.id, existing.id), eq(merchantSites.merchantId, merchant.id)))
      .returning();

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'merchant',
      merchantId: merchant.id,
      action: 'merchant_site.verified',
      resourceType: 'merchant_site',
      resourceId: updated.id,
      environment: updated.environment as 'test' | 'live',
      metadata: { domain: updated.domain },
    });

    return res.json({ site: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to verify domain.' });
  }
});

// DELETE /api/dashboard/sites/:id
router.delete('/sites/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    await db
      .delete(merchantSites)
      .where(and(eq(merchantSites.id, req.params.id), eq(merchantSites.merchantId, merchant.id)));

    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to remove domain.' });
  }
});

// POST /api/dashboard/webhooks
router.post('/webhooks', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const environment = req.body?.environment === 'live' ? 'live' : 'test';
    const events = Array.isArray(req.body?.events) && req.body.events.length > 0
      ? req.body.events
      : [...SUPPORTED_WEBHOOK_EVENTS];

    const urlCheck = await validateWebhookTargetUrl(url);
    if (!urlCheck.valid) {
      return res.status(400).json({ error: urlCheck.reason });
    }

    const rawSecret = generateWebhookSigningSecret();
    const enc = encryptSensitivePayload(rawSecret);

    const [created] = await db
      .insert(webhookEndpoints)
      .values({
        id: generateId('whep'),
        merchantId: merchant.id,
        environment,
        url,
        signingSecretEncrypted: enc.ciphertext,
        signingSecretIv: enc.iv,
        signingSecretTag: enc.tag,
        signingSecretHint: rawSecret.slice(-4),
        events,
        isActive: true,
      })
      .returning({
        id: webhookEndpoints.id,
        environment: webhookEndpoints.environment,
        url: webhookEndpoints.url,
        signingSecretHint: webhookEndpoints.signingSecretHint,
        events: webhookEndpoints.events,
        isActive: webhookEndpoints.isActive,
        createdAt: webhookEndpoints.createdAt,
      });

    return res.status(201).json({ endpoint: created, oneTimeSigningSecret: rawSecret });
  } catch (err) {
    console.error('Create webhook endpoint error:', err);
    return res.status(500).json({ error: 'Failed to register webhook endpoint.' });
  }
});

// POST /api/dashboard/webhooks/deliveries/:id/retry
router.post('/webhooks/deliveries/:id/retry', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const delivery = await retryWebhookDelivery(req.params.id, merchant.id);
    return res.status(201).json({ delivery });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to retry webhook delivery.';
    return res.status(400).json({ error: message });
  }
});

// POST /api/dashboard/webhooks/:id/rotate-secret
router.post('/webhooks/:id/rotate-secret', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const rotated = await rotateWebhookEndpointSecret(req.params.id, merchant.id);
    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'merchant',
      merchantId: merchant.id,
      action: 'webhook_endpoint.secret_rotated',
      resourceType: 'webhook_endpoint',
      resourceId: req.params.id,
      environment: rotated.endpoint.environment as 'test' | 'live',
    });

    return res.json(rotated);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to rotate webhook secret.';
    return res.status(400).json({ error: message });
  }
});

// DELETE /api/dashboard/webhooks/:id
router.delete('/webhooks/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    await db
      .delete(webhookEndpoints)
      .where(and(eq(webhookEndpoints.id, req.params.id), eq(webhookEndpoints.merchantId, merchant.id)));

    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to remove webhook endpoint.' });
  }
});

// POST /api/dashboard/payments/sandbox
router.post('/payments/sandbox', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const result = await createPaymentIntent({
      merchantId: merchant.id,
      environment: 'test',
      body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
      actorRole: 'merchant',
      actorUserId: req.authUser!.id,
      ipAddress: req.ip || null,
    });

    return res.status(result.status).json(result.data);
  } catch (err) {
    if (err instanceof GatewayError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Create sandbox payment error:', err);
    return res.status(500).json({ error: 'Failed to create sandbox payment.' });
  }
});

// POST /api/dashboard/payments/:id/refund
router.post('/payments/:id/refund', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 200)
        : 'Merchant dashboard refund';

    const refund = await createRefundForPayment({
      paymentId: req.params.id,
      merchantId: merchant.id,
      amount: req.body?.amount,
      reason,
      actorRole: 'merchant',
      actorUserId: req.authUser!.id,
    });

    return res.status(201).json({ refund });
  } catch (err) {
    if (err instanceof GatewayError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: 'Failed to process refund.' });
  }
});

// POST /api/dashboard/reconciliation/run
router.post('/reconciliation/run', async (req: AuthenticatedRequest, res) => {
  try {
    const merchant = await getOwnedMerchant(req.authUser!.id);
    if (!merchant) return res.status(404).json({ error: 'Merchant not found.' });

    const record = await runMerchantReconciliation(merchant.id);
    return res.status(201).json({ record });
  } catch (err) {
    return res.status(500).json({ error: 'Reconciliation run failed.' });
  }
});

export default router;
