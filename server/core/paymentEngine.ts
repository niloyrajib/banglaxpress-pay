import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import {
  checkoutSessions,
  idempotencyRecords,
  merchants,
  merchantSites,
  paymentProviders,
  payments,
  paymentTransactions,
  providerTransactions,
  reconciliationRecords,
  refunds,
} from '../../src/db/schema.ts';
import {
  generateCheckoutToken,
  generateId,
  hashRequestPayload,
} from './crypto.ts';
import { recordAuditLog } from './audit.ts';
import { providerRegistry } from '../providers/registry/ProviderRegistry.ts';
import { LiveAcquirerNotConfiguredError } from '../providers/banglaqr/BanglaQRAdapter.ts';
import { dispatchWebhookEvent } from '../modules/webhooks/webhookService.ts';
import { GATEWAY_CONFIG } from '../config/env.ts';

export class GatewayError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function normalizeDomain(input: string): string {
  const trimmed = input.trim().toLowerCase();
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return new URL(trimmed).hostname.toLowerCase();
    }
    return trimmed.split('/')[0].split(':')[0];
  } catch {
    return trimmed;
  }
}

export function parseValidBdtAmount(raw: unknown): string {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0 || num > 10000000) {
    throw new GatewayError(400, 'invalid_amount', 'Amount must be between 1.00 and 10,000,000.00 BDT.');
  }
  const rounded = Math.round(num * 100) / 100;
  if (rounded < 1) {
    throw new GatewayError(400, 'invalid_amount', 'Minimum payable amount is 1.00 BDT.');
  }
  return rounded.toFixed(2);
}

export function validateSafeRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function createPaymentIntent(params: {
  merchantId: string;
  environment: 'test' | 'live';
  idempotencyKey?: string;
  body: Record<string, unknown>;
  actorRole: 'api_key' | 'merchant';
  actorUserId?: number | null;
  ipAddress?: string | null;
}) {
  const { merchantId, environment, idempotencyKey, body } = params;

  if (idempotencyKey) {
    const requestHash = hashRequestPayload(body);
    const existingIdem = await db
      .select()
      .from(idempotencyRecords)
      .where(
        and(
          eq(idempotencyRecords.merchantId, merchantId),
          eq(idempotencyRecords.idempotencyKey, idempotencyKey),
          eq(idempotencyRecords.requestMethod, 'POST'),
          eq(idempotencyRecords.requestPath, '/v1/payments')
        )
      )
      .limit(1);

    if (existingIdem.length > 0) {
      const rec = existingIdem[0];
      if (rec.requestHash !== requestHash) {
        throw new GatewayError(
          409,
          'idempotency_key_conflict',
          'Idempotency-Key was already used with different request parameters.'
        );
      }
      return { replayed: true, status: rec.responseStatus, data: rec.responseBody };
    }
  }

  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.id, merchantId))
    .limit(1);

  if (!merchant) {
    throw new GatewayError(404, 'merchant_not_found', 'Merchant account not found.');
  }
  if (merchant.status !== 'active') {
    throw new GatewayError(403, 'merchant_inactive', `Merchant status is ${merchant.status}.`);
  }

  if (environment === 'live' && !merchant.liveProcessingEnabled) {
    throw new GatewayError(
      403,
      'live_processing_disabled',
      'Live processing is disabled until acquiring institution onboarding and regulatory approval are completed.'
    );
  }

  const amountDecimal = parseValidBdtAmount(body.amount);
  const currency = typeof body.currency === 'string' ? body.currency.toUpperCase() : 'BDT';
  if (currency !== 'BDT') {
    throw new GatewayError(400, 'unsupported_currency', 'Only BDT currency is supported.');
  }

  const merchantOrderRef =
    typeof body.merchantOrderRef === 'string' ? body.merchantOrderRef.trim() : '';
  if (!merchantOrderRef || merchantOrderRef.length > 100) {
    throw new GatewayError(
      400,
      'invalid_order_ref',
      'merchantOrderRef is required and must be at most 100 characters.'
    );
  }

  const paymentMethod =
    typeof body.paymentMethod === 'string' ? body.paymentMethod.toLowerCase() : 'banglaqr';
  if (!merchant.enabledPaymentMethods.includes(paymentMethod)) {
    throw new GatewayError(
      400,
      'payment_method_disabled',
      `Payment method '${paymentMethod}' is not enabled for this merchant.`
    );
  }

  const adapter = providerRegistry.get(paymentMethod);
  if (!adapter) {
    throw new GatewayError(400, 'unknown_provider', `Unsupported payment method '${paymentMethod}'.`);
  }

  const [providerRow] = await db
    .select()
    .from(paymentProviders)
    .where(eq(paymentProviders.code, paymentMethod))
    .limit(1);

  if (providerRow && !providerRow.isEnabled) {
    throw new GatewayError(503, 'provider_disabled', `Provider '${paymentMethod}' is currently disabled.`);
  }
  if (environment === 'live' && (!providerRow || !providerRow.liveSupported)) {
    throw new GatewayError(
      403,
      'provider_live_unavailable',
      `Provider '${paymentMethod}' is restricted to sandbox until an authorized acquiring institution is connected.`
    );
  }

  const customerRaw = (body.customer && typeof body.customer === 'object'
    ? body.customer
    : {}) as Record<string, unknown>;
  const customerName = typeof customerRaw.name === 'string' ? customerRaw.name.trim() : '';
  const customerEmail = typeof customerRaw.email === 'string' ? customerRaw.email.trim() : '';
  const customerPhone = typeof customerRaw.phone === 'string' ? customerRaw.phone.trim() : null;

  if (!customerName || !customerEmail || !customerEmail.includes('@')) {
    throw new GatewayError(
      400,
      'invalid_customer',
      'Valid customer.name and customer.email are required.'
    );
  }

  const returnUrl = typeof body.returnUrl === 'string' ? body.returnUrl.trim() : '';
  const cancelUrl = typeof body.cancelUrl === 'string' ? body.cancelUrl.trim() : '';
  if (!validateSafeRedirectUrl(returnUrl) || !validateSafeRedirectUrl(cancelUrl)) {
    throw new GatewayError(
      400,
      'invalid_redirect_url',
      'Valid http(s) returnUrl and cancelUrl are required.'
    );
  }

  const originDomain = normalizeDomain(
    typeof body.originDomain === 'string' && body.originDomain.trim()
      ? body.originDomain
      : returnUrl
  );

  // Enforce authorized website domain
  const sites = await db
    .select()
    .from(merchantSites)
    .where(and(eq(merchantSites.merchantId, merchantId), eq(merchantSites.environment, environment)));

  const domainAllowed = sites.some(
    (s) => s.isVerified && normalizeDomain(s.domain) === originDomain
  );
  if (!domainAllowed) {
    throw new GatewayError(
      403,
      'unauthorized_domain',
      `Domain '${originDomain}' is not authorized in ${environment} environment.`
    );
  }

  const paymentId = generateId('pay');
  const sessionToken = generateCheckoutToken();
  const expiresAt = new Date(Date.now() + GATEWAY_CONFIG.defaultCheckoutTtlMinutes * 60 * 1000);
  const description = typeof body.description === 'string' ? body.description.slice(0, 240) : null;

  let adapterResult;
  try {
    adapterResult = await adapter.initializePayment({
      paymentId,
      merchantId,
      merchantName: merchant.businessName,
      merchantOrderRef,
      amountDecimal,
      currency: 'BDT',
      environment,
      description,
      expiresAt,
    });
  } catch (err) {
    if (err instanceof LiveAcquirerNotConfiguredError) {
      throw new GatewayError(403, 'live_acquirer_not_configured', err.message);
    }
    throw err;
  }

  try {
    await db.transaction(async (tx) => {
      await tx.insert(payments).values({
        id: paymentId,
        merchantId,
        environment,
        merchantOrderRef,
        amountDecimal,
        refundedDecimal: '0.00',
        currency: 'BDT',
        status: 'pending',
        paymentMethod,
        providerCode: adapter.code,
        customerName,
        customerEmail,
        customerPhone,
        description,
        returnUrl,
        cancelUrl,
        originDomain,
        isSimulated: adapterResult.isSimulated,
        expiresAt,
      });

      await tx.insert(paymentTransactions).values([
        {
          id: generateId('ptx'),
          paymentId,
          merchantId,
          type: 'created',
          amountDecimal,
          currency: 'BDT',
          status: 'created',
          actorType: params.actorRole,
          actorId: merchantId,
          notes: `Order ${merchantOrderRef} initialized (${environment})`,
        },
        {
          id: generateId('ptx'),
          paymentId,
          merchantId,
          type: 'provider_init',
          amountDecimal,
          currency: 'BDT',
          status: 'pending',
          actorType: 'provider_adapter',
          actorId: adapter.code,
          notes: `External ref ${adapterResult.externalRef} (${adapterResult.displayLabel})`,
        },
      ]);

      await tx.insert(providerTransactions).values({
        id: generateId('prtx'),
        paymentId,
        providerCode: adapter.code,
        externalRef: adapterResult.externalRef,
        environment,
        requestPayloadRedacted: {
          paymentId,
          merchantOrderRef,
          amountDecimal,
          currency: 'BDT',
        },
        responsePayloadRedacted: {
          ...adapterResult.rawRedactedResponse,
          qrPayload: adapterResult.qrPayload,
          qrStandardLabel: adapterResult.qrStandardLabel,
        },
        providerStatus: adapterResult.status,
        isSimulated: adapterResult.isSimulated,
        verifiedEvidence: {},
      });

      await tx.insert(checkoutSessions).values({
        id: generateId('cs'),
        token: sessionToken,
        paymentId,
        merchantId,
        status: 'open',
        selectedMethod: paymentMethod,
        expiresAt,
      });
    });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === '23505') {
      throw new GatewayError(
        409,
        'duplicate_order_ref',
        `A payment for merchantOrderRef '${merchantOrderRef}' already exists in ${environment}.`
      );
    }
    throw err;
  }

  const responsePayload = {
    id: paymentId,
    merchantId,
    environment,
    merchantOrderRef,
    amount: amountDecimal,
    refundedAmount: '0.00',
    currency: 'BDT',
    status: 'pending',
    paymentMethod,
    providerCode: adapter.code,
    customer: {
      name: customerName,
      email: customerEmail,
      phone: customerPhone,
    },
    description,
    checkoutUrl: `/checkout/${sessionToken}`,
    hostedCheckoutUrl: `${GATEWAY_CONFIG.hostedCheckoutBaseUrl}/checkout/${sessionToken}`,
    checkoutSessionToken: sessionToken,
    externalProviderRef: adapterResult.externalRef,
    isSimulated: adapterResult.isSimulated,
    returnUrl,
    cancelUrl,
    expiresAt: expiresAt.toISOString(),
    createdAt: new Date().toISOString(),
  };

  if (idempotencyKey) {
    await db
      .insert(idempotencyRecords)
      .values({
        id: generateId('idem'),
        merchantId,
        idempotencyKey,
        requestMethod: 'POST',
        requestPath: '/v1/payments',
        requestHash: hashRequestPayload(body),
        responseStatus: 201,
        responseBody: responsePayload,
        expiresAt: new Date(Date.now() + GATEWAY_CONFIG.idempotencyTtlHours * 3600 * 1000),
      })
      .onConflictDoNothing();
  }

  await recordAuditLog({
    actorUserId: params.actorUserId ?? null,
    actorRole: params.actorRole,
    merchantId,
    action: 'payment.created',
    resourceType: 'payment',
    resourceId: paymentId,
    environment,
    ipAddress: params.ipAddress ?? null,
    metadata: { merchantOrderRef, amountDecimal, paymentMethod, isSimulated: adapterResult.isSimulated },
  });

  return { replayed: false, status: 201, data: responsePayload };
}

export async function getPaymentForMerchant(
  paymentId: string,
  merchantId: string,
  environment?: 'test' | 'live'
) {
  const conditions = [eq(payments.id, paymentId), eq(payments.merchantId, merchantId)];
  if (environment) {
    conditions.push(eq(payments.environment, environment));
  }

  const [payment] = await db
    .select()
    .from(payments)
    .where(and(...conditions))
    .limit(1);

  if (!payment) {
    throw new GatewayError(404, 'payment_not_found', 'Payment not found for this merchant.');
  }

  // Enforce expiration check
  if (
    (payment.status === 'created' || payment.status === 'pending') &&
    payment.expiresAt.getTime() < Date.now()
  ) {
    const [expired] = await db.transaction(async (tx) => {
      const updated = await tx
        .update(payments)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(and(eq(payments.id, payment.id), eq(payments.status, payment.status)))
        .returning();

      await tx
        .update(checkoutSessions)
        .set({ status: 'expired' })
        .where(eq(checkoutSessions.paymentId, payment.id));

      await tx.insert(paymentTransactions).values({
        id: generateId('ptx'),
        paymentId: payment.id,
        merchantId: payment.merchantId,
        type: 'expiry',
        amountDecimal: payment.amountDecimal,
        currency: payment.currency,
        status: 'expired',
        actorType: 'system',
        actorId: 'expiry_enforcer',
        notes: 'Checkout session expired before provider confirmation.',
      });

      return updated;
    });
    return expired || { ...payment, status: 'expired' };
  }

  return payment;
}

export async function verifyAndConfirmPayment(params: {
  paymentId: string;
  actorType: 'checkout_customer' | 'admin' | 'system';
  actorId: string;
  action?: 'approve' | 'fail';
}) {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.id, params.paymentId))
    .limit(1);

  if (!payment) {
    throw new GatewayError(404, 'payment_not_found', 'Payment not found.');
  }

  if (payment.status === 'succeeded') {
    return payment;
  }
  if (payment.status === 'cancelled' || payment.status === 'expired' || payment.status === 'refunded') {
    throw new GatewayError(
      409,
      'invalid_payment_state',
      `Payment in status '${payment.status}' cannot be confirmed.`
    );
  }
  if (payment.expiresAt.getTime() < Date.now()) {
    await getPaymentForMerchant(payment.id, payment.merchantId);
    throw new GatewayError(410, 'payment_expired', 'Checkout session has expired.');
  }

  const [latestProvTx] = await db
    .select()
    .from(providerTransactions)
    .where(eq(providerTransactions.paymentId, payment.id))
    .orderBy(desc(providerTransactions.createdAt))
    .limit(1);

  if (!latestProvTx) {
    throw new GatewayError(500, 'missing_provider_ref', 'No provider reference exists for payment.');
  }

  const adapter = providerRegistry.get(payment.providerCode);
  if (!adapter) {
    throw new GatewayError(500, 'adapter_missing', 'Provider adapter unavailable.');
  }

  const verification = await adapter.verifyPayment(latestProvTx.externalRef, {
    environment: payment.environment as 'test' | 'live',
    expectedAmountDecimal: payment.amountDecimal,
    currency: payment.currency,
    evidence: { action: params.action ?? 'approve' },
  });

  const nextStatus =
    verification.verified && verification.providerStatus === 'succeeded' ? 'succeeded' : 'failed';

  const updated = await db.transaction(async (tx) => {
    const [updatedRow] = await tx
      .update(payments)
      .set({
        status: nextStatus,
        paidAt: nextStatus === 'succeeded' ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(payments.id, payment.id), eq(payments.status, payment.status)))
      .returning();

    if (!updatedRow) {
      throw new GatewayError(409, 'concurrent_state_change', 'Payment state already transitioned.');
    }

    await tx
      .update(checkoutSessions)
      .set({
        status: nextStatus === 'succeeded' ? 'completed' : 'open',
        completedAt: nextStatus === 'succeeded' ? new Date() : null,
      })
      .where(eq(checkoutSessions.paymentId, payment.id));

    await tx.insert(providerTransactions).values({
      id: generateId('prtx'),
      paymentId: payment.id,
      providerCode: adapter.code,
      externalRef: latestProvTx.externalRef,
      environment: payment.environment,
      requestPayloadRedacted: { action: 'verifyPayment', externalRef: latestProvTx.externalRef },
      responsePayloadRedacted: { providerStatus: verification.providerStatus },
      providerStatus: verification.providerStatus,
      isSimulated: verification.isSimulated,
      verifiedEvidence: verification.evidence,
    });

    await tx.insert(paymentTransactions).values({
      id: generateId('ptx'),
      paymentId: payment.id,
      merchantId: payment.merchantId,
      type: nextStatus === 'succeeded' ? 'capture' : 'verification',
      amountDecimal: payment.amountDecimal,
      currency: payment.currency,
      status: nextStatus,
      actorType: params.actorType,
      actorId: params.actorId,
      notes: `Verified via ${adapter.code} (${verification.isSimulated ? 'SANDBOX SIMULATION' : 'LIVE ACQUIRER'})`,
    });

    return updatedRow;
  });

  await dispatchWebhookEvent({
    merchantId: payment.merchantId,
    environment: payment.environment as 'test' | 'live',
    paymentId: payment.id,
    eventType: nextStatus === 'succeeded' ? 'payment.succeeded' : 'payment.failed',
    data: {
      paymentId: updated.id,
      merchantOrderRef: updated.merchantOrderRef,
      amount: updated.amountDecimal,
      currency: updated.currency,
      status: updated.status,
      isSimulated: updated.isSimulated,
      paidAt: updated.paidAt?.toISOString() ?? null,
    },
  });

  await recordAuditLog({
    actorRole: params.actorType === 'admin' ? 'admin' : 'system',
    merchantId: payment.merchantId,
    action: `payment.${nextStatus}`,
    resourceType: 'payment',
    resourceId: payment.id,
    environment: payment.environment as 'test' | 'live',
    metadata: { externalRef: latestProvTx.externalRef, isSimulated: verification.isSimulated },
  });

  return updated;
}

export async function cancelPaymentIntent(params: {
  paymentId: string;
  merchantId: string;
  actorType: 'api_key' | 'checkout_customer' | 'merchant';
  actorId: string;
}) {
  const [payment] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.id, params.paymentId), eq(payments.merchantId, params.merchantId)))
    .limit(1);

  if (!payment) {
    throw new GatewayError(404, 'payment_not_found', 'Payment not found.');
  }
  if (payment.status === 'succeeded' || payment.status === 'refunded' || payment.status === 'partially_refunded') {
    throw new GatewayError(409, 'cannot_cancel_paid_payment', 'Completed payments must be refunded, not cancelled.');
  }
  if (payment.status === 'cancelled') {
    return payment;
  }

  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(payments)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(eq(payments.id, payment.id))
      .returning();

    await tx
      .update(checkoutSessions)
      .set({ status: 'cancelled' })
      .where(eq(checkoutSessions.paymentId, payment.id));

    await tx.insert(paymentTransactions).values({
      id: generateId('ptx'),
      paymentId: payment.id,
      merchantId: payment.merchantId,
      type: 'cancel',
      amountDecimal: payment.amountDecimal,
      currency: payment.currency,
      status: 'cancelled',
      actorType: params.actorType,
      actorId: params.actorId,
      notes: 'Payment cancelled before settlement.',
    });

    return row;
  });

  await dispatchWebhookEvent({
    merchantId: payment.merchantId,
    environment: payment.environment as 'test' | 'live',
    paymentId: payment.id,
    eventType: 'payment.cancelled',
    data: {
      paymentId: updated.id,
      merchantOrderRef: updated.merchantOrderRef,
      status: 'cancelled',
    },
  });

  return updated;
}

export async function createRefundForPayment(params: {
  paymentId: string;
  merchantId: string;
  amount?: number | string;
  reason: string;
  actorRole: 'api_key' | 'merchant' | 'admin';
  actorUserId?: number | null;
}) {
  const [payment] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.id, params.paymentId), eq(payments.merchantId, params.merchantId)))
    .limit(1);

  if (!payment) {
    throw new GatewayError(404, 'payment_not_found', 'Payment not found.');
  }
  if (payment.status !== 'succeeded' && payment.status !== 'partially_refunded') {
    throw new GatewayError(
      409,
      'payment_not_refundable',
      `Only succeeded or partially refunded payments can be refunded (current status: ${payment.status}).`
    );
  }

  const totalCents = Math.round(Number(payment.amountDecimal) * 100);
  const alreadyRefundedCents = Math.round(Number(payment.refundedDecimal) * 100);
  const remainingCents = totalCents - alreadyRefundedCents;

  const requestedDecimal =
    params.amount !== undefined && params.amount !== null
      ? parseValidBdtAmount(params.amount)
      : (remainingCents / 100).toFixed(2);
  const requestedCents = Math.round(Number(requestedDecimal) * 100);

  if (requestedCents > remainingCents) {
    throw new GatewayError(
      400,
      'refund_exceeds_balance',
      `Requested refund ${requestedDecimal} exceeds remaining refundable amount ${(remainingCents / 100).toFixed(2)} BDT.`
    );
  }

  const [latestProvTx] = await db
    .select()
    .from(providerTransactions)
    .where(eq(providerTransactions.paymentId, payment.id))
    .orderBy(desc(providerTransactions.createdAt))
    .limit(1);

  const adapter = providerRegistry.get(payment.providerCode);
  if (!adapter || !adapter.refundPayment) {
    throw new GatewayError(400, 'refund_unsupported', 'Provider adapter does not support refunds.');
  }

  const refundId = generateId('ref');
  const adapterRefund = await adapter.refundPayment({
    paymentId: payment.id,
    externalRef: latestProvTx?.externalRef || payment.id,
    refundId,
    amountDecimal: requestedDecimal,
    currency: payment.currency,
    reason: params.reason,
    environment: payment.environment as 'test' | 'live',
  });

  const newRefundedTotal = ((alreadyRefundedCents + requestedCents) / 100).toFixed(2);
  const nextPaymentStatus =
    alreadyRefundedCents + requestedCents >= totalCents ? 'refunded' : 'partially_refunded';

  const result = await db.transaction(async (tx) => {
    const [refundRow] = await tx
      .insert(refunds)
      .values({
        id: refundId,
        paymentId: payment.id,
        merchantId: payment.merchantId,
        environment: payment.environment,
        amountDecimal: requestedDecimal,
        currency: payment.currency,
        reason: params.reason,
        status: adapterRefund.status,
        providerRefundRef: adapterRefund.providerRefundRef,
        isSimulated: adapterRefund.isSimulated,
        processedAt: adapterRefund.status === 'succeeded' ? new Date() : null,
      })
      .returning();

    await tx
      .update(payments)
      .set({
        refundedDecimal: newRefundedTotal,
        status: nextPaymentStatus,
        updatedAt: new Date(),
      })
      .where(eq(payments.id, payment.id));

    await tx.insert(paymentTransactions).values({
      id: generateId('ptx'),
      paymentId: payment.id,
      merchantId: payment.merchantId,
      type: 'refund',
      amountDecimal: requestedDecimal,
      currency: payment.currency,
      status: adapterRefund.status,
      actorType: params.actorRole,
      actorId: String(params.actorUserId ?? payment.merchantId),
      notes: `Refund ${refundId}: ${params.reason}`,
    });

    return refundRow;
  });

  await dispatchWebhookEvent({
    merchantId: payment.merchantId,
    environment: payment.environment as 'test' | 'live',
    paymentId: payment.id,
    eventType: 'refund.succeeded',
    data: {
      refundId: result.id,
      paymentId: payment.id,
      amount: result.amountDecimal,
      currency: result.currency,
      status: result.status,
      isSimulated: result.isSimulated,
    },
  });

  await recordAuditLog({
    actorUserId: params.actorUserId ?? null,
    actorRole: params.actorRole,
    merchantId: payment.merchantId,
    action: 'refund.processed',
    resourceType: 'refund',
    resourceId: result.id,
    environment: payment.environment as 'test' | 'live',
    metadata: { paymentId: payment.id, amount: requestedDecimal, reason: params.reason },
  });

  return result;
}

export async function runMerchantReconciliation(merchantId: string, providerCode = 'banglaqr') {
  const succeededPayments = await db
    .select()
    .from(payments)
    .where(and(eq(payments.merchantId, merchantId), eq(payments.providerCode, providerCode)));

  const settled = succeededPayments.filter(
    (p) => p.status === 'succeeded' || p.status === 'refunded' || p.status === 'partially_refunded'
  );

  let internalCents = 0;
  let providerCents = 0;
  let matchedCount = 0;
  let unmatchedCount = 0;

  for (const p of settled) {
    const cents = Math.round(Number(p.amountDecimal) * 100);
    internalCents += cents;

    const [prov] = await db
      .select()
      .from(providerTransactions)
      .where(
        and(
          eq(providerTransactions.paymentId, p.id),
          eq(providerTransactions.providerStatus, 'succeeded')
        )
      )
      .limit(1);

    if (prov) {
      providerCents += cents;
      matchedCount += 1;
    } else {
      unmatchedCount += 1;
    }
  }

  const discrepancyCents = internalCents - providerCents;
  const now = new Date();
  const periodStart = new Date(now.getTime() - 24 * 3600 * 1000);

  const [record] = await db
    .insert(reconciliationRecords)
    .values({
      id: generateId('rec'),
      merchantId,
      providerCode,
      periodStart,
      periodEnd: now,
      internalTotalDecimal: (internalCents / 100).toFixed(2),
      providerTotalDecimal: (providerCents / 100).toFixed(2),
      discrepancyDecimal: (discrepancyCents / 100).toFixed(2),
      matchedCount,
      unmatchedCount,
      status: discrepancyCents === 0 && unmatchedCount === 0 ? 'matched' : 'discrepancy',
      notes: 'Automated ledger vs provider transaction verification check.',
    })
    .returning();

  return record;
}
