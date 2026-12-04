import { randomBytes } from 'node:crypto';
import {
  AdapterCallbackResult,
  AdapterInitPaymentInput,
  AdapterPaymentResult,
  AdapterRefundInput,
  AdapterRefundResult,
  AdapterStatusResult,
  AdapterVerificationResult,
  PaymentProviderAdapter,
} from '../../interfaces/PaymentProviderAdapter.ts';
import { NagadVerifier } from './NagadVerifier.ts';

export class NagadAdapter implements PaymentProviderAdapter {
  readonly code = 'nagad';
  readonly displayName = 'Nagad';
  readonly category = 'mfs' as const;
  readonly automaticVerificationAvailable = false;
  private verifier = new NagadVerifier();

  async initializePayment(input: AdapterInitPaymentInput): Promise<AdapterPaymentResult> {
    const externalRef = `ngd_${input.environment === 'test' ? 'sim' : 'man'}_${randomBytes(8).toString('hex')}`;
    const isSimulated = input.environment === 'test';
    return {
      providerCode: this.code,
      externalRef,
      status: 'pending',
      isSimulated,
      automaticVerificationAvailable: false,
      displayLabel: isSimulated
        ? 'Nagad Sandbox Simulation (Test Only)'
        : 'Nagad Authorized Merchant Account (Manual Verification)',
      instructions:
        input.receivingAccount?.instructions ||
        'Send the exact BDT amount via Nagad Merchant Pay to the assigned account and submit your TxnID.',
      rawRedactedResponse: {
        channel: 'nagad',
        environment: input.environment,
        externalRef,
        receivingAccountId: input.receivingAccount?.id ?? null,
      },
    };
  }

  async verifyPayment(
    externalRef: string,
    context: {
      environment: 'test' | 'live';
      expectedAmountDecimal: string;
      currency: string;
      trxId?: string;
      expectedReceivingAccountIdentifier?: string;
      providerCredentialsConfigured?: boolean;
      evidence?: Record<string, unknown>;
    }
  ): Promise<AdapterVerificationResult> {
    return this.verifier.verifyTransaction({
      paymentId: String(context.evidence?.paymentId || ''),
      externalRef,
      trxId: context.trxId || '',
      expectedAmountDecimal: context.expectedAmountDecimal,
      currency: context.currency,
      expectedReceivingAccountIdentifier: context.expectedReceivingAccountIdentifier || '',
      environment: context.environment,
      providerCredentialsConfigured: context.providerCredentialsConfigured,
      evidence: context.evidence,
    });
  }

  async getPaymentStatus(
    externalRef: string,
    context: { environment: 'test' | 'live' }
  ): Promise<AdapterStatusResult> {
    return {
      externalRef,
      status: 'pending',
      isSimulated: context.environment === 'test',
      checkedAt: new Date().toISOString(),
    };
  }

  async processCallback(input: unknown): Promise<AdapterCallbackResult> {
    const data = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    return {
      accepted: typeof data.externalRef === 'string' && data.externalRef.length > 0,
      externalRef: typeof data.externalRef === 'string' ? data.externalRef : '',
      trxId: typeof data.trxId === 'string' ? data.trxId : undefined,
      amountDecimal: typeof data.amount === 'string' ? data.amount : undefined,
      currency: typeof data.currency === 'string' ? data.currency : 'BDT',
      status: data.status === 'succeeded' ? 'succeeded' : data.status === 'cancelled' ? 'cancelled' : 'failed',
      evidence: { channel: 'nagad', receivedAt: new Date().toISOString() },
    };
  }

  async refundPayment(input: AdapterRefundInput): Promise<AdapterRefundResult> {
    return {
      providerRefundRef: `ngd_ref_${input.environment === 'test' ? 'sim' : 'man'}_${randomBytes(6).toString('hex')}`,
      status: input.environment === 'test' ? 'succeeded' : 'pending',
      isSimulated: input.environment === 'test',
      processedAt: new Date().toISOString(),
    };
  }
}
