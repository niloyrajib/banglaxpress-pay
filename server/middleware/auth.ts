import { Request, Response, NextFunction } from 'express';
import { and, eq } from 'drizzle-orm';
import { adminAuth } from '../../src/lib/firebase-admin.ts';
import { db } from '../../src/db/index.ts';
import { apiKeys, merchants } from '../../src/db/schema.ts';
import { getOrCreateUser } from '../../src/db/users.ts';
import { hashApiKeySecret, verifyApiKeyHash } from '../core/crypto.ts';

export interface AuthUserContext {
  id: number;
  uid: string;
  email: string;
  name: string | null;
  role: string;
}

export interface MerchantApiContext {
  merchantId: string;
  businessName: string;
  merchantStatus: string;
  environment: 'test' | 'live';
  liveProcessingEnabled: boolean;
  enabledPaymentMethods: string[];
  apiKeyId: string;
  permissions: string[];
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUserContext;
  merchantAuth?: MerchantApiContext;
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Unauthorized: Empty bearer token' });
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email) {
      return res.status(401).json({ error: 'Unauthorized: Verified email required' });
    }
    const dbUser = await getOrCreateUser(decoded.uid, decoded.email, decoded.name ?? null);
    req.authUser = {
      id: dbUser.id,
      uid: dbUser.uid,
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role,
    };
    return next();
  } catch (error) {
    console.error('Firebase token verification failed:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
  }
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.authUser || req.authUser.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Platform administrator privileges required' });
  }
  return next();
}

export async function requireMerchantApiKey(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  const xApiKey = req.headers['x-api-key'];
  let rawKey = '';

  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    rawKey = authHeader.slice('Bearer '.length).trim();
  } else if (typeof xApiKey === 'string') {
    rawKey = xApiKey.trim();
  }

  if (!rawKey || (!rawKey.startsWith('bxpay_test_') && !rawKey.startsWith('bxpay_live_'))) {
    return res.status(401).json({
      error: {
        code: 'invalid_api_key',
        message: 'Provide a valid BanglaXpress PAY API key (bxpay_test_... or bxpay_live_...).',
      },
    });
  }

  try {
    const incomingHash = hashApiKeySecret(rawKey);
    const rows = await db
      .select({
        keyId: apiKeys.id,
        keyEnvironment: apiKeys.environment,
        keyStatus: apiKeys.status,
        secretHash: apiKeys.secretHash,
        permissions: apiKeys.permissions,
        merchantId: merchants.id,
        businessName: merchants.businessName,
        merchantStatus: merchants.status,
        liveProcessingEnabled: merchants.liveProcessingEnabled,
        enabledPaymentMethods: merchants.enabledPaymentMethods,
      })
      .from(apiKeys)
      .innerJoin(merchants, eq(apiKeys.merchantId, merchants.id))
      .where(and(eq(apiKeys.secretHash, incomingHash), eq(apiKeys.status, 'active')))
      .limit(1);

    if (rows.length === 0) {
      return res.status(401).json({
        error: {
          code: 'unauthorized_api_key',
          message: 'API key is invalid or revoked.',
        },
      });
    }

    const row = rows[0];
    if (!verifyApiKeyHash(rawKey, row.secretHash)) {
      return res.status(401).json({
        error: {
          code: 'unauthorized_api_key',
          message: 'API key verification failed.',
        },
      });
    }

    if (row.merchantStatus !== 'active') {
      return res.status(403).json({
        error: {
          code: 'merchant_account_inactive',
          message: `Merchant account status is '${row.merchantStatus}'.`,
        },
      });
    }

    const environment = row.keyEnvironment === 'live' ? 'live' : 'test';

    // Update lastUsedAt asynchronously without blocking request
    db.update(apiKeys)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiKeys.id, row.keyId))
      .catch((err) => console.error('Failed to update api key lastUsedAt:', err));

    req.merchantAuth = {
      merchantId: row.merchantId,
      businessName: row.businessName,
      merchantStatus: row.merchantStatus,
      environment,
      liveProcessingEnabled: row.liveProcessingEnabled,
      enabledPaymentMethods: row.enabledPaymentMethods,
      apiKeyId: row.keyId,
      permissions: row.permissions,
    };

    return next();
  } catch (error) {
    console.error('Merchant API key auth error:', error);
    return res.status(500).json({
      error: {
        code: 'authentication_service_error',
        message: 'Unable to authenticate API key.',
      },
    });
  }
}

export function requirePermission(permission: string) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.merchantAuth || !req.merchantAuth.permissions.includes(permission)) {
      return res.status(403).json({
        error: {
          code: 'insufficient_permissions',
          message: `API key lacks required permission: ${permission}`,
        },
      });
    }
    return next();
  };
}
