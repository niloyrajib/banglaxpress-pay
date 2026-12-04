import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { getEncryptionKey, getPreviousEncryptionKey } from '../config/env.ts';

export type KeyEnvironment = 'test' | 'live';

export function generateId(prefix: string, bytes = 10): string {
  return `${prefix}_${randomBytes(bytes).toString('hex')}`;
}

export function generateApiKeySecret(environment: KeyEnvironment): {
  rawKey: string;
  keyPrefix: string;
  keyHint: string;
  secretHash: string;
} {
  const keyPrefix = environment === 'live' ? 'bxpay_live_' : 'bxpay_test_';
  const rawKey = `${keyPrefix}${randomBytes(24).toString('hex')}`;
  const secretHash = hashApiKeySecret(rawKey);
  const keyHint = rawKey.slice(-4);
  return { rawKey, keyPrefix, keyHint, secretHash };
}

export function hashApiKeySecret(rawKey: string): string {
  return createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function verifyApiKeyHash(rawKey: string, storedHash: string): boolean {
  const incomingHash = Buffer.from(hashApiKeySecret(rawKey), 'hex');
  const expectedHash = Buffer.from(storedHash, 'hex');
  if (incomingHash.length !== expectedHash.length) return false;
  return timingSafeEqual(incomingHash, expectedHash);
}

export function generateCheckoutToken(): string {
  return `cs_tok_${randomBytes(24).toString('base64url')}`;
}

export function generateWebhookSigningSecret(): string {
  return `whsec_${randomBytes(24).toString('hex')}`;
}

export function encryptSensitivePayload(plaintext: string): {
  ciphertext: string;
  iv: string;
  tag: string;
} {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

export function decryptSensitivePayload(ciphertext: string, iv: string, tag: string): string {
  const tryDecrypt = (key: Buffer): string => {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  };

  try {
    return tryDecrypt(getEncryptionKey());
  } catch (primaryErr) {
    const previousKey = getPreviousEncryptionKey();
    if (previousKey) {
      return tryDecrypt(previousKey);
    }
    throw primaryErr;
  }
}

export function signWebhookPayload(secret: string, timestamp: number, bodyString: string): string {
  const signedContent = `${timestamp}.${bodyString}`;
  const digest = createHmac('sha256', secret).update(signedContent, 'utf8').digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

export function hashRequestPayload(payload: unknown): string {
  const serialized = JSON.stringify(payload ?? {});
  return createHash('sha256').update(serialized, 'utf8').digest('hex');
}

const SENSITIVE_KEYS = new Set([
  'pin',
  'otp',
  'password',
  'secret',
  'token',
  'apiKey',
  'api_key',
  'authorization',
  'credentials',
  'privateKey',
  'signingSecret',
]);

export function redactSensitiveFields<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveFields(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k) || k.toLowerCase().includes('pin') || k.toLowerCase().includes('otp')) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveFields(v);
      }
    }
    return out as T;
  }
  return input;
}
