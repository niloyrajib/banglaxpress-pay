import { randomBytes } from 'node:crypto';

// Ephemeral fallback key only when CREDENTIAL_ENCRYPTION_KEY is not configured in local dev.
const ephemeralDevKey = randomBytes(32);

export function getEncryptionKey(): Buffer {
  const configured = process.env.CREDENTIAL_ENCRYPTION_KEY;
  if (configured && configured.trim().length > 0) {
    const trimmed = configured.trim();
    if (/^[a-fA-F0-9]{64}$/.test(trimmed)) {
      return Buffer.from(trimmed, 'hex');
    }
    return Buffer.from(trimmed.padEnd(32, '0').slice(0, 32), 'utf8');
  }
  return ephemeralDevKey;
}

export function getPreviousEncryptionKey(): Buffer | null {
  const prev = process.env.CREDENTIAL_ENCRYPTION_KEY_PREVIOUS;
  if (!prev || prev.trim().length === 0) return null;
  const trimmed = prev.trim();
  if (/^[a-fA-F0-9]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  return Buffer.from(trimmed.padEnd(32, '0').slice(0, 32), 'utf8');
}

const isProduction = process.env.NODE_ENV === 'production';

function resolveBaseUrl(envKey: string, prodDefault: string, devDefault: string): string {
  const raw = process.env[envKey];
  if (raw && raw.trim().length > 0) {
    return raw.trim().replace(/\/$/, '');
  }
  return isProduction ? prodDefault : devDefault;
}

const appBaseUrl = resolveBaseUrl('APP_BASE_URL', 'https://banglaxpress.store', process.env.APP_URL || 'http://localhost:3000');
const dashboardBaseUrl = resolveBaseUrl('DASHBOARD_BASE_URL', 'https://pay.banglaxpress.store', appBaseUrl);
const hostedCheckoutBaseUrl = resolveBaseUrl('CHECKOUT_BASE_URL', 'https://checkout.banglaxpress.store', appBaseUrl);
const publicApiBaseUrl = resolveBaseUrl('API_BASE_URL', 'https://api.banglaxpress.store', appBaseUrl);
const docsBaseUrl = resolveBaseUrl('DOCS_BASE_URL', 'https://docs.banglaxpress.store', `${appBaseUrl}/docs`);

const defaultAllowedOrigins = [
  'https://banglaxpress.store',
  'https://www.banglaxpress.store',
  'https://pay.banglaxpress.store',
  'https://checkout.banglaxpress.store',
  'https://api.banglaxpress.store',
  'https://docs.banglaxpress.store',
  appBaseUrl,
  dashboardBaseUrl,
  hostedCheckoutBaseUrl,
  publicApiBaseUrl,
  docsBaseUrl,
  ...(process.env.APP_URL ? [process.env.APP_URL.replace(/\/$/, '')] : []),
  ...(!isProduction ? ['http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:3000'] : []),
  ...(process.env.CORS_ALLOWED_ORIGINS
    ? process.env.CORS_ALLOWED_ORIGINS.split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean)
    : []),
];

export const GATEWAY_CONFIG = {
  appBaseUrl,
  dashboardBaseUrl,
  hostedCheckoutBaseUrl,
  publicApiBaseUrl,
  docsBaseUrl,
  officialDomains: {
    main: 'https://banglaxpress.store',
    dashboard: 'https://pay.banglaxpress.store',
    checkout: 'https://checkout.banglaxpress.store',
    api: 'https://api.banglaxpress.store',
    docs: 'https://docs.banglaxpress.store',
  },
  allowedCorsOrigins: Array.from(new Set(defaultAllowedOrigins)),
  supportedCurrencies: ['BDT'] as const,
  defaultCheckoutTtlMinutes: 30,
  idempotencyTtlHours: 24,
  rateLimitWindowMs: 60 * 1000,
  rateLimitMaxRequests: Number(process.env.API_RATE_LIMIT_MAX || 120),
  webhookDefaultMaxRetries: 5,
  supportEmail: (process.env.SUPPORT_EMAIL || 'support@banglaxpress.store').trim(),
  platformAdminEmail: (process.env.PLATFORM_ADMIN_EMAIL || 'niloyrajib@gmail.com').toLowerCase(),
  isProduction,
};
