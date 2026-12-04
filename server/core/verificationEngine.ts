import { and, desc, eq, inArray } from 'drizzle-orm';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { db } from '../../src/db/index.ts';
import {
  checkoutSessions,
  manualVerificationActions,
  paymentProviders,
  payments,
  paymentSubmissions,
  paymentTransactions,
  providerCallbacks,
  providerConfigurations,
  providerTransactions,
  receivingAccounts,
  transactionReferenceRegistry,
  users,
  verificationAttempts,
  verificationEvidence,
} from '../../src/db/schema.ts';
import { generateId, redactSensitiveFields } from './crypto.ts';
import { recordAuditLog } from './audit.ts';
import { recordReceivingAccountUsage, toCents } from './accountSelector.ts';
import { dispatchWebhookEvent } from '../modules/webhooks/webhookService.ts';
import { providerRegistry } from '../providers/registry/ProviderRegistry.ts';

export class VerificationError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const VALID_PAYMENT_TRANSITIONS: Record<string, string[]> = {
  created: ['pending', 'cancelled', 'expired'],
  pending: ['submitted', 'verifying', 'under_review', 'failed', 'cancelled', 'expired'],
  submitted: ['verifying', 'under_review', 'succeeded', 'failed', 'expired'],
  verifying: ['succeeded', 'failed', 'under_review'],
  under_review: ['verifying', 'succeeded', 'failed', 'cancelled'],
  succeeded: ['refunded', 'partially_refunded'],
  partially_refunded: ['refunded'],
  failed: ['submitted', 'under_review'],
  cancelled: [],
  expired: [],
  refunded: [],
};

export function assertValidStateTransition(fromStatus: string, toStatus: string): void {
  const allowed = VALID_PAYMENT_TRANSITIONS[fromStatus] || [];
  if (!allowed.includes(toStatus)) {
    throw new VerificationError(
      409,
      'invalid_state_transition',
      `Invalid payment state transition from '${fromStatus}' to '${toStatus}'.`
    );
  }
}

export interface VerificationRuleInput {
  trxId: string | null | undefined;
  trxIdAlreadyUsedElsewhere: boolean;
  expectedReceivingAccountId: string | null;
  actualReceivingAccountId: string | null;
  expectedAmountDecimal: string;
  actualAmountDecimal: string;
  expectedCurrency: string;
  actualCurrency: string;
  providerStatus: string;
  transactionDate: Date;
  paymentAlreadyCredited: boolean;
}

export function evaluateVerificationRules(input: VerificationRuleInput): {
  passed: boolean;
  failures: string[];
} {
  const failures: string[] = [];

  if (!input.trxId || input.trxId.trim().length < 4) {
    failures.push('1. Transaction reference missing or malformed.');
  }
  if (input.trxIdAlreadyUsedElsewhere) {
    failures.push('2. Transaction reference has already been used for another payment.');
  }
  if (
    input.expectedReceivingAccountId &&
    input.actualReceivingAccountId &&
    input.expectedReceivingAccountId !== input.actualReceivingAccountId
  ) {
    failures.push('3. Receiving account does not match assigned receiving account.');
  }
  if (toCents(input.actualAmountDecimal) !== toCents(input.expectedAmountDecimal)) {
    failures.push(
      `4. Verified amount (${input.actualAmountDecimal}) does not match expected amount (${input.expectedAmountDecimal}).`
    );
  }
  if (input.actualCurrency.toUpperCase() !== input.expectedCurrency.toUpperCase()) {
    failures.push('5. Currency mismatch.');
  }
  if (input.providerStatus !== 'succeeded') {
    failures.push(`6. Provider status '${input.providerStatus}' is not succeeded.`);
  }
  if (Number.isNaN(input.transactionDate.getTime())) {
    failures.push('7. Transaction date is invalid.');
  }
  if (input.expectedReceivingAccountId && !input.actualReceivingAccountId) {
    failures.push('8. Transaction could not be matched to expected receiving account.');
  }
  if (input.paymentAlreadyCredited) {
    failures.push('9. Payment has already been credited.');
  }

  return { passed: failures.length === 0, failures };
}

export function validateReceiptDataUrl(raw?: string | null): {
  valid: boolean;
  sanitized: string | null;
  reason?: string;
} {
  if (!raw || !raw.trim()) return { valid: true, sanitized: null };
  const trimmed = raw.trim();
  const allowedPrefixes = [
    'data:image/png;base64,',
    'data:image/jpeg;base64,',
    'data:image/webp;base64,',
  ];
  const hasAllowedPrefix = allowedPrefixes.some((p) => trimmed.startsWith(p));
  if (!hasAllowedPrefix) {
    return {
      valid: false,
      sanitized: null,
      reason: 'Receipt must be a PNG, JPEG, or WebP base64 image.',
    };
  }
  if (trimmed.length > 700_000) {
    return {
      valid: false,
      sanitized: null,
      reason: 'Receipt image exceeds 500KB limit.',
    };
  }
  return { valid: true, sanitized: trimmed };
}

export function normalizeTrxId(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export async function submitCustomerTransactionReference(params: {
  paymentId: string;
  merchantId?: string;
  trxId: string;
  senderPhone?: string | null;
  submittedAmount: number | string;
  transactionAt?: string | Date | null;
  receiptNote?: string | null;
  receiptDataUrl?: string | null;
  ipAddress?: string | null;
}) {
  const normalizedTrxId = normalizeTrxId(params.trxId || '');
  if (!/^[A-Z0-9_-]{4,64}$/.test(normalizedTrxId)) {
    throw new VerificationError(
      400,
      'invalid_trx_id',
      'Transaction ID (TrxID) must be 4-64 alphanumeric characters.'
    );
  }

  const amountNum = typeof params.submittedAmount === 'number'
    ? params.submittedAmount
    : Number(params.submittedAmount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    throw new VerificationError(400, 'invalid_submitted_amount', 'Submitted amount must be positive.');
  }
  const submittedAmountDecimal = (Math.round(amountNum * 100) / 100).toFixed(2);

  const txDate = params.transactionAt ? new Date(params.transactionAt) : new Date();
  if (Number.isNaN(txDate.getTime()) || txDate.getTime() > Date.now() + 10 * 60 * 1000) {
    throw new VerificationError(
      400,
      'invalid_transaction_date',
      'Transaction timestamp is invalid or in the future.'
    );
  }

  const receiptCheck = validateReceiptDataUrl(params.receiptDataUrl);
  if (!receiptCheck.valid) {
    throw new VerificationError(400, 'invalid_receipt_upload', receiptCheck.reason || 'Invalid receipt.');
  }

  const conditions = [eq(payments.id, params.paymentId)];
  if (params.merchantId) {
    conditions.push(eq(payments.merchantId, params.merchantId));
  }
  const [payment] = await db
    .select()
    .from(payments)
    .where(and(...conditions))
    .limit(1);

  if (!payment) {
    throw new VerificationError(404, 'payment_not_found', 'Payment not found.');
  }

  if (payment.expiresAt.getTime() < Date.now() && payment.status === 'pending') {
    throw new VerificationError(410, 'payment_expired', 'Payment checkout session has expired.');
  }

  assertValidStateTransition(payment.status, 'submitted');

  const requiresPhone = ['bkash', 'nagad', 'rocket'].includes(payment.paymentMethod);
  const senderPhone = typeof params.senderPhone === 'string' ? params.senderPhone.trim() : null;
  if (requiresPhone && (!senderPhone || senderPhone.length < 7)) {
    throw new VerificationError(
      400,
      'sender_phone_required',
      `Sender phone number is required for ${payment.paymentMethod} submissions.`
    );
  }

  const amountMismatch = toCents(submittedAmountDecimal) !== toCents(payment.amountDecimal);
  const submissionStatus = amountMismatch ? 'under_review' : 'submitted';
  const nextPaymentStatus = amountMismatch ? 'under_review' : 'submitted';

  const submissionId = generateId('sub');
  const registryId = generateId('tref');

  try {
    const result = await db.transaction(async (tx) => {
      // Unique database constraint blocks duplicate TrxID across different payments
      await tx.insert(transactionReferenceRegistry).values({
        id: registryId,
        paymentMethodCode: payment.paymentMethod,
        environment: payment.environment,
        normalizedTrxId,
        paymentId: payment.id,
        receivingAccountId: payment.receivingAccountId,
        status: 'claimed',
      });

      const [submission] = await tx
        .insert(paymentSubmissions)
        .values({
          id: submissionId,
          paymentId: payment.id,
          merchantId: payment.merchantId,
          receivingAccountId: payment.receivingAccountId,
          paymentMethodCode: payment.paymentMethod,
          trxId: normalizedTrxId,
          senderPhone,
          submittedAmountDecimal,
          currency: payment.currency,
          transactionAt: txDate,
          receiptNote: params.receiptNote ? params.receiptNote.slice(0, 300) : null,
          receiptImageValidated: Boolean(receiptCheck.sanitized),
          receiptDataUrl: receiptCheck.sanitized,
          status: submissionStatus,
          submittedByIp: params.ipAddress ?? null,
        })
        .returning();

      const [updatedPayment] = await tx
        .update(payments)
        .set({
          status: nextPaymentStatus,
          submittedTrxId: normalizedTrxId,
          verificationStatus: submissionStatus,
          updatedAt: new Date(),
        })
        .where(and(eq(payments.id, payment.id), eq(payments.status, payment.status)))
        .returning();

      if (!updatedPayment) {
        throw new VerificationError(409, 'concurrent_submission', 'Payment status changed concurrently.');
      }

      await tx.insert(paymentTransactions).values({
        id: generateId('ptx'),
        paymentId: payment.id,
        merchantId: payment.merchantId,
        type: 'submission',
        amountDecimal: submittedAmountDecimal,
        currency: payment.currency,
        status: nextPaymentStatus,
        actorType: 'checkout_customer',
        actorId: senderPhone || 'customer',
        notes: amountMismatch
          ? `TrxID ${normalizedTrxId} submitted with amount mismatch (${submittedAmountDecimal} vs ${payment.amountDecimal}); flagged under_review.`
          : `TrxID ${normalizedTrxId} submitted awaiting independent verification.`,
      });

      return { submission, updatedPayment };
    });

    await dispatchWebhookEvent({
      merchantId: payment.merchantId,
      environment: payment.environment as 'test' | 'live',
      paymentId: payment.id,
      eventType: amountMismatch ? 'payment.under_review' : 'payment.submitted',
      data: {
        paymentId: payment.id,
        merchantOrderRef: payment.merchantOrderRef,
        trxId: normalizedTrxId,
        submittedAmount: submittedAmountDecimal,
        expectedAmount: payment.amountDecimal,
        currency: payment.currency,
        status: nextPaymentStatus,
      },
    });

    await recordAuditLog({
      actorRole: 'system',
      merchantId: payment.merchantId,
      action: 'payment.trx_submitted',
      resourceType: 'payment_submission',
      resourceId: submissionId,
      environment: payment.environment as 'test' | 'live',
      ipAddress: params.ipAddress ?? null,
      metadata: { paymentId: payment.id, trxId: normalizedTrxId, amountMismatch },
    });

    return result;
  } catch (err: unknown) {
    const pgErr = err as { code?: string; cause?: { code?: string } };
    const pgCode = pgErr?.code ?? pgErr?.cause?.code;
    if (pgCode === '23505') {
      throw new VerificationError(
        409,
        'duplicate_trx_id',
        `Transaction reference '${normalizedTrxId}' has already been submitted for another payment.`
      );
    }
    throw err;
  }
}

export async function verifyPaymentViaProviderApi(params: {
  paymentId: string;
  actorId: string;
  actorType: 'system' | 'admin' | 'checkout_customer';
  authorizedProviderResponse?: {
    status: 'succeeded' | 'failed';
    amountDecimal: string;
    currency: string;
    receivingAccountIdentifier: string;
    providerRef: string;
    transactionAt?: string;
  };
  sandboxOutcome?: 'approve' | 'fail';
}) {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.id, params.paymentId))
    .limit(1);

  if (!payment) {
    throw new VerificationError(404, 'payment_not_found', 'Payment not found.');
  }
  if (payment.status === 'succeeded') {
    throw new VerificationError(409, 'already_succeeded', 'Payment is already verified and succeeded.');
  }
  if (payment.expiresAt.getTime() < Date.now()) {
    throw new VerificationError(410, 'payment_expired', 'Payment has expired.');
  }

  // Strictly forbid simulated success in live mode
  if (payment.environment === 'live' && params.sandboxOutcome) {
    throw new VerificationError(
      403,
      'live_simulation_forbidden',
      'Simulated verification is strictly prohibited in live environment.'
    );
  }

  assertValidStateTransition(payment.status, 'verifying');

  const [lockedVerifying] = await db
    .update(payments)
    .set({ status: 'verifying', verificationStatus: 'verifying', updatedAt: new Date() })
    .where(
      and(
        eq(payments.id, payment.id),
        inArray(payments.status, ['pending', 'submitted', 'under_review'])
      )
    )
    .returning();

  if (!lockedVerifying) {
    throw new VerificationError(
      409,
      'concurrent_verification',
      'Another verification attempt is already processing this payment.'
    );
  }

  await dispatchWebhookEvent({
    merchantId: payment.merchantId,
    environment: payment.environment as 'test' | 'live',
    paymentId: payment.id,
    eventType: 'payment.verifying',
    data: { paymentId: payment.id, merchantOrderRef: payment.merchantOrderRef, status: 'verifying' },
  });

  const [provTx] = await db
    .select()
    .from(providerTransactions)
    .where(eq(providerTransactions.paymentId, payment.id))
    .orderBy(desc(providerTransactions.createdAt))
    .limit(1);

  const [submission] = await db
    .select()
    .from(paymentSubmissions)
    .where(eq(paymentSubmissions.paymentId, payment.id))
    .orderBy(desc(paymentSubmissions.createdAt))
    .limit(1);

  const [receivingAcc] = payment.receivingAccountId
    ? await db
        .select()
        .from(receivingAccounts)
        .where(eq(receivingAccounts.id, payment.receivingAccountId))
        .limit(1)
    : [];

  const [provRow] = await db
    .select()
    .from(paymentProviders)
    .where(eq(paymentProviders.code, payment.providerCode))
    .limit(1);

  const configs = provRow
    ? await db
        .select()
        .from(providerConfigurations)
        .where(
          and(
            eq(providerConfigurations.providerId, provRow.id),
            eq(providerConfigurations.environment, payment.environment)
          )
        )
        .limit(1)
    : [];
  const providerCredentialsConfigured = configs.length > 0 && configs[0].status === 'active';

  const adapter = providerRegistry.getOrCreateManualFallback(payment.providerCode);
  const externalRef = provTx?.externalRef || payment.id;
  const trxId = payment.submittedTrxId || submission?.trxId || (payment.environment === 'test' ? `SIM-${payment.id.slice(-8).toUpperCase()}` : '');

  const verificationResult = params.authorizedProviderResponse
    ? {
        verified: params.authorizedProviderResponse.status === 'succeeded',
        automaticVerificationAvailable: true,
        providerStatus: params.authorizedProviderResponse.status,
        externalRef: params.authorizedProviderResponse.providerRef,
        isSimulated: payment.environment === 'test',
        verifiedAmountDecimal: params.authorizedProviderResponse.amountDecimal,
        currency: params.authorizedProviderResponse.currency,
        receivingAccountIdentifier: params.authorizedProviderResponse.receivingAccountIdentifier,
        trxId,
        evidence: { mode: payment.environment === 'test' ? 'authorized_test_fixture' : 'official_api' },
      }
    : await adapter.verifyPayment(externalRef, {
        environment: payment.environment as 'test' | 'live',
        expectedAmountDecimal: payment.amountDecimal,
        currency: payment.currency,
        trxId,
        expectedReceivingAccountIdentifier: receivingAcc?.accountNumberOrIdentifier || '',
        providerCredentialsConfigured,
        evidence: {
          paymentId: payment.id,
          action: params.sandboxOutcome || 'approve',
        },
      });

  // If live mode has no automatic API configured, route safely to under_review
  if (
    payment.environment === 'live' &&
    !verificationResult.automaticVerificationAvailable &&
    !params.authorizedProviderResponse
  ) {
    const attemptId = generateId('vatt');
    const [underReview] = await db.transaction(async (tx) => {
      await tx.insert(verificationAttempts).values({
        id: attemptId,
        paymentId: payment.id,
        submissionId: submission?.id ?? null,
        method: 'official_api',
        providerCode: payment.providerCode,
        status: 'inconclusive',
        failureReason: 'Official automatic provider API is not configured; manual verification required.',
      });

      return tx
        .update(payments)
        .set({
          status: 'under_review',
          verificationStatus: 'under_review',
          updatedAt: new Date(),
        })
        .where(eq(payments.id, payment.id))
        .returning();
    });

    await dispatchWebhookEvent({
      merchantId: payment.merchantId,
      environment: 'live',
      paymentId: payment.id,
      eventType: 'payment.under_review',
      data: {
        paymentId: payment.id,
        merchantOrderRef: payment.merchantOrderRef,
        status: 'under_review',
      },
    });

    return underReview;
  }

  // Check if TrxID is claimed by a different payment
  const existingClaims = trxId
    ? await db
        .select()
        .from(transactionReferenceRegistry)
        .where(
          and(
            eq(transactionReferenceRegistry.paymentMethodCode, payment.paymentMethod),
            eq(transactionReferenceRegistry.environment, payment.environment),
            eq(transactionReferenceRegistry.normalizedTrxId, normalizeTrxId(trxId))
          )
        )
    : [];
  const usedElsewhere = existingClaims.some((c) => c.paymentId !== payment.id);

  // Resolve receiving account match
  const expectedAccIdentifier = receivingAcc?.accountNumberOrIdentifier || '';
  const actualAccIdentifier = verificationResult.receivingAccountIdentifier || expectedAccIdentifier;
  const accountMatches =
    !receivingAcc || actualAccIdentifier.trim() === expectedAccIdentifier.trim();

  const rules = evaluateVerificationRules({
    trxId,
    trxIdAlreadyUsedElsewhere: usedElsewhere,
    expectedReceivingAccountId: payment.receivingAccountId,
    actualReceivingAccountId: accountMatches ? payment.receivingAccountId : 'MISMATCH',
    expectedAmountDecimal: payment.amountDecimal,
    actualAmountDecimal: verificationResult.verifiedAmountDecimal,
    expectedCurrency: payment.currency,
    actualCurrency: verificationResult.currency,
    providerStatus: verificationResult.providerStatus,
    transactionDate: submission?.transactionAt || new Date(),
    paymentAlreadyCredited: false,
  });

  const finalStatus = rules.passed && verificationResult.verified ? 'succeeded' : 'failed';
  const attemptId = generateId('vatt');
  const evidenceId = generateId('vev');

  const updated = await db.transaction(async (tx) => {
    await tx.insert(verificationAttempts).values({
      id: attemptId,
      paymentId: payment.id,
      submissionId: submission?.id ?? null,
      method: payment.environment === 'test' && !params.authorizedProviderResponse ? 'sandbox_simulation' : 'official_api',
      providerCode: payment.providerCode,
      status: finalStatus === 'succeeded' ? 'passed' : 'failed',
      failureReason: rules.failures.length > 0 ? rules.failures.join(' ') : null,
    });

    const [updatedRow] = await tx
      .update(payments)
      .set({
        status: finalStatus,
        verificationStatus: finalStatus === 'succeeded' ? 'verified' : 'rejected',
        verificationMethod:
          payment.environment === 'test' && !params.authorizedProviderResponse
            ? 'sandbox_simulation'
            : 'official_api',
        submittedTrxId: trxId || payment.submittedTrxId,
        paidAt: finalStatus === 'succeeded' ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(payments.id, payment.id), eq(payments.status, 'verifying')))
      .returning();

    if (!updatedRow) {
      throw new VerificationError(409, 'concurrent_state_change', 'Payment transitioned concurrently.');
    }

    if (finalStatus === 'succeeded') {
      await tx.insert(verificationEvidence).values({
        id: evidenceId,
        paymentId: payment.id,
        verificationAttemptId: attemptId,
        verificationMethod:
          payment.environment === 'test' && !params.authorizedProviderResponse
            ? 'sandbox_simulation'
            : 'official_api',
        providerRef: verificationResult.externalRef,
        trxId: trxId || null,
        receivingAccountId: payment.receivingAccountId,
        verifiedAmountDecimal: verificationResult.verifiedAmountDecimal,
        currency: verificationResult.currency,
        providerResponseStatus: verificationResult.providerStatus,
        metadata: verificationResult.evidence,
      });

      if (trxId) {
        await tx
          .insert(transactionReferenceRegistry)
          .values({
            id: generateId('tref'),
            paymentMethodCode: payment.paymentMethod,
            environment: payment.environment,
            normalizedTrxId: normalizeTrxId(trxId),
            paymentId: payment.id,
            receivingAccountId: payment.receivingAccountId,
            status: 'verified',
          })
          .onConflictDoUpdate({
            target: [
              transactionReferenceRegistry.paymentMethodCode,
              transactionReferenceRegistry.environment,
              transactionReferenceRegistry.normalizedTrxId,
            ],
            set: { status: 'verified' },
          });
      }

      if (submission) {
        await tx
          .update(paymentSubmissions)
          .set({ status: 'approved' })
          .where(eq(paymentSubmissions.id, submission.id));
      }

      await recordReceivingAccountUsage(tx, payment.receivingAccountId, payment.amountDecimal);
    } else if (submission) {
      await tx
        .update(paymentSubmissions)
        .set({ status: 'rejected' })
        .where(eq(paymentSubmissions.id, submission.id));
    }

    await tx
      .update(checkoutSessions)
      .set({
        status: finalStatus === 'succeeded' ? 'completed' : 'open',
        completedAt: finalStatus === 'succeeded' ? new Date() : null,
      })
      .where(eq(checkoutSessions.paymentId, payment.id));

    await tx.insert(providerTransactions).values({
      id: generateId('prtx'),
      paymentId: payment.id,
      providerCode: payment.providerCode,
      externalRef: verificationResult.externalRef,
      environment: payment.environment,
      requestPayloadRedacted: { action: 'verifyPayment', externalRef },
      responsePayloadRedacted: {
        providerStatus: verificationResult.providerStatus,
        verifiedAmountDecimal: verificationResult.verifiedAmountDecimal,
      },
      providerStatus: verificationResult.providerStatus,
      isSimulated: verificationResult.isSimulated,
      verifiedEvidence: verificationResult.evidence,
    });

    await tx.insert(paymentTransactions).values({
      id: generateId('ptx'),
      paymentId: payment.id,
      merchantId: payment.merchantId,
      type: finalStatus === 'succeeded' ? 'capture' : 'verification_failed',
      amountDecimal: payment.amountDecimal,
      currency: payment.currency,
      status: finalStatus,
      actorType: params.actorType,
      actorId: params.actorId,
      notes:
        finalStatus === 'succeeded'
          ? `Verified via ${payment.providerCode} (${verificationResult.isSimulated ? 'SANDBOX SIMULATION' : 'OFFICIAL API'})`
          : `Verification failed: ${rules.failures.join(' ')}`,
    });

    return updatedRow;
  });

  await dispatchWebhookEvent({
    merchantId: payment.merchantId,
    environment: payment.environment as 'test' | 'live',
    paymentId: payment.id,
    eventType: finalStatus === 'succeeded' ? 'payment.succeeded' : 'payment.failed',
    data: {
      paymentId: updated.id,
      merchantOrderRef: updated.merchantOrderRef,
      amount: updated.amountDecimal,
      currency: updated.currency,
      trxId: updated.submittedTrxId,
      status: updated.status,
      verificationMethod: updated.verificationMethod,
      isSimulated: updated.isSimulated,
      paidAt: updated.paidAt?.toISOString() ?? null,
    },
  });

  await recordAuditLog({
    actorRole: params.actorType === 'admin' ? 'admin' : 'system',
    merchantId: payment.merchantId,
    action: `payment.verified_${finalStatus}`,
    resourceType: 'payment',
    resourceId: payment.id,
    environment: payment.environment as 'test' | 'live',
    metadata: { attemptId, evidenceId: finalStatus === 'succeeded' ? evidenceId : null, failures: rules.failures },
  });

  return updated;
}

export async function executeManualAdminVerification(params: {
  paymentId: string;
  officerUserId: number;
  decision: 'approve' | 'reject' | 'mark_under_review';
  notes: string;
  verifiedTrxId?: string;
  verifiedAmountDecimal?: string | number;
  verifiedReceivingAccountId?: string;
  receivingAccountEvidenceRef?: string;
}) {
  const [officer] = await db
    .select()
    .from(users)
    .where(eq(users.id, params.officerUserId))
    .limit(1);

  if (!officer || officer.role !== 'admin') {
    throw new VerificationError(
      403,
      'unauthorized_manual_verification',
      'Only authenticated platform administrators may perform manual payment verification.'
    );
  }

  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.id, params.paymentId))
    .limit(1);

  if (!payment) {
    throw new VerificationError(404, 'payment_not_found', 'Payment not found.');
  }
  if (payment.status === 'succeeded') {
    throw new VerificationError(409, 'already_verified', 'Payment has already been verified.');
  }
  if (payment.status === 'cancelled' || payment.status === 'expired' || payment.status === 'refunded') {
    throw new VerificationError(
      409,
      'invalid_payment_state',
      `Cannot verify payment in terminal status '${payment.status}'.`
    );
  }

  const [submission] = await db
    .select()
    .from(paymentSubmissions)
    .where(eq(paymentSubmissions.paymentId, payment.id))
    .orderBy(desc(paymentSubmissions.createdAt))
    .limit(1);

  const targetStatus =
    params.decision === 'approve'
      ? 'succeeded'
      : params.decision === 'reject'
      ? 'failed'
      : 'under_review';

  if (!(payment.status === 'under_review' && targetStatus === 'under_review')) {
    assertValidStateTransition(payment.status, targetStatus);
  }

  const trxId = normalizeTrxId(params.verifiedTrxId || payment.submittedTrxId || submission?.trxId || '');
  const verifiedAmountStr =
    params.verifiedAmountDecimal !== undefined && params.verifiedAmountDecimal !== ''
      ? (Math.round(Number(params.verifiedAmountDecimal) * 100) / 100).toFixed(2)
      : submission?.submittedAmountDecimal || payment.amountDecimal;
  const actualReceivingAccountId = params.verifiedReceivingAccountId || payment.receivingAccountId;
  const evidenceRef = params.receivingAccountEvidenceRef?.trim() || null;

  if (params.decision === 'approve') {
    const existingClaims = trxId
      ? await db
          .select()
          .from(transactionReferenceRegistry)
          .where(
            and(
              eq(transactionReferenceRegistry.paymentMethodCode, payment.paymentMethod),
              eq(transactionReferenceRegistry.environment, payment.environment),
              eq(transactionReferenceRegistry.normalizedTrxId, trxId)
            )
          )
      : [];
    const usedElsewhere = existingClaims.some((c) => c.paymentId !== payment.id);

    const rules = evaluateVerificationRules({
      trxId,
      trxIdAlreadyUsedElsewhere: usedElsewhere,
      expectedReceivingAccountId: payment.receivingAccountId,
      actualReceivingAccountId,
      expectedAmountDecimal: payment.amountDecimal,
      actualAmountDecimal: verifiedAmountStr,
      expectedCurrency: payment.currency,
      actualCurrency: submission?.currency || payment.currency,
      providerStatus: 'succeeded',
      transactionDate: submission?.transactionAt || new Date(),
      paymentAlreadyCredited: false,
    });

    if (!rules.passed) {
      throw new VerificationError(400, 'verification_rules_failed', rules.failures.join(' '));
    }
  }

  const attemptId = generateId('vatt');
  const evidenceId = generateId('vev');
  const actionId = generateId('mva');
  const auditId = generateId('aud');

  const updated = await db.transaction(async (tx) => {
    await tx.insert(verificationAttempts).values({
      id: attemptId,
      paymentId: payment.id,
      submissionId: submission?.id ?? null,
      method: 'manual_admin',
      providerCode: payment.providerCode,
      status:
        params.decision === 'approve'
          ? 'passed'
          : params.decision === 'reject'
          ? 'failed'
          : 'inconclusive',
      failureReason: params.decision === 'reject' ? params.notes : null,
    });

    const [updatedRow] = await tx
      .update(payments)
      .set({
        status: targetStatus,
        verificationStatus:
          params.decision === 'approve'
            ? 'verified'
            : params.decision === 'reject'
            ? 'rejected'
            : 'under_review',
        verificationMethod: 'manual_admin',
        submittedTrxId: trxId || payment.submittedTrxId,
        paidAt: params.decision === 'approve' ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(and(eq(payments.id, payment.id), eq(payments.status, payment.status)))
      .returning();

    if (!updatedRow) {
      throw new VerificationError(409, 'concurrent_state_change', 'Payment transitioned concurrently.');
    }

    if (params.decision === 'approve') {
      await tx.insert(verificationEvidence).values({
        id: evidenceId,
        paymentId: payment.id,
        verificationAttemptId: attemptId,
        verificationMethod: 'manual_admin',
        providerRef: evidenceRef || `manual_${actionId}`,
        trxId,
        receivingAccountId: actualReceivingAccountId,
        verifiedAmountDecimal: verifiedAmountStr,
        currency: payment.currency,
        providerResponseStatus: 'succeeded',
        officerUserId: officer.id,
        auditLogId: auditId,
        metadata: {
          notes: params.notes,
          officerEmail: officer.email,
          receivingAccountEvidenceRef: evidenceRef,
        },
      });

      await tx
        .insert(transactionReferenceRegistry)
        .values({
          id: generateId('tref'),
          paymentMethodCode: payment.paymentMethod,
          environment: payment.environment,
          normalizedTrxId: trxId,
          paymentId: payment.id,
          receivingAccountId: payment.receivingAccountId,
          status: 'verified',
        })
        .onConflictDoUpdate({
          target: [
            transactionReferenceRegistry.paymentMethodCode,
            transactionReferenceRegistry.environment,
            transactionReferenceRegistry.normalizedTrxId,
          ],
          set: { status: 'verified' },
        });

      await recordReceivingAccountUsage(tx, payment.receivingAccountId, payment.amountDecimal);
    }

    if (submission) {
      await tx
        .update(paymentSubmissions)
        .set({
          status:
            params.decision === 'approve'
              ? 'approved'
              : params.decision === 'reject'
              ? 'rejected'
              : 'under_review',
        })
        .where(eq(paymentSubmissions.id, submission.id));
    }

    if (params.decision === 'approve') {
      await tx
        .update(checkoutSessions)
        .set({ status: 'completed', completedAt: new Date() })
        .where(eq(checkoutSessions.paymentId, payment.id));
    }

    await tx.insert(manualVerificationActions).values({
      id: actionId,
      paymentId: payment.id,
      submissionId: submission?.id ?? null,
      officerUserId: officer.id,
      decision: params.decision,
      notes: params.notes,
      evidenceId: params.decision === 'approve' ? evidenceId : null,
    });

    await tx.insert(paymentTransactions).values({
      id: generateId('ptx'),
      paymentId: payment.id,
      merchantId: payment.merchantId,
      type:
        params.decision === 'approve'
          ? 'manual_capture'
          : params.decision === 'reject'
          ? 'manual_reject'
          : 'under_review',
      amountDecimal: payment.amountDecimal,
      currency: payment.currency,
      status: targetStatus,
      actorType: 'admin',
      actorId: String(officer.id),
      notes: `Officer ${officer.email}: ${params.notes}`,
    });

    return updatedRow;
  });

  const eventType =
    params.decision === 'approve'
      ? 'payment.succeeded'
      : params.decision === 'reject'
      ? 'payment.failed'
      : 'payment.under_review';

  await dispatchWebhookEvent({
    merchantId: payment.merchantId,
    environment: payment.environment as 'test' | 'live',
    paymentId: payment.id,
    eventType,
    data: {
      paymentId: updated.id,
      merchantOrderRef: updated.merchantOrderRef,
      amount: updated.amountDecimal,
      currency: updated.currency,
      trxId: updated.submittedTrxId,
      status: updated.status,
      verificationMethod: 'manual_admin',
      paidAt: updated.paidAt?.toISOString() ?? null,
    },
  });

  await recordAuditLog({
    actorUserId: officer.id,
    actorRole: 'admin',
    merchantId: payment.merchantId,
    action: `admin.manual_verification_${params.decision}`,
    resourceType: 'payment',
    resourceId: payment.id,
    environment: payment.environment as 'test' | 'live',
    metadata: { actionId, trxId, notes: params.notes },
  });

  return updated;
}

export async function processAuthenticatedProviderCallback(params: {
  providerCode: string;
  signatureHeader: string;
  callbackSecret: string;
  rawBody: string;
  payload: Record<string, unknown>;
}) {
  if (!params.signatureHeader || !params.callbackSecret) {
    throw new VerificationError(401, 'unauthenticated_callback', 'Missing provider callback authentication.');
  }

  const expected = createHmac('sha256', params.callbackSecret)
    .update(params.rawBody, 'utf8')
    .digest('hex');

  const actualBuf = Buffer.from(params.signatureHeader.replace(/^sha256=/, ''), 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw new VerificationError(401, 'invalid_callback_signature', 'Provider callback signature mismatch.');
  }

  const externalRef = typeof params.payload.externalRef === 'string' ? params.payload.externalRef : '';
  const paymentId = typeof params.payload.paymentId === 'string' ? params.payload.paymentId : '';
  if (!externalRef || !paymentId) {
    throw new VerificationError(400, 'invalid_callback_payload', 'externalRef and paymentId are required.');
  }

  const [existingCallback] = await db
    .select()
    .from(providerCallbacks)
    .where(
      and(
        eq(providerCallbacks.providerCode, params.providerCode),
        eq(providerCallbacks.externalRef, externalRef)
      )
    )
    .limit(1);

  if (existingCallback) {
    return { duplicate: true, callbackId: existingCallback.id };
  }

  const callbackId = generateId('pcb');
  await db.insert(providerCallbacks).values({
    id: callbackId,
    providerCode: params.providerCode,
    externalRef,
    trxId: typeof params.payload.trxId === 'string' ? params.payload.trxId : null,
    signatureValid: true,
    sourceAuthenticated: true,
    payloadRedacted: redactSensitiveFields(params.payload),
    processed: true,
    paymentId,
  });

  const updated = await verifyPaymentViaProviderApi({
    paymentId,
    actorId: callbackId,
    actorType: 'system',
    authorizedProviderResponse: {
      status: params.payload.status === 'succeeded' ? 'succeeded' : 'failed',
      amountDecimal: String(params.payload.amount || '0.00'),
      currency: String(params.payload.currency || 'BDT'),
      receivingAccountIdentifier: String(params.payload.receivingAccountIdentifier || ''),
      providerRef: externalRef,
    },
  });

  return { duplicate: false, callbackId, payment: updated };
}
