import { and, eq, inArray, isNotNull, lte, ne } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import {
  backgroundJobRuns,
  checkoutSessions,
  merchants,
  payments,
  paymentTransactions,
  receivingAccounts,
  webhookDeliveries,
  webhookEndpoints,
} from '../../src/db/schema.ts';
import { generateId } from './crypto.ts';
import { recordAuditLog } from './audit.ts';
import { runMerchantReconciliation } from './paymentEngine.ts';
import { toCents } from './accountSelector.ts';
import { dispatchWebhookEvent, retryWebhookDelivery } from '../modules/webhooks/webhookService.ts';

async function logJobRun(params: {
  jobName: string;
  status: 'completed' | 'failed';
  itemsProcessed: number;
  summary: string;
  details?: Record<string, unknown>;
  startedAt: Date;
}) {
  const [row] = await db
    .insert(backgroundJobRuns)
    .values({
      id: generateId('job', 8),
      jobName: params.jobName,
      status: params.status,
      itemsProcessed: params.itemsProcessed,
      summary: params.summary,
      details: params.details ?? {},
      startedAt: params.startedAt,
      completedAt: new Date(),
    })
    .returning();
  return row;
}

export async function expireStalePayments() {
  const startedAt = new Date();
  const now = new Date();
  try {
    const expiredCandidates = await db
      .select()
      .from(payments)
      .where(and(inArray(payments.status, ['created', 'pending']), lte(payments.expiresAt, now)))
      .limit(100);

    let processed = 0;
    for (const p of expiredCandidates) {
      const [updated] = await db
        .update(payments)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(and(eq(payments.id, p.id), inArray(payments.status, ['created', 'pending'])))
        .returning();

      if (!updated) continue;
      processed += 1;

      await db
        .update(checkoutSessions)
        .set({ status: 'expired' })
        .where(and(eq(checkoutSessions.paymentId, p.id), eq(checkoutSessions.status, 'open')));

      await db.insert(paymentTransactions).values({
        id: generateId('ptx'),
        paymentId: p.id,
        merchantId: p.merchantId,
        type: 'expiry',
        amountDecimal: p.amountDecimal,
        currency: p.currency,
        status: 'expired',
        actorType: 'system',
        actorId: 'automation_worker',
        notes: 'Checkout session expired automatically prior to payment submission.',
      });

      await dispatchWebhookEvent({
        merchantId: p.merchantId,
        environment: p.environment as 'test' | 'live',
        paymentId: p.id,
        eventType: 'payment.expired',
        data: {
          paymentId: p.id,
          merchantOrderRef: p.merchantOrderRef,
          amount: p.amountDecimal,
          currency: p.currency,
          status: 'expired',
        },
      });
    }

    return await logJobRun({
      jobName: 'expire_stale_payments',
      status: 'completed',
      itemsProcessed: processed,
      summary: `Expired ${processed} stale pending payment session(s).`,
      details: { checkedAt: now.toISOString() },
      startedAt,
    });
  } catch (err) {
    return await logJobRun({
      jobName: 'expire_stale_payments',
      status: 'failed',
      itemsProcessed: 0,
      summary: err instanceof Error ? err.message : 'Payment expiration job failed',
      startedAt,
    });
  }
}

export async function processWebhookRetryQueue() {
  const startedAt = new Date();
  const now = new Date();
  try {
    const dueDeliveries = await db
      .select({
        deliveryId: webhookDeliveries.id,
        attemptNumber: webhookDeliveries.attemptNumber,
        maxRetries: webhookEndpoints.maxRetries,
        endpointActive: webhookEndpoints.isActive,
      })
      .from(webhookDeliveries)
      .innerJoin(webhookEndpoints, eq(webhookDeliveries.endpointId, webhookEndpoints.id))
      .where(
        and(
          eq(webhookDeliveries.deliveryStatus, 'failed'),
          isNotNull(webhookDeliveries.nextRetryAt),
          lte(webhookDeliveries.nextRetryAt, now)
        )
      )
      .limit(50);

    let retried = 0;
    let succeeded = 0;
    for (const item of dueDeliveries) {
      if (!item.endpointActive || item.attemptNumber >= (item.maxRetries || 5)) {
        await db
          .update(webhookDeliveries)
          .set({ nextRetryAt: null })
          .where(eq(webhookDeliveries.id, item.deliveryId));
        continue;
      }
      const next = await retryWebhookDelivery(item.deliveryId);
      retried += 1;
      if (next.deliveryStatus === 'delivered') succeeded += 1;
    }

    return await logJobRun({
      jobName: 'webhook_retry_queue',
      status: 'completed',
      itemsProcessed: retried,
      summary: `Processed ${retried} queued webhook retry attempt(s); ${succeeded} delivered.`,
      details: { retried, succeeded },
      startedAt,
    });
  } catch (err) {
    return await logJobRun({
      jobName: 'webhook_retry_queue',
      status: 'failed',
      itemsProcessed: 0,
      summary: err instanceof Error ? err.message : 'Webhook retry queue failed',
      startedAt,
    });
  }
}

export async function monitorReceivingAccounts() {
  const startedAt = new Date();
  const today = new Date().toISOString().slice(0, 10);
  try {
    const resetRows = await db
      .update(receivingAccounts)
      .set({ dailyUsedDecimal: '0.00', dailyResetDate: today, updatedAt: new Date() })
      .where(ne(receivingAccounts.dailyResetDate, today))
      .returning({ id: receivingAccounts.id });

    const allAccounts = await db.select().from(receivingAccounts);
    const highUtilization: Array<{ id: string; displayName: string; utilizationPct: number }> = [];

    for (const acc of allAccounts) {
      const limitCents = toCents(acc.dailyLimitDecimal);
      const usedCents = toCents(acc.dailyUsedDecimal);
      const pct = limitCents > 0 ? Math.round((usedCents / limitCents) * 100) : 0;
      if (pct >= 85) {
        highUtilization.push({ id: acc.id, displayName: acc.displayName, utilizationPct: pct });
      }
    }

    if (highUtilization.length > 0) {
      await recordAuditLog({
        actorRole: 'system',
        action: 'automation.receiving_account_high_utilization',
        resourceType: 'receiving_account',
        resourceId: highUtilization[0].id,
        metadata: { highUtilization },
      });
    }

    return await logJobRun({
      jobName: 'monitor_receiving_accounts',
      status: 'completed',
      itemsProcessed: allAccounts.length,
      summary: `Monitored ${allAccounts.length} receiving account(s); reset ${resetRows.length} daily counters; ${highUtilization.length} near limit.`,
      details: { resetCount: resetRows.length, highUtilization },
      startedAt,
    });
  } catch (err) {
    return await logJobRun({
      jobName: 'monitor_receiving_accounts',
      status: 'failed',
      itemsProcessed: 0,
      summary: err instanceof Error ? err.message : 'Receiving account monitor failed',
      startedAt,
    });
  }
}

export async function runDailyReconciliationJob() {
  const startedAt = new Date();
  try {
    const activeMerchants = await db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.status, 'active'));

    let processed = 0;
    for (const m of activeMerchants) {
      await runMerchantReconciliation(m.id);
      processed += 1;
    }

    return await logJobRun({
      jobName: 'daily_reconciliation',
      status: 'completed',
      itemsProcessed: processed,
      summary: `Executed daily reconciliation and summary checks for ${processed} active merchant(s).`,
      details: { merchantsProcessed: processed },
      startedAt,
    });
  } catch (err) {
    return await logJobRun({
      jobName: 'daily_reconciliation',
      status: 'failed',
      itemsProcessed: 0,
      summary: err instanceof Error ? err.message : 'Daily reconciliation job failed',
      startedAt,
    });
  }
}

export async function runAllAutomationJobs() {
  const expiry = await expireStalePayments();
  const retries = await processWebhookRetryQueue();
  const monitor = await monitorReceivingAccounts();
  return { expiry, retries, monitor };
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;

export function startAutomationScheduler(intervalMs = 60_000) {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    expireStalePayments().catch((e) => console.error('Automation expire job error:', e));
    processWebhookRetryQueue().catch((e) => console.error('Automation webhook retry error:', e));
  }, intervalMs);
  schedulerTimer.unref?.();
}
