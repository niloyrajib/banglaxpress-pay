import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createGatewayApp } from '../server.ts';
import {
  decryptSensitivePayload,
  encryptSensitivePayload,
  generateApiKeySecret,
  generateCheckoutToken,
  redactSensitiveFields,
  signWebhookPayload,
  verifyApiKeyHash,
} from '../server/core/crypto.ts';
import {
  BanglaQRAdapter,
  LiveAcquirerNotConfiguredError,
} from '../server/providers/banglaqr/BanglaQRAdapter.ts';
import { buildBanglaQRSandboxPayload } from '../server/providers/banglaqr/BanglaQRContract.ts';
import { validateWebhookTargetUrl } from '../server/modules/webhooks/webhookService.ts';
import {
  normalizeDomain,
  parseValidBdtAmount,
} from '../server/core/paymentEngine.ts';

describe('BanglaXpress PAY Cryptography & Security Controls', () => {
  it('generates cryptographically random bxpay_test_ and bxpay_live_ keys and verifies SHA-256 hashes', () => {
    const testKey = generateApiKeySecret('test');
    const liveKey = generateApiKeySecret('live');

    expect(testKey.rawKey.startsWith('bxpay_test_')).toBe(true);
    expect(liveKey.rawKey.startsWith('bxpay_live_')).toBe(true);
    expect(testKey.rawKey.length).toBeGreaterThan(50);
    expect(verifyApiKeyHash(testKey.rawKey, testKey.secretHash)).toBe(true);
    expect(verifyApiKeyHash(`${testKey.rawKey}_tampered`, testKey.secretHash)).toBe(false);
  });

  it('encrypts and decrypts provider credentials with AES-256-GCM', () => {
    const secret = JSON.stringify({ acquirerMid: 'MID_99001', clientSecret: 'super-secret-value' });
    const encrypted = encryptSensitivePayload(secret);
    expect(encrypted.ciphertext).not.toContain('super-secret-value');

    const decrypted = decryptSensitivePayload(encrypted.ciphertext, encrypted.iv, encrypted.tag);
    expect(decrypted).toBe(secret);
  });

  it('redacts PINs, OTPs, and secrets from audit and provider logs', () => {
    const input = {
      customerName: 'Rafiq',
      walletPin: '1234',
      otp: '998877',
      nested: { apiKey: 'bxpay_test_secret' },
    };
    const redacted = redactSensitiveFields(input);
    expect(redacted.customerName).toBe('Rafiq');
    expect(redacted.walletPin).toBe('[REDACTED]');
    expect(redacted.otp).toBe('[REDACTED]');
    expect(redacted.nested.apiKey).toBe('[REDACTED]');
  });

  it('generates unguessable checkout tokens and HMAC-SHA256 webhook signatures', () => {
    const tok1 = generateCheckoutToken();
    const tok2 = generateCheckoutToken();
    expect(tok1).not.toBe(tok2);
    expect(tok1.startsWith('cs_tok_')).toBe(true);

    const sig = signWebhookPayload('whsec_test123', 1760000000, '{"event":"payment.succeeded"}');
    expect(sig).toMatch(/^t=1760000000,v1=[a-f0-9]{64}$/);
  });

  it('blocks SSRF webhook targets pointing to localhost, private IPs, or metadata endpoints', async () => {
    expect((await validateWebhookTargetUrl('http://127.0.0.1:8080/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('http://localhost/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('http://169.254.169.254/latest/meta-data')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('http://10.0.0.5/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('ftp://merchant.example.com/hook')).valid).toBe(false);
    expect((await validateWebhookTargetUrl('https://merchant.example.com/webhooks/bxpay')).valid).toBe(true);
  });
});

describe('BanglaXpress PAY Core Engine Validation & BanglaQR Adapter', () => {
  it('validates BDT monetary amounts and normalizes domains cleanly', () => {
    expect(parseValidBdtAmount(1450.5)).toBe('1450.50');
    expect(parseValidBdtAmount('99.9')).toBe('99.90');
    expect(() => parseValidBdtAmount(0)).toThrow();
    expect(() => parseValidBdtAmount(-50)).toThrow();
    expect(normalizeDomain('https://Shop.Example.COM/checkout')).toBe('shop.example.com');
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
    expect(sandboxInit.qrPayload).toContain('000201');

    const verified = await adapter.verifyPayment(sandboxInit.externalRef, {
      environment: 'test',
      expectedAmountDecimal: '500.00',
      currency: 'BDT',
      evidence: { action: 'approve' },
    });
    expect(verified.verified).toBe(true);
    expect(verified.isSimulated).toBe(true);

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

    const payload = buildBanglaQRSandboxPayload({
      paymentId: 'pay_1',
      merchantId: 'mch_1',
      merchantName: 'Test Store',
      merchantOrderRef: 'ORD-1',
      amountDecimal: '100.00',
    });
    expect(payload).toContain('BD.TEST.SANDBOX');
  });
});

describe('BanglaXpress PAY HTTP API & Access Boundaries (Supertest)', () => {
  const app = createGatewayApp();

  it('serves health check and OpenAPI 3.1 specification', async () => {
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body.service).toBe('BanglaXpress PAY');

    const docs = await request(app).get('/api/docs/openapi.json');
    expect(docs.status).toBe(200);
    expect(docs.body.openapi).toBe('3.1.0');
    expect(docs.body.paths['/payments']).toBeDefined();
  });

  it('rejects unauthenticated or malformed public API key requests with 401 and rate limit headers', async () => {
    const res = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', 'Bearer invalid_key_format')
      .send({ amount: 500 });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('invalid_api_key');
    expect(res.headers['x-ratelimit-limit']).toBeDefined();
  });

  it('enforces Firebase bearer auth on merchant dashboard and admin endpoints', async () => {
    const dash = await request(app).get('/api/dashboard/bootstrap');
    expect(dash.status).toBe(401);

    const admin = await request(app).get('/api/admin/overview');
    expect(admin.status).toBe(401);
  });
});
