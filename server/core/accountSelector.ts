import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import { accountRoutingRules, receivingAccounts } from '../../src/db/schema.ts';

export interface SelectedReceivingAccount {
  id: string;
  paymentMethodCode: string;
  accountType: string;
  displayName: string;
  accountNumberOrIdentifier: string;
  accountNumberMasked: string;
  instructions: string;
  checkoutInstructions: string | null;
  qrImageDataUrl: string | null;
  environment: 'test' | 'live';
}

export function toCents(decimalStr: string | number): number {
  const n = typeof decimalStr === 'number' ? decimalStr : Number(decimalStr);
  return Math.round(n * 100);
}

export function centsToDecimal(cents: number): string {
  return (cents / 100).toFixed(2);
}

export async function selectReceivingAccount(params: {
  merchantId: string;
  paymentMethodCode: string;
  amountDecimal: string;
  currency: string;
  environment: 'test' | 'live';
}): Promise<SelectedReceivingAccount | null> {
  const today = new Date().toISOString().slice(0, 10);
  const amountCents = toCents(params.amountDecimal);

  const candidates = await db
    .select()
    .from(receivingAccounts)
    .where(
      and(
        eq(receivingAccounts.paymentMethodCode, params.paymentMethodCode),
        eq(receivingAccounts.environment, params.environment),
        eq(receivingAccounts.isEnabled, true),
        or(eq(receivingAccounts.merchantId, params.merchantId), isNull(receivingAccounts.merchantId))
      )
    )
    .orderBy(asc(receivingAccounts.priority), asc(receivingAccounts.createdAt));

  const [rule] = await db
    .select()
    .from(accountRoutingRules)
    .where(
      and(
        eq(accountRoutingRules.paymentMethodCode, params.paymentMethodCode),
        eq(accountRoutingRules.environment, params.environment),
        eq(accountRoutingRules.isActive, true)
      )
    )
    .limit(1);

  const eligible = [] as Array<(typeof candidates)[number] & { effectiveDailyUsedCents: number }>;

  for (const acc of candidates) {
    if (!acc.eligibilityVerified) continue;
    if (params.environment === 'live' && !acc.termsAccepted) continue;
    if (!acc.supportedCurrencies.includes(params.currency)) continue;

    const minCents = toCents(acc.minAmountDecimal);
    const maxCents = toCents(acc.maxAmountDecimal);
    if (amountCents < minCents || amountCents > maxCents) continue;

    let dailyUsedCents = toCents(acc.dailyUsedDecimal);
    if (acc.dailyResetDate !== today) {
      dailyUsedCents = 0;
      await db
        .update(receivingAccounts)
        .set({ dailyUsedDecimal: '0.00', dailyResetDate: today, updatedAt: new Date() })
        .where(eq(receivingAccounts.id, acc.id));
    }

    const dailyLimitCents = toCents(acc.dailyLimitDecimal);
    if (dailyUsedCents + amountCents > dailyLimitCents) continue;

    eligible.push({ ...acc, effectiveDailyUsedCents: dailyUsedCents });
  }

  if (eligible.length === 0) return null;

  // Prefer merchant-specific accounts over platform-shared if same priority, then apply routing rule
  const strategy = rule?.strategy || 'priority_lowest_utilization';
  eligible.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    const aOwned = a.merchantId === params.merchantId ? 0 : 1;
    const bOwned = b.merchantId === params.merchantId ? 0 : 1;
    if (aOwned !== bOwned) return aOwned - bOwned;
    if (strategy === 'priority_lowest_utilization') {
      return a.effectiveDailyUsedCents - b.effectiveDailyUsedCents;
    }
    return 0;
  });

  const chosen = eligible[0];
  return {
    id: chosen.id,
    paymentMethodCode: chosen.paymentMethodCode,
    accountType: chosen.accountType,
    displayName: chosen.displayName,
    accountNumberOrIdentifier: chosen.accountNumberOrIdentifier,
    accountNumberMasked: chosen.accountNumberMasked,
    instructions: chosen.instructions,
    checkoutInstructions: chosen.checkoutInstructions,
    qrImageDataUrl: chosen.qrImageDataUrl,
    environment: chosen.environment as 'test' | 'live',
  };
}

export async function recordReceivingAccountUsage(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  accountId: string | null | undefined,
  amountDecimal: string
): Promise<void> {
  if (!accountId) return;
  const today = new Date().toISOString().slice(0, 10);
  const addCents = toCents(amountDecimal);

  const [acc] = await tx
    .select()
    .from(receivingAccounts)
    .where(eq(receivingAccounts.id, accountId))
    .limit(1);

  if (!acc) return;
  const baseCents = acc.dailyResetDate === today ? toCents(acc.dailyUsedDecimal) : 0;
  const nextDecimal = centsToDecimal(baseCents + addCents);

  await tx
    .update(receivingAccounts)
    .set({
      dailyUsedDecimal: nextDecimal,
      dailyResetDate: today,
      updatedAt: new Date(),
    })
    .where(sql`${receivingAccounts.id} = ${accountId}`);
}
