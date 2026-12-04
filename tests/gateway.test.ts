import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createHmac } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { createGatewayApp } from '../server.ts';
import { db } from '../src/db/index.ts';
import {
  apiKeys,
  apiRequestLogs,
  auditLogs,
  backgroundJobRuns,
  merchants,
  merchantSites,
  payments,
  receivingAccounts,
  users,
  webhookDeliveries,
  webhookEndpoints,
  webhookEvents,
} from '../src/db/schema.ts';
import {
  decryptSensitivePayload,
  encryptSensitivePayload,
  generateApiKeySecret,
  generateCheckoutToken,
  generateId,
  generateWebhookSigningSecret,
  redactSensitiveFields,
  signWebhookPayload,
  verifyApiKeyHash,
} from '../server/core/crypto.ts';
import {
  BanglaQRAdapter,
  LiveAcquirerNotConfiguredError,
} from '../server/providers/banglaqr/BanglaQRAdapter.ts';
import { buildBanglaQRSandboxPayload } from '../server/providers/banglaqr/BanglaQRContract.ts';
import { providerRegistry } from '../server/providers/registry/ProviderRegistry.ts';
import {
  retryWebhookDelivery,
  rotateWebhookEndpointSecret,
  validateWebhookTargetUrl,
  verifyWebhookSignature,
} from '../server/modules/webhooks/webhookService.ts';
import {
  expireStalePayments,
  monitorReceivingAccounts,
  processWebhookRetryQueue,
} from '../server/core/automationEngine.ts';
import { BanglaXpress } from '../packages/sdk-node/src/index.ts';
import {
  normalizeDomain,
  parseValidBdtAmount,
} from '../server/core/paymentEngine.ts';
import {
  assertValidStateTransition,
  evaluateVerificationRules,
  executeManualAdminVerification,
  submitCustomerTransactionReference,
  validateReceiptDataUrl,
  VerificationError,
} from '../server/core/verificationEngine.ts';
import { centsToDecimal, toCents } from '../server/core/accountSelector.ts';

describe('1. Cryptography, Security Controls & Redaction', () => {
  it('generates cryptographically random bxpay_test_ and bxpay_live_ keys and verifies SHA-256 hashes', () => {
    const testKey = generateApiKeySecret('test');
    const liveKey = generateApiKeySecret('live');

    expect(testKey.rawKey.startsWith('bxpay_test_')).toBe(true);
    expect(liveKey.rawKey.startsWith('bxpay_live_')).toBe(true);
    expect(testKey.rawKey.length).toBeGreaterThan(50);
    expect(verifyApiKeyHash(testKey.rawKey, testKey.secretHash)).toBe(true);
    expect(verifyApiKeyHash(`${testKey.rawKey}_tampered`, testKey.secretHash)).toBe(false);
  });

  it('encrypts and decrypts sensitive credentials with AES-256-GCM', () => {
    const secret = JSON.stringify({ acquirerMid: 'MID_99001', clientSecret: 'super-secret-value' });
    const encrypted = encryptSensitivePayload(secret);
    expect(encrypted.ciphertext).not.toContain('super-secret-value');

    const decrypted = decryptSensitivePayload(encrypted.ciphertext, encrypted.iv, encrypted.tag);
    expect(decrypted).toBe(secret);
  });

  it('redacts PINs, OTPs, passwords, and secrets from audit logs', () => {
    const input = {
      customerName: 'Rafiq',
      walletPin: '1234',
      otp: '998877',
      nested: { apiKey: 'bxpay_test_secret', pin: '0000' },
    };
    const redacted = redactSensitiveFields(input);
    expect(redacted.customerName).toBe('Rafiq');
    expect(redacted.walletPin).toBe('[REDACTED]');
    expect(redacted.otp).toBe('[REDACTED]');
    expect((redacted.nested as any).apiKey).toBe('[REDACTED]');
    expect((redacted.nested as any).pin).toBe('[REDACTED]');
  });

  it('generates unguessable checkout tokens and verifies HMAC-SHA256 webhook signatures', () => {
    const tok1 = generateCheckoutToken();
    const tok2 = generateCheckoutToken();
    expect(tok1).not.toBe(tok2);
    expect(tok1.startsWith('cs_tok_')).toBe(true);

    const nowTs = Math.floor(Date.now() / 1000);
    const body = '{"event":"payment.succeeded"}';
    const sig = signWebhookPayload('whsec_test123', nowTs, body);
    expect(sig).toMatch(new RegExp(`^t=${nowTs},v1=[a-f0-9]{64}$`));
    expect(verifyWebhookSignature('whsec_test123', sig, body).valid).toBe(true);
    expect(verifyWebhookSignature('whsec_wrong', sig, body).valid).toBe(false);
    expect(verifyWebhookSignature('whsec_test123', sig, '{"tampered":true}').valid).toBe(false);

    const oldSig = signWebhookPayload('whsec_test123', nowTs - 600, body);
    expect(verifyWebhookSignature('whsec_test123', oldSig, body, 300).valid).toBe(false);
  });

  it('blocks SSRF webhook targets pointing to localhost, private IPs, or cloud metadata', async () => {
    expect((await validateWebhookTargetUrl('http://127.0.0.1:8080/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('http://localhost/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('http://169.254.169.254/latest/meta-data')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('http://10.0.0.5/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('http://192.168.1.25/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('ftp://merchant.example.com/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('https://merchant.example.com/webhooks/bxpay')).valid).toBe(true);
  });
});

describe('2. Multi-Channel Provider Adapters, State Machine & Verification Rules', () => {
  it('registers bKash, Nagad, Rocket, BanglaQR, Bank Transfer and manual fallback adapters', () => {
    const list = providerRegistry.list();
    const codes = list.map((a) => a.code);
    expect(codes).toContain('bkash');
    expect(codes).toContain('nagad');
    expect(codes).toContain('rocket');
    expect(codes).toContain('banglaqr');
    expect(codes).toContain('bank_transfer');

    const custom = providerRegistry.getOrCreateManualFallback('upay', 'Upay Merchant');
    expect(custom.code).toBe('upay');
  });

  it('refuses automatic live verification when official provider credentials are unconfigured', async () => {
    for (const code of ['bkash', 'nagad', 'rocket', 'bank_transfer']) {
      const adapter = providerRegistry.get(code)!;
      const liveCheck = await adapter.verifyPayment('ext_ref_1', {
        environment: 'live',
        expectedAmountDecimal: '500.00',
        currency: 'BDT',
        providerCredentialsConfigured: false,
      });
      expect(liveCheck.verified).toBe(false);
      expect(liveCheck.automaticVerificationAvailable).toBe(false);
    }
  });

  it('runs BanglaQR sandbox simulation and strictly refuses live mode without acquiring institution', async () => {
    const adapter = new BanglaQRAdapter();
    const sandboxInit = await adapter.initializePayment({
      paymentId: 'pay_test_001',
      merchantId: 'mch_test_001',
      merchantName: 'Dhaka Craft',
      merchantOrderRef: 'ORD-1001',
      amountDecimal: '500.00',
      currency: 'BDT',
      environment: 'test',
      expiresAt: new Date(Date.now() + 1800_000),
    });

    expect(sandboxInit.isSimulated).toBe(true);
    expect(sandboxInit.qrStandardLabel).toContain('SANDBOX SIMULATION');

    await expect(
      adapter.initializePayment({
        paymentId: 'pay_live_001',
        merchantId: 'mch_live_001',
        merchantName: 'Dhaka Craft',
        merchantOrderRef: 'ORD-1002',
        amountDecimal: '500.00',
        currency: 'BDT',
        environment: 'live',
        expiresAt: new Date(Date.now() + 1800_000),
      })
    ).rejects.toThrow(LiveAcquirerNotConfiguredError);

    expect(
      buildBanglaQRSandboxPayload({
        paymentId: 'pay_1',
        merchantId: 'mch_1',
        merchantName: 'Test Store',
        merchantOrderRef: 'ORD-1',
        amountDecimal: '100.00',
      })
    ).toContain('BD.TEST.SANDBOX');
  });

  it('validates BDT monetary arithmetic in integer cents and normalizes domains', () => {
    expect(parseValidBdtAmount(1450.5)).toBe('1450.50');
    expect(parseValidBdtAmount('99.9')).toBe('99.90');
    expect(toCents('1250.55')).toBe(125055);
    expect(centsToDecimal(125055)).toBe('1250.55');
    expect(() => parseValidBdtAmount(0)).toThrow();
    expect(() => parseValidBdtAmount(-50)).toThrow();
    expect(normalizeDomain('https://Shop.Example.COM/checkout')).toBe('shop.example.com');
  });

  it('enforces valid payment state transitions and blocks illegal transitions', () => {
    expect(() => assertValidStateTransition('pending', 'submitted')).not.toThrow();
    expect(() => assertValidStateTransition('submitted', 'succeeded')).not.toThrow();
    expect(() => assertValidStateTransition('under_review', 'succeeded')).not.toThrow();
    expect(() => assertValidStateTransition('cancelled', 'succeeded')).toThrow(VerificationError);
    expect(() => assertValidStateTransition('expired', 'succeeded')).toThrow(VerificationError);
    expect(() => assertValidStateTransition('succeeded', 'pending')).toThrow(VerificationError);
  });

  it('enforces all verification rules and receipt upload validation', () => {
    const valid = evaluateVerificationRules({
      trxId: 'BKA9X72LM4',
      trxIdAlreadyUsedElsewhere: false,
      expectedReceivingAccountId: 'rcv_1',
      actualReceivingAccountId: 'rcv_1',
      expectedAmountDecimal: '1250.00',
      actualAmountDecimal: '1250.00',
      expectedCurrency: 'BDT',
      actualCurrency: 'BDT',
      providerStatus: 'succeeded',
      transactionDate: new Date(),
      paymentAlreadyCredited: false,
    });
    expect(valid.passed).toBe(true);

    const invalid = evaluateVerificationRules({
      trxId: 'AB',
      trxIdAlreadyUsedElsewhere: true,
      expectedReceivingAccountId: 'rcv_1',
      actualReceivingAccountId: 'rcv_2',
      expectedAmountDecimal: '1250.00',
      actualAmountDecimal: '1200.00',
      expectedCurrency: 'BDT',
      actualCurrency: 'USD',
      providerStatus: 'pending',
      transactionDate: new Date('invalid'),
      paymentAlreadyCredited: true,
    });
    expect(invalid.passed).toBe(false);
    expect(invalid.failures.length).toBeGreaterThanOrEqual(8);

    expect(validateReceiptDataUrl('data:image/png;base64,iVBORw0KGgo=').valid).toBe(true);
    expect(validateReceiptDataUrl('data:image/svg+xml;base64,PHN2Zz4=').valid).toBe(false);
    expect(validateReceiptDataUrl('javascript:alert(1)').valid).toBe(false);
  });
});

describe('3. End-to-End Payment Lifecycle & Acceptance Checklist (PostgreSQL + Supertest)', () => {
  const app = createGatewayApp();
  const testSuffix = Date.now().toString(36);
  const testAdminUid = `test_admin_${testSuffix}`;
  const testMerchantUid = `test_mch_${testSuffix}`;
  const testMerchantId = `mch_test_${testSuffix}`;
  const testRcvId = `rcv_test_${testSuffix}`;
  const testSiteId = `site_test_${testSuffix}`;
  const testKeyId = `key_test_${testSuffix}`;
  const testWebhookEndpointId = `whep_test_${testSuffix}`;
  const testDomain = `shop-${testSuffix}.example.com`;
  const testWebhookUrl = `https://hooks-${testSuffix}.example.com/banglaxpress`;

  let adminUserId = 0;
  let merchantUserId = 0;
  let apiKeyRaw = '';
  let webhookSecret = '';
  let createdPaymentId = '';
  let createdCheckoutToken = '';
  const uniqueTrxId = `BKA${testSuffix.toUpperCase()}99`;
  const createdJobRunIds: string[] = [];

  const capturedWebhooks: Array<{
    eventHeader: string | null;
    signatureHeader: string | null;
    eventIdHeader: string | null;
    rawBody: string;
  }> = [];

  beforeAll(async () => {
    // Provision isolated admin user, merchant, domain, API key, and webhook endpoint
    const [adminRow] = await db
      .insert(users)
      .values({
        uid: testAdminUid,
        email: `admin-${testSuffix}@banglaxpress.test`,
        name: 'Test Verification Officer',
        role: 'admin',
      })
      .returning();
    adminUserId = adminRow.id;

    const [mchUserRow] = await db
      .insert(users)
      .values({
        uid: testMerchantUid,
        email: `merchant-${testSuffix}@banglaxpress.test`,
        name: 'Test Store Owner',
        role: 'merchant',
      })
      .returning();
    merchantUserId = mchUserRow.id;

    await db.insert(merchants).values({
      id: testMerchantId,
      ownerUserId: merchantUserId,
      businessName: `Integration Store ${testSuffix}`,
      businessCategory: 'E-Commerce',
      contactEmail: `merchant-${testSuffix}@banglaxpress.test`,
      status: 'active',
      defaultCurrency: 'BDT',
      liveProcessingEnabled: true,
      enabledPaymentMethods: ['bkash', 'nagad', 'rocket', 'banglaqr', 'bank_transfer'],
    });

    await db.insert(merchantSites).values({
      id: testSiteId,
      merchantId: testMerchantId,
      domain: testDomain,
      environment: 'live',
      isVerified: true,
    });

    const keyGen = generateApiKeySecret('live');
    apiKeyRaw = keyGen.rawKey;
    await db.insert(apiKeys).values({
      id: testKeyId,
      merchantId: testMerchantId,
      environment: 'live',
      name: 'E2E Live Test Key',
      keyPrefix: keyGen.keyPrefix,
      keyHint: keyGen.keyHint,
      secretHash: keyGen.secretHash,
      permissions: ['payments:write', 'payments:read', 'refunds:write', 'transactions:read'],
      status: 'active',
    });

    // Step 1 of Acceptance Checklist: Add and configure receiving account
    const encAcc = encryptSensitivePayload(JSON.stringify({ accountNumber: '01711998877' }));
    await db.insert(receivingAccounts).values({
      id: testRcvId,
      merchantId: testMerchantId,
      environment: 'live',
      paymentMethodCode: 'bkash',
      accountType: 'authorized_merchant_account',
      displayName: `Store bKash Receiver ${testSuffix}`,
      accountNumberOrIdentifier: '01711998877',
      accountNumberMasked: '017••••8877',
      encryptedSensitiveMeta: encAcc.ciphertext,
      sensitiveIv: encAcc.iv,
      sensitiveTag: encAcc.tag,
      instructions: 'Send exact BDT via bKash Payment to 01711998877 and enter TrxID.',
      checkoutInstructions: 'Send exact BDT via bKash Payment to 01711998877 and enter TrxID.',
      isEnabled: true,
      eligibilityVerified: true,
      termsAccepted: true,
      minAmountDecimal: '50.00',
      maxAmountDecimal: '100000.00',
      dailyLimitDecimal: '500000.00',
      dailyUsedDecimal: '0.00',
      dailyResetDate: new Date().toISOString().slice(0, 10),
      supportedCurrencies: ['BDT'],
      priority: 1,
    });

    // Register signed webhook endpoint for website
    webhookSecret = generateWebhookSigningSecret();
    const encHook = encryptSensitivePayload(webhookSecret);
    await db.insert(webhookEndpoints).values({
      id: testWebhookEndpointId,
      merchantId: testMerchantId,
      environment: 'live',
      url: testWebhookUrl,
      signingSecretEncrypted: encHook.ciphertext,
      signingSecretIv: encHook.iv,
      signingSecretTag: encHook.tag,
      signingSecretHint: webhookSecret.slice(-4),
      events: [
        'payment.created',
        'payment.submitted',
        'payment.succeeded',
        'payment.failed',
        'payment.under_review',
      ],
      isActive: true,
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    // Clean up test records cleanly in dependency order
    if (createdJobRunIds.length > 0) {
      await db.delete(backgroundJobRuns).where(inArray(backgroundJobRuns.id, createdJobRunIds));
    }
    await db.delete(apiRequestLogs).where(eq(apiRequestLogs.merchantId, testMerchantId));
    await db.delete(auditLogs).where(eq(auditLogs.merchantId, testMerchantId));
    await db.delete(webhookEvents).where(eq(webhookEvents.merchantId, testMerchantId));
    await db.delete(webhookEndpoints).where(eq(webhookEndpoints.merchantId, testMerchantId));
    await db.delete(payments).where(eq(payments.merchantId, testMerchantId));
    await db.delete(receivingAccounts).where(eq(receivingAccounts.id, testRcvId));
    await db.delete(apiKeys).where(eq(apiKeys.id, testKeyId));
    await db.delete(merchantSites).where(eq(merchantSites.id, testSiteId));
    await db.delete(merchants).where(eq(merchants.id, testMerchantId));
    await db.delete(users).where(inArray(users.id, [adminUserId, merchantUserId]));
  }, 15000);

  it('executes all 5 acceptance checklist steps end-to-end with Idempotency, TrxID uniqueness, Manual Evidence Approval, and Signed Webhook', async () => {
    const originalFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url === testWebhookUrl) {
        const headers = new Headers(init?.headers || {});
        capturedWebhooks.push({
          eventHeader: headers.get('X-BanglaXpress-Event'),
          signatureHeader: headers.get('X-BanglaXpress-Signature'),
          eventIdHeader: headers.get('X-BanglaXpress-Event-Id'),
          rawBody: String(init?.body || ''),
        });
        return new Response(JSON.stringify({ received: true }), { status: 200 });
      }
      return originalFetch(input, init);
    });

    // Step 2: Merchant creates payment via REST API with Idempotency-Key and opens Hosted Checkout
    const orderPayload = {
      amount: 1250.0,
      currency: 'BDT',
      merchantOrderRef: `ORD-${testSuffix}-1`,
      paymentMethod: 'bkash',
      originDomain: testDomain,
      returnUrl: `https://${testDomain}/thank-you`,
      cancelUrl: `https://${testDomain}/cancelled`,
      customer: { name: 'Karim Uddin', email: 'karim@example.com', phone: '01711000111' },
    };

    const createRes = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .set('Idempotency-Key', `idem-${testSuffix}-1`)
      .send(orderPayload);

    expect(createRes.status).toBe(201);
    expect(createRes.body.receivingAccount.id).toBe(testRcvId);
    expect(createRes.body.receivingAccount.accountNumber).toBe('01711998877');
    createdPaymentId = createRes.body.id;
    createdCheckoutToken = createRes.body.checkoutSessionToken;

    // Idempotent replay check & conflict check
    const replayRes = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .set('Idempotency-Key', `idem-${testSuffix}-1`)
      .send(orderPayload);
    expect(replayRes.status).toBe(201);
    expect(replayRes.body.id).toBe(createdPaymentId);
    expect(replayRes.headers['x-idempotent-replay']).toBe('true');

    const conflictRes = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .set('Idempotency-Key', `idem-${testSuffix}-1`)
      .send({ ...orderPayload, amount: 9999.0 });
    expect(conflictRes.status).toBe(409);

    // Open Hosted Checkout & verify assigned receiving account + instructions are shown
    const checkoutRes = await request(app).get(`/api/checkout/${createdCheckoutToken}`);
    expect(checkoutRes.status).toBe(200);
    expect(checkoutRes.body.receivingAccount.accountNumber).toBe('01711998877');
    expect(checkoutRes.body.paymentMethodConfig.code).toBe('bkash');
    expect(checkoutRes.body.supportEmail).toBe('support@banglaxpress.store');

    // Step 2b: Live mode forbids sandbox quick simulation
    const simLiveRes = await request(app)
      .post(`/api/checkout/${createdCheckoutToken}/pay`)
      .send({ outcome: 'approve' });
    expect(simLiveRes.status).toBe(403);
    expect(simLiveRes.body.code).toBe('live_simulation_forbidden');

    // Step 3: Customer submits TrxID on Hosted Checkout
    const submitRes = await request(app)
      .post(`/api/checkout/${createdCheckoutToken}/submit`)
      .send({
        trxId: uniqueTrxId,
        senderPhone: '01711000111',
        submittedAmount: 1250.0,
        receiptNote: 'Paid from bKash personal wallet',
      });
    expect(submitRes.status).toBe(201);
    expect(submitRes.body.payment.status).toBe('submitted');

    // Create a second payment to verify duplicate TrxID rejection & amount mismatch -> under_review
    const secondPayRes = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .send({
        ...orderPayload,
        merchantOrderRef: `ORD-${testSuffix}-2`,
        amount: 800.0,
      });
    expect(secondPayRes.status).toBe(201);

    const dupTrxRes = await request(app)
      .post(`/api/v1/payments/${secondPayRes.body.id}/submit`)
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .send({
        trxId: uniqueTrxId,
        senderPhone: '01711000222',
        submittedAmount: 800.0,
      });
    expect(dupTrxRes.status).toBe(409);
    expect(dupTrxRes.body.error.code).toBe('duplicate_trx_id');

    const mismatchRes = await submitCustomerTransactionReference({
      paymentId: secondPayRes.body.id,
      merchantId: testMerchantId,
      trxId: `BKA${testSuffix.toUpperCase()}88`,
      senderPhone: '01711000222',
      submittedAmount: 750.0,
    });
    expect(mismatchRes.updatedPayment.status).toBe('under_review');

    // Step 4: Admin securely verifies and approves payment #1 using receiving-account evidence
    const approved = await executeManualAdminVerification({
      paymentId: createdPaymentId,
      officerUserId: adminUserId,
      decision: 'approve',
      notes: 'Verified BDT 1250.00 settled in bKash Merchant Portal statement.',
      verifiedTrxId: uniqueTrxId,
      verifiedAmountDecimal: '1250.00',
      verifiedReceivingAccountId: testRcvId,
      receivingAccountEvidenceRef: `STMT-${testSuffix}-01`,
    });
    expect(approved.status).toBe('succeeded');
    expect(approved.verificationStatus).toBe('verified');
    expect(approved.verificationMethod).toBe('manual_admin');

    // Double approval is blocked
    await expect(
      executeManualAdminVerification({
        paymentId: createdPaymentId,
        officerUserId: adminUserId,
        decision: 'approve',
        notes: 'Duplicate check',
      })
    ).rejects.toThrow(VerificationError);

    // Receiving account daily usage incremented by 1250.00
    const [updatedAcc] = await db
      .select()
      .from(receivingAccounts)
      .where(eq(receivingAccounts.id, testRcvId))
      .limit(1);
    expect(updatedAcc.dailyUsedDecimal).toBe('1250.00');

    // Step 5: BanglaXpress sends signed payment.succeeded webhook to the website
    const succeededHook = capturedWebhooks.find((w) => w.eventHeader === 'payment.succeeded');
    expect(succeededHook).toBeDefined();
    expect(succeededHook!.signatureHeader).toBeTruthy();
    expect(succeededHook!.eventIdHeader).toMatch(/^whevt_/);
    const sigCheck = verifyWebhookSignature(
      webhookSecret,
      succeededHook!.signatureHeader!,
      succeededHook!.rawBody
    );
    expect(sigCheck.valid).toBe(true);

    const parsedBody = JSON.parse(succeededHook!.rawBody);
    expect(parsedBody.type).toBe('payment.succeeded');
    expect(parsedBody.data.paymentId).toBe(createdPaymentId);
    expect(parsedBody.data.trxId).toBe(uniqueTrxId);

    // Verify GET /api/v1/payments/:id/status reflects authoritative succeeded state
    const statusRes = await request(app)
      .get(`/api/v1/payments/${createdPaymentId}/status`)
      .set('Authorization', `Bearer ${apiKeyRaw}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.status).toBe('succeeded');

    // Verify GET /api/v1/payments lists payments
    const listRes = await request(app)
      .get('/api/v1/payments?status=succeeded')
      .set('Authorization', `Bearer ${apiKeyRaw}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.some((p: any) => p.id === createdPaymentId)).toBe(true);

    // Verify delivery log was persisted as delivered
    const deliveries = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.endpointId, testWebhookEndpointId));
    expect(deliveries.some((d) => d.deliveryStatus === 'delivered')).toBe(true);

    fetchSpy.mockRestore();
  }, 15000);

  it('rejects unauthorized domains, handles authenticated provider callbacks, and blocks unauthenticated admin routes', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers['x-content-type-options']).toBe('nosniff');

    const docs = await request(app).get('/api/docs/openapi.json');
    expect(docs.status).toBe(200);
    expect(docs.body.openapi).toBe('3.1.0');
    expect(docs.body.paths['/payments/{paymentId}/submit']).toBeDefined();

    // Unauthorized domain rejected
    const badDomain = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .send({
        amount: 200,
        currency: 'BDT',
        merchantOrderRef: `ORD-${testSuffix}-BAD`,
        paymentMethod: 'bkash',
        originDomain: 'untrusted-evil.example.com',
        returnUrl: 'https://untrusted-evil.example.com/ok',
        cancelUrl: 'https://untrusted-evil.example.com/cancel',
        customer: { name: 'Test', email: 'test@example.com' },
      });
    expect(badDomain.status).toBe(403);
    expect(badDomain.body.error.code).toBe('unauthorized_domain');

    // Unauthenticated callback rejected with 401
    const badCb = await request(app)
      .post('/api/v1/callbacks/bkash')
      .send({ paymentId: createdPaymentId, externalRef: 'ext_1' });
    expect(badCb.status).toBe(401);

    // Unauthenticated API & dashboard boundaries
    const badApi = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', 'Bearer invalid_key')
      .send({ amount: 500 });
    expect(badApi.status).toBe(401);
    expect(badApi.headers['x-ratelimit-limit']).toBeDefined();

    const dash = await request(app).get('/api/dashboard/bootstrap');
    expect(dash.status).toBe(401);

    const admin = await request(app).get('/api/admin/overview');
    expect(admin.status).toBe(401);
  });

  it('supports webhook delivery retry when an initial delivery fails', async () => {
    const eventId = generateId('whevt');
    const deliveryId = generateId('whdel');
    await db.insert(webhookEvents).values({
      id: eventId,
      merchantId: testMerchantId,
      paymentId: createdPaymentId,
      eventType: 'payment.succeeded',
      payload: { id: eventId, type: 'payment.succeeded', data: { paymentId: createdPaymentId } },
    });
    await db.insert(webhookDeliveries).values({
      id: deliveryId,
      webhookEventId: eventId,
      endpointId: testWebhookEndpointId,
      attemptNumber: 1,
      httpStatus: 502,
      responseBodySnippet: 'Upstream gateway error',
      deliveryStatus: 'failed',
    });

    const originalFetch = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url === testWebhookUrl) {
        return new Response('OK', { status: 200 });
      }
      return originalFetch(input, init);
    });

    const retried = await retryWebhookDelivery(deliveryId, testMerchantId);
    expect(retried.attemptNumber).toBe(2);
    expect(retried.deliveryStatus).toBe('delivered');
    expect(retried.httpStatus).toBe(200);

    // Non-existent callback secret test via createHmac sanity
    const sig = createHmac('sha256', 'cb_secret').update('{}').digest('hex');
    expect(sig.length).toBe(64);
    spy.mockRestore();
  });

  it('supports /v1 REST endpoints, correlation IDs, webhook CRUD & secret rotation, site disable guard, and automation jobs', async () => {
    // 1. /v1/payment-methods and correlation ID headers
    const corrId = `cor_test_${testSuffix}`;
    const methodsRes = await request(app)
      .get('/v1/payment-methods')
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .set('X-Request-Id', corrId);
    expect(methodsRes.status).toBe(200);
    expect(methodsRes.headers['x-request-id']).toBe(corrId);
    expect(methodsRes.headers['x-correlation-id']).toBe(corrId);
    expect(Array.isArray(methodsRes.body.data)).toBe(true);
    expect(methodsRes.body.data.some((m: any) => m.code === 'bkash' && m.hasActiveReceivingAccount)).toBe(true);

    // 2. Paginated /v1/payments with method filter
    const listRes = await request(app)
      .get('/v1/payments?page=1&limit=5&paymentMethod=bkash')
      .set('Authorization', `Bearer ${apiKeyRaw}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.pagination.page).toBe(1);
    expect(listRes.body.pagination.limit).toBe(5);
    expect(listRes.body.data.some((p: any) => p.id === createdPaymentId)).toBe(true);

    // 3. Webhook CRUD via /v1/webhooks + secret rotation
    const createHookRes = await request(app)
      .post('/v1/webhooks')
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .send({
        url: `https://api-hook-${testSuffix}.example.com/events`,
        events: ['payment.succeeded', 'payment.expired'],
        maxRetries: 4,
      });
    expect(createHookRes.status).toBe(201);
    expect(createHookRes.body.oneTimeSigningSecret).toMatch(/^whsec_/);
    const dynamicHookId = createHookRes.body.endpoint.id;
    const oldHint = createHookRes.body.endpoint.signingSecretHint;

    const listHooksRes = await request(app)
      .get('/v1/webhooks')
      .set('Authorization', `Bearer ${apiKeyRaw}`);
    expect(listHooksRes.status).toBe(200);
    expect(listHooksRes.body.data.some((w: any) => w.id === dynamicHookId)).toBe(true);

    const rotated = await rotateWebhookEndpointSecret(dynamicHookId, testMerchantId);
    expect(rotated.oneTimeSigningSecret).toMatch(/^whsec_/);
    expect(rotated.endpoint.signingSecretHint).not.toBe(oldHint);
    expect(rotated.endpoint.rotatedAt).toBeTruthy();

    const delHookRes = await request(app)
      .delete(`/v1/webhooks/${dynamicHookId}`)
      .set('Authorization', `Bearer ${apiKeyRaw}`);
    expect(delHookRes.status).toBe(200);
    expect(delHookRes.body.deleted).toBe(true);

    // 4. Disabling a merchant website blocks payment creation until re-enabled
    await db.update(merchantSites).set({ isEnabled: false }).where(eq(merchantSites.id, testSiteId));
    const disabledSitePayRes = await request(app)
      .post('/v1/payments')
      .set('Authorization', `Bearer ${apiKeyRaw}`)
      .send({
        amount: 300,
        currency: 'BDT',
        merchantOrderRef: `ORD-${testSuffix}-DISABLED`,
        paymentMethod: 'bkash',
        originDomain: testDomain,
        returnUrl: `https://${testDomain}/ok`,
        cancelUrl: `https://${testDomain}/cancel`,
        customer: { name: 'Disabled Test', email: 'disabled@example.com' },
      });
    expect(disabledSitePayRes.status).toBe(403);
    expect(disabledSitePayRes.body.error.code).toBe('unauthorized_domain');
    await db.update(merchantSites).set({ isEnabled: true }).where(eq(merchantSites.id, testSiteId));

    // 5. Automation worker jobs: expireStalePayments, monitorReceivingAccounts, processWebhookRetryQueue
    const stalePayId = generateId('pay');
    await db.insert(payments).values({
      id: stalePayId,
      merchantId: testMerchantId,
      environment: 'live',
      merchantOrderRef: `ORD-${testSuffix}-STALE`,
      amountDecimal: '150.00',
      currency: 'BDT',
      status: 'pending',
      paymentMethod: 'bkash',
      providerCode: 'bkash',
      receivingAccountId: testRcvId,
      customerName: 'Stale Session',
      customerEmail: 'stale@example.com',
      returnUrl: `https://${testDomain}/ok`,
      cancelUrl: `https://${testDomain}/cancel`,
      originDomain: testDomain,
      isSimulated: false,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const expiryJob = await expireStalePayments();
    createdJobRunIds.push(expiryJob.id);
    expect(expiryJob.status).toBe('completed');
    expect(expiryJob.itemsProcessed).toBeGreaterThanOrEqual(1);

    const [expiredRow] = await db.select().from(payments).where(eq(payments.id, stalePayId)).limit(1);
    expect(expiredRow.status).toBe('expired');

    const monitorJob = await monitorReceivingAccounts();
    createdJobRunIds.push(monitorJob.id);
    expect(monitorJob.status).toBe('completed');

    const retryJob = await processWebhookRetryQueue();
    createdJobRunIds.push(retryJob.id);
    expect(retryJob.status).toBe('completed');
  }, 15000);
});

describe('4. Production Readiness, Provider Channel State, CORS & Node SDK', () => {
  const app = createGatewayApp();

  it('reports honest provider readiness without unconfigured live automatic simulation', () => {
    const readiness = providerRegistry.listReadiness();
    const banglaqr = readiness.find((r) => r.code === 'banglaqr');
    const bkash = readiness.find((r) => r.code === 'bkash');
    expect(banglaqr).toBeDefined();
    expect(['SANDBOX_ONLY', 'CONFIGURED']).toContain(banglaqr!.liveModeStatus);
    expect(bkash).toBeDefined();
    expect(['NOT_CONFIGURED', 'CONFIGURED']).toContain(bkash!.liveModeStatus);
  });

  it('serves /api/health/ready, downloadable WooCommerce ZIP, and enforces origin-allowlist CORS', async () => {
    const ready = await request(app).get('/api/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.database).toBe('connected');

    const zipRes = await request(app).get('/api/downloads/woocommerce-plugin.zip');
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers['content-disposition']).toContain('banglaxpress-pay.zip');

    const allowedPreflight = await request(app)
      .options('/v1/payments')
      .set('Origin', 'https://pay.banglaxpress.store');
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers['access-control-allow-origin']).toBe('https://pay.banglaxpress.store');

    const blockedPreflight = await request(app)
      .options('/v1/payments')
      .set('Origin', 'https://evil.untrusted.test');
    expect(blockedPreflight.status).toBe(403);
    expect(blockedPreflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('validates Node SDK constructor guard and static HMAC webhook signature verification', () => {
    expect(() => new BanglaXpress({ apiKey: 'invalid' })).toThrow();
    expect(() => new BanglaXpress({ apiKey: 'bxpay_test_123456', environment: 'live' })).toThrow();

    const sdk = new BanglaXpress({ apiKey: 'bxpay_test_sdk_check_12345' });
    expect(typeof sdk.payments.create).toBe('function');
    expect(typeof sdk.webhooks.create).toBe('function');

    const ts = Math.floor(Date.now() / 1000);
    const payload = '{"id":"whevt_1","type":"payment.succeeded"}';
    const sig = signWebhookPayload('whsec_sdk_check', ts, payload);
    expect(BanglaXpress.verifyWebhookSignature('whsec_sdk_check', sig, payload).valid).toBe(true);
    expect(BanglaXpress.verifyWebhookSignature('whsec_wrong', sig, payload).valid).toBe(false);
  });
});
