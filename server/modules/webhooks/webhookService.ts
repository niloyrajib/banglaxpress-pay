import { and, eq } from 'drizzle-orm';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { db } from '../../../src/db/index.ts';
import { webhookDeliveries, webhookEndpoints, webhookEvents } from '../../../src/db/schema.ts';
import {
  decryptSensitivePayload,
  encryptSensitivePayload,
  generateId,
  generateWebhookSigningSecret,
  signWebhookPayload,
} from '../../core/crypto.ts';

function isPrivateOrBlockedIp(ip: string): boolean {
  if (ip === '127.0.0.1' || ip === '::1' || ip === '0.0.0.0') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) return true;
  return false;
}

export async function validateWebhookTargetUrl(rawUrl: string): Promise<{ valid: boolean; reason?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'Malformed webhook URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Webhook URL must use https:// or http:// scheme.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return { valid: false, reason: 'Loopback and internal metadata hosts are prohibited.' };
  }

  if (isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      return { valid: false, reason: 'Private or loopback IP addresses are prohibited.' };
    }
    return { valid: true };
  }

  try {
    const resolved = await lookup(host);
    if (isPrivateOrBlockedIp(resolved.address)) {
      return { valid: false, reason: 'Resolved host points to a private or loopback IP address.' };
    }
  } catch {
    // Allow DNS failures only if URL syntax is valid external domain
  }

  return { valid: true };
}

export function verifyWebhookSignature(
  secret: string,
  signatureHeader: string,
  rawBody: string,
  toleranceSeconds = 300
): { valid: boolean; reason?: string } {
  if (!signatureHeader || !secret) {
    return { valid: false, reason: 'Missing signature header or secret.' };
  }
  const parts = Object.fromEntries(
    signatureHeader.split(',').map((kv) => {
      const idx = kv.indexOf('=');
      return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : [kv, ''];
    })
  );
  const ts = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(ts) || !v1) {
    return { valid: false, reason: 'Malformed signature header.' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > toleranceSeconds) {
    return { valid: false, reason: 'Webhook timestamp outside replay tolerance window.' };
  }
  const expectedDigest = createHmac('sha256', secret)
    .update(`${ts}.${rawBody}`, 'utf8')
    .digest('hex');

  const actualBuf = Buffer.from(v1, 'hex');
  const expectedBuf = Buffer.from(expectedDigest, 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    return { valid: false, reason: 'Signature length mismatch.' };
  }
  const match = timingSafeEqual(actualBuf, expectedBuf);
  return match ? { valid: true } : { valid: false, reason: 'Signature verification failed.' };
}

export const SUPPORTED_WEBHOOK_EVENTS = [
  'payment.created',
  'payment.submitted',
  'payment.verifying',
  'payment.succeeded',
  'payment.failed',
  'payment.under_review',
  'payment.expired',
  'payment.cancelled',
  'refund.updated',
  'refund.succeeded',
] as const;

export function computeExponentialBackoffSeconds(attemptNumber: number): number {
  return Math.min(3600, 30 * Math.pow(2, Math.max(0, attemptNumber - 1)));
}

async function attemptEndpointDelivery(params: {
  eventId: string;
  eventType: string;
  bodyString: string;
  endpoint: typeof webhookEndpoints.$inferSelect;
  attemptNumber: number;
}) {
  const { eventId, eventType, bodyString, endpoint, attemptNumber } = params;
  const deliveryId = generateId('whdel');
  const timestamp = Math.floor(Date.now() / 1000);
  const urlCheck = await validateWebhookTargetUrl(endpoint.url);
  const maxRetries = endpoint.maxRetries || 5;
  const canAutoRetry = attemptNumber < maxRetries;
  const nextRetryAt = canAutoRetry
    ? new Date(Date.now() + computeExponentialBackoffSeconds(attemptNumber) * 1000)
    : null;

  if (!urlCheck.valid) {
    const [row] = await db
      .insert(webhookDeliveries)
      .values({
        id: deliveryId,
        webhookEventId: eventId,
        endpointId: endpoint.id,
        attemptNumber,
        httpStatus: 0,
        responseBodySnippet: `Blocked by SSRF guard: ${urlCheck.reason}`,
        deliveryStatus: 'failed',
        nextRetryAt: null,
      })
      .returning();
    return row;
  }

  let signature = '';
  try {
    const secret = decryptSensitivePayload(
      endpoint.signingSecretEncrypted,
      endpoint.signingSecretIv,
      endpoint.signingSecretTag
    );
    signature = signWebhookPayload(secret, timestamp, bodyString);
  } catch {
    const [row] = await db
      .insert(webhookDeliveries)
      .values({
        id: deliveryId,
        webhookEventId: eventId,
        endpointId: endpoint.id,
        attemptNumber,
        httpStatus: 0,
        responseBodySnippet: 'Failed to decrypt endpoint signing secret.',
        deliveryStatus: 'failed',
        nextRetryAt: null,
      })
      .returning();
    return row;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const response = await fetch(endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-BanglaXpress-Signature': signature,
        'X-BanglaXpress-Event': eventType,
        'X-BanglaXpress-Event-Id': eventId,
        'X-BanglaXpress-Timestamp': String(timestamp),
        'User-Agent': 'BanglaXpress-PAY-Webhook/1.2',
      },
      body: bodyString,
      signal: controller.signal,
    });
    clearTimeout(timer);

    const snippet = (await response.text()).slice(0, 300);
    const ok = response.status >= 200 && response.status < 300;
    const [row] = await db
      .insert(webhookDeliveries)
      .values({
        id: deliveryId,
        webhookEventId: eventId,
        endpointId: endpoint.id,
        attemptNumber,
        httpStatus: response.status,
        responseBodySnippet: snippet,
        deliveryStatus: ok ? 'delivered' : 'failed',
        nextRetryAt: ok ? null : nextRetryAt,
        deliveredAt: ok ? new Date() : null,
      })
      .returning();
    return row;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Network timeout';
    const [row] = await db
      .insert(webhookDeliveries)
      .values({
        id: deliveryId,
        webhookEventId: eventId,
        endpointId: endpoint.id,
        attemptNumber,
        httpStatus: 0,
        responseBodySnippet: message.slice(0, 300),
        deliveryStatus: 'failed',
        nextRetryAt,
      })
      .returning();
    return row;
  }
}

export async function dispatchWebhookEvent(params: {
  merchantId: string;
  environment: 'test' | 'live';
  paymentId?: string | null;
  eventType: string;
  data: Record<string, unknown>;
}): Promise<string> {
  const eventId = generateId('whevt');
  const payload = {
    id: eventId,
    type: params.eventType,
    environment: params.environment,
    createdAt: new Date().toISOString(),
    data: params.data,
  };

  await db.insert(webhookEvents).values({
    id: eventId,
    merchantId: params.merchantId,
    paymentId: params.paymentId ?? null,
    eventType: params.eventType,
    payload,
  });

  const endpoints = await db
    .select()
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.merchantId, params.merchantId),
        eq(webhookEndpoints.environment, params.environment),
        eq(webhookEndpoints.isActive, true)
      )
    );

  const bodyString = JSON.stringify(payload);
  for (const ep of endpoints) {
    const subscribed = ep.events.includes(params.eventType) ||
      (params.eventType === 'refund.succeeded' && ep.events.includes('refund.updated'));
    if (!subscribed) continue;
    await attemptEndpointDelivery({
      eventId,
      eventType: params.eventType,
      bodyString,
      endpoint: ep,
      attemptNumber: 1,
    });
  }

  return eventId;
}

export async function retryWebhookDelivery(deliveryId: string, merchantId?: string) {
  const [delivery] = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.id, deliveryId))
    .limit(1);

  if (!delivery) throw new Error('Webhook delivery record not found.');

  const [event] = await db
    .select()
    .from(webhookEvents)
    .where(eq(webhookEvents.id, delivery.webhookEventId))
    .limit(1);

  if (!event) throw new Error('Webhook event not found.');
  if (merchantId && event.merchantId !== merchantId) {
    throw new Error('Unauthorized access to webhook delivery.');
  }

  const [endpoint] = await db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.id, delivery.endpointId))
    .limit(1);

  if (!endpoint) throw new Error('Webhook endpoint not found.');

  // Clear nextRetryAt on the superseded delivery so queue worker doesn't re-pick it
  await db
    .update(webhookDeliveries)
    .set({ nextRetryAt: null })
    .where(eq(webhookDeliveries.id, delivery.id));

  return attemptEndpointDelivery({
    eventId: event.id,
    eventType: event.eventType,
    bodyString: JSON.stringify(event.payload),
    endpoint,
    attemptNumber: delivery.attemptNumber + 1,
  });
}

export async function rotateWebhookEndpointSecret(endpointId: string, merchantId?: string) {
  const conditions = [eq(webhookEndpoints.id, endpointId)];
  if (merchantId) {
    conditions.push(eq(webhookEndpoints.merchantId, merchantId));
  }

  const [endpoint] = await db
    .select()
    .from(webhookEndpoints)
    .where(and(...conditions))
    .limit(1);

  if (!endpoint) {
    throw new Error('Webhook endpoint not found.');
  }

  const newSecret = generateWebhookSigningSecret();
  const enc = encryptSensitivePayload(newSecret);
  const rotatedAt = new Date();

  const [updated] = await db
    .update(webhookEndpoints)
    .set({
      signingSecretEncrypted: enc.ciphertext,
      signingSecretIv: enc.iv,
      signingSecretTag: enc.tag,
      signingSecretHint: newSecret.slice(-4),
      rotatedAt,
    })
    .where(eq(webhookEndpoints.id, endpoint.id))
    .returning({
      id: webhookEndpoints.id,
      merchantId: webhookEndpoints.merchantId,
      environment: webhookEndpoints.environment,
      url: webhookEndpoints.url,
      signingSecretHint: webhookEndpoints.signingSecretHint,
      rotatedAt: webhookEndpoints.rotatedAt,
    });

  return {
    endpoint: updated,
    oneTimeSigningSecret: newSecret,
  };
}
