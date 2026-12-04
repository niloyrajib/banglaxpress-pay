import { and, eq } from 'drizzle-orm';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { db } from '../../../src/db/index.ts';
import { webhookDeliveries, webhookEndpoints, webhookEvents } from '../../../src/db/schema.ts';
import {
  decryptSensitivePayload,
  generateId,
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
    // Allow DNS failures only if URL syntax is valid external domain (e.g. sandbox test domains)
  }

  return { valid: true };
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
  const timestamp = Math.floor(Date.now() / 1000);

  for (const ep of endpoints) {
    if (!ep.events.includes(params.eventType)) continue;

    const deliveryId = generateId('whdel');
    const urlCheck = await validateWebhookTargetUrl(ep.url);
    if (!urlCheck.valid) {
      await db.insert(webhookDeliveries).values({
        id: deliveryId,
        webhookEventId: eventId,
        endpointId: ep.id,
        attemptNumber: 1,
        httpStatus: 0,
        responseBodySnippet: `Blocked by SSRF guard: ${urlCheck.reason}`,
        deliveryStatus: 'failed',
      });
      continue;
    }

    let signature = '';
    try {
      const secret = decryptSensitivePayload(
        ep.signingSecretEncrypted,
        ep.signingSecretIv,
        ep.signingSecretTag
      );
      signature = signWebhookPayload(secret, timestamp, bodyString);
    } catch {
      await db.insert(webhookDeliveries).values({
        id: deliveryId,
        webhookEventId: eventId,
        endpointId: ep.id,
        attemptNumber: 1,
        httpStatus: 0,
        responseBodySnippet: 'Failed to decrypt endpoint signing secret.',
        deliveryStatus: 'failed',
      });
      continue;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const response = await fetch(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-BanglaXpress-Signature': signature,
          'X-BanglaXpress-Event': params.eventType,
          'User-Agent': 'BanglaXpress-PAY-Webhook/1.0',
        },
        body: bodyString,
        signal: controller.signal,
      });
      clearTimeout(timer);

      const snippet = (await response.text()).slice(0, 300);
      const ok = response.status >= 200 && response.status < 300;
      await db.insert(webhookDeliveries).values({
        id: deliveryId,
        webhookEventId: eventId,
        endpointId: ep.id,
        attemptNumber: 1,
        httpStatus: response.status,
        responseBodySnippet: snippet,
        deliveryStatus: ok ? 'delivered' : 'failed',
        deliveredAt: ok ? new Date() : null,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Network timeout';
      await db.insert(webhookDeliveries).values({
        id: deliveryId,
        webhookEventId: eventId,
        endpointId: ep.id,
        attemptNumber: 1,
        httpStatus: 0,
        responseBodySnippet: message.slice(0, 300),
        deliveryStatus: 'failed',
      });
    }
  }

  return eventId;
}
