import { randomBytes, createHash } from 'node:crypto';

// Ephemeral fallback key only when CREDENTIAL_ENCRYPTION_KEY is not configured in local dev.
const ephemeralDevKey = randomBytes(32);

export function getEncryptionKey(): Buffer {
  const configured = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (configured && configured.trim().length > 0) {
    return createHash('sha256').update(configured.trim()).digest();
  }
  return ephemeralDevKey;
}

export const GATEWAY_CONFIG = {
  publicApiBaseUrl: 'https://api.banglaxpress.com/v1',
  hostedCheckoutBaseUrl: 'https://pay.banglaxpress.com',
  supportedCurrencies: ['BDT'] as const,
  defaultCheckoutTtlMinutes: 30,
  idempotencyTtlHours: 24,
  rateLimitWindowMs: 60 * 1000,
  rateLimitMaxRequests: 120,
  platformAdminEmail: (process.env.PLATFORM_ADMIN_EMAIL || 'niloyrajib@gmail.com').toLowerCase(),
};
