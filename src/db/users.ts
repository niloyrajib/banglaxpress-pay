import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users, merchants, merchantSites, apiKeys, paymentProviders } from './schema.ts';
import { createHash, randomBytes } from 'node:crypto';

const DEFAULT_ADMIN_EMAIL = (process.env.PLATFORM_ADMIN_EMAIL || 'niloyrajib@gmail.com').toLowerCase();

export async function getOrCreateUser(uid: string, email: string, name?: string | null) {
  try {
    const normalizedEmail = email.toLowerCase();
    const assignedRole = normalizedEmail === DEFAULT_ADMIN_EMAIL ? 'admin' : 'merchant';

    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing.length > 0) {
      const current = existing[0];
      const nextRole = normalizedEmail === DEFAULT_ADMIN_EMAIL ? 'admin' : current.role;
      if (current.email !== normalizedEmail || current.role !== nextRole || (name && current.name !== name)) {
        const updated = await db
          .update(users)
          .set({
            email: normalizedEmail,
            name: name ?? current.name,
            role: nextRole,
            updatedAt: new Date(),
          })
          .where(eq(users.uid, uid))
          .returning();
        return updated[0];
      }
      return current;
    }

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        name: name ?? normalizedEmail.split('@')[0],
        role: assignedRole,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          name: name ?? undefined,
          updatedAt: new Date(),
        },
      })
      .returning();

    return inserted[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Failed to synchronize user account.', { cause: error });
  }
}

export async function ensurePlatformProviders() {
  try {
    const existing = await db
      .select()
      .from(paymentProviders)
      .where(eq(paymentProviders.code, 'banglaqr'))
      .limit(1);

    if (existing.length === 0) {
      await db
        .insert(paymentProviders)
        .values({
          id: 'prov_banglaqr',
          code: 'banglaqr',
          name: 'BanglaQR (Bangladesh Bank Standard)',
          category: 'qr',
          isEnabled: true,
          sandboxSupported: true,
          liveSupported: false,
          acquiringInstitution: null,
          regulatoryStatus: 'awaiting_acquiring_institution_onboarding',
          contractVersion: '1.0.0',
        })
        .onConflictDoNothing();
    }
  } catch (error) {
    console.error('Failed to ensure platform providers:', error);
  }
}

export async function getOrProvisionDefaultMerchantForUser(userId: number, email: string, name?: string | null) {
  try {
    const existing = await db
      .select()
      .from(merchants)
      .where(eq(merchants.ownerUserId, userId))
      .limit(1);

    if (existing.length > 0) {
      return { merchant: existing[0], initialTestKey: null as string | null };
    }

    const merchantId = `mch_${randomBytes(8).toString('hex')}`;
    const businessName = name ? `${name} Commerce` : 'Dhaka Digital Store';

    const created = await db.transaction(async (tx) => {
      const [m] = await tx
        .insert(merchants)
        .values({
          id: merchantId,
          ownerUserId: userId,
          businessName,
          legalName: businessName,
          businessCategory: 'Digital Commerce',
          contactEmail: email,
          status: 'active', // Sandbox workspace ready immediately; live processing remains false
          defaultCurrency: 'BDT',
          liveProcessingEnabled: false,
          enabledPaymentMethods: ['banglaqr'],
        })
        .returning();

      await tx.insert(merchantSites).values({
        id: `site_${randomBytes(8).toString('hex')}`,
        merchantId,
        domain: 'localhost',
        environment: 'test',
        isVerified: true,
      });

      const rawSecret = `bxpay_test_${randomBytes(24).toString('hex')}`;
      const secretHash = createHash('sha256').update(rawSecret).digest('hex');

      await tx.insert(apiKeys).values({
        id: `key_${randomBytes(8).toString('hex')}`,
        merchantId,
        environment: 'test',
        name: 'Default Sandbox Key',
        keyPrefix: 'bxpay_test_',
        keyHint: rawSecret.slice(-4),
        secretHash,
        permissions: ['payments:write', 'payments:read', 'refunds:write', 'transactions:read'],
        status: 'active',
      });

      return { merchant: m, initialTestKey: rawSecret };
    });

    return created;
  } catch (error) {
    console.error('Database query failed in getOrProvisionDefaultMerchantForUser:', error);
    throw new Error('Failed to load merchant workspace.', { cause: error });
  }
}
