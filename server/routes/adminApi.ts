import { Router } from 'express';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import {
  accountRoutingRules,
  apiKeys,
  apiRequestLogs,
  auditLogs,
  backgroundJobRuns,
  manualVerificationActions,
  merchants,
  merchantSites,
  paymentMethodConfigs,
  paymentProviders,
  payments,
  paymentSubmissions,
  providerConfigurations,
  receivingAccounts,
  reconciliationRecords,
  refunds,
  settlementRecords,
  verificationAttempts,
  verificationEvidence,
  webhookDeliveries,
  webhookEndpoints,
  webhookEvents,
} from '../../src/db/schema.ts';
import {
  AuthenticatedRequest,
  requireAdmin,
  requireFirebaseAuth,
} from '../middleware/auth.ts';
import { encryptSensitivePayload, generateId } from '../core/crypto.ts';
import { recordAuditLog } from '../core/audit.ts';
import {
  GatewayError,
  normalizeDomain,
  runMerchantReconciliation,
  verifyAndConfirmPayment,
} from '../core/paymentEngine.ts';
import {
  executeManualAdminVerification,
  validateReceiptDataUrl,
  VerificationError,
} from '../core/verificationEngine.ts';
import { centsToDecimal, toCents } from '../core/accountSelector.ts';
import {
  expireStalePayments,
  monitorReceivingAccounts,
  processWebhookRetryQueue,
  runAllAutomationJobs,
  runDailyReconciliationJob,
} from '../core/automationEngine.ts';
import {
  retryWebhookDelivery,
  rotateWebhookEndpointSecret,
} from '../modules/webhooks/webhookService.ts';
import { providerRegistry } from '../providers/registry/ProviderRegistry.ts';
import { BANGLAQR_REGULATORY_CONTRACT } from '../providers/banglaqr/BanglaQRContract.ts';
import { ensurePlatformProviders } from '../../src/db/users.ts';
import { GATEWAY_CONFIG } from '../config/env.ts';

const router = Router();
router.use(requireFirebaseAuth);
router.use(requireAdmin);

const ALLOWED_ACCOUNT_TYPES = [
  'authorized_merchant_account',
  'authorized_business_account',
  'bank_account',
  'acquirer_connected_qr',
  'other_permitted',
];

function maskAccountIdentifier(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 6) return '••••' + clean.slice(-2);
  return clean.slice(0, 3) + '••••' + clean.slice(-4);
}

// GET /api/admin/overview
router.get('/overview', async (_req: AuthenticatedRequest, res) => {
  try {
    await ensurePlatformProviders();
    const start = Date.now();
    await db.execute(sql`SELECT 1`);
    const dbLatencyMs = Date.now() - start;

    const [
      allMerchants,
      allKeys,
      allProviders,
      allMethodConfigs,
      allReceivingAccounts,
      allRoutingRules,
      allConfigs,
      allPayments,
      allSubmissions,
      allVerificationAttempts,
      allVerificationEvidence,
      allManualActions,
      allRefunds,
      allAudits,
      allRecon,
      allSettlements,
      allSites,
      allWebhookEndpoints,
      allWebhookEvents,
      allWebhookDeliveries,
      recentApiLogs,
      recentJobRuns,
    ] = await Promise.all([
      db.select().from(merchants).orderBy(desc(merchants.createdAt)),
      db
        .select({
          id: apiKeys.id,
          merchantId: apiKeys.merchantId,
          environment: apiKeys.environment,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          keyHint: apiKeys.keyHint,
          status: apiKeys.status,
          lastUsedAt: apiKeys.lastUsedAt,
          createdAt: apiKeys.createdAt,
        })
        .from(apiKeys)
        .orderBy(desc(apiKeys.createdAt)),
      db.select().from(paymentProviders),
      db.select().from(paymentMethodConfigs).orderBy(asc(paymentMethodConfigs.sortOrder)),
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
          checkoutInstructions: receivingAccounts.checkoutInstructions,
          qrImageDataUrl: receivingAccounts.qrImageDataUrl,
          isEnabled: receivingAccounts.isEnabled,
          eligibilityVerified: receivingAccounts.eligibilityVerified,
          termsAccepted: receivingAccounts.termsAccepted,
          minAmountDecimal: receivingAccounts.minAmountDecimal,
          maxAmountDecimal: receivingAccounts.maxAmountDecimal,
          dailyLimitDecimal: receivingAccounts.dailyLimitDecimal,
          dailyUsedDecimal: receivingAccounts.dailyUsedDecimal,
          dailyResetDate: receivingAccounts.dailyResetDate,
          supportedCurrencies: receivingAccounts.supportedCurrencies,
          priority: receivingAccounts.priority,
          createdAt: receivingAccounts.createdAt,
          updatedAt: receivingAccounts.updatedAt,
        })
        .from(receivingAccounts)
        .orderBy(asc(receivingAccounts.priority), desc(receivingAccounts.createdAt)),
      db.select().from(accountRoutingRules),
      db
        .select({
          id: providerConfigurations.id,
          providerId: providerConfigurations.providerId,
          merchantId: providerConfigurations.merchantId,
          environment: providerConfigurations.environment,
          configMetadata: providerConfigurations.configMetadata,
          status: providerConfigurations.status,
          updatedAt: providerConfigurations.updatedAt,
        })
        .from(providerConfigurations),
      db.select().from(payments).orderBy(desc(payments.createdAt)).limit(200),
      db.select().from(paymentSubmissions).orderBy(desc(paymentSubmissions.createdAt)).limit(150),
      db.select().from(verificationAttempts).orderBy(desc(verificationAttempts.checkedAt)).limit(150),
      db.select().from(verificationEvidence).orderBy(desc(verificationEvidence.createdAt)).limit(150),
      db.select().from(manualVerificationActions).orderBy(desc(manualVerificationActions.createdAt)).limit(150),
      db.select().from(refunds).orderBy(desc(refunds.createdAt)).limit(100),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(150),
      db.select().from(reconciliationRecords).orderBy(desc(reconciliationRecords.createdAt)).limit(50),
      db.select().from(settlementRecords).orderBy(desc(settlementRecords.createdAt)).limit(50),
      db.select().from(merchantSites).orderBy(desc(merchantSites.createdAt)),
      db
        .select({
          id: webhookEndpoints.id,
          merchantId: webhookEndpoints.merchantId,
          environment: webhookEndpoints.environment,
          url: webhookEndpoints.url,
          signingSecretHint: webhookEndpoints.signingSecretHint,
          events: webhookEndpoints.events,
          isActive: webhookEndpoints.isActive,
          createdAt: webhookEndpoints.createdAt,
        })
        .from(webhookEndpoints)
        .orderBy(desc(webhookEndpoints.createdAt)),
      db.select().from(webhookEvents).orderBy(desc(webhookEvents.createdAt)).limit(100),
      db.select().from(webhookDeliveries).orderBy(desc(webhookDeliveries.createdAt)).limit(100),
      db.select().from(apiRequestLogs).orderBy(desc(apiRequestLogs.createdAt)).limit(100),
      db.select().from(backgroundJobRuns).orderBy(desc(backgroundJobRuns.startedAt)).limit(50),
    ]);

    // Strictly distinguish verified revenue from pending/submitted amounts
    let verifiedRevenueCents = 0;
    let pendingSubmissionCents = 0;
    let verifiedCount = 0;
    let pendingSubmissionsCount = 0;
    let failedCount = 0;
    let underReviewCount = 0;
    const methodDist: Record<string, { count: number; verifiedCents: number }> = {};
    const dailyVol: Record<string, { date: string; verifiedBdt: number; count: number }> = {};

    for (const p of allPayments) {
      const cents = toCents(p.amountDecimal);
      if (!methodDist[p.paymentMethod]) {
        methodDist[p.paymentMethod] = { count: 0, verifiedCents: 0 };
      }
      methodDist[p.paymentMethod].count += 1;

      if (p.status === 'succeeded' || p.status === 'partially_refunded') {
        verifiedRevenueCents += cents;
        verifiedCount += 1;
        methodDist[p.paymentMethod].verifiedCents += cents;

        const day = p.createdAt.toISOString().slice(0, 10);
        if (!dailyVol[day]) dailyVol[day] = { date: day, verifiedBdt: 0, count: 0 };
        dailyVol[day].verifiedBdt += cents / 100;
        dailyVol[day].count += 1;
      } else if (p.status === 'submitted' || p.status === 'verifying') {
        pendingSubmissionCents += cents;
        pendingSubmissionsCount += 1;
      } else if (p.status === 'under_review') {
        pendingSubmissionCents += cents;
        underReviewCount += 1;
      } else if (p.status === 'failed') {
        failedCount += 1;
      }
    }

    const terminalVerificationCount = verifiedCount + failedCount;
    const verificationSuccessRate =
      terminalVerificationCount > 0 ? Math.round((verifiedCount / terminalVerificationCount) * 1000) / 10 : 100;

    const deliveredHooks = allWebhookDeliveries.filter((d) => d.deliveryStatus === 'delivered').length;
    const webhookDeliverySuccessRate =
      allWebhookDeliveries.length > 0
        ? Math.round((deliveredHooks / allWebhookDeliveries.length) * 1000) / 10
        : 100;

    const totalDailyCapCents = allReceivingAccounts.reduce((acc, a) => acc + toCents(a.dailyLimitDecimal), 0);
    const totalDailyUsedCents = allReceivingAccounts.reduce((acc, a) => acc + toCents(a.dailyUsedDecimal), 0);
    const receivingAccountUtilizationPct =
      totalDailyCapCents > 0 ? Math.round((totalDailyUsedCents / totalDailyCapCents) * 1000) / 10 : 0;

    return res.json({
      merchants: allMerchants,
      apiKeys: allKeys,
      providers: allProviders,
      paymentMethodConfigs: allMethodConfigs,
      receivingAccounts: allReceivingAccounts,
      routingRules: allRoutingRules,
      providerConfigs: allConfigs,
      banglaQrContract: BANGLAQR_REGULATORY_CONTRACT,
      payments: allPayments,
      paymentSubmissions: allSubmissions,
      verificationAttempts: allVerificationAttempts,
      verificationEvidence: allVerificationEvidence,
      manualVerificationActions: allManualActions,
      refunds: allRefunds,
      auditLogs: allAudits,
      reconciliations: allRecon,
      settlements: allSettlements,
      websites: allSites,
      webhookEndpoints: allWebhookEndpoints,
      webhookEvents: allWebhookEvents,
      webhookDeliveries: allWebhookDeliveries,
      apiRequestLogs: recentApiLogs,
      backgroundJobRuns: recentJobRuns,
      metrics: {
        totalPaymentRequests: allPayments.length,
        verifiedPaymentsCount: verifiedCount,
        pendingSubmissionsCount,
        underReviewCount,
        failedCount,
        verifiedRevenueBdt: centsToDecimal(verifiedRevenueCents),
        pendingSubmissionBdt: centsToDecimal(pendingSubmissionCents),
        verificationSuccessRate,
        webhookDeliverySuccessRate,
        receivingAccountUtilizationPct,
        methodDistribution: Object.entries(methodDist).map(([code, v]) => ({
          code,
          count: v.count,
          verifiedBdt: centsToDecimal(v.verifiedCents),
        })),
        dailyVolume: Object.values(dailyVol).sort((a, b) => a.date.localeCompare(b.date)),
      },
      systemHealth: {
        databaseConnected: true,
        databaseQueryMs: dbLatencyMs,
        encryptionKeyConfigured: Boolean(process.env.CREDENTIAL_ENCRYPTION_KEY),
        officialDomains: GATEWAY_CONFIG.officialDomains,
        registeredAdapters: providerRegistry.list(),
        channelReadiness: providerRegistry.listReadiness(),
        checkedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error('Admin overview failed:', err);
    return res.status(500).json({ error: 'Failed to load platform administration overview.' });
  }
});

// POST /api/admin/merchants/:id/status
router.post('/merchants/:id/status', async (req: AuthenticatedRequest, res) => {
  try {
    const status = req.body?.status;
    if (!['pending', 'active', 'suspended'].includes(status)) {
      return res.status(400).json({ error: 'Invalid merchant status.' });
    }

    const [updated] = await db
      .update(merchants)
      .set({
        status,
        updatedAt: new Date(),
      })
      .where(eq(merchants.id, req.params.id))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Merchant not found.' });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      merchantId: updated.id,
      action: `admin.merchant_status_${status}`,
      resourceType: 'merchant',
      resourceId: updated.id,
    });

    return res.json({ merchant: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update merchant status.' });
  }
});

// POST /api/admin/merchants/:id/live
router.post('/merchants/:id/live', async (req: AuthenticatedRequest, res) => {
  try {
    const liveProcessingEnabled = Boolean(req.body?.liveProcessingEnabled);
    const [updated] = await db
      .update(merchants)
      .set({ liveProcessingEnabled, updatedAt: new Date() })
      .where(eq(merchants.id, req.params.id))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Merchant not found.' });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      merchantId: updated.id,
      action: `admin.merchant_live_${liveProcessingEnabled ? 'enabled' : 'disabled'}`,
      resourceType: 'merchant',
      resourceId: updated.id,
    });

    return res.json({ merchant: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update merchant live mode state.' });
  }
});

// POST /api/admin/payment-methods — Add custom channel
router.post('/payment-methods', async (req: AuthenticatedRequest, res) => {
  try {
    const code = typeof req.body?.code === 'string'
      ? req.body.code.trim().toLowerCase().replace(/[^a-z0-9_]/g, '')
      : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const category = ['mfs', 'qr', 'bank', 'custom'].includes(req.body?.category)
      ? req.body.category
      : 'custom';
    const defaultInstructions =
      typeof req.body?.defaultInstructions === 'string' && req.body.defaultInstructions.trim()
        ? req.body.defaultInstructions.trim()
        : 'Transfer the exact BDT amount to the assigned receiving account and submit your TrxID.';

    if (!code || code.length < 2 || !displayName) {
      return res.status(400).json({ error: 'Valid alphanumeric channel code and displayName are required.' });
    }

    const id = `pmc_${code}`;
    const [created] = await db
      .insert(paymentMethodConfigs)
      .values({
        id,
        code,
        displayName,
        category,
        isEnabled: req.body?.isEnabled !== false,
        sandboxSupported: true,
        liveApiSupported: Boolean(req.body?.liveApiSupported),
        automaticVerificationAvailable: Boolean(req.body?.automaticVerificationAvailable),
        defaultInstructions,
        sortOrder: Number(req.body?.sortOrder) || 50,
      })
      .returning();

    await db
      .insert(paymentProviders)
      .values({
        id: `prov_${code}`,
        code,
        name: displayName,
        category,
        isEnabled: created.isEnabled,
        sandboxSupported: true,
        liveSupported: created.liveApiSupported,
        regulatoryStatus: 'manual_verification_workflow',
      })
      .onConflictDoNothing();

    await db
      .insert(accountRoutingRules)
      .values({
        id: `rrule_test_${code}`,
        paymentMethodCode: code,
        environment: 'test',
        strategy: 'priority_lowest_utilization',
        minAmountDecimal: '10.00',
        maxAmountDecimal: '500000.00',
        isActive: true,
      })
      .onConflictDoNothing();

    providerRegistry.getOrCreateManualFallback(code, displayName);

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      action: 'admin.payment_method_created',
      resourceType: 'payment_method_config',
      resourceId: created.id,
      metadata: { code, displayName, category },
    });

    return res.status(201).json({ paymentMethod: created });
  } catch (err: unknown) {
    const pgErr = err as { code?: string; cause?: { code?: string } };
    const pgCode = pgErr?.code ?? pgErr?.cause?.code;
    if (pgCode === '23505') {
      return res.status(409).json({ error: 'Payment method code already exists.' });
    }
    return res.status(500).json({ error: 'Failed to create payment method.' });
  }
});

// PATCH /api/admin/payment-methods/:code
router.patch('/payment-methods/:code', async (req: AuthenticatedRequest, res) => {
  try {
    const code = req.params.code.trim().toLowerCase();
    const [existing] = await db
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.code, code))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'Payment method not found.' });

    const nextIsEnabled =
      typeof req.body?.isEnabled === 'boolean' ? req.body.isEnabled : existing.isEnabled;
    const nextDisplayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim()
        : existing.displayName;
    const nextInstructions =
      typeof req.body?.defaultInstructions === 'string' && req.body.defaultInstructions.trim()
        ? req.body.defaultInstructions.trim()
        : existing.defaultInstructions;
    const nextLiveApi =
      typeof req.body?.liveApiSupported === 'boolean'
        ? req.body.liveApiSupported
        : existing.liveApiSupported;
    const nextAutoVerify =
      typeof req.body?.automaticVerificationAvailable === 'boolean'
        ? req.body.automaticVerificationAvailable
        : existing.automaticVerificationAvailable;
    const nextSortOrder =
      typeof req.body?.sortOrder === 'number' ? req.body.sortOrder : existing.sortOrder;

    const [updated] = await db
      .update(paymentMethodConfigs)
      .set({
        isEnabled: nextIsEnabled,
        displayName: nextDisplayName,
        defaultInstructions: nextInstructions,
        liveApiSupported: nextLiveApi,
        automaticVerificationAvailable: nextAutoVerify,
        sortOrder: nextSortOrder,
        updatedAt: new Date(),
      })
      .where(eq(paymentMethodConfigs.code, code))
      .returning();

    await db
      .update(paymentProviders)
      .set({ isEnabled: nextIsEnabled, updatedAt: new Date() })
      .where(eq(paymentProviders.code, code));

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      action: 'admin.payment_method_updated',
      resourceType: 'payment_method_config',
      resourceId: updated.id,
      metadata: { code, isEnabled: nextIsEnabled },
    });

    return res.json({ paymentMethod: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update payment method.' });
  }
});

// POST /api/admin/receiving-accounts
router.post('/receiving-accounts', async (req: AuthenticatedRequest, res) => {
  try {
    const paymentMethodCode =
      typeof req.body?.paymentMethodCode === 'string'
        ? req.body.paymentMethodCode.trim().toLowerCase()
        : '';
    const environment = req.body?.environment === 'live' ? 'live' : 'test';
    const accountType = typeof req.body?.accountType === 'string' ? req.body.accountType.trim() : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const accountNumberOrIdentifier =
      typeof req.body?.accountNumberOrIdentifier === 'string'
        ? req.body.accountNumberOrIdentifier.trim()
        : '';
    const instructions =
      typeof req.body?.instructions === 'string' && req.body.instructions.trim()
        ? req.body.instructions.trim()
        : 'Transfer the exact payable BDT amount and submit your TrxID.';
    const checkoutInstructions =
      typeof req.body?.checkoutInstructions === 'string' && req.body.checkoutInstructions.trim()
        ? req.body.checkoutInstructions.trim()
        : instructions;

    if (!paymentMethodCode || !displayName || !accountNumberOrIdentifier) {
      return res.status(400).json({
        error: 'paymentMethodCode, displayName, and accountNumberOrIdentifier are required.',
      });
    }
    if (!ALLOWED_ACCOUNT_TYPES.includes(accountType)) {
      return res.status(400).json({ error: 'Invalid receiving account type.' });
    }

    const eligibilityVerified = Boolean(req.body?.eligibilityVerified);
    const termsAccepted = Boolean(req.body?.termsAccepted);
    if (environment === 'live' && (!eligibilityVerified || !termsAccepted)) {
      return res.status(400).json({
        error: 'Live receiving accounts require explicit eligibilityVerified and termsAccepted attestation.',
      });
    }

    const qrCheck = validateReceiptDataUrl(req.body?.qrImageDataUrl);
    if (!qrCheck.valid) {
      return res.status(400).json({ error: qrCheck.reason });
    }

    const minAmount = Math.max(Number(req.body?.minAmountDecimal ?? 10), 1).toFixed(2);
    const maxAmount = Math.max(Number(req.body?.maxAmountDecimal ?? 500000), Number(minAmount)).toFixed(2);
    const dailyLimit = Math.max(Number(req.body?.dailyLimitDecimal ?? 1000000), Number(maxAmount)).toFixed(2);
    const priority = Math.max(1, Math.min(999, Number(req.body?.priority ?? 100)));
    const merchantId =
      typeof req.body?.merchantId === 'string' && req.body.merchantId.trim()
        ? req.body.merchantId.trim()
        : null;

    const sensitivePayload = JSON.stringify({
      accountNumberOrIdentifier,
      bankRoutingMeta: req.body?.bankRoutingMeta ?? null,
      addedByAdminId: req.authUser!.id,
    });
    const encrypted = encryptSensitivePayload(sensitivePayload);
    const id = generateId('rcv');
    const today = new Date().toISOString().slice(0, 10);

    const [created] = await db
      .insert(receivingAccounts)
      .values({
        id,
        merchantId,
        environment,
        paymentMethodCode,
        accountType,
        displayName,
        accountNumberOrIdentifier,
        accountNumberMasked: maskAccountIdentifier(accountNumberOrIdentifier),
        encryptedSensitiveMeta: encrypted.ciphertext,
        sensitiveIv: encrypted.iv,
        sensitiveTag: encrypted.tag,
        instructions,
        checkoutInstructions,
        qrImageDataUrl: qrCheck.sanitized,
        isEnabled: req.body?.isEnabled !== false,
        eligibilityVerified: environment === 'test' ? true : eligibilityVerified,
        termsAccepted: environment === 'test' ? true : termsAccepted,
        minAmountDecimal: minAmount,
        maxAmountDecimal: maxAmount,
        dailyLimitDecimal: dailyLimit,
        dailyUsedDecimal: '0.00',
        dailyResetDate: today,
        supportedCurrencies: ['BDT'],
        priority,
      })
      .returning({
        id: receivingAccounts.id,
        merchantId: receivingAccounts.merchantId,
        environment: receivingAccounts.environment,
        paymentMethodCode: receivingAccounts.paymentMethodCode,
        accountType: receivingAccounts.accountType,
        displayName: receivingAccounts.displayName,
        accountNumberOrIdentifier: receivingAccounts.accountNumberOrIdentifier,
        accountNumberMasked: receivingAccounts.accountNumberMasked,
        instructions: receivingAccounts.instructions,
        checkoutInstructions: receivingAccounts.checkoutInstructions,
        qrImageDataUrl: receivingAccounts.qrImageDataUrl,
        isEnabled: receivingAccounts.isEnabled,
        eligibilityVerified: receivingAccounts.eligibilityVerified,
        termsAccepted: receivingAccounts.termsAccepted,
        minAmountDecimal: receivingAccounts.minAmountDecimal,
        maxAmountDecimal: receivingAccounts.maxAmountDecimal,
        dailyLimitDecimal: receivingAccounts.dailyLimitDecimal,
        dailyUsedDecimal: receivingAccounts.dailyUsedDecimal,
        priority: receivingAccounts.priority,
        createdAt: receivingAccounts.createdAt,
      });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      merchantId,
      action: 'admin.receiving_account_created',
      resourceType: 'receiving_account',
      resourceId: created.id,
      environment,
      metadata: { paymentMethodCode, accountType, displayName, priority },
    });

    return res.status(201).json({ receivingAccount: created });
  } catch (err) {
    console.error('Create receiving account error:', err);
    return res.status(500).json({ error: 'Failed to create receiving account.' });
  }
});

// PATCH /api/admin/receiving-accounts/:id
router.patch('/receiving-accounts/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const [existing] = await db
      .select()
      .from(receivingAccounts)
      .where(eq(receivingAccounts.id, req.params.id))
      .limit(1);

    if (!existing) return res.status(404).json({ error: 'Receiving account not found.' });

    const qrCheck =
      req.body?.qrImageDataUrl !== undefined
        ? validateReceiptDataUrl(req.body.qrImageDataUrl)
        : { valid: true, sanitized: existing.qrImageDataUrl };
    if (!qrCheck.valid) return res.status(400).json({ error: qrCheck.reason });

    const [updated] = await db
      .update(receivingAccounts)
      .set({
        displayName:
          typeof req.body?.displayName === 'string' && req.body.displayName.trim()
            ? req.body.displayName.trim()
            : existing.displayName,
        isEnabled:
          typeof req.body?.isEnabled === 'boolean' ? req.body.isEnabled : existing.isEnabled,
        instructions:
          typeof req.body?.instructions === 'string' && req.body.instructions.trim()
            ? req.body.instructions.trim()
            : existing.instructions,
        checkoutInstructions:
          typeof req.body?.checkoutInstructions === 'string' && req.body.checkoutInstructions.trim()
            ? req.body.checkoutInstructions.trim()
            : existing.checkoutInstructions,
        qrImageDataUrl: qrCheck.sanitized,
        minAmountDecimal:
          req.body?.minAmountDecimal !== undefined
            ? Number(req.body.minAmountDecimal).toFixed(2)
            : existing.minAmountDecimal,
        maxAmountDecimal:
          req.body?.maxAmountDecimal !== undefined
            ? Number(req.body.maxAmountDecimal).toFixed(2)
            : existing.maxAmountDecimal,
        dailyLimitDecimal:
          req.body?.dailyLimitDecimal !== undefined
            ? Number(req.body.dailyLimitDecimal).toFixed(2)
            : existing.dailyLimitDecimal,
        priority:
          typeof req.body?.priority === 'number' ? req.body.priority : existing.priority,
        eligibilityVerified:
          typeof req.body?.eligibilityVerified === 'boolean'
            ? req.body.eligibilityVerified
            : existing.eligibilityVerified,
        termsAccepted:
          typeof req.body?.termsAccepted === 'boolean'
            ? req.body.termsAccepted
            : existing.termsAccepted,
        updatedAt: new Date(),
      })
      .where(eq(receivingAccounts.id, existing.id))
      .returning({
        id: receivingAccounts.id,
        displayName: receivingAccounts.displayName,
        isEnabled: receivingAccounts.isEnabled,
        priority: receivingAccounts.priority,
        minAmountDecimal: receivingAccounts.minAmountDecimal,
        maxAmountDecimal: receivingAccounts.maxAmountDecimal,
        dailyLimitDecimal: receivingAccounts.dailyLimitDecimal,
        dailyUsedDecimal: receivingAccounts.dailyUsedDecimal,
      });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      merchantId: existing.merchantId,
      action: 'admin.receiving_account_updated',
      resourceType: 'receiving_account',
      resourceId: existing.id,
      environment: existing.environment as 'test' | 'live',
    });

    return res.json({ receivingAccount: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update receiving account.' });
  }
});

// GET /api/admin/receiving-accounts/:id/history
router.get('/receiving-accounts/:id/history', async (req: AuthenticatedRequest, res) => {
  try {
    const [account] = await db
      .select({
        id: receivingAccounts.id,
        displayName: receivingAccounts.displayName,
        accountNumberMasked: receivingAccounts.accountNumberMasked,
        paymentMethodCode: receivingAccounts.paymentMethodCode,
        environment: receivingAccounts.environment,
        dailyLimitDecimal: receivingAccounts.dailyLimitDecimal,
        dailyUsedDecimal: receivingAccounts.dailyUsedDecimal,
      })
      .from(receivingAccounts)
      .where(eq(receivingAccounts.id, req.params.id))
      .limit(1);

    if (!account) return res.status(404).json({ error: 'Receiving account not found.' });

    const [accountPayments, accountEvidence] = await Promise.all([
      db
        .select()
        .from(payments)
        .where(eq(payments.receivingAccountId, account.id))
        .orderBy(desc(payments.createdAt))
        .limit(50),
      db
        .select()
        .from(verificationEvidence)
        .where(eq(verificationEvidence.receivingAccountId, account.id))
        .orderBy(desc(verificationEvidence.createdAt))
        .limit(50),
    ]);

    return res.json({ account, payments: accountPayments, evidence: accountEvidence });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load receiving account history.' });
  }
});

// POST /api/admin/routing-rules
router.post('/routing-rules', async (req: AuthenticatedRequest, res) => {
  try {
    const paymentMethodCode =
      typeof req.body?.paymentMethodCode === 'string'
        ? req.body.paymentMethodCode.trim().toLowerCase()
        : '';
    const environment = req.body?.environment === 'live' ? 'live' : 'test';
    const strategy = ['priority_lowest_utilization', 'priority_round_robin', 'exact_priority'].includes(
      req.body?.strategy
    )
      ? req.body.strategy
      : 'priority_lowest_utilization';

    if (!paymentMethodCode) {
      return res.status(400).json({ error: 'paymentMethodCode is required.' });
    }

    const id = `rrule_${environment}_${paymentMethodCode}`;
    const [rule] = await db
      .insert(accountRoutingRules)
      .values({
        id,
        paymentMethodCode,
        environment,
        strategy,
        minAmountDecimal: Number(req.body?.minAmountDecimal ?? 10).toFixed(2),
        maxAmountDecimal: Number(req.body?.maxAmountDecimal ?? 500000).toFixed(2),
        isActive: req.body?.isActive !== false,
      })
      .onConflictDoUpdate({
        target: accountRoutingRules.id,
        set: {
          strategy,
          minAmountDecimal: Number(req.body?.minAmountDecimal ?? 10).toFixed(2),
          maxAmountDecimal: Number(req.body?.maxAmountDecimal ?? 500000).toFixed(2),
          isActive: req.body?.isActive !== false,
        },
      })
      .returning();

    return res.status(201).json({ rule });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to save account routing rule.' });
  }
});

// POST /api/admin/payments/:id/manual-verify
router.post('/payments/:id/manual-verify', async (req: AuthenticatedRequest, res) => {
  try {
    const decision = req.body?.decision;
    if (!['approve', 'reject', 'mark_under_review'].includes(decision)) {
      return res.status(400).json({ error: 'decision must be approve, reject, or mark_under_review.' });
    }
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
    if (!notes || notes.length < 3) {
      return res.status(400).json({ error: 'Verification notes (min 3 chars) are required for audit trail.' });
    }

    const updated = await executeManualAdminVerification({
      paymentId: req.params.id,
      officerUserId: req.authUser!.id,
      decision,
      notes: notes.slice(0, 500),
      verifiedTrxId: typeof req.body?.verifiedTrxId === 'string' ? req.body.verifiedTrxId : undefined,
      verifiedAmountDecimal: req.body?.verifiedAmountDecimal,
      verifiedReceivingAccountId:
        typeof req.body?.verifiedReceivingAccountId === 'string' && req.body.verifiedReceivingAccountId.trim()
          ? req.body.verifiedReceivingAccountId.trim()
          : undefined,
      receivingAccountEvidenceRef:
        typeof req.body?.receivingAccountEvidenceRef === 'string'
          ? req.body.receivingAccountEvidenceRef.trim()
          : undefined,
    });

    return res.json({ payment: updated });
  } catch (err) {
    if (err instanceof GatewayError || err instanceof VerificationError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error('Manual verification error:', err);
    return res.status(500).json({ error: 'Failed to process manual verification decision.' });
  }
});

// POST /api/admin/api-keys/:id/revoke
router.post('/api-keys/:id/revoke', async (req: AuthenticatedRequest, res) => {
  try {
    const [updated] = await db
      .update(apiKeys)
      .set({ status: 'revoked', revokedAt: new Date() })
      .where(eq(apiKeys.id, req.params.id))
      .returning();

    if (!updated) return res.status(404).json({ error: 'API key not found.' });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      merchantId: updated.merchantId,
      action: 'admin.api_key_revoked',
      resourceType: 'api_key',
      resourceId: updated.id,
      environment: updated.environment as 'test' | 'live',
    });

    return res.json({ apiKey: { id: updated.id, status: updated.status } });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to revoke key.' });
  }
});

// POST /api/admin/providers/banglaqr/config
router.post('/providers/banglaqr/config', async (req: AuthenticatedRequest, res) => {
  try {
    const acquiringInstitution =
      typeof req.body?.acquiringInstitution === 'string'
        ? req.body.acquiringInstitution.trim()
        : '';
    const acquirerMerchantId =
      typeof req.body?.acquirerMerchantId === 'string' ? req.body.acquirerMerchantId.trim() : '';
    const environment = req.body?.environment === 'live' ? 'live' : 'test';
    const rawCredentials =
      req.body?.credentials && typeof req.body.credentials === 'object' ? req.body.credentials : {};

    const [provider] = await db
      .select()
      .from(paymentProviders)
      .where(eq(paymentProviders.code, 'banglaqr'))
      .limit(1);

    if (!provider) return res.status(404).json({ error: 'BanglaQR provider record missing.' });

    const encrypted = encryptSensitivePayload(JSON.stringify(rawCredentials));
    const configId = generateId('pcfg');

    await db.transaction(async (tx) => {
      await tx.insert(providerConfigurations).values({
        id: configId,
        providerId: provider.id,
        environment,
        encryptedCredentials: encrypted.ciphertext,
        credentialsIv: encrypted.iv,
        credentialsTag: encrypted.tag,
        configMetadata: {
          acquiringInstitution: acquiringInstitution || null,
          acquirerMerchantId: acquirerMerchantId || null,
        },
        status: environment === 'live' ? 'pending_acquirer' : 'sandbox_only',
      });

      await tx
        .update(paymentProviders)
        .set({
          acquiringInstitution: acquiringInstitution || provider.acquiringInstitution,
          updatedAt: new Date(),
        })
        .where(eq(paymentProviders.id, provider.id));
    });

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      action: 'admin.provider_config_saved',
      resourceType: 'provider_configuration',
      resourceId: configId,
      environment,
      metadata: { acquiringInstitution, providerCode: 'banglaqr' },
    });

    return res.status(201).json({
      configId,
      status: environment === 'live' ? 'pending_acquirer' : 'sandbox_only',
    });
  } catch (err) {
    console.error('Save provider config error:', err);
    return res.status(500).json({ error: 'Failed to save encrypted provider configuration.' });
  }
});

// POST /api/admin/providers/:code/toggle
router.post('/providers/:code/toggle', async (req: AuthenticatedRequest, res) => {
  try {
    const isEnabled = Boolean(req.body?.isEnabled);
    const [updated] = await db
      .update(paymentProviders)
      .set({ isEnabled, updatedAt: new Date() })
      .where(eq(paymentProviders.code, req.params.code))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Provider not found.' });

    await db
      .update(paymentMethodConfigs)
      .set({ isEnabled, updatedAt: new Date() })
      .where(eq(paymentMethodConfigs.code, req.params.code));

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      action: `admin.provider_${isEnabled ? 'enabled' : 'disabled'}`,
      resourceType: 'payment_provider',
      resourceId: updated.id,
    });

    return res.json({ provider: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update provider state.' });
  }
});

// POST /api/admin/payments/:id/verify
router.post('/payments/:id/verify', async (req: AuthenticatedRequest, res) => {
  try {
    const updated = await verifyAndConfirmPayment({
      paymentId: req.params.id,
      actorType: 'admin',
      actorId: req.authUser!.uid,
      action: req.body?.outcome === 'fail' ? 'fail' : 'approve',
    });

    return res.json({ payment: updated });
  } catch (err) {
    if (err instanceof GatewayError || err instanceof VerificationError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: 'Failed to verify payment.' });
  }
});

// POST /api/admin/webhooks/deliveries/:id/retry
router.post('/webhooks/deliveries/:id/retry', async (req: AuthenticatedRequest, res) => {
  try {
    const delivery = await retryWebhookDelivery(req.params.id);
    return res.status(201).json({ delivery });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to retry webhook delivery.';
    return res.status(400).json({ error: message });
  }
});

// POST /api/admin/webhooks/:id/rotate-secret
router.post('/webhooks/:id/rotate-secret', async (req: AuthenticatedRequest, res) => {
  try {
    const rotated = await rotateWebhookEndpointSecret(req.params.id);
    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      merchantId: rotated.endpoint.merchantId ?? null,
      action: 'admin.webhook_secret_rotated',
      resourceType: 'webhook_endpoint',
      resourceId: req.params.id,
      environment: rotated.endpoint.environment as 'test' | 'live',
    });
    return res.json(rotated);
  } catch (err: unknown) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to rotate secret.' });
  }
});

// POST /api/admin/websites
router.post('/websites', async (req: AuthenticatedRequest, res) => {
  try {
    const merchantId = typeof req.body?.merchantId === 'string' ? req.body.merchantId.trim() : '';
    const rawDomain = typeof req.body?.domain === 'string' ? req.body.domain : '';
    const domain = normalizeDomain(rawDomain);
    const environment = req.body?.environment === 'live' ? 'live' : 'test';
    if (!merchantId || !domain || domain.length < 3) {
      return res.status(400).json({ error: 'merchantId and valid domain are required.' });
    }

    const token = `bxpay-site-verify=${generateId('dom', 8)}`;
    const isVerified = req.body?.isVerified === true || environment === 'test';
    const [created] = await db
      .insert(merchantSites)
      .values({
        id: generateId('site'),
        merchantId,
        domain,
        environment,
        isVerified,
        isEnabled: req.body?.isEnabled !== false,
        verificationToken: token,
        verificationMethod: 'dns_txt',
        verifiedAt: isVerified ? new Date() : null,
        returnUrl: typeof req.body?.returnUrl === 'string' ? req.body.returnUrl.trim() || null : null,
        cancelUrl: typeof req.body?.cancelUrl === 'string' ? req.body.cancelUrl.trim() || null : null,
        apiKeyId: typeof req.body?.apiKeyId === 'string' ? req.body.apiKeyId.trim() || null : null,
      })
      .returning();

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      merchantId,
      action: 'admin.website_added',
      resourceType: 'merchant_site',
      resourceId: created.id,
      environment,
      metadata: { domain, isVerified },
    });

    return res.status(201).json({ website: created });
  } catch (err: unknown) {
    const pgErr = err as { code?: string; cause?: { code?: string } };
    if ((pgErr?.code ?? pgErr?.cause?.code) === '23505') {
      return res.status(409).json({ error: 'Domain already registered in this environment.' });
    }
    return res.status(500).json({ error: 'Failed to create website record.' });
  }
});

// PATCH /api/admin/websites/:id
router.patch('/websites/:id', async (req: AuthenticatedRequest, res) => {
  try {
    const [existing] = await db
      .select()
      .from(merchantSites)
      .where(eq(merchantSites.id, req.params.id))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Website not found.' });

    const nextVerified =
      typeof req.body?.isVerified === 'boolean' ? req.body.isVerified : existing.isVerified;
    const [updated] = await db
      .update(merchantSites)
      .set({
        isVerified: nextVerified,
        isEnabled: typeof req.body?.isEnabled === 'boolean' ? req.body.isEnabled : existing.isEnabled,
        verifiedAt: nextVerified && !existing.verifiedAt ? new Date() : existing.verifiedAt,
        environment:
          req.body?.environment === 'live' || req.body?.environment === 'test'
            ? req.body.environment
            : existing.environment,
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
      .where(eq(merchantSites.id, existing.id))
      .returning();

    return res.json({ website: updated });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update website.' });
  }
});

// DELETE /api/admin/websites/:id
router.delete('/websites/:id', async (req: AuthenticatedRequest, res) => {
  try {
    await db.delete(merchantSites).where(eq(merchantSites.id, req.params.id));
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete website.' });
  }
});

// GET /api/admin/reconciliation/export — CSV export with filters
router.get('/reconciliation/export', async (req: AuthenticatedRequest, res) => {
  try {
    const methodFilter = typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod.trim() : '';
    const rcvFilter = typeof req.query.receivingAccountId === 'string' ? req.query.receivingAccountId.trim() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const fromDate = typeof req.query.from === 'string' ? new Date(req.query.from) : null;
    const toDate = typeof req.query.to === 'string' ? new Date(req.query.to) : null;

    const conditions = [];
    if (methodFilter) conditions.push(eq(payments.paymentMethod, methodFilter));
    if (rcvFilter) conditions.push(eq(payments.receivingAccountId, rcvFilter));
    if (statusFilter) conditions.push(eq(payments.status, statusFilter));
    if (fromDate && !Number.isNaN(fromDate.getTime())) conditions.push(gte(payments.createdAt, fromDate));
    if (toDate && !Number.isNaN(toDate.getTime())) conditions.push(lte(payments.createdAt, toDate));

    const rows = await db
      .select()
      .from(payments)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(payments.createdAt))
      .limit(1000);

    const csvEscape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'payment_id',
      'environment',
      'merchant_order_ref',
      'payment_method',
      'receiving_account_id',
      'submitted_trx_id',
      'amount_bdt',
      'currency',
      'status',
      'verification_status',
      'verification_method',
      'origin_domain',
      'paid_at',
      'created_at',
    ].join(',');

    const lines = rows.map((r) =>
      [
        r.id,
        r.environment,
        r.merchantOrderRef,
        r.paymentMethod,
        r.receivingAccountId || '',
        r.submittedTrxId || '',
        r.amountDecimal,
        r.currency,
        r.status,
        r.verificationStatus,
        r.verificationMethod || '',
        r.originDomain,
        r.paidAt ? r.paidAt.toISOString() : '',
        r.createdAt.toISOString(),
      ]
        .map(csvEscape)
        .join(',')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="banglaxpress-reconciliation.csv"');
    return res.send([header, ...lines].join('\n'));
  } catch (err) {
    return res.status(500).json({ error: 'Failed to export reconciliation CSV.' });
  }
});

// POST /api/admin/reconciliation/run
router.post('/reconciliation/run', async (req: AuthenticatedRequest, res) => {
  try {
    const merchantId = typeof req.body?.merchantId === 'string' ? req.body.merchantId : '';
    if (!merchantId) return res.status(400).json({ error: 'merchantId is required.' });

    const record = await runMerchantReconciliation(merchantId);
    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      merchantId,
      action: 'admin.reconciliation_executed',
      resourceType: 'reconciliation_record',
      resourceId: record.id,
    });

    return res.status(201).json({ record });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to run reconciliation.' });
  }
});

// POST /api/admin/automation/run — Execute background automation tasks manually or via scheduler
router.post('/automation/run', async (req: AuthenticatedRequest, res) => {
  try {
    const job = typeof req.body?.job === 'string' ? req.body.job : 'all';
    let result: unknown;
    if (job === 'expire_stale_payments') {
      result = await expireStalePayments();
    } else if (job === 'webhook_retry_queue') {
      result = await processWebhookRetryQueue();
    } else if (job === 'monitor_receiving_accounts') {
      result = await monitorReceivingAccounts();
    } else if (job === 'daily_reconciliation') {
      result = await runDailyReconciliationJob();
    } else {
      result = await runAllAutomationJobs();
    }

    await recordAuditLog({
      actorUserId: req.authUser!.id,
      actorRole: 'admin',
      action: 'admin.automation_triggered',
      resourceType: 'background_job',
      resourceId: job,
    });

    return res.json({ job, result });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to run background automation job.' });
  }
});

export default router;
