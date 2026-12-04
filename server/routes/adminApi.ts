import { Router } from 'express';
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import {
  apiKeys,
  auditLogs,
  merchants,
  paymentProviders,
  payments,
  providerConfigurations,
  reconciliationRecords,
  refunds,
  settlementRecords,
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
  runMerchantReconciliation,
  verifyAndConfirmPayment,
} from '../core/paymentEngine.ts';
import { providerRegistry } from '../providers/registry/ProviderRegistry.ts';
import { BANGLAQR_REGULATORY_CONTRACT } from '../providers/banglaqr/BanglaQRContract.ts';

const router = Router();
router.use(requireFirebaseAuth);
router.use(requireAdmin);

// GET /api/admin/overview
router.get('/overview', async (_req: AuthenticatedRequest, res) => {
  try {
    const start = Date.now();
    await db.execute(sql`SELECT 1`);
    const dbLatencyMs = Date.now() - start;

    const [
      allMerchants,
      allKeys,
      allProviders,
      allConfigs,
      allPayments,
      allRefunds,
      allAudits,
      allRecon,
      allSettlements,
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
      db.select().from(payments).orderBy(desc(payments.createdAt)).limit(100),
      db.select().from(refunds).orderBy(desc(refunds.createdAt)).limit(100),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(100),
      db.select().from(reconciliationRecords).orderBy(desc(reconciliationRecords.createdAt)).limit(50),
      db.select().from(settlementRecords).orderBy(desc(settlementRecords.createdAt)).limit(50),
    ]);

    return res.json({
      merchants: allMerchants,
      apiKeys: allKeys,
      providers: allProviders,
      providerConfigs: allConfigs,
      banglaQrContract: BANGLAQR_REGULATORY_CONTRACT,
      payments: allPayments,
      refunds: allRefunds,
      auditLogs: allAudits,
      reconciliations: allRecon,
      settlements: allSettlements,
      systemHealth: {
        databaseConnected: true,
        databaseQueryMs: dbLatencyMs,
        registeredAdapters: providerRegistry.list(),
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
    if (err instanceof GatewayError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return res.status(500).json({ error: 'Failed to verify payment.' });
  }
});

// POST /api/admin/reconciliation/run
router.post('/reconciliation/run', async (req: AuthenticatedRequest, res) => {
  try {
    const merchantId = typeof req.body?.merchantId === 'string' ? req.body.merchantId : '';
    if (!merchantId) return res.status(400).json({ error: 'merchantId is required.' });

    const record = await runMerchantReconciliation(merchantId, 'banglaqr');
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

export default router;
