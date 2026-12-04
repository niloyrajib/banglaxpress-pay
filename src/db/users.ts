import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  users,
  merchants,
  merchantSites,
  apiKeys,
  paymentProviders,
  paymentMethodConfigs,
  receivingAccounts,
  accountRoutingRules,
} from './schema.ts';
import { createHash, randomBytes } from 'node:crypto';
import { encryptSensitivePayload } from '../../server/core/crypto.ts';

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
    const defaultProviders = [
      {
        id: 'prov_bkash',
        code: 'bkash',
        name: 'bKash (Authorized Merchant / Manual Verification)',
        category: 'mfs',
        isEnabled: true,
        sandboxSupported: true,
        liveSupported: false,
        regulatoryStatus: 'manual_verification_ready_official_api_pending_credentials',
      },
      {
        id: 'prov_nagad',
        code: 'nagad',
        name: 'Nagad (Authorized Merchant / Manual Verification)',
        category: 'mfs',
        isEnabled: true,
        sandboxSupported: true,
        liveSupported: false,
        regulatoryStatus: 'manual_verification_ready_official_api_pending_credentials',
      },
      {
        id: 'prov_rocket',
        code: 'rocket',
        name: 'Rocket / DBBL Mobile (Manual Verification)',
        category: 'mfs',
        isEnabled: true,
        sandboxSupported: true,
        liveSupported: false,
        regulatoryStatus: 'manual_verification_ready_official_api_pending_credentials',
      },
      {
        id: 'prov_banglaqr',
        code: 'banglaqr',
        name: 'BanglaQR (Bangladesh Bank Standard)',
        category: 'qr',
        isEnabled: true,
        sandboxSupported: true,
        liveSupported: false,
        regulatoryStatus: 'awaiting_acquiring_institution_onboarding',
      },
      {
        id: 'prov_bank_transfer',
        code: 'bank_transfer',
        name: 'Manual Bank Transfer (BEFTN / NPSB / RTGS)',
        category: 'bank',
        isEnabled: true,
        sandboxSupported: true,
        liveSupported: false,
        regulatoryStatus: 'manual_verification_workflow',
      },
    ];

    for (const p of defaultProviders) {
      await db
        .insert(paymentProviders)
        .values({
          ...p,
          acquiringInstitution: null,
          contractVersion: '1.0.0',
        })
        .onConflictDoNothing();
    }

    const defaultMethods = [
      {
        id: 'pmc_bkash',
        code: 'bkash',
        displayName: 'bKash',
        category: 'mfs',
        isEnabled: true,
        sandboxSupported: true,
        liveApiSupported: false,
        automaticVerificationAvailable: false,
        defaultInstructions:
          'Open the bKash app, select Payment, enter the assigned merchant account number, enter the exact BDT amount, confirm with your reference, and submit the TrxID below.',
        sortOrder: 1,
      },
      {
        id: 'pmc_nagad',
        code: 'nagad',
        displayName: 'Nagad',
        category: 'mfs',
        isEnabled: true,
        sandboxSupported: true,
        liveApiSupported: false,
        automaticVerificationAvailable: false,
        defaultInstructions:
          'Open the Nagad app, tap Merchant Pay, enter the assigned merchant number and exact payable amount, then submit your Nagad TxnID below.',
        sortOrder: 2,
      },
      {
        id: 'pmc_rocket',
        code: 'rocket',
        displayName: 'Rocket',
        category: 'mfs',
        isEnabled: true,
        sandboxSupported: true,
        liveApiSupported: false,
        automaticVerificationAvailable: false,
        defaultInstructions:
          'Use the Rocket app or *322# Merchant Pay to transfer the exact BDT amount to the assigned business account, then submit the Transaction ID below.',
        sortOrder: 3,
      },
      {
        id: 'pmc_banglaqr',
        code: 'banglaqr',
        displayName: 'BanglaQR',
        category: 'qr',
        isEnabled: true,
        sandboxSupported: true,
        liveApiSupported: false,
        automaticVerificationAvailable: false,
        defaultInstructions:
          'Scan the assigned QR payload with a BanglaQR-enabled banking or MFS app (in live mode once acquirer-connected), then submit your transaction reference.',
        sortOrder: 4,
      },
      {
        id: 'pmc_bank_transfer',
        code: 'bank_transfer',
        displayName: 'Bank Transfer',
        category: 'bank',
        isEnabled: true,
        sandboxSupported: true,
        liveApiSupported: false,
        automaticVerificationAvailable: false,
        defaultInstructions:
          'Transfer the exact payable BDT amount via NPSB, BEFTN, or RTGS to the designated business bank account, and submit the bank reference or UTR number.',
        sortOrder: 5,
      },
    ];

    for (const m of defaultMethods) {
      await db.insert(paymentMethodConfigs).values(m).onConflictDoNothing();
      await db
        .insert(accountRoutingRules)
        .values({
          id: `rrule_test_${m.code}`,
          paymentMethodCode: m.code,
          environment: 'test',
          strategy: 'priority_lowest_utilization',
          minAmountDecimal: '10.00',
          maxAmountDecimal: '500000.00',
          isActive: true,
        })
        .onConflictDoNothing();
    }

    // Seed clearly marked sandbox-only receiving accounts if none exist for test environment
    const existingAccounts = await db.select().from(receivingAccounts).limit(1);
    if (existingAccounts.length === 0) {
      const today = new Date().toISOString().slice(0, 10);
      const sandboxSeeds = [
        {
          id: 'rcv_sandbox_bkash_01',
          paymentMethodCode: 'bkash',
          accountType: 'authorized_merchant_account',
          displayName: 'bKash Sandbox Merchant #1',
          accountNumberOrIdentifier: '01700-000101 (SANDBOX)',
          accountNumberMasked: '017••••0101',
          instructions: 'Sandbox test bKash merchant collection account. No real funds transferred.',
        },
        {
          id: 'rcv_sandbox_nagad_01',
          paymentMethodCode: 'nagad',
          accountType: 'authorized_merchant_account',
          displayName: 'Nagad Sandbox Merchant #1',
          accountNumberOrIdentifier: '01800-000202 (SANDBOX)',
          accountNumberMasked: '018••••0202',
          instructions: 'Sandbox test Nagad merchant collection account. No real funds transferred.',
        },
        {
          id: 'rcv_sandbox_rocket_01',
          paymentMethodCode: 'rocket',
          accountType: 'authorized_business_account',
          displayName: 'Rocket Sandbox Business #1',
          accountNumberOrIdentifier: '01900-000303-1 (SANDBOX)',
          accountNumberMasked: '019••••3031',
          instructions: 'Sandbox test Rocket business account. No real funds transferred.',
        },
        {
          id: 'rcv_sandbox_banglaqr_01',
          paymentMethodCode: 'banglaqr',
          accountType: 'acquirer_connected_qr',
          displayName: 'BanglaQR Sandbox Acquirer #1',
          accountNumberOrIdentifier: 'BQR-SANDBOX-MID-01',
          accountNumberMasked: 'BQR-••••-01',
          instructions: 'Sandbox test BanglaQR simulation receiver. Not an official live BanglaQR MID.',
        },
        {
          id: 'rcv_sandbox_bank_01',
          paymentMethodCode: 'bank_transfer',
          accountType: 'bank_account',
          displayName: 'Sandbox Business Bank Account',
          accountNumberOrIdentifier: 'SANDBOX-AC-00011223344',
          accountNumberMasked: '••••••3344',
          instructions: 'Sandbox test bank transfer receiver. Bank: Demo Commercial Bank Ltd, Dhaka.',
        },
      ];

      for (const seed of sandboxSeeds) {
        const enc = encryptSensitivePayload(
          JSON.stringify({ accountNumber: seed.accountNumberOrIdentifier, mode: 'sandbox' })
        );
        await db
          .insert(receivingAccounts)
          .values({
            id: seed.id,
            merchantId: null,
            environment: 'test',
            paymentMethodCode: seed.paymentMethodCode,
            accountType: seed.accountType,
            displayName: seed.displayName,
            accountNumberOrIdentifier: seed.accountNumberOrIdentifier,
            accountNumberMasked: seed.accountNumberMasked,
            encryptedSensitiveMeta: enc.ciphertext,
            sensitiveIv: enc.iv,
            sensitiveTag: enc.tag,
            instructions: seed.instructions,
            checkoutInstructions: seed.instructions,
            isEnabled: true,
            eligibilityVerified: true,
            termsAccepted: true,
            minAmountDecimal: '10.00',
            maxAmountDecimal: '500000.00',
            dailyLimitDecimal: '2000000.00',
            dailyUsedDecimal: '0.00',
            dailyResetDate: today,
            supportedCurrencies: ['BDT'],
            priority: 10,
          })
          .onConflictDoNothing();
      }
    }
  } catch (error) {
    console.error('Failed to ensure platform providers and payment methods:', error);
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
      const m = existing[0];
      const expectedAll = ['bkash', 'nagad', 'rocket', 'banglaqr', 'bank_transfer'];
      const hasAll = expectedAll.every((c) => m.enabledPaymentMethods.includes(c));
      if (!hasAll) {
        const merged = Array.from(new Set([...m.enabledPaymentMethods, ...expectedAll]));
        const [updated] = await db
          .update(merchants)
          .set({ enabledPaymentMethods: merged, updatedAt: new Date() })
          .where(eq(merchants.id, m.id))
          .returning();
        return { merchant: updated, initialTestKey: null as string | null };
      }
      return { merchant: m, initialTestKey: null as string | null };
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
          status: 'active',
          defaultCurrency: 'BDT',
          liveProcessingEnabled: false,
          enabledPaymentMethods: ['bkash', 'nagad', 'rocket', 'banglaqr', 'bank_transfer'],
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
